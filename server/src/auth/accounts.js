// Аккаунты пользователей: регистрация, вход, сессии и привязка Telegram.
// Пароли хранятся только как scrypt-хэш с солью; токены сессий — только как SHA-256.
// Аккаунты, сессии и коды привязки лежат в SQLite (data/app.db, в .gitignore): вход меняет
// одну строку, а не переписывает весь файл. У каждого аккаунта свои персонажи и переписка
// (data/users/<id>/state.json).
//
// Администратор (меняет AI-ключи и токен Telegram-бота) назначается не «первым пришедшим»:
// пока администратора нет, сервер печатает в консоль одноразовый код настройки (или берёт
// ADMIN_SETUP_CODE из .env). Кто ввёл код при регистрации или в «Аккаунте», тот и администратор,
// после этого код больше не действует.
// ADMIN_LOGIN=login1,login2 — дополнительно сужает круг: администратором может стать только такой
// логин, и зарегистрировать его без кода нельзя (иначе его «займёт» первый встречный).
// Старая переписка (data/state.json) переносится только администратору и только один раз.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR, Store } from '../store/store.js';
import { migrateState } from '../core/initialState.js';
import { getDb, closeDb, tx } from '../store/db.js';

const LEGACY_FILE = () => process.env.ACCOUNTS_FILE || path.join(DATA_DIR, 'accounts.json');
export const USERS_DIR = () => process.env.USERS_DIR || path.join(DATA_DIR, 'users');
const LEGACY_STATE = () => process.env.STATE_FILE || path.join(DATA_DIR, 'state.json');

export const SESSION_DAYS = 30;
export const MIN_PASSWORD = 8;
const LINK_TTL_MS = 15 * 60 * 1000;

const err = (status, message) => Object.assign(new Error(message), { status });
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();

// ---------- База ----------
let ready = false;
function db() {
  const d = getDb();
  if (!ready) { ready = true; migrateLegacy(d); }
  return d;
}

/** Однократный перенос из старого data/accounts.json (если он есть, а база пустая). */
function migrateLegacy(d) {
  const file = LEGACY_FILE();
  if (!fs.existsSync(file) || d.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) return;
  let old;
  try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return; }
  tx((t) => {
    const ins = t.prepare('INSERT INTO users (id, login, name, salt, hash, admin, created_at, telegram) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const u of Object.values(old.users || {})) ins.run(u.id, u.login, u.name || u.login, u.salt, u.hash, u.admin ? 1 : 0, u.createdAt || now(), u.telegram ? JSON.stringify(u.telegram) : null);
    const ss = t.prepare('INSERT OR IGNORE INTO sessions (token_hash, uid, created_at) VALUES (?, ?, ?)');
    for (const [k, x] of Object.entries(old.sessions || {})) if (old.users?.[x.uid]) ss.run(k, x.uid, Date.parse(x.createdAt) || Date.now());
  });
  fs.renameSync(file, file + '.migrated');
  console.log(`[accounts] перенесено в SQLite: ${Object.keys(old.users || {}).length} аккаунт(ов); старый файл → ${path.basename(file)}.migrated`);
}

const row = (r) => r && {
  id: r.id, login: r.login, name: r.name, salt: r.salt, hash: r.hash,
  storedAdmin: Boolean(r.admin), createdAt: r.created_at, telegram: r.telegram ? JSON.parse(r.telegram) : null,
};
const byId = (id) => row(db().prepare('SELECT * FROM users WHERE id = ?').get(id));
const byLogin = (l) => row(db().prepare('SELECT * FROM users WHERE login = ?').get(l));

/** Сбросить кэш (для тестов). */
export function _resetAccounts() { closeDb(); ready = false; stores.clear(); setupCode = null; }

// ---------- Администратор ----------
const adminLogins = () => String(process.env.ADMIN_LOGIN || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
/** Администратор — только тот, кто подтвердил это кодом настройки; ADMIN_LOGIN лишь сужает круг логинов. */
export function isAdmin(u) {
  if (!u?.storedAdmin) return false;
  const list = adminLogins();
  return !list.length || list.includes(u.login);
}
/** Все ли места администраторов заняты: без ADMIN_LOGIN — одно, с ним — по одному на каждый логин из списка. */
const hasAdmin = () => {
  const list = adminLogins();
  const admins = db().prepare('SELECT login FROM users WHERE admin = 1').all().map((x) => x.login);
  return list.length ? list.every((l) => admins.includes(l)) : admins.length > 0;
};
/** Логин из ADMIN_LOGIN зарегистрировать без кода нельзя — иначе его «займёт» первый встречный. */
const reserved = (l) => adminLogins().includes(l);

let setupCode = null;
/** Код настройки, пока администратора нет (иначе null). Печатается в консоль сервера при запуске. */
export function adminSetupCode() {
  if (hasAdmin()) return null;
  setupCode ||= String(process.env.ADMIN_SETUP_CODE || '').trim() || crypto.randomBytes(4).toString('hex').match(/.{4}/g).join('-');
  return setupCode;
}
/** Предлагать ли этому аккаунту ввести код настройки. */
export const canClaimAdmin = (u) => !hasAdmin() && !isAdmin(u) && (!adminLogins().length || reserved(u.login));
/** Код одноразовый. Если в ADMIN_LOGIN остались незанятые логины, для следующего печатается новый. */
function afterAdminAdded(uid) {
  setupCode = null;
  importLegacyState(uid);
  const next = adminSetupCode();
  if (next && !process.env.NODE_TEST_CONTEXT) console.log(`\n  Код настройки для следующего администратора из ADMIN_LOGIN: ${next}\n`);
}

function checkSetupCode(code) {
  const want = adminSetupCode();
  const got = String(code || '').trim().toLowerCase();
  if (!want || !got) return false;
  const a = Buffer.from(sha(got)), b = Buffer.from(sha(want.toLowerCase()));
  return crypto.timingSafeEqual(a, b);
}

/** Стать администратором по коду настройки (если администратора ещё нет). */
export function claimAdmin(uid, code) {
  const u = byId(uid);
  if (adminLogins().length && !reserved(u?.login)) throw err(403, 'Администратором может стать только логин из ADMIN_LOGIN');
  if (hasAdmin()) throw err(409, 'Администратор уже назначен');
  if (!checkSetupCode(code)) throw err(403, 'Неверный код настройки. Он напечатан в консоли сервера при запуске');
  db().prepare('UPDATE users SET admin = 1 WHERE id = ?').run(uid);
  afterAdminAdded(uid);
  return byId(uid);
}

/**
 * Переписка, сделанная до появления аккаунтов (data/state.json), — личная переписка владельца.
 * Достаётся только администратору (подтверждённому кодом) и только один раз: файл переименовывается.
 */
function importLegacyState(uid) {
  const src = LEGACY_STATE();
  // Только самому первому администратору: второму из ADMIN_LOGIN чужая переписка ни к чему
  if (!fs.existsSync(src) || db().prepare('SELECT COUNT(*) AS n FROM users WHERE admin = 1').get().n > 1) return;
  try {
    // Чаты, которые администратор уже начал в своём аккаунте, не затираем
    adoptGuestState(uid, migrateState(JSON.parse(fs.readFileSync(src, 'utf8'))));
    fs.renameSync(src, src + '.imported');
  } catch (e) { console.error('[accounts] старая переписка не перенесена:', e.message); }
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, login: u.login, name: u.name, admin: isAdmin(u), createdAt: u.createdAt,
    telegram: u.telegram ? { username: u.telegram.username || null, firstName: u.telegram.firstName || null, linkedAt: u.telegram.linkedAt } : null,
  };
}

const LOGIN_RE = /^[a-z0-9_.-]{3,32}$/;
function checkPassword(p, label = 'Пароль') {
  const s = String(p || '');
  if (s.length < MIN_PASSWORD) throw err(400, `${label} — не короче ${MIN_PASSWORD} символов`);
  if (s.length > 200) throw err(400, `${label} слишком длинный`);
  if (/^(.)\1*$/.test(s) || /^(12345678|password|qwertyui|йцукенгш)/i.test(s)) throw err(400, `${label} слишком простой`);
}

export function register({ login, password, name, setupCode: code } = {}) {
  const l = String(login || '').trim().toLowerCase();
  if (!LOGIN_RE.test(l)) throw err(400, 'Логин: 3–32 символа, латиница, цифры, точка, дефис или подчёркивание');
  checkPassword(password);
  if (byLogin(l)) throw err(409, 'Такой логин уже занят');
  if (reserved(l) && !code) throw err(403, 'Этот логин зарезервирован для администратора: нужен код настройки из консоли сервера');
  if (code && !checkSetupCode(code)) throw err(403, 'Неверный код настройки. Оставьте поле пустым, если вы не администратор');
  if (code && adminLogins().length && !reserved(l)) throw err(403, 'Администратором может стать только логин из ADMIN_LOGIN');
  const id = 'u' + crypto.randomBytes(6).toString('hex');
  const admin = Boolean(code);
  const { salt, hash } = hashPassword(String(password));
  try {
    db().prepare('INSERT INTO users (id, login, name, salt, hash, admin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, l, String(name || '').trim().slice(0, 60) || l, salt, hash, admin ? 1 : 0, now());
  } catch (e) {
    if (/UNIQUE/i.test(e.message)) throw err(409, 'Такой логин уже занят');
    throw e;
  }
  if (admin) afterAdminAdded(id);
  return byId(id);
}

const DUMMY_SALT = 'x'.repeat(32);
export function login({ login, password } = {}) {
  const l = String(login || '').trim().toLowerCase();
  const u = byLogin(l);
  // Хэш считаем и для несуществующего логина, чтобы время ответа не выдавало, есть ли такой аккаунт
  const { hash } = hashPassword(String(password || '').slice(0, 200), u?.salt || DUMMY_SALT);
  if (!u || !crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(u.hash, 'hex'))) throw err(401, 'Неверный логин или пароль');
  return u;
}

export function createSession(uid) {
  const token = crypto.randomBytes(32).toString('hex');
  const d = db();
  d.prepare('INSERT INTO sessions (token_hash, uid, created_at) VALUES (?, ?, ?)').run(sha(token), uid, Date.now());
  // Старые сессии убираем, чтобы таблица не росла бесконечно
  d.prepare('DELETE FROM sessions WHERE created_at < ?').run(Date.now() - SESSION_DAYS * 864e5);
  return token;
}

export function userBySession(token) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const r = db().prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.uid WHERE s.token_hash = ? AND s.created_at >= ?')
    .get(sha(token), Date.now() - SESSION_DAYS * 864e5);
  return row(r) || null;
}

export function destroySession(token) {
  if (token) db().prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
}

export function updateProfile(uid, { name } = {}) {
  const u = byId(uid);
  if (!u) throw err(404, 'Аккаунт не найден');
  if (name !== undefined) db().prepare('UPDATE users SET name = ? WHERE id = ?').run(String(name).trim().slice(0, 60) || u.login, uid);
  return byId(uid);
}

export function changePassword(uid, { oldPassword, newPassword } = {}) {
  const u = byId(uid);
  login({ login: u.login, password: oldPassword });
  checkPassword(newPassword, 'Новый пароль');
  const { salt, hash } = hashPassword(String(newPassword));
  tx((t) => {
    t.prepare('UPDATE users SET salt = ?, hash = ? WHERE id = ?').run(salt, hash, uid);
    // Все прежние сессии становятся недействительными
    t.prepare('DELETE FROM sessions WHERE uid = ?').run(uid);
  });
}

export function getUser(uid) { return byId(uid) || null; }
export const hasUsers = () => db().prepare('SELECT 1 FROM users LIMIT 1').get() != null;

// ---------- Данные аккаунта ----------
const stores = new Map();
const stateFile = (uid) => path.join(USERS_DIR(), uid, 'state.json');
/** Хранилище персонажей и переписки конкретного аккаунта (одно на процесс, общее для сайта и бота). */
export function storeFor(uid) {
  if (!stores.has(uid)) stores.set(uid, new Store(stateFile(uid)));
  return stores.get(uid);
}

/**
 * Перенести переписку гостя (или старую, до аккаунтов) в аккаунт. Чат гостя берётся, если в аккаунте у этого персонажа
 * ещё нет своей переписки (например, у первого аккаунта уже есть перенесённая старая история).
 * @returns {number} сколько чатов перенесено
 */
export function adoptGuestState(uid, guest) {
  const store = storeFor(uid);
  let moved = 0;
  store.update((s) => {
    for (const [id, rec] of Object.entries(guest.characters)) {
      const mine = s.characters[id];
      const guestTalked = rec.messages.some((m) => m.role === 'user') || !rec.builtin;
      if (!guestTalked || (mine && mine.messages.some((m) => m.role === 'user'))) continue;
      s.characters[id] = rec;
      moved++;
    }
    if (Object.hasOwn(s.characters, guest.activeId)) s.activeId = guest.activeId;
  });
  return moved;
}

// ---------- Telegram ----------
/** Одноразовый код для привязки: пользователь отправляет боту /start <код>. */
export function createLinkCode(uid) {
  const d = db();
  d.prepare('DELETE FROM link_codes WHERE uid = ? OR expires < ?').run(uid, Date.now());
  const code = crypto.randomBytes(5).toString('hex');
  d.prepare('INSERT INTO link_codes (code, uid, expires) VALUES (?, ?, ?)').run(code, uid, Date.now() + LINK_TTL_MS);
  return { code, expiresAt: new Date(Date.now() + LINK_TTL_MS).toISOString() };
}

export function consumeLinkCode(code, tg) {
  const key = String(code || '').trim().toLowerCase();
  return tx((t) => {
    const x = t.prepare('SELECT * FROM link_codes WHERE code = ?').get(key);
    if (!x || x.expires < Date.now()) return null;
    t.prepare('DELETE FROM link_codes WHERE code = ?').run(key);
    // Один Telegram-чат — один аккаунт
    t.prepare("UPDATE users SET telegram = NULL WHERE json_extract(telegram, '$.chatId') = ?").run(tg.chatId);
    const info = { chatId: tg.chatId, username: tg.username || null, firstName: tg.firstName || null, linkedAt: now() };
    t.prepare('UPDATE users SET telegram = ? WHERE id = ?').run(JSON.stringify(info), x.uid);
    return row(t.prepare('SELECT * FROM users WHERE id = ?').get(x.uid));
  });
}

export function userByChatId(chatId) {
  return row(db().prepare("SELECT * FROM users WHERE json_extract(telegram, '$.chatId') = ?").get(chatId)) || null;
}

export function unlinkTelegram(uid) {
  db().prepare('UPDATE users SET telegram = NULL WHERE id = ?').run(uid);
}
