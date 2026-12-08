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
// Простая «банка» cookie: текущая сессия, от имени которой идут запросы
let cookie = '';
const call = async (method, p, body, { jar = true } = {}) => {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(jar && cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (jar && set) cookie = set.split(';')[0];
  return { status: r.status, ...(await r.json()) };
};
const post = (p, b) => call('POST', p, b || {});

test('аккаунты: без входа нельзя, первый аккаунт — администратор, пароль проверяется', async () => {
  assert.equal((await call('GET', '/bootstrap')).status, 401);
  assert.equal((await call('GET', '/health')).status, 200);
  assert.equal((await post('/auth/register', { login: 'ab', password: '123456' })).status, 400, 'слишком короткий логин');
  const reg = await post('/auth/register', { login: 'Andrey', password: 'secret1', name: 'Андрей' });
  assert.equal(reg.status, 200);
  assert.equal(reg.user.login, 'andrey');
  assert.equal(reg.user.admin, true);
  assert.ok(!JSON.stringify(reg).includes('secret1'));
  const stored = fs.readFileSync(process.env.ACCOUNTS_FILE, 'utf8');
  assert.ok(!stored.includes('secret1'), 'пароль хранится только хэшем');
  assert.equal((await post('/auth/register', { login: 'andrey', password: 'другой1' })).status, 409);
  assert.equal((await post('/auth/login', { login: 'andrey', password: 'wrong!!' }, { jar: false })).status, 401);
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
  assert.ok(skip.opener.meta.tellEventId, 'после «прошёл день» Вера рассказывает новое событие');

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
  assert.match(open.opener.text, /Игорь/);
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
  const gal = await call('GET', '/avatars/gallery');
  assert.ok(gal.items.length > 5);
});

test('у каждого аккаунта свои персонажи и переписка; AI-ключи меняет только администратор', async () => {
  const admin = cookie;
  const reg = await post('/auth/register', { login: 'olga', password: 'secret2' });
  assert.equal(reg.user.admin, false);
  const boot = await call('GET', '/bootstrap');
  assert.deepEqual(boot.characters.map((c) => c.id), ['vera'], 'у нового аккаунта только Вера');
  const vera = await call('GET', '/characters/vera/state');
  assert.equal(vera.character.messages.length, 0, 'переписка Андрея не видна Ольге');
  assert.equal((await call('PUT', '/settings', { order: ['mock'] })).status, 403);
  assert.equal((await post('/debug/simulate-failure', { on: true })).status, 403);
  assert.equal((await post('/telegram/link')).status, 409, 'без токена бота привязка недоступна');
  await post('/auth/logout');
  assert.equal((await call('GET', '/bootstrap')).status, 401, 'после выхода сессия недействительна');
  cookie = admin;
  assert.ok((await call('GET', '/characters/vera/state')).character.messages.length > 0);
});
