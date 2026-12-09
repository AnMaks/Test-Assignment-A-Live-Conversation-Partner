// Интеграционный тест API на офлайн-провайдере: переписка не теряется при сбое AI,
// свои персонажи создаются без ключей, ключи из настроек не уходят на клиент.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vera-api-'));
process.env.STATE_FILE = path.join(tmp, 'state.json');
process.env.SETTINGS_FILE = path.join(tmp, 'settings.json');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.ACCOUNTS_FILE = path.join(tmp, 'accounts.json');
process.env.DB_FILE = path.join(tmp, 'app.db');
process.env.ADMIN_SETUP_CODE = 'test-setup-code';
delete process.env.ADMIN_LOGIN;
process.env.RATE_REGISTER_PER_IP = '50';
process.env.USERS_DIR = path.join(tmp, 'users');
process.env.TELEGRAM_BOT_TOKEN = '';
process.env.LLM_PROVIDER = 'mock';
process.env.LLM_FALLBACKS = '';
process.env.NEWS_LIVE = '0';
for (const k of ['GROQ_API_KEY', 'OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'CUSTOM_API_KEY']) delete process.env[k];

const { app } = await import('../src/index.js');
let server, base;
before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://localhost:${server.address().port}/api`; });
after(() => server.close());
// Простая «банка» cookie (сессия sid и гостевой gid), от имени которой идут запросы
let jarMap = new Map();
const cookieHeader = () => [...jarMap].map(([k, v]) => `${k}=${v}`).join('; ');
const call = async (method, p, body, { jar = true } = {}) => {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(jar && jarMap.size ? { Cookie: cookieHeader() } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (jar) for (const c of r.headers.getSetCookie()) {
    const [k, v] = c.split(';')[0].split('=');
    if (/Max-Age=0/.test(c)) jarMap.delete(k); else jarMap.set(k, v);
  }
  return { status: r.status, ...(await r.json()) };
};
const saveJar = () => new Map(jarMap);
const post = (p, b) => call('POST', p, b || {});

test('аккаунты: без входа — гость, администратор только по коду настройки, пароль проверяется', async () => {
  const guest = await call('GET', '/bootstrap');
  assert.equal(guest.status, 200, 'главный экран доступен без аккаунта');
  assert.equal(guest.user, null);
  assert.ok(jarMap.has('gid'), 'гостю выдаётся сессионная cookie');
  assert.equal((await call('GET', '/auth/me')).status, 401);
  assert.equal((await call('GET', '/health')).status, 200);
  assert.equal((await post('/auth/register', { login: 'ab', password: '123456' })).status, 400, 'слишком короткий логин');
  assert.equal((await post('/auth/register', { login: 'shorty', password: 'abc1234' }, { jar: false })).status, 400, 'пароль короче 8 символов');
  assert.equal((await post('/auth/register', { login: 'simple', password: '12345678' }, { jar: false })).status, 400, 'слишком простой пароль');
  assert.equal((await post('/auth/register', { login: 'wrongcode', password: 'secret-pass1', setupCode: 'nope' }, { jar: false })).status, 403, 'неверный код настройки');
  assert.equal((await call('GET', '/auth/status')).needsAdmin, undefined, 'посторонним не сообщаем, что администратора ещё нет');
  const reg = await post('/auth/register', { login: 'Andrey', password: 'secret-pass1', name: 'Андрей', setupCode: 'test-setup-code' });
  assert.equal(reg.status, 200);
  assert.equal(reg.user.login, 'andrey');
  assert.equal(reg.user.admin, true, 'с кодом настройки — администратор');
  assert.equal((await call('GET', '/auth/me')).needsAdmin, false, 'после назначения код больше не нужен');
  assert.ok(!JSON.stringify(reg).includes('secret-pass1'));
  assert.ok(!jarMap.has('gid'), 'после регистрации гостевая cookie удаляется');
  const stored = fs.readFileSync(process.env.DB_FILE).toString('latin1');
  assert.ok(!stored.includes('secret-pass1'), 'пароль хранится только хэшем');
  assert.equal((await post('/auth/register', { login: 'andrey', password: 'другой-пароль1' })).status, 409);
  assert.equal((await post('/auth/login', { login: 'andrey', password: 'wrong-pass!!' }, { jar: false })).status, 401);
  const me = await call('GET', '/auth/me');
  assert.equal(me.user.name, 'Андрей');
});

test('сценарий Веры: знакомство → память → прошёл день → сбой → повтор → адаптация', async () => {
  const boot = await call('GET', '/bootstrap');
  assert.equal(boot.id, 'vera');
  assert.ok(boot.characters.some((c) => c.id === 'vera' && c.photo));

  const open = await post('/characters/vera/open');
  assert.ok(open.opener?.text, 'Вера пишет первой');

  const r1 = await post('/characters/vera/chat', { text: 'Привет! Меня зовут Андрей, у меня есть собака Рекс.' });
  assert.equal(r1.status, 200);
  assert.ok(r1.character.memory.user.some((f) => f.text === 'Зовут Андрей'));

  const skip = await post('/characters/vera/time-skip');
  assert.equal(skip.events.length, 1);
  assert.ok(skip.openers.some((m) => m.meta.tellEventId), 'после «прошёл день» Вера рассказывает новое событие');

  await post('/debug/simulate-failure', { on: true });
  const fail = await post('/characters/vera/chat', { text: 'Ты тут?' });
  assert.equal(fail.status, 502);
  const saved = fail.character.messages.find((m) => m.id === fail.messageId);
  assert.equal(saved.text, 'Ты тут?');
  assert.equal(saved.status, 'failed');

  await post('/debug/simulate-failure', { on: false });
  const retry = await post('/characters/vera/chat/retry', { messageId: fail.messageId });
  assert.equal(retry.status, 200);
  assert.equal(retry.character.messages.filter((m) => m.text === 'Ты тут?').length, 1, 'повтор не дублирует сообщение');

  const style = await post('/characters/vera/style', { kind: 'shorter' });
  assert.equal(style.character.adaptation.params.verbosity, 0.35);
  const reset = await post('/characters/vera/reset', { part: 'adaptation' });
  assert.equal(reset.character.adaptation.params.verbosity, 0.5);
  assert.ok(reset.character.messages.length > 0, 'сброс адаптации не удаляет переписку');
});

test('свой персонаж: создаётся без ключей (шаблонные сюжеты), живёт отдельно от Веры, удаляется', async () => {
  const gen = await post('/characters/generate', { description: 'весёлый повар из Казани' });
  assert.equal(gen.status, 502, 'генерация по описанию требует настоящей модели');

  const c = await post('/characters', { name: 'Игорь Петров', gender: 'm', city: 'Казань', occupation: 'Повар', friends: [{ name: 'Саша', relation: 'брат' }], photo: '/api/avatars/gallery/g01.jpg' });
  assert.equal(c.status, 200);
  assert.equal(c.arcsSource, 'template');
  const id = c.id;
  assert.ok(c.character.stories.arcs.length >= 3);

  const open = await post(`/characters/${id}/open`);
  assert.match(open.openers.map((m) => m.text).join(' '), /Игорь/);
  await post(`/characters/${id}/chat`, { text: 'Меня зовут Оля' });
  const vera = await call('GET', '/characters/vera/state');
  assert.ok(!vera.character.memory.user.some((f) => f.text === 'Зовут Оля'), 'память у каждого персонажа своя');

  const ed = await call('PUT', '/characters/vera', { name: 'X' });
  assert.equal(ed.status, 403, 'встроенного персонажа менять нельзя');
  const upd = await call('PUT', `/characters/${id}`, { ...c.character.persona, bio: 'Готовлю лучший эчпочмак' });
  assert.equal(upd.character.persona.bio, 'Готовлю лучший эчпочмак');
  assert.equal(upd.arcsRegenerated, false);

  const news = await call('GET', `/characters/${id}/news`);
  assert.equal(news.city, 'Казань');

  const del = await call('DELETE', `/characters/${id}`);
  assert.ok(!del.characters.some((x) => x.id === id));
  assert.equal((await call('DELETE', '/characters/vera')).status, 403);
});

test('настройки AI: ключ сохраняется на сервере и отдаётся только маской', async () => {
  const dummy = 'test-dummy-key-1234567890';
  const s = await call('PUT', '/settings', { order: ['groq', 'mock'], providers: { groq: { apiKey: dummy, model: 'some/model' } } });
  const g = s.providers.find((p) => p.id === 'groq');
  assert.equal(g.keySource, 'ui');
  assert.equal(g.keyMasked, 'test…7890');
  assert.ok(!JSON.stringify(s).includes(dummy), 'полный ключ не уходит клиенту');
  assert.deepEqual(s.order, ['groq', 'mock']);
  assert.ok(fs.readFileSync(process.env.SETTINGS_FILE, 'utf8').includes(dummy));

  const bad = await call('PUT', '/settings', { providers: { custom: { baseUrl: 'ftp://x' } } });
  assert.equal(bad.status, 400);

  const cleared = await call('PUT', '/settings', { order: ['mock'], providers: { groq: { apiKey: '' } } });
  assert.equal(cleared.providers.find((p) => p.id === 'groq').keySource, null);
});

test('загрузка фото: только картинки до 2 МБ', async () => {
  const png = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  const ok = await post('/uploads', { dataUrl: png });
  assert.match(ok.url, /^\/api\/uploads\/[a-f0-9]+\.png$/);
  assert.equal((await post('/uploads', { dataUrl: 'data:text/html;base64,PGI+' })).status, 400);
  const fake = 'data:image/png;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');
  assert.equal((await post('/uploads', { dataUrl: fake })).status, 400, 'HTML под видом PNG не принимается');
  const gal = await call('GET', '/avatars/gallery');
  assert.ok(gal.items.length > 5);
});

test('у каждого аккаунта свои персонажи и переписка; AI-ключи меняет только администратор', async () => {
  const admin = saveJar();
  jarMap = new Map();
  const reg = await post('/auth/register', { login: 'olga', password: 'secret-pass2' });
  assert.equal(reg.user.admin, false);
  const boot = await call('GET', '/bootstrap');
  assert.deepEqual(boot.characters.map((c) => c.id), ['vera'], 'у нового аккаунта только Вера');
  const vera = await call('GET', '/characters/vera/state');
  assert.equal(vera.character.messages.length, 0, 'переписка Андрея не видна Ольге');
  assert.equal((await call('PUT', '/settings', { order: ['mock'] })).status, 403);
  assert.equal((await post('/debug/simulate-failure', { on: true })).status, 403);
  assert.equal((await post('/telegram/link')).status, 409, 'без токена бота привязка недоступна');
  await post('/auth/logout');
  const after = await call('GET', '/bootstrap');
  assert.equal(after.user, null, 'после выхода — снова гость');
  assert.ok(!after.characters.some((c) => c.id !== 'vera'));
  jarMap = admin;
  assert.ok((await call('GET', '/characters/vera/state')).character.messages.length > 0);
});

test('гость: переписка работает, но не пишется на диск; при регистрации переезжает в аккаунт', async () => {
  const admin = saveJar();
  jarMap = new Map();
  const usersBefore = fs.readdirSync(process.env.USERS_DIR).length;
  const open = await post('/characters/vera/open');
  assert.ok(open.opener?.text, 'гостю Вера тоже пишет первой');
  const r = await post('/characters/vera/chat', { text: 'Меня зовут Гость, у меня кот Барсик' });
  assert.equal(r.status, 200);
  assert.ok(r.character.memory.user.some((f) => f.text === 'Зовут Гость'));
  assert.equal(fs.readdirSync(process.env.USERS_DIR).length, usersBefore, 'гость ничего не сохраняет на диск');
  assert.equal((await post('/uploads', { dataUrl: 'data:image/png;base64,AAAA' })).status, 401, 'загрузка фото — только с аккаунтом');
  assert.equal((await post('/telegram/link')).status, 401, 'Telegram — только с аккаунтом');

  const other = new Map(); // другой гость не видит чужую переписку
  const mine = jarMap; jarMap = other;
  assert.equal((await call('GET', '/characters/vera/state')).character.messages.length, 0);
  jarMap = mine;

  const reg = await post('/auth/register', { login: 'guest.convert', password: 'secret-pass3' });
  assert.equal(reg.movedChats, 1);
  const vera = await call('GET', '/characters/vera/state');
  assert.ok(vera.character.memory.user.some((f) => f.text === 'Зовут Гость'), 'переписка гостя сохранилась в аккаунте');
  assert.ok(fs.existsSync(path.join(process.env.USERS_DIR, reg.user.id, 'state.json')));
  jarMap = admin;
});

test('лимиты: подбор пароля и бесконечные запросы гостей к AI останавливаются', async () => {
  const { _resetLimits } = await import('../src/auth/limits.js');
  _resetLimits();
  let last;
  for (let i = 0; i < 9; i++) last = await post('/auth/login', { login: 'andrey', password: 'wrong-' + i }, { jar: false });
  assert.equal(last.status, 429, 'после 8 неудачных попыток вход для логина временно закрыт');
  assert.ok(last.retryAfter > 0);
  _resetLimits();
  const admin = saveJar();
  let blocked = null;
  for (let i = 0; i < 90 && !blocked; i++) {
    jarMap = new Map(); // каждый раз новый гость — лимит на IP всё равно срабатывает
    const r = await post('/characters/vera/chat', { text: 'привет ' + i });
    if (r.status === 429) blocked = i;
  }
  assert.ok(blocked !== null && blocked <= 80, 'новая cookie не обходит лимит гостей');
  _resetLimits();
  jarMap = admin;
  assert.equal((await post('/characters/vera/chat', { text: 'Я снова тут' })).status, 200, 'у аккаунта свой, больший лимит');
});

test('заголовки безопасности и запросы с чужих сайтов', async () => {
  const r = await fetch(base + '/health');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(r.headers.get('content-security-policy')?.includes("default-src 'self'"));
  assert.equal(r.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(r.headers.get('access-control-allow-origin'), null, 'CORS для чужих доменов закрыт');
  const evil = await fetch(base + '/auth/logout', { method: 'POST', headers: { Origin: 'https://evil.example' } });
  assert.equal(evil.status, 403);
});

test('запросы со своей страницы через прокси (Vite, nginx) проходят', async () => {
  const own = await fetch(base + '/auth/logout', { method: 'POST', headers: { Origin: 'http://localhost:5173', 'X-Forwarded-Host': 'localhost:5173' } });
  assert.equal(own.status, 200);
  const same = await fetch(base + '/auth/logout', { method: 'POST', headers: { Origin: base.replace(/\/api$/, '') } });
  assert.equal(same.status, 200);
});
