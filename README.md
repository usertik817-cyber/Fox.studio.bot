# FAX BOT STUDIO

نسخه آغازین یک پنل فارسی و راست‌چین برای اتصال و مدیریت ربات‌های روبیکا، بدون نیاز به کدنویسی.

## قابلیت‌های پیاده‌سازی‌شده

- ثبت‌نام و ورود با ایمیل و گذرواژه (هش گذرواژه با `scrypt`)
- اتصال چند ربات متعلق به هر حساب با بررسی توکن از طریق API رسمی روبیکا (`getMe`)
- ذخیره توکن ربات به‌شکل رمزنگاری‌شده با Fernet؛ توکن هرگز در API پنل برگردانده نمی‌شود
- دریافت به‌روزرسانی‌ها با polling در سرویس بک‌اند و پاسخ خودکار بر اساس تطبیق دقیق عبارت
- ساخت پاسخ‌ها و افزودن دکمه‌های ساده صفحه‌کلید به پاسخ
- حذف ربات/دستور و آمار پایه پیام‌ها و پاسخ‌های ثبت‌شده
- رابط کاربری واکنش‌گرا و راست‌چین

## اجرای محلی

نیازمندی: Python 3.12 یا بالاتر. از ریشه پروژه:

```bash
python -m venv .venv
source .venv/bin/activate  # ویندوز: .venv\\Scripts\\activate
pip install -r requirements.txt
```

دو مقدار محرمانه بسازید و در محیط قرار دهید. این مقادیر را در مخزن commit نکنید:

```bash
export FERNET_KEY="$(python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())')"
export SESSION_SECRET="$(python -c 'import secrets; print(secrets.token_urlsafe(48))')"
export COOKIE_SECURE=false
uvicorn app:app --reload
```

سپس `http://127.0.0.1:8000` را باز کنید. کوکی امن در محیط واقعی به HTTPS نیاز دارد؛ در استقرار HTTPS، `COOKIE_SECURE=true` بماند.

## اجرای Docker

مقادیر `FERNET_KEY` و `SESSION_SECRET` را از secret manager محیط استقرار تنظیم کنید؛ از `.env.example` فقط به‌عنوان الگو استفاده کنید. دیتابیس باید روی volume پایدار `/data` قرار گیرد:

```bash
docker build -t fax-bot-studio .
docker run --rm -p 8000:8000 \
  -e FERNET_KEY="$FERNET_KEY" -e SESSION_SECRET="$SESSION_SECRET" \
  -v faxbot-data:/data fax-bot-studio
```

در production سرویس را پشت reverse proxy با HTTPS اجرا کنید. تصویر عمداً با یک worker اجرا می‌شود؛ حلقه polling فعلی داخل همان فرایند است. برای چند replica/worker، polling باید به worker/صف مستقل منتقل شود تا برای هر ربات فقط یک مصرف‌کننده فعال باشد.

## API روبیکا و محدودیت‌ها

اتصال به `https://botapi.rubika.ir/v3/{token}/{method}` است و از متدهای `getMe`، `getUpdates` و `sendMessage` استفاده می‌کند. مستندات رسمی: [Bot API](https://rubika.ir/botapi) و [فهرست متدها](https://rubika.ir/botapi/methods). نسخه اولیه از polling پشتیبانی می‌کند و endpoint عمومی webhook ندارد.

Polling پایدار به روشن‌ماندن همین سرویس نیاز دارد؛ قبل از استفاده واقعی، توکن معتبر و دسترسی خروجی سرور به API روبیکا لازم است. پاسخ‌های خودکار فقط پس از ایجاد دستور در پنل ارسال می‌شوند. دکمه‌های متنی با `chat_keypad` فرستاده می‌شوند و رفتار دقیق API را با یک ربات آزمایشی بررسی کنید. فروشگاه قابلیت‌ها در ای�� نسخه صرفاً وضعیت توسعه را نشان می‌دهد و خرید/افزونه‌ای را وانمود نمی‌کند.

## نکات امنیتی و عملیاتی

- هرگز توکن روبیکا، کلید Fernet یا `SESSION_SECRET` را در کد، مرورگر، log عمومی یا Git قرار ندهید.
- کلید Fernet باید پایدار و محرمانه بماند؛ عوض‌کردن/گم‌کردن آن، رمزگشایی توکن‌های ذخیره‌شده را ناممکن می‌کند. از کلید و دیتابیس نسخه پشتیبان امن بگیرید.
- از HTTPS و secret manager استفاده کنید. این نمونه سامانه بازیابی گذرواژه، محدودسازی نرخ، ایمیل‌تأیید، نقش مدیر، پرداخت و افزونه‌های فروشگاه را پیاده‌سازی نمی‌کند؛ برای عرضه عمومی این موارد و بازبینی امنیتی لازم‌اند.
- حلقه polling سبک و تک‌فرایندی است و برای بار بالا/چند replica باید به صف و worker پایدار با پردازش idempotent ارتقا یابد.
