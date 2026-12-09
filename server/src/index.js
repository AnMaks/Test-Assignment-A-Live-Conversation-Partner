import './env.js'; // первым: .env должен быть прочитан до остальных модулей
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DATA_DIR } from './store/store.js';
import { getCharacter, TEMPERAMENTS, localTime, characterNow } from './core/persona.js';
import { moodSummary } from './core/mood.js';
import { closeness } from './core/closeness.js';
import { PARAMS, TOPICS, TOPIC_LIMITS, FEEDBACK_RULES } from './core/adaptation.js';
import { openSession, skipTime, sendMessage, retryMessage, rateMessage, styleFeedback, serialized, requireCharacter } from './core/conversation.js';
import { createCharacter, updateCharacter, deleteCharacter, generatePersona, characterSummary } from './core/characters.js';
import { providerStatus, publicSettings, updateSettings, testProvider, listModels, runtime } from './llm/client.js';
import { getNews, feedsFor } from './news/news.js';
import * as accounts from './auth/accounts.js';
import { guestStore, takeGuest, guestHasMessages } from './auth/guests.js';
import { loginLimiter, registerLimiter, setupCodeLimiter, aiLimiter, hit } from './auth/limits.js';
import { saveUpload, cleanupUploads, UPLOAD_LIMITS } from './uploads.js';
import { telegramStatus, startBot, setBotToken } from './telegram/bot.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const app = express();
const UPLOADS = process.env.UPLOADS_DIR || path.join(DATA_DIR, 'uploads');

// За обратным прокси (nginx, Render, Fly…) укажите TRUST_PROXY=1, чтобы лимиты видели настоящий IP
if (process.env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);
app.disable('x-powered-by');

// Заголовки безопасности: CSP (скрипты и запросы — только со своего сайта), nosniff, Referrer-Policy, HSTS
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'"],
      'style-src': ["'self'", "'unsafe-inline'"], // React задаёт часть стилей атрибутом style
      'img-src': ["'self'", 'data:', 'blob:'],
      'connect-src': ["'self'"],
      'font-src': ["'self'", 'data:'],
      'object-src': ["'none'"],
      'frame-ancestors': ["'none'"],
      'form-action': ["'self'"],
      'upgrade-insecure-requests': null, // локально сайт работает по http
    },
  },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  crossOriginEmbedderPolicy: false,
}));

// Клиент и API живут на одном адресе (в разработке Vite проксирует /api), поэтому CORS по умолчанию
// выключен. Если клиент на другом домене — перечислите его в CORS_ORIGIN через запятую.
const ORIGINS = String(process.env.CORS_ORIGIN || '').split(',').map((x) => x.trim().replace(/\/+$/, '')).filter(Boolean);
if (ORIGINS.length) app.use('/api', cors({ origin: ORIGINS, credentials: true }));
// Изменяющие запросы с чужих сайтов отклоняем (дополнительно к SameSite=Lax у cookie)
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (!origin) return next();
  let host;
  try { host = new URL(origin).host; } catch { host = null; }
  // За прокси (Vite в разработке, nginx в продакшне) настоящий адрес сайта — в X-Forwarded-Host.
  // Подделать его с чужого сайта браузер не даст: такой заголовок требует CORS-разрешения, а его нет.
  const own = [req.headers.host, ...String(req.headers['x-forwarded-host'] || '').split(',').map((x) => x.trim())].filter(Boolean);
  if (host && (own.includes(host) || ORIGINS.includes(origin))) return next();
  res.status(403).json({ error: 'Запрос с чужого сайта отклонён' });
});
// gzip для HTML, JS, CSS и JSON (картинки и так сжаты — их compression пропускает сам)
app.use(compression());
app.use(express.json({ limit: '3mb' }));

const err = (status, message) => Object.assign(new Error(message), { status });

app.get('/api/health', (req, res) => res.json({ ok: true }));

function characterList(store) {
  const s = store.state;
  return Object.keys(s.characters).map((id) => characterSummary(s, id))
    .sort((a, b) => (b.lastMessage?.ts || b.createdAt || '').localeCompare(a.lastMessage?.ts || a.createdAt || ''));
}

/** Полное состояние одного персонажа для интерфейса. */
function characterState(store, id) {
  const ch = getCharacter(store.state, id);
  if (!ch) return null;
  const { persona: p, rec, arcs } = ch;
  return {
    id,
    builtin: ch.builtin,
    persona: p,
    arcsSource: ch.builtin ? 'authored' : rec.arcsSource,
    localTime: localTime(p, characterNow(rec)),
    messages: rec.messages,
    mood: { ...moodSummary(rec.mood, p.gender), log: rec.mood.log.slice(-60), baseline: p.baselineMood },
    memory: rec.memory,
    closeness: closeness(rec),
    stories: {
      day: rec.stories.day,
      arcs: arcs.map((a) => ({ id: a.id, title: a.title, topic: a.topic, friend: a.friend, total: a.steps.length, done: rec.stories.progress[a.id] ?? 0 })),
    },
    adaptation: { ...rec.adaptation, log: rec.adaptation.log.slice(-80) },
  };
}

const meta = () => ({
  params: PARAMS, topics: TOPICS, topicLimits: TOPIC_LIMITS,
  feedback: Object.fromEntries(Object.entries(FEEDBACK_RULES).map(([k, v]) => [k, v.label])),
  temperaments: Object.fromEntries(Object.entries(TEMPERAMENTS).map(([k, v]) => [k, v.label])),
});

const system = () => ({ providers: providerStatus(), simulateFailure: runtime.simulateFailure });

// ---------- Аккаунты и сессии ----------
const COOKIE = 'sid';
const GUEST = 'gid';
const getCookie = (req, name) => (req.headers.cookie || '').split(/;\s*/).map((c) => c.split('=')).find(([k]) => k === name)?.[1] || null;
const addCookie = (res, c) => res.setHeader('Set-Cookie', [...[].concat(res.getHeader('Set-Cookie') || []), c]);
const secureFlag = (req) => (req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '');
function setSession(req, res, token) {
  addCookie(res, `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${accounts.SESSION_DAYS * 86400}${secureFlag(req)}`);
  addCookie(res, `${GUEST}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`); // гость больше не нужен
}
const clearSession = (res) => addCookie(res, `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
const me = (u) => ({ user: accounts.publicUser(u), telegram: telegramStatus({ admin: accounts.isAdmin(u) }), ...(u ? { needsAdmin: accounts.canClaimAdmin(u) } : {}) });

app.post('/api/auth/register', registerLimiter, (req, res) => {
  try {
    const u = accounts.register(req.body || {});
    // Переписка, начатая гостем, переезжает в новый аккаунт
    const guest = takeGuest(getCookie(req, GUEST));
    const moved = guestHasMessages(guest) ? accounts.adoptGuestState(u.id, guest) : 0;
    setSession(req, res, accounts.createSession(u.id));
    res.json({ ...me(u), movedChats: moved });
  } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});
app.post('/api/auth/login', loginLimiter, (req, res) => {
  try {
    const u = accounts.login(req.body || {});
    takeGuest(getCookie(req, GUEST)); // в существующий аккаунт гостевой черновик не вливаем
    setSession(req, res, accounts.createSession(u.id));
    res.json(me(u));
  } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});
// Публично — только то, что нужно форме входа. Есть ли на сайте администратор, посторонним не сообщаем.
app.get('/api/auth/status', (req, res) => res.json({ telegram: telegramStatus() }));
app.post('/api/auth/logout', (req, res) => { accounts.destroySession(getCookie(req, COOKIE)); clearSession(res); res.json({ ok: true }); });

// Фото и проверка здоровья доступны всем. Остальное — своему аккаунту, а без аккаунта —
// гостю: у него та же функциональность, но состояние только в памяти и не сохраняется.
const PUBLIC = [/^\/api\/health$/, /^\/api\/avatars\//, /^\/api\/uploads\/[^/]+$/];
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' && PUBLIC.some((r) => r.test(req.originalUrl.split('?')[0]))) return next();
  const u = accounts.userBySession(getCookie(req, COOKIE));
  if (u) {
    req.user = u;
    req.store = accounts.storeFor(u.id);
    return next();
  }
  const g = guestStore(getCookie(req, GUEST));
  if (g.id !== getCookie(req, GUEST)) addCookie(res, `${GUEST}=${g.id}; HttpOnly; SameSite=Lax; Path=/${secureFlag(req)}`); // без Max-Age: до закрытия браузера
  req.guest = true;
  req.guestId = g.id;
  req.guestLost = g.lost; // cookie была, но гость уже забыт (прошло больше 6 часов)
  req.store = g.store;
  next();
});
const adminOnly = (req, res, next) => (accounts.isAdmin(req.user) ? next() : res.status(req.user ? 403 : 401).json({ error: req.user ? 'Это может менять только администратор сайта' : 'Нужно войти в аккаунт', auth: !req.user }));
const accountOnly = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Это доступно только с аккаунтом: войдите или зарегистрируйтесь', auth: true }));
app.use(['/api/auth/me', '/api/auth/password', '/api/auth/claim-admin', '/api/telegram'], accountOnly);
app.post('/api/uploads', accountOnly);

app.get('/api/auth/me', (req, res) => res.json(me(req.user)));
// Стать администратором по одноразовому коду из консоли сервера (пока администратора нет)
app.post('/api/auth/claim-admin', setupCodeLimiter, (req, res) => {
  try { res.json(me(accounts.claimAdmin(req.user.id, req.body?.code))); } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});
app.put('/api/auth/me', (req, res) => {
  try { res.json(me(accounts.updateProfile(req.user.id, req.body || {}))); } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});
app.post('/api/auth/password', (req, res) => {
  try {
    accounts.changePassword(req.user.id, req.body || {});
    setSession(req, res, accounts.createSession(req.user.id));
    res.json({ ok: true });
  } catch (e) { res.status(e.status === 401 ? 400 : e.status || 400).json({ error: e.status === 401 ? 'Текущий пароль неверный' : e.message }); }
});

// ---------- Telegram ----------
app.get('/api/telegram', (req, res) => res.json(me(accounts.getUser(req.user.id))));
app.post('/api/telegram/link', (req, res) => {
  const t = telegramStatus();
  if (!t.running) return res.status(409).json({ error: t.configured ? 'Бот сейчас не работает: ' + (t.error || 'перезапустите сервер') : 'Бот не настроен: администратор должен указать токен бота', telegram: t });
  const { code, expiresAt } = accounts.createLinkCode(req.user.id);
  res.json({ code, expiresAt, url: `https://t.me/${t.username}?start=${code}`, username: t.username });
});
app.delete('/api/telegram/link', (req, res) => { accounts.unlinkTelegram(req.user.id); res.json(me(accounts.getUser(req.user.id))); });
app.put('/api/telegram/token', adminOnly, async (req, res) => {
  try { await setBotToken(req.body?.token); res.json(me(req.user)); } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});
app.post('/api/telegram/restart', adminOnly, async (req, res) => { await startBot(); res.json(me(req.user)); });

/** Обёртка: ответ всегда содержит актуальное состояние персонажа и список чатов (и при ошибке тоже). */
const wrap = (fn) => async (req, res) => {
  const id = () => req.params.id || req.body?.characterId;
  const store = req.store;
  try {
    const out = (await fn(req, res)) || {};
    const cid = out.id || id();
    res.json({ ...out, character: cid ? characterState(store, cid) : undefined, characters: characterList(store), system: system() });
  } catch (e) {
    if (e.status !== 404 && e.status !== 400) console.error('[api]', e.status ? e.message : e.stack || e.message);
    res.status(e.status || 500).json({
      // Ошибки без статуса — внутренние (TypeError и т. п.): их текст наружу не отдаём
      error: e.status ? e.message : 'Внутренняя ошибка сервера', attempts: e.attempts, messageId: e.messageId,
      character: id() ? characterState(store, id()) : undefined, characters: characterList(store), system: system(),
    });
  }
};

// ---------- Персонажи и чат ----------
// id персонажа — только латиница, цифры, «-» и «_» (встроенные: vera; свои: c…). Остальное — сразу 404
const ID_RE = /^[a-z0-9_-]{1,40}$/i;
app.param('id', (req, res, next, id) => (ID_RE.test(id) ? next() : res.status(404).json({ error: 'Персонаж не найден' })));
app.get('/api/bootstrap', wrap(async (req) => ({ id: Object.hasOwn(req.store.state.characters, req.store.state.activeId) ? req.store.state.activeId : 'vera', meta: meta(), ...me(req.user), guestLost: Boolean(req.guestLost) })));
app.get('/api/characters/:id/state', wrap(async (req) => { requireCharacter(req.store, req.params.id); return {}; }));

app.post('/api/characters/:id/open', aiLimiter(), wrap(async (req) => {
  requireCharacter(req.store, req.params.id);
  req.store.update((s) => { s.activeId = req.params.id; });
  return openSession(req.store, req.params.id);
}));
app.post('/api/characters/:id/time-skip', aiLimiter(), wrap(async (req) => skipTime(req.store, req.params.id)));

app.post('/api/characters/:id/chat', aiLimiter(), wrap(async (req) => {
  const text = String(req.body?.text || '').trim();
  if (!text) throw err(400, 'Пустое сообщение');
  if (text.length > 2000) throw err(400, 'Сообщение слишком длинное (макс. 2000 символов)');
  return sendMessage(req.store, req.params.id, { text, newsId: req.body?.newsId || null });
}));
app.post('/api/characters/:id/chat/retry', aiLimiter(), wrap(async (req) => retryMessage(req.store, req.params.id, req.body?.messageId)));
app.post('/api/characters/:id/feedback', wrap(async (req) => rateMessage(req.store, req.params.id, { messageId: req.body?.messageId, rating: Math.sign(Number(req.body?.rating) || 0) })));
app.post('/api/characters/:id/style', wrap(async (req) => styleFeedback(req.store, req.params.id, req.body?.kind)));

app.post('/api/characters/:id/reset', wrap(async (req) => serialized(async () => {
  const part = req.body?.part || 'all';
  req.store.resetCharacter(req.params.id, part);
  return { reset: part };
})));

app.get('/api/characters/:id/news', async (req, res) => {
  const ch = getCharacter(req.store.state, req.params.id);
  if (!ch) return res.status(404).json({ error: 'Персонаж не найден' });
  const city = ch.persona.city;
  const n = await getNews({ city, force: req.query.force === '1' });
  res.json({ city, items: n.items, fetchedAt: n.fetchedAt, offline: n.offline, stale: n.stale || false, errors: n.errors, feeds: feedsFor(city).map((f) => f.name) });
});

// Создание своего персонажа (сюжеты придумывает AI, без него — шаблон)
app.post('/api/characters', aiLimiter({ heavy: true }), wrap(async (req) => serialized(() => createCharacter(req.store, req.body || {}))));
app.put('/api/characters/:id', (req, res, next) => aiLimiter({ heavy: Boolean(req.body?.regenerateArcs) })(req, res, next), wrap(async (req) => serialized(() => updateCharacter(req.store, req.params.id, req.body || {}, { regenerateArcs: Boolean(req.body?.regenerateArcs) }))));
app.delete('/api/characters/:id', async (req, res) => {
  try {
    await serialized(async () => deleteCharacter(req.store, req.params.id));
    res.json({ deleted: req.params.id, characters: characterList(req.store), id: req.store.state.activeId });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
// Черновик персонажа по описанию (нужна настоящая модель)
app.post('/api/characters/generate', aiLimiter({ heavy: true }), async (req, res) => {
  try { res.json(await generatePersona(req.body?.description)); } catch (e) {
    res.status(e.status || 502).json({ error: e.message, attempts: e.attempts });
  }
});

// ---------- Фото ----------
app.use('/api/avatars', express.static(path.join(DATA_DIR, 'avatars'), { maxAge: '1d', index: false }));
app.use('/api/uploads', express.static(UPLOADS, { maxAge: '30d', immutable: true, index: false })); // имена файлов случайные — содержимое не меняется
app.get('/api/avatars/gallery', (req, res) => {
  const dir = path.join(DATA_DIR, 'avatars', 'gallery');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f) && !/-\d+\.webp$/i.test(f)).sort() : [];
  res.json({ items: files.map((f) => '/api/avatars/gallery/' + f) });
});
app.post('/api/uploads', (req, res) => {
  const s = hit('upload:' + req.user.id, UPLOAD_LIMITS.perHour(), 3600_000);
  if (s) return res.status(429).set('Retry-After', String(s)).json({ error: 'Слишком много загрузок фото. Попробуйте через час.', rateLimited: true });
  try { res.json({ url: saveUpload(UPLOADS, req.body?.dataUrl) }); } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});

// ---------- Настройки AI (ключи хранятся на сервере, клиенту — только маска) ----------
app.get('/api/settings', adminOnly, (req, res) => res.json(publicSettings()));
app.put('/api/settings', adminOnly, (req, res) => {
  try { updateSettings(req.body || {}); res.json(publicSettings()); } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});
app.post('/api/settings/test', adminOnly, async (req, res) => {
  try { res.json({ ok: true, ...(await testProvider(req.body?.provider, req.body?.draft || {})) }); } catch (e) {
    res.status(200).json({ ok: false, error: e.message });
  }
});
app.post('/api/settings/models', adminOnly, async (req, res) => {
  try { res.json({ ok: true, models: await listModels(req.body?.provider, req.body?.draft || {}) }); } catch (e) {
    res.status(200).json({ ok: false, error: e.message });
  }
});

// Диагностика: имитация сбоя AI-сервиса, чтобы проверить сохранность переписки и UI ошибок
app.post('/api/debug/simulate-failure', adminOnly, (req, res) => { runtime.simulateFailure = Boolean(req.body?.on); res.json({ system: system() }); });
// Полный сброс приложения: свои персонажи удаляются, Вера — с чистого листа
app.post('/api/reset-all', async (req, res) => { await serialized(async () => req.store.resetAll()); res.json({ id: 'vera', characters: characterList(req.store) }); });

app.use('/api', (req, res) => res.status(404).json({ error: 'Нет такого метода API' }));

// Продакшн-сборка клиента (npm run build) раздаётся тем же сервером
// ---------- Для поисковиков и превью ссылок ----------
// Адрес сайта: PUBLIC_URL из .env (https://example.ru) или тот, по которому пришёл запрос
const siteUrl = (req) => String(process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
app.get('/robots.txt', (req, res) => res.type('text/plain').send(
  `User-agent: *
Allow: /
Disallow: /api/
Allow: /api/avatars/

Sitemap: ${siteUrl(req)}/sitemap.xml
`));
app.get('/sitemap.xml', (req, res) => res.type('application/xml').send(
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${siteUrl(req)}/</loc><changefreq>weekly</changefreq></url>
</urlset>
`));

const dist = path.resolve(__dirname, '../../client/dist');
// Превью ссылок требует полных адресов: og:image делаем абсолютным, canonical и og:url добавляем (Vite их не пропустил бы)
let indexHtml = null, indexMtime = 0;
const sendIndex = (req, res) => {
  // После новой сборки имена файлов в assets меняются — перечитываем, если файл обновился
  const file = path.join(dist, 'index.html');
  const { mtimeMs } = fs.statSync(file);
  if (mtimeMs !== indexMtime) { indexHtml = fs.readFileSync(file, 'utf8'); indexMtime = mtimeMs; }
  const base = siteUrl(req);
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(indexHtml
    .replace(/(property="og:image" content=")\//, `$1${base}/`)
    .replace('</head>', `  <link rel="canonical" href="${base}/" />
    <meta property="og:url" content="${base}/" />
  </head>`));
};
if (fs.existsSync(dist)) {
  // Файлы с хэшем в имени (assets/*) не меняются никогда — кэш на год; index.html — всегда свежий
  app.use('/assets', express.static(path.join(dist, 'assets'), { maxAge: '1y', immutable: true, index: false, fallthrough: false }));
  app.use(express.static(dist, { index: false, maxAge: '1d', setHeaders: (res, file) => { if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); } }));
  // Адрес с расширением (robots.txt, картинка, скрипт), которого нет, — честный 404, а не главная страница
  app.get(/^(?!\/api)[^?]*\.[a-z0-9]{1,8}$/i, (req, res) => res.status(404).type('text/plain').send('Not found'));
  app.get(/^(?!\/api).*/, sendIndex);
}

// В самом конце: любая непойманная ошибка (в том числе от раздачи файлов) — короткий JSON без стектрейса и путей на диске (подробности — только в лог сервера)
// eslint-disable-next-line no-unused-vars
app.use((e, req, res, next) => {
  const status = e.status || e.statusCode || 500;
  if (status >= 500) console.error('[server]', req.method, req.originalUrl, e.stack || e.message);
  const message = e.type === 'entity.parse.failed' ? 'Некорректный JSON в запросе'
    : e.type === 'entity.too.large' ? 'Слишком большой запрос'
    : status === 404 ? 'Не найдено'
    : status >= 500 ? 'Внутренняя ошибка сервера' : e.expose ? e.message : 'Некорректный запрос';
  if (res.headersSent) return next(e);
  res.status(status).json({ error: message });
});

const PORT = Number(process.env.SERVER_PORT) || 3001;
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(PORT, () => {
    console.log(`Сервер «Живо»: http://localhost:${PORT}`);
    const code = accounts.adminSetupCode();
    if (code) console.log(`\n  Администратора пока нет. Код настройки: ${code}\n  Введите его при регистрации (или в «Аккаунте»), чтобы управлять AI-ключами и ботом.\n  В форме регистрации поле для кода видно на localhost или по адресу /?setup\n`);
    console.log('Провайдеры LLM:', providerStatus().map((p) => `${p.id}${p.configured ? '' : ' (нет ключа)'}`).join(' → '));
    getNews().then((n) => console.log(`Новости: ${n.items.length} шт.${n.offline ? ' (офлайн-примеры)' : ''}`));
    // Фото, которые загрузили, но так и не сохранили ни в одного персонажа, — удаляем раз в 6 часов
    const sweepUploads = () => {
      const n = cleanupUploads(UPLOADS, [accounts.USERS_DIR(), DATA_DIR]);
      if (n) console.log(`Удалено неиспользуемых фото: ${n}`);
    };
    sweepUploads();
    setInterval(sweepUploads, 6 * 3600_000).unref();
    startBot().then((t) => console.log(t.running ? `Telegram-бот: @${t.username}` : t.configured ? `Telegram-бот не запущен: ${t.error}` : 'Telegram-бот: токен не задан'));
  });
}
