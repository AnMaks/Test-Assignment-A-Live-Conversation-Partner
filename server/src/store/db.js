// База SQLite (встроенный node:sqlite, без внешних зависимостей) для аккаунтов, сессий,
// кодов привязки Telegram и гостей. Каждый вход или сообщение гостя меняет одну строку,
// а не перезаписывает файл целиком; WAL-режим делает запись быстрой и устойчивой к сбоям.
// Переписка аккаунтов остаётся в data/users/<id>/state.json: у каждого аккаунта свой файл.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from './store.js';

export const DB_FILE = () => process.env.DB_FILE || path.join(DATA_DIR, 'app.db');

let db = null;

export function getDb() {
  if (db) return db;
  const file = DB_FILE();
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec(`
    -- Один процесс сервера — монопольный доступ: SQLite не создаёт файл app.db-shm
    -- (его частые изменения к тому же сбивали node --watch в режиме разработки)
    PRAGMA locking_mode = EXCLUSIVE;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 3000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      login TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      salt TEXT NOT NULL,
      hash TEXT NOT NULL,
      admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      telegram TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_uid ON sessions(uid);
    CREATE TABLE IF NOT EXISTS link_codes (
      code TEXT PRIMARY KEY,
      uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS guests (
      id TEXT PRIMARY KEY,
      state TEXT,
      seen_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS guests_seen ON guests(seen_at);
  `);
  return db;
}

/** Закрыть базу (тесты, смена файла). */
export function closeDb() {
  try { db?.close(); } catch { /* уже закрыта */ }
  db = null;
}

/** Выполнить несколько запросов одной транзакцией. */
export function tx(fn) {
  const d = getDb();
  d.exec('BEGIN IMMEDIATE');
  try {
    const out = fn(d);
    d.exec('COMMIT');
    return out;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}
