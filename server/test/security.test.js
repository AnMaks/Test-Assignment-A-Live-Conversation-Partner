// Проверки из аудита 9 декабря 2026: захват администратора, утечка старой переписки,
// id из прототипа объекта, ошибки без стектрейсов, загрузки, robots/sitemap.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vera-sec-'));
process.env.STATE_FILE = path.join(tmp, 'state.json');
process.env.SETTINGS_FILE = path.join(tmp, 'settings.json');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.DB_FILE = path.join(tmp, 'app.db');
process.env.USERS_DIR = path.join(tmp, 'users');
process.env.ADMIN_SETUP_CODE = 'sec-setup-code';
process.env.ADMIN_LOGIN = 'owner,partner';
process.env.RATE_REGISTER_PER_IP = '50';
process.env.RATE_UPLOADS_PER_HOUR = '3';
process.env.TELEGRAM_BOT_TOKEN = '';
process.env.LLM_PROVIDER = 'mock';
process.env.LLM_FALLBACKS = '';
process.env.NEWS_LIVE = '0';
for (const k of ['GROQ_API_KEY', 'OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'CUSTOM_API_KEY']) delete process.env[k];
// «Старая переписка владельца», сделанная до появления аккаунтов
fs.writeFileSync(process.env.STATE_FILE, JSON.stringify({ messages: [{ id: 'old1', role: 'user', text: 'личная-переписка-владельца', ts: '2026-01-01T10:00:00.000Z', status: 'ok' }] }));

const { app } = await import('../src/index.js');
let server, root;
before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); root = `http://localhost:${server.address().port}`; });
after(() => server.close());

const agent = () => {
  const jar = new Map();
  return async (method, p, body, { raw } = {}) => {
    const r = await fetch(root + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}) },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
    });
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar.set(k, v); }
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* не JSON */ }
    return { status: r.status, type: r.headers.get('content-type') || '', text, ...(json || {}) };
  };
};
const userDirs = () => (fs.existsSync(process.env.USERS_DIR) ? fs.readdirSync(process.env.USERS_DIR) : []);
const leaked = () => userDirs().some((d) => {
  const f = path.join(process.env.USERS_DIR, d, 'state.json');
  return fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes('личная-переписка-владельца');
});

test('S-1/S-2: логин из ADMIN_LOGIN нельзя занять, старая переписка достаётся только администратору', async () => {
  const stranger = agent();
  const taken = await stranger('POST', '/api/auth/register', { login: 'owner', password: 'stranger-pass1' });
  assert.equal(taken.status, 403, 'без кода настройки логин администратора не регистрируется');

  const first = await stranger('POST', '/api/auth/register', { login: 'firstcomer', password: 'stranger-pass1' });
  assert.equal(first.status, 200);
  assert.equal(first.user.admin, false, 'первый пришедший — не администратор');
  assert.equal(leaked(), false, 'первый пришедший не получил чужую переписку');
  const claim = await stranger('POST', '/api/auth/claim-admin', { code: 'sec-setup-code' });
  assert.equal(claim.status, 403, 'код не делает администратором логин не из ADMIN_LOGIN');

  const owner = agent();
  const reg = await owner('POST', '/api/auth/register', { login: 'owner', password: 'owner-pass-123', setupCode: 'sec-setup-code' });
  assert.equal(reg.status, 200);
  assert.equal(reg.user.admin, true);
  assert.equal(leaked(), true, 'переписка до аккаунтов перенесена администратору');
  assert.ok(!fs.existsSync(process.env.STATE_FILE), 'исходный файл больше не раздаётся');
  // Второй логин из ADMIN_LOGIN: сначала обычная регистрация закрыта, с кодом — администратор, но без чужой переписки
  const partner = agent();
  assert.equal((await partner('POST', '/api/auth/register', { login: 'partner', password: 'partner-pass-1' })).status, 403);
  const reg2 = await partner('POST', '/api/auth/register', { login: 'partner', password: 'partner-pass-1', setupCode: 'sec-setup-code' });
  assert.equal(reg2.user?.admin, true, 'второй администратор из списка тоже может зарегистрироваться');
  const mine = await partner('GET', '/api/characters/vera/state');
  assert.ok(!mine.text.includes('личная-переписка-владельца'));
  const status = await stranger('GET', '/api/auth/status');
  assert.equal(status.needsAdmin, undefined);
  assert.equal(status.hasUsers, undefined);
});

test('S-3: id из прототипа объекта — 404, а не 500', async () => {
  const guest = agent();
  for (const id of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    for (const [m, p] of [['GET', `/api/characters/${id}/state`], ['POST', `/api/characters/${id}/open`], ['POST', `/api/characters/${id}/chat`]]) {
      const r = await guest(m, p, m === 'GET' ? null : { text: 'привет' });
      assert.equal(r.status, 404, `${m} ${p}`);
      assert.match(r.type, /json/);
    }
  }
  assert.equal((await guest('GET', '/api/characters/bad%20id!/state')).status, 404);
});

test('S-4: ошибки — короткий JSON без стектрейса и путей', async () => {
  const guest = agent();
  const r = await guest('POST', '/api/characters/vera/chat', null, { raw: '{bad json' });
  assert.equal(r.status, 400);
  assert.match(r.type, /json/);
  assert.equal(r.error, 'Некорректный JSON в запросе');
  assert.ok(!/node_modules|at .*\.js|[A-Z]:\\\\/.test(r.text), 'нет стека и путей на диске');
});

test('S-5: загрузки — только настоящие картинки и не чаще лимита', async () => {
  const u = agent();
  await u('POST', '/api/auth/register', { login: 'uploader', password: 'uploader-pass1' });
  const png = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a0000', 'hex').toString('base64');
  const fake = 'data:image/png;base64,' + Buffer.from('<html><script>alert(1)</script>').toString('base64');
  assert.equal((await u('POST', '/api/uploads', { dataUrl: fake })).status, 400);
  for (let i = 0; i < 2; i++) assert.equal((await u('POST', '/api/uploads', { dataUrl: png })).status, 200);
  assert.equal((await u('POST', '/api/uploads', { dataUrl: png })).status, 429, 'после лимита в час — 429');
  assert.equal((await agent()('POST', '/api/uploads', { dataUrl: png })).status, 401, 'гостю загрузки недоступны');
});

test('cleanupUploads: удаляются только старые файлы, на которые никто не ссылается', async () => {
  const { cleanupUploads } = await import('../src/uploads.js');
  const dir = fs.mkdtempSync(path.join(tmp, 'up-'));
  const refs = fs.mkdtempSync(path.join(tmp, 'refs-'));
  const old = Date.now() / 1000 - 3 * 86400;
  for (const f of ['aaaaaaaaaaaaaaaa.png', 'bbbbbbbbbbbbbbbb.png', 'cccccccccccccccc.png']) fs.writeFileSync(path.join(dir, f), 'x');
  fs.utimesSync(path.join(dir, 'aaaaaaaaaaaaaaaa.png'), old, old);
  fs.utimesSync(path.join(dir, 'bbbbbbbbbbbbbbbb.png'), old, old);
  fs.writeFileSync(path.join(refs, 'state.json'), JSON.stringify({ photo: '/api/uploads/bbbbbbbbbbbbbbbb.png' }));
  assert.equal(cleanupUploads(dir, [refs]), 1);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['bbbbbbbbbbbbbbbb.png', 'cccccccccccccccc.png']);
});

test('старая переписка переносится и тому, кто ввёл код уже в «Аккаунте»', async () => {
  const accounts = await import('../src/auth/accounts.js');
  const { closeDb } = await import('../src/store/db.js');
  const saved = { ...process.env };
  closeDb(); accounts._resetAccounts();
  Object.assign(process.env, { DB_FILE: path.join(tmp, 'b.db'), USERS_DIR: path.join(tmp, 'users-b'), STATE_FILE: path.join(tmp, 'b-state.json'), ADMIN_LOGIN: '' });
  try {
    fs.writeFileSync(process.env.STATE_FILE, JSON.stringify({ messages: [{ id: 'o', role: 'user', text: 'старый чат', ts: '2026-01-01T10:00:00.000Z', status: 'ok' }] }));
    const u = accounts.register({ login: 'later', password: 'later-pass-12' });
    accounts.storeFor(u.id).update((s) => { s.activeId = 'vera'; }); // чат уже открывали — файл состояния есть
    assert.equal(accounts.claimAdmin(u.id, 'sec-setup-code').storedAdmin, true);
    assert.equal(accounts.storeFor(u.id).state.characters.vera.messages[0].text, 'старый чат');
    assert.ok(fs.existsSync(process.env.STATE_FILE + '.imported'));
  } finally { accounts._resetAccounts(); Object.assign(process.env, saved); }
});

test('robots.txt и sitemap.xml — настоящие файлы, а не главная страница', async () => {
  const g = agent();
  const robots = await g('GET', '/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(robots.type, /text\/plain/);
  assert.match(robots.text, /Disallow: \/api\//);
  assert.match(robots.text, /Sitemap: http:\/\/localhost:\d+\/sitemap\.xml/);
  const map = await g('GET', '/sitemap.xml');
  assert.match(map.type, /xml/);
  assert.match(map.text, /<urlset/);
});
