// Аккаунты пользователей: регистрация, вход, сессии и привязка Telegram.
// Пароли хранятся только как scrypt-хэш с солью; токены сессий — только как SHA-256.
// Файл data/accounts.json в .gitignore. У каждого аккаунта свои персонажи и переписка
// (data/users/<id>/state.json). Первый зарегистрированный аккаунт — администратор:
// только он меняет AI-ключи и токен Telegram-бота.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR, Store } from '../store/store.js';

const FILE = () => process.env.ACCOUNTS_FILE || path.join(DATA_DIR, 'accounts.json');
export const USERS_DIR = () => process.env.USERS_DIR || path.join(DATA_DIR, 'users');
const LEGACY_STATE = () => process.env.STATE_FILE || path.join(DATA_DIR, 'state.json');

export const SESSION_DAYS = 30;
const LINK_TTL_MS = 15 * 60 * 1000;

const err = (status, message) => Object.assign(new Error(message), { status });
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();

let db = null;
function load() {
  if (db) return db;
  try { db = JSON.parse(fs.readFileSync(FILE(), 'utf8')); } catch { db = {}; }
  db.users ||= {};
  db.sessions ||= {};
  db.linkCodes ||= {};
  return db;
}
function save() {
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  const tmp = FILE() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, FILE());
}
/** Сбросить кэш (для тестов). */
export function _resetAccounts() { db = null; stores.clear(); }

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, login: u.login, name: u.name, admin: Boolean(u.admin), createdAt: u.createdAt,
    telegram: u.telegram ? { username: u.telegram.username || null, firstName: u.telegram.firstName || null, linkedAt: u.telegram.linkedAt } : null,
  };
}

const LOGIN_RE = /^[a-z0-9_.-]{3,32}$/;

export function register({ login, password, name } = {}) {
  const d = load();
  const l = String(login || '').trim().toLowerCase();
  if (!LOGIN_RE.test(l)) throw err(400, 'Логин: 3–32 символа, латиница, цифры, точка, дефис или подчёркивание');
  if (String(password || '').length < 6) throw err(400, 'Пароль — не короче 6 символов');
  if (String(password).length > 200) throw err(400, 'Пароль слишком длинный');
  if (Object.values(d.users).some((u) => u.login === l)) throw err(409, 'Такой логин уже занят');
  const id = 'u' + crypto.randomBytes(6).toString('hex');
  const first = Object.keys(d.users).length === 0;
  d.users[id] = {
    id, login: l, name: String(name || '').trim().slice(0, 60) || l,
    ...hashPassword(String(password)), admin: first, createdAt: now(), telegram: null,
  };
  // Переписка, сделанная до появления аккаунтов, достаётся первому аккаунту
  const file = stateFile(id);
  if (first && fs.existsSync(LEGACY_STATE()) && !fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(LEGACY_STATE(), file);
  }
  save();
  return d.users[id];
}

export function login({ login, password } = {}) {
  const d = load();
  const l = String(login || '').trim().toLowerCase();
  const u = Object.values(d.users).find((x) => x.login === l);
  // Хэш считаем и для несуществующего логина, чтобы время ответа не выдавало, есть ли такой аккаунт
  const { hash } = hashPassword(String(password || ''), u?.salt || 'x'.repeat(32));
  if (!u || !crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(u.hash, 'hex'))) throw err(401, 'Неверный логин или пароль');
  return u;
}

export function createSession(uid) {
  const d = load();
  const token = crypto.randomBytes(32).toString('hex');
  d.sessions[sha(token)] = { uid, createdAt: now() };
  // Старые сессии убираем, чтобы файл не рос бесконечно
  const limit = Date.now() - SESSION_DAYS * 864e5;
  for (const [k, s] of Object.entries(d.sessions)) if (Date.parse(s.createdAt) < limit || !d.users[s.uid]) delete d.sessions[k];
  save();
  return token;
}

export function userBySession(token) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const d = load();
  const s = d.sessions[sha(token)];
  if (!s || Date.parse(s.createdAt) < Date.now() - SESSION_DAYS * 864e5) return null;
  return d.users[s.uid] || null;
}

export function destroySession(token) {
  if (!token) return;
  const d = load();
  if (d.sessions[sha(token)]) { delete d.sessions[sha(token)]; save(); }
}

export function updateProfile(uid, { name } = {}) {
  const u = load().users[uid];
  if (!u) throw err(404, 'Аккаунт не найден');
  if (name !== undefined) u.name = String(name).trim().slice(0, 60) || u.login;
  save();
  return u;
}

export function changePassword(uid, { oldPassword, newPassword } = {}) {
  const u = load().users[uid];
  login({ login: u.login, password: oldPassword });
  if (String(newPassword || '').length < 6) throw err(400, 'Новый пароль — не короче 6 символов');
  Object.assign(u, hashPassword(String(newPassword)));
  // Все сессии, кроме новой, становятся недействительными
  for (const [k, s] of Object.entries(db.sessions)) if (s.uid === uid) delete db.sessions[k];
  save();
}

export function getUser(uid) { return load().users[uid] || null; }
export const hasUsers = () => Object.keys(load().users).length > 0;

// ---------- Данные аккаунта ----------
const stores = new Map();
const stateFile = (uid) => path.join(USERS_DIR(), uid, 'state.json');
/** Хранилище персонажей и переписки конкретного аккаунта (одно на процесс, общее для сайта и бота). */
export function storeFor(uid) {
  if (!stores.has(uid)) stores.set(uid, new Store(stateFile(uid)));
  return stores.get(uid);
}

/**
 * Перенести переписку гостя в аккаунт. Чат гостя берётся, если в аккаунте у этого персонажа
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
    if (guest.activeId in s.characters) s.activeId = guest.activeId;
  });
  return moved;
}

// ---------- Telegram ----------
/** Одноразовый код для привязки: пользователь отправляет боту /start <код>. */
export function createLinkCode(uid) {
  const d = load();
  for (const [c, x] of Object.entries(d.linkCodes)) if (x.uid === uid || x.expires < Date.now()) delete d.linkCodes[c];
  const code = crypto.randomBytes(5).toString('hex');
  d.linkCodes[code] = { uid, expires: Date.now() + LINK_TTL_MS };
  save();
  return { code, expiresAt: new Date(Date.now() + LINK_TTL_MS).toISOString() };
}

export function consumeLinkCode(code, tg) {
  const d = load();
  const key = String(code || '').trim().toLowerCase();
  const x = d.linkCodes[key];
  if (!x || x.expires < Date.now() || !d.users[x.uid]) return null;
  delete d.linkCodes[key];
  // Один Telegram-чат — один аккаунт
  for (const u of Object.values(d.users)) if (u.telegram?.chatId === tg.chatId) u.telegram = null;
  d.users[x.uid].telegram = { chatId: tg.chatId, username: tg.username || null, firstName: tg.firstName || null, linkedAt: now() };
  save();
  return d.users[x.uid];
}

export function userByChatId(chatId) {
  return Object.values(load().users).find((u) => u.telegram?.chatId === chatId) || null;
}

export function unlinkTelegram(uid) {
  const u = load().users[uid];
  if (u) { u.telegram = null; save(); }
}
