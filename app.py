from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from contextlib import contextmanager, asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.sessions import SessionMiddleware

ROOT = Path(__file__).parent
STATIC = ROOT / "static"
DB_PATH = os.getenv("DATABASE_PATH", str(ROOT / "data" / "faxbot.sqlite3"))
SESSION_SECRET = os.getenv("SESSION_SECRET", "")
FERNET_KEY = os.getenv("FERNET_KEY", "")
RUBIKA_API = "https://botapi.rubika.ir/v3"


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def cipher() -> Fernet:
    try:
        return Fernet(FERNET_KEY.encode())
    except Exception as exc:
        raise RuntimeError("FERNET_KEY is missing or invalid; generate one with Fernet.generate_key().") from exc


@contextmanager
def db():
    Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=20)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with db() as conn:
        conn.executescript("""
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
            password_hash TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS bots (
            id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL, username TEXT NOT NULL DEFAULT '', token_cipher TEXT NOT NULL,
            cursor TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS commands (
            id INTEGER PRIMARY KEY, bot_id INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
            trigger TEXT NOT NULL, reply TEXT NOT NULL, buttons_json TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL, UNIQUE(bot_id, trigger)
        );
        CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY, bot_id INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
            message_id TEXT NOT NULL, incoming_text TEXT NOT NULL DEFAULT '',
            replied INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
            UNIQUE(bot_id, message_id)
        );
        CREATE INDEX IF NOT EXISTS idx_bots_user ON bots(user_id);
        CREATE INDEX IF NOT EXISTS idx_events_bot_date ON events(bot_id, created_at);
        """)


class Credentials(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=10, max_length=128)


class BotInput(BaseModel):
    token: str = Field(min_length=10, max_length=512)
    name: str = Field(default="", max_length=80)


class CommandInput(BaseModel):
    trigger: str = Field(min_length=1, max_length=100)
    reply: str = Field(min_length=1, max_length=4000)
    buttons: list[str] = Field(default_factory=list, max_length=12)


@asynccontextmanager
async def lifespan(_: FastAPI):
    if len(SESSION_SECRET) < 32:
        raise RuntimeError("Set SESSION_SECRET to a random value of at least 32 characters.")
    cipher()
    init_db()
    supervisor = asyncio.create_task(bot_supervisor())
    yield
    supervisor.cancel()
    try:
        await supervisor
    except asyncio.CancelledError:
        pass


app = FastAPI(title="FAX BOT STUDIO", version="0.1.0", lifespan=lifespan)
app.add_middleware(SessionMiddleware, secret_key=SESSION_SECRET, session_cookie="faxstudio_session",
                   same_site="strict", https_only=os.getenv("COOKIE_SECURE", "true").lower() == "true",
                   max_age=60 * 60 * 24 * 7)
app.mount("/static", StaticFiles(directory=STATIC), name="static")


def password_hash(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"{salt.hex()}:{digest.hex()}"


def password_matches(password: str, saved: str) -> bool:
    try:
        salt_hex, digest_hex = saved.split(":", 1)
        candidate = password_hash(password, bytes.fromhex(salt_hex)).split(":", 1)[1]
        return hmac.compare_digest(candidate, digest_hex)
    except (ValueError, TypeError):
        return False


def current_user(request: Request) -> int:
    user_id = request.session.get("uid")
    if not isinstance(user_id, int):
        raise HTTPException(401, "برای ادامه وارد حساب کاربری شوید.")
    return user_id


def owned_bot(conn: sqlite3.Connection, bot_id: int, user_id: int) -> sqlite3.Row:
    bot = conn.execute("SELECT * FROM bots WHERE id=? AND user_id=?", (bot_id, user_id)).fetchone()
    if not bot:
        raise HTTPException(404, "ربات پیدا نشد.")
    return bot


async def rubika(token: str, method: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
    url = f"{RUBIKA_API}/{token}/{method}"
    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.post(url, json=payload or {})
        response.raise_for_status()
        data = response.json()
    if not isinstance(data, dict):
        raise ValueError("پاسخ نامعتبر از API روبیکا")
    status = str(data.get("status", "")).upper()
    if status and status not in {"OK", "SUCCESS"}:
        raise ValueError(str(data.get("error_message") or data.get("message") or "درخواست روبیکا ناموفق بود"))
    return data


def updates_from(data: dict[str, Any]) -> list[dict[str, Any]]:
    for key in ("updates", "result", "data"):
        value = data.get(key)
        if isinstance(value, list):
            return [item for item in value if isinstance(item, dict)]
        if isinstance(value, dict):
            nested = value.get("updates")
            if isinstance(nested, list):
                return [item for item in nested if isinstance(item, dict)]
    return []


async def process_update(bot_id: int, item: dict[str, Any]) -> str | None:
    update = item.get("update") if isinstance(item.get("update"), dict) else item
    message = update.get("new_message") or update.get("message") or {}
    if not isinstance(message, dict):
        return None
    message_id = str(message.get("message_id") or item.get("update_id") or "")
    chat_id = str(message.get("chat_id") or update.get("chat_id") or "")
    text = str(message.get("text") or "").strip()
    if not message_id or not chat_id or not text:
        return None
    with db() as conn:
        bot = conn.execute("SELECT * FROM bots WHERE id=? AND active=1", (bot_id,)).fetchone()
        if not bot:
            return None
        inserted = conn.execute("INSERT OR IGNORE INTO events(bot_id,message_id,incoming_text,created_at) VALUES(?,?,?,?)",
                                (bot_id, message_id, text[:4000], now())).rowcount
        if not inserted:
            return None
        rules = conn.execute("SELECT * FROM commands WHERE bot_id=? ORDER BY length(trigger) DESC", (bot_id,)).fetchall()
        cursor = item.get("update_id") or message.get("aux_data", {}).get("start_id")
        if cursor:
            conn.execute("UPDATE bots SET cursor=? WHERE id=?", (str(cursor), bot_id))
        token = cipher().decrypt(bot["token_cipher"].encode()).decode()
    normalized = text.casefold()
    matched = next((rule for rule in rules if normalized == rule["trigger"].strip().casefold()), None)
    if matched is None and normalized.startswith("/"):
        matched = next((rule for rule in rules if normalized[1:] == rule["trigger"].strip().lstrip("/").casefold()), None)
    if matched:
        payload: dict[str, Any] = {"chat_id": chat_id, "text": matched["reply"]}
        buttons = json.loads(matched["buttons_json"])
        if buttons:
            payload["chat_keypad"] = {"rows": [{"buttons": [{"button_text": label, "type": "Simple"} for label in buttons]}]}
        try:
            await rubika(token, "sendMessage", payload)
            with db() as conn:
                conn.execute("UPDATE events SET replied=1 WHERE bot_id=? AND message_id=?", (bot_id, message_id))
        except Exception:
            # Keep polling alive; the event remains visible in analytics and will not be sent twice.
            pass
    return str(item.get("update_id") or message.get("aux_data", {}).get("start_id") or "") or None


async def poll_bot(bot: sqlite3.Row) -> None:
    token = cipher().decrypt(bot["token_cipher"].encode()).decode()
    data = await rubika(token, "getUpdates", {"start_id": bot["cursor"]} if bot["cursor"] else {})
    for item in updates_from(data):
        await process_update(bot["id"], item)


async def bot_supervisor() -> None:
    while True:
        with db() as conn:
            bots = conn.execute("SELECT * FROM bots WHERE active=1").fetchall()
        if bots:
            await asyncio.gather(*(poll_bot(bot) for bot in bots), return_exceptions=True)
        await asyncio.sleep(2)


@app.get("/")
async def index():
    return FileResponse(STATIC / "index.html")


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.get("/api/auth/me")
async def auth_me(request: Request):
    user_id = request.session.get("uid")
    if not isinstance(user_id, int):
        return {"user": None}
    with db() as conn:
        user = conn.execute("SELECT id,email FROM users WHERE id=?", (user_id,)).fetchone()
    if not user:
        request.session.clear()
        return {"user": None}
    return {"user": dict(user)}


@app.post("/api/auth/register")
async def register(body: Credentials, request: Request):
    email = body.email.strip().lower()
    if "@" not in email or "." not in email.rsplit("@", 1)[-1]:
        raise HTTPException(422, "ایمیل معتبر نیست.")
    try:
        with db() as conn:
            cur = conn.execute("INSERT INTO users(email,password_hash,created_at) VALUES(?,?,?)",
                               (email, password_hash(body.password), now()))
            request.session["uid"] = cur.lastrowid
    except sqlite3.IntegrityError:
        raise HTTPException(409, "این ایمیل قبلاً ثبت شده است.")
    return {"user": {"email": email}}


@app.post("/api/auth/login")
async def login(body: Credentials, request: Request):
    with db() as conn:
        user = conn.execute("SELECT * FROM users WHERE email=?", (body.email.strip().lower(),)).fetchone()
    if not user or not password_matches(body.password, user["password_hash"]):
        raise HTTPException(401, "ایمیل یا گذرواژه نادرست است.")
    request.session.clear()
    request.session["uid"] = user["id"]
    return {"user": {"email": user["email"]}}


@app.post("/api/auth/logout")
async def logout(request: Request):
    request.session.clear()
    return {"ok": True}


@app.get("/api/bots")
async def list_bots(user_id: int = Depends(current_user)):
    with db() as conn:
        rows = conn.execute("""SELECT b.id,b.name,b.username,b.active,b.created_at,
            (SELECT COUNT(*) FROM events e WHERE e.bot_id=b.id) AS messages,
            (SELECT COUNT(*) FROM events e WHERE e.bot_id=b.id AND e.replied=1) AS replies
            FROM bots b WHERE b.user_id=? ORDER BY b.id DESC""", (user_id,)).fetchall()
    return {"bots": [dict(row) for row in rows]}


@app.post("/api/bots")
async def add_bot(body: BotInput, user_id: int = Depends(current_user)):
    token = body.token.strip()
    try:
        result = await rubika(token, "getMe")
    except Exception as exc:
        raise HTTPException(422, f"اتصال ربات تأیید نشد: {str(exc)[:180]}")
    profile = result.get("data") if isinstance(result.get("data"), dict) else result.get("result", {})
    profile = profile if isinstance(profile, dict) else {}
    username = str(profile.get("username") or profile.get("bot", {}).get("username") or "")
    name = body.name.strip() or str(profile.get("first_name") or profile.get("name") or username or "ربات روبیکا")
    encrypted = cipher().encrypt(token.encode()).decode()
    with db() as conn:
        cur = conn.execute("INSERT INTO bots(user_id,name,username,token_cipher,created_at) VALUES(?,?,?,?,?)",
                           (user_id, name, username, encrypted, now()))
        bot_id = cur.lastrowid
    return {"bot": {"id": bot_id, "name": name, "username": username, "active": 1}}


@app.delete("/api/bots/{bot_id}")
async def delete_bot(bot_id: int, user_id: int = Depends(current_user)):
    with db() as conn:
        owned_bot(conn, bot_id, user_id)
        conn.execute("DELETE FROM bots WHERE id=?", (bot_id,))
    return {"ok": True}


@app.get("/api/bots/{bot_id}/commands")
async def list_commands(bot_id: int, user_id: int = Depends(current_user)):
    with db() as conn:
        owned_bot(conn, bot_id, user_id)
        rows = conn.execute("SELECT id,trigger,reply,buttons_json,created_at FROM commands WHERE bot_id=? ORDER BY id DESC", (bot_id,)).fetchall()
    return {"commands": [{**dict(row), "buttons": json.loads(row["buttons_json"])} for row in rows]}


@app.post("/api/bots/{bot_id}/commands")
async def add_command(bot_id: int, body: CommandInput, user_id: int = Depends(current_user)):
    trigger = body.trigger.strip()
    if not trigger:
        raise HTTPException(422, "عبارت دستور نمی‌تواند خالی باشد.")
    buttons = [label.strip()[:40] for label in body.buttons if label.strip()]
    try:
        with db() as conn:
            owned_bot(conn, bot_id, user_id)
            cur = conn.execute("INSERT INTO commands(bot_id,trigger,reply,buttons_json,created_at) VALUES(?,?,?,?,?)",
                               (bot_id, trigger, body.reply.strip(), json.dumps(buttons, ensure_ascii=False), now()))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "این دستور برای ربات وجود دارد.")
    return {"id": cur.lastrowid, "ok": True}


@app.delete("/api/bots/{bot_id}/commands/{command_id}")
async def delete_command(bot_id: int, command_id: int, user_id: int = Depends(current_user)):
    with db() as conn:
        owned_bot(conn, bot_id, user_id)
        deleted = conn.execute("DELETE FROM commands WHERE id=? AND bot_id=?", (command_id, bot_id)).rowcount
    if not deleted:
        raise HTTPException(404, "دستور پیدا نشد.")
    return {"ok": True}


@app.get("/api/bots/{bot_id}/stats")
async def bot_stats(bot_id: int, user_id: int = Depends(current_user)):
    with db() as conn:
        owned_bot(conn, bot_id, user_id)
        totals = conn.execute("SELECT COUNT(*) messages,COALESCE(SUM(replied),0) replies FROM events WHERE bot_id=?", (bot_id,)).fetchone()
        today = conn.execute("SELECT COUNT(*) FROM events WHERE bot_id=? AND created_at>=?", (bot_id, datetime.now(timezone.utc).date().isoformat())).fetchone()[0]
        commands = conn.execute("SELECT COUNT(*) FROM commands WHERE bot_id=?", (bot_id,)).fetchone()[0]
    return {"messages": totals["messages"], "replies": totals["replies"], "today": today, "commands": commands}


@app.exception_handler(httpx.HTTPStatusError)
async def upstream_error(_: Request, exc: httpx.HTTPStatusError):
    return Response(content=json.dumps({"detail": "سرویس روبیکا درخواست را نپذیرفت."}, ensure_ascii=False), status_code=502, media_type="application/json")
