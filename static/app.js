const $ = (s, root = document) => root.querySelector(s);
const state = { user: null, bots: [], selectedBot: null, view: 'home', commands: [], stats: null };
const titles = { home: 'نمای کلی', bots: 'ربات‌های من', commands: 'دستورها و منو', store: 'فروشگاه قابلیت‌ها' };

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }, ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || 'انجام درخواست ناموفق بود.');
  return data;
}
function escapeHtml(value = '') { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function toast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 3200); }
function moneyNumber(value) { return new Intl.NumberFormat('fa-IR').format(value || 0); }

async function boot() {
  try { const data = await api('/api/auth/me'); state.user = data.user; }
  catch { state.user = null; }
  if (!state.user) return renderAuth();
  $('#userEmail').textContent = state.user.email;
  await refreshBots(); render();
}
async function refreshBots() {
  const data = await api('/api/bots'); state.bots = data.bots;
  if (!state.selectedBot || !state.bots.some(b => b.id === state.selectedBot)) state.selectedBot = state.bots[0]?.id || null;
}
function renderAuth() {
  $('#content').innerHTML = `<section class="auth-layout"><div class="auth-copy"><div class="eyebrow"><i></i> ابزار ساخت ربات روبیکا</div><h1>ایده‌ات را به<br><span>یک ربات هوشمند</span><br>تبدیل کن.</h1><p>بدون کدنویسی، ربات روبیکایت را بساز، مدیریت کن و رشد بده.</p><div class="auth-perks"><span>✓ اتصال مستقیم به API روبیکا</span><span>✓ توکن رمزنگاری‌شده در سرور</span><span>✓ مدیریت چند ربات در یک پنل</span></div></div><div class="auth-card"><div class="auth-switch"><button class="selected" data-auth="login">ورود</button><button data-auth="register">ایجاد حساب</button></div><div id="authForm"></div></div></section>`;
  bindAuth(); authForm('login');
}
function authForm(mode) {
  $('#authForm').innerHTML = `<h2>${mode === 'login' ? 'خوش برگشتی' : 'حساب کاربری بساز'}</h2><p class="muted">${mode === 'login' ? 'برای ورود اطلاعات حساب را وارد کن.' : 'شروع کار فقط چند لحظه زمان می‌برد.'}</p><form id="credentialForm"><label>ایمیل<input type="email" name="email" autocomplete="email" placeholder="you@example.com" required></label><label>گذرواژه<input type="password" name="password" minlength="10" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" placeholder="حداقل ۱۰ کاراکتر" required></label><button class="btn primary full" type="submit">${mode === 'login' ? 'ورود به پنل' : 'ساخت حساب'} <span>←</span></button></form><small class="legal-note">با ادامه، شرایط استفاده از سرویس را می‌پذیری.</small>`;
  $('#credentialForm').onsubmit = async e => { e.preventDefault(); const f = new FormData(e.currentTarget); const button = $('button[type=submit]', e.currentTarget); button.disabled = true;
    try { await api(`/api/auth/${mode}`, { method: 'POST', body: JSON.stringify({ email: f.get('email'), password: f.get('password') }) }); await boot(); }
    catch (err) { toast(err.message); button.disabled = false; }
  };
}
function bindAuth() { document.querySelectorAll('[data-auth]').forEach(btn => btn.onclick = () => { document.querySelectorAll('[data-auth]').forEach(x => x.classList.toggle('selected', x === btn)); authForm(btn.dataset.auth); }); }

function render() {
  $('#pageTitle').textContent = titles[state.view];
  document.querySelectorAll('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.view === state.view));
  if (state.view === 'home') renderHome();
  if (state.view === 'bots') renderBots();
  if (state.view === 'commands') renderCommands();
  if (state.view === 'store') renderStore();
}
function renderHome() {
  const count = state.bots.length, messages = state.bots.reduce((a,b) => a + b.messages, 0), replies = state.bots.reduce((a,b) => a + b.replies, 0);
  $('#content').innerHTML = `<div class="welcome-row"><div><div class="eyebrow"><i></i> پنل مدیریت</div><h1>سلام، ${escapeHtml(state.user.email.split('@')[0])} <span class="wave">✦</span></h1><p>همه‌چیز برای ساخت یک تجربه‌ی بهتر آماده است.</p></div><button class="btn primary" id="heroAdd">＋ اتصال ربات جدید</button></div>
    <section class="hero-panel"><div class="hero-content"><span class="hero-tag">FAX BOT STUDIO <span>·</span> نسخه آغازین</span><h2>رباتت را بساز.<br><em>رشدش را تماشا کن.</em></h2><p>دستورهای خودکار و منوهای پاسخ‌گو را بدون نوشتن حتی یک خط کد مدیریت کن.</p><button class="btn light" id="heroSetup">${count ? 'مدیریت ربات‌ها' : 'شروع با اتصال ربات'} <span>←</span></button></div><div class="hero-art"><div class="orbit orbit-a"></div><div class="orbit orbit-b"></div><div class="bot-illustration"><span class="antenna"></span><span class="bot-eyes">●　●</span><span class="bot-mouth"></span></div><div class="float-chip chip-a">✦ پاسخ خودکار</div><div class="float-chip chip-b">↗ آنلاین</div></div></section>
    <div class="section-heading"><div><h2>نمای کلی</h2><p>خلاصه عملکرد فضای کاری تو</p></div><span class="period">از آغاز فعالیت</span></div>
    <section class="stats-grid"><article class="stat-card"><span class="stat-icon orange">◈</span><small>ربات‌های متصل</small><strong>${moneyNumber(count)}</strong><span class="stat-foot">ربات فعال در پنل</span></article><article class="stat-card"><span class="stat-icon purple">⇄</span><small>پیام‌های دریافتی</small><strong>${moneyNumber(messages)}</strong><span class="stat-foot">مجموع پیام‌ها</span></article><article class="stat-card"><span class="stat-icon green">↗</span><small>پاسخ‌های خودکار</small><strong>${moneyNumber(replies)}</strong><span class="stat-foot">پاسخ موفق ثبت‌شده</span></article><article class="stat-card"><span class="stat-icon blue">⌘</span><small>دستورهای ساخته‌شده</small><strong>${moneyNumber(state.bots.reduce((a,b)=>a+(b.command_count||0),0))}</strong><span class="stat-foot">برای همه ربات‌ها</span></article></section>
    <div class="section-heading"><div><h2>ربات‌های اخیر</h2><p>وضعیت اتصال و فعالیت ربات‌ها</p></div><button class="text-link" id="allBots">مشاهده همه ←</button></div><section class="bot-list">${state.bots.length ? state.bots.slice(0,4).map(botRow).join('') : emptyBots()}</section>`;
  $('#heroAdd').onclick = openBotModal; $('#heroSetup').onclick = () => state.bots.length ? setView('bots') : openBotModal(); $('#allBots').onclick = () => setView('bots'); bindBotRows();
}
function botRow(bot) { return `<article class="bot-row"><span class="bot-avatar">◈</span><span class="bot-main"><b>${escapeHtml(bot.name)}</b><small>${bot.username ? '@'+escapeHtml(bot.username) : 'ربات روبیکا'}</small></span><span class="bot-stat"><b>${moneyNumber(bot.messages)}</b><small>پیام</small></span><span class="status"><i></i> فعال</span><button class="row-action" data-open-bot="${bot.id}" aria-label="مدیریت">←</button></article>`; }
function emptyBots() { return `<div class="empty-state"><div>◈</div><h3>هنوز رباتی وصل نکردی</h3><p>توکن ربات را از BotFather روبیکا دریافت کن و به پنل اضافه کن.</p><button class="btn primary" id="emptyAdd">＋ اتصال اولین ربات</button></div>`; }
function renderBots() { $('#content').innerHTML = `<div class="page-heading"><div><div class="eyebrow"><i></i> فضای کاری</div><h1>ربات‌های من</h1><p>ربات‌ها را از یکجا مدیریت و عملکردشان را بررسی کن.</p></div><button class="btn primary" id="addBot">＋ اتصال ربات جدید</button></div><section class="bot-list">${state.bots.length ? state.bots.map(botRow).join('') : emptyBots()}</section>`; $('#addBot').onclick = openBotModal; $('#emptyAdd')?.addEventListener('click', openBotModal); bindBotRows(); }
function bindBotRows() { document.querySelectorAll('[data-open-bot]').forEach(el => el.onclick = () => { state.selectedBot = Number(el.dataset.openBot); setView('commands'); }); }
function renderCommands() {
  if (!state.bots.length) { $('#content').innerHTML = `<div class="page-heading"><div><div class="eyebrow"><i></i> سازنده پاسخ</div><h1>دستورها و منو</h1><p>پاسخ‌های خودکار و دکمه‌های ربات را تعریف کن.</p></div></div>${emptyBots()}`; $('#emptyAdd')?.addEventListener('click', openBotModal); return; }
  const bot = state.bots.find(b => b.id === state.selectedBot) || state.bots[0]; state.selectedBot = bot.id;
  $('#content').innerHTML = `<div class="page-heading"><div><div class="eyebrow"><i></i> سازنده پاسخ</div><h1>دستورها و منو</h1><p>پاسخ‌های خودکار و دکمه‌های ربات را تعریف کن.</p></div><select id="botSelect" class="select">${state.bots.map(b=>`<option value="${b.id}" ${b.id===bot.id?'selected':''}>${escapeHtml(b.name)}</option>`).join('')}</select></div><div class="command-layout"><section class="panel command-panel"><div class="panel-heading"><div><h2>پاسخ‌های خودکار</h2><p>برای هر عبارت یک پاسخ بساز.</p></div><button class="btn primary small" id="newCommand">＋ دستور جدید</button></div><div id="commandList" class="command-list"><div class="loading">در حال دریافت دستورها…</div></div></section><aside class="panel side-panel"><span class="side-icon">✦</span><h3>چطور کار می‌کند؟</h3><p>هر وقت کاربر عبارت ثبت‌شده را برای ربات بفرستد، پاسخ تعریف‌شده برای او ارسال می‌شود.</p><div class="rule-example"><small>نمونه دستور</small><code>سلام</code><span>پاسخ →</span><code>سلام! خوش اومدی 👋</code></div><div class="notice">دستورها تطبیق دقیق دارند. برای مثال، «سلام» با «سلام ربات» یکی نیست.</div></aside></div>`;
  $('#botSelect').onchange = e => { state.selectedBot = Number(e.target.value); loadCommands(); };
  $('#newCommand').onclick = openCommandModal; loadCommands();
}
async function loadCommands() { try { const [commands, stats] = await Promise.all([api(`/api/bots/${state.selectedBot}/commands`), api(`/api/bots/${state.selectedBot}/stats`)]); state.commands = commands.commands; state.stats = stats;
  $('#commandList').innerHTML = state.commands.length ? state.commands.map(c=>`<article class="command-row"><span class="command-symbol">⌘</span><div class="command-copy"><b>${escapeHtml(c.trigger)}</b><p>${escapeHtml(c.reply)}</p>${c.buttons.length?`<small>دکمه‌ها: ${c.buttons.map(escapeHtml).join('، ')}</small>`:''}</div><button class="delete-command" data-delete-command="${c.id}" title="حذف دستور">×</button></article>`).join('') : `<div class="empty-inline"><span>⌘</span><b>هنوز دستوری نساختی</b><small>با افزودن دستور، اولین پاسخ خودکارت را بساز.</small></div>`;
  document.querySelectorAll('[data-delete-command]').forEach(btn=>btn.onclick=async()=>{ if(!confirm('این دستور حذف شود؟'))return; try{await api(`/api/bots/${state.selectedBot}/commands/${btn.dataset.deleteCommand}`,{method:'DELETE'});toast('دستور حذف شد.');loadCommands();}catch(e){toast(e.message);} });
  } catch(e) { toast(e.message); } }
function renderStore() { $('#content').innerHTML = `<div class="page-heading"><div><div class="eyebrow"><i></i> توسعه‌پذیر</div><h1>فروشگاه قابلیت‌ها</h1><p>قابلیت‌های بیشتری برای ربات‌هایت فعال کن.</p></div></div><section class="store-banner"><span class="store-spark">✦</span><div><span class="coming-label">در حال توسعه</span><h2>فروشگاه قابلیت‌ها به‌زودی</h2><p>نسخه آغازین روی اتصال ربات، پاسخ خودکار و منوهای ساده تمرکز دارد. قابلیت‌های قابل‌نصب در نسخه بعدی اضافه می‌شوند.</p></div></section><div class="feature-grid"><article class="feature-card"><span>⌘</span><b>پاسخ خودکار</b><small>همین حالا در دسترس</small></article><article class="feature-card"><span>▤</span><b>دکمه‌های منو</b><small>همراه با پاسخ‌ها</small></article><article class="feature-card muted-feature"><span>◷</span><b>زمان‌بندی پیام</b><small>به‌زودی</small></article><article class="feature-card muted-feature"><span>⌁</span><b>گزارش پیشرفته</b><small>به‌زودی</small></article></div>`; }
function setView(view) { state.view = view; render(); $('#sidebar').classList.remove('open'); }

document.querySelectorAll('.nav-item').forEach(el => el.onclick = () => setView(el.dataset.view));
$('#mobileMenu').onclick = () => $('#sidebar').classList.toggle('open');
$('#topAddBot').onclick = openBotModal;
$('#accountBtn').onclick = async () => { if (!confirm('از حساب کاربری خارج می‌شوی. ادامه می‌دهی؟')) return; await api('/api/auth/logout',{method:'POST'}); state.user=null; renderAuth(); };

function showModal(html) { $('#modalBody').innerHTML = html; $('#modalBackdrop').hidden = false; }
function closeModal() { $('#modalBackdrop').hidden = true; }
$('#modalClose').onclick = closeModal; $('#modalBackdrop').onclick = e => { if(e.target === $('#modalBackdrop')) closeModal(); };
function openBotModal() { showModal(`<div class="modal-icon">◈</div><div class="eyebrow"><i></i> اتصال روبیکا</div><h2>رباتت را به استودیو وصل کن</h2><p class="muted">توکن از طریق اتصال امن به سرور ارسال و به‌صورت رمزنگاری‌شده ذخیره می‌شود؛ در پنل یا مرورگر نمایش داده نخواهد شد.</p><form id="botForm"><label>نام نمایشی <span class="optional">اختیاری</span><input name="name" maxlength="80" placeholder="مثلاً پشتیبانی فروشگاه"></label><label>توکن اختصاصی ربات<input name="token" type="password" autocomplete="off" required placeholder="توکن را از BotFather روبیکا کپی کن"></label><div class="form-hint">توکن فقط روی سرور برای اتصال به API رسمی روبیکا استفاده می‌شود.</div><button class="btn primary full" type="submit">تأیید توکن و اتصال <span>←</span></button></form>`);
  $('#botForm').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.currentTarget),btn=$('button[type=submit]',e.currentTarget);btn.disabled=true;btn.innerHTML='در حال بررسی اتصال…';try{await api('/api/bots',{method:'POST',body:JSON.stringify({name:f.get('name'),token:f.get('token')})});closeModal();await refreshBots();setView('bots');toast('ربات با موفقیت متصل شد.');}catch(err){toast(err.message);btn.disabled=false;btn.innerHTML='تأیید توکن و اتصال <span>←</span>';}};
}
function openCommandModal() { showModal(`<div class="modal-icon">⌘</div><div class="eyebrow"><i></i> دستور جدید</div><h2>پاسخ خودکار بساز</h2><p class="muted">وقتی کاربر عبارت را بفرستد، پاسخ تو برایش ارسال می‌شود.</p><form id="commandForm"><label>عبارت یا دستور<input name="trigger" required maxlength="100" placeholder="مثلاً: سلام یا /start"></label><label>متن پاسخ<textarea name="reply" required maxlength="4000" rows="4" placeholder="متن پاسخ ربات…"></textarea></label><label>دکمه‌های منو <span class="optional">اختیاری، با ویرگول جدا کن</span><input name="buttons" placeholder="راهنما، تماس با ما"></label><div class="form-hint">دکمه‌ها به‌عنوان صفحه‌کلید ربات در پیام پاسخ نمایش داده می‌شوند.</div><button class="btn primary full" type="submit">ذخیره دستور <span>←</span></button></form>`);
  $('#commandForm').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.currentTarget),btn=$('button[type=submit]',e.currentTarget);btn.disabled=true;try{await api(`/api/bots/${state.selectedBot}/commands`,{method:'POST',body:JSON.stringify({trigger:f.get('trigger'),reply:f.get('reply'),buttons:String(f.get('buttons')).split(',').map(s=>s.trim()).filter(Boolean)})});closeModal();toast('دستور ذخیره شد.');loadCommands();await refreshBots();}catch(err){toast(err.message);btn.disabled=false;}};
}
boot();
