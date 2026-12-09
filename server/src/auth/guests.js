// Гостевой режим: можно сразу начать переписку без аккаунта.
// Состояние гостя хранится в SQLite (таблица guests) не дольше 6 часов с последней активности,
// поэтому перезапуск сервера его не стирает. Cookie гостя сессионная (до закрытия браузера).
// Если гостя уже нет (прошло 6 часов), сервер честно говорит об этом интерфейсу (lost: true).
// При регистрации переписка гостя переносится в новый аккаунт и удаляется из гостевой таблицы.
import crypto from 'node:crypto';
import { Store } from '../store/store.js';
import { createInitialState, migrateState } from '../core/initialState.js';
import { getDb } from '../store/db.js';

export const GUEST_IDLE_MS = 6 * 3600 * 1000; // гость без активности дольше 6 часов забывается
const CACHE = 300; // сколько активных гостей держим разобранными в памяти
const ID_RE = /^g[a-f0-9]{24}$/;

/** То же хранилище, что у аккаунта, но пишет в строку таблицы guests, а не в файл. */
export class GuestStore extends Store {
  constructor(id, state = null) {
    super('(guest)');
    this.id = id;
    if (state) this.state = migrateState(state);
  }
  load() { return createInitialState(); }
  save() {
    getDb().prepare('INSERT INTO guests (id, state, seen_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state, seen_at = excluded.seen_at')
      .run(this.id, JSON.stringify(this.state), Date.now());
  }
}
/** Хранилище совсем без записи (для тестов ядра). */
export class MemoryStore extends Store {
  constructor() { super('(memory)'); }
  load() { return createInitialState(); }
  save() {}
}

const cache = new Map(); // id → { store, seenAt }; порядок Map = давность активности
let lastSweep = 0;

function sweep() {
  if (Date.now() - lastSweep < 60_000) return;
  lastSweep = Date.now();
  const limit = Date.now() - GUEST_IDLE_MS;
  getDb().prepare('DELETE FROM guests WHERE seen_at < ?').run(limit);
  for (const [id, g] of cache) if (g.seenAt < limit) cache.delete(id);
}

function fromDb(id) {
  const r = getDb().prepare('SELECT state, seen_at FROM guests WHERE id = ?').get(id);
  if (!r || r.seen_at < Date.now() - GUEST_IDLE_MS) return null;
  let state = null;
  try { state = r.state ? JSON.parse(r.state) : null; } catch { /* повреждено — начнём заново */ }
  return new GuestStore(id, state);
}

/**
 * Хранилище гостя по id из cookie; если такого нет — создаётся новый гость.
 * @returns {{ id: string, store: GuestStore, lost: boolean }} lost — cookie была, но гость уже забыт
 */
export function guestStore(id) {
  sweep();
  const valid = id && ID_RE.test(id);
  let g = valid ? cache.get(id) : null;
  if (!g && valid) {
    const store = fromDb(id);
    if (store) g = { store };
  }
  let lost = false;
  if (!g) {
    lost = Boolean(valid);
    id = 'g' + crypto.randomBytes(12).toString('hex');
    g = { store: new GuestStore(id) };
  }
  cache.delete(id);
  cache.set(id, g);
  while (cache.size > CACHE) cache.delete(cache.keys().next().value);
  g.seenAt = Date.now();
  // Время активности обновляем без перезаписи всей переписки (не чаще раза в минуту)
  if (!g.touched || Date.now() - g.touched > 60_000) {
    g.touched = Date.now();
    getDb().prepare('UPDATE guests SET seen_at = ? WHERE id = ?').run(Date.now(), id);
  }
  return { id, store: g.store, lost };
}

/** Забрать переписку гостя (при регистрации) и забыть гостя. */
export function takeGuest(id) {
  if (!id || !ID_RE.test(id)) return null;
  const g = cache.get(id) || (fromDb(id) && { store: fromDb(id) });
  cache.delete(id);
  getDb().prepare('DELETE FROM guests WHERE id = ?').run(id);
  return g?.store.state || null;
}

/** Писал ли гость хоть что-то (иначе переносить нечего). */
export function guestHasMessages(state) {
  if (!state) return false;
  const chars = Object.values(state.characters);
  return chars.length > 1 || chars.some((c) => c.messages.some((m) => m.role === 'user'));
}

export const _guestCount = () => getDb().prepare('SELECT COUNT(*) AS n FROM guests').get().n;
