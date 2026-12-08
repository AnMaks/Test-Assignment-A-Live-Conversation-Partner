// Гостевой режим: можно сразу начать переписку без аккаунта, но она ничего не пишет на диск.
// Состояние гостя живёт только в памяти сервера, cookie гостя — сессионная (до закрытия браузера).
// При регистрации переписка гостя переносится в новый аккаунт.
import crypto from 'node:crypto';
import { Store } from '../store/store.js';
import { createInitialState } from '../core/initialState.js';

const IDLE_MS = 6 * 3600 * 1000; // гость без активности дольше 6 часов забывается
const MAX_GUESTS = 500;

/** То же хранилище, что у аккаунта, но без записи на диск. */
export class MemoryStore extends Store {
  constructor() { super('(memory)'); }
  load() { return createInitialState(); }
  save() {}
}

const guests = new Map(); // id → { store, seenAt }

function sweep() {
  const limit = Date.now() - IDLE_MS;
  for (const [id, g] of guests) if (g.seenAt < limit) guests.delete(id);
  // Если гостей слишком много, забываем самых давних
  while (guests.size > MAX_GUESTS) guests.delete(guests.keys().next().value);
}

/** Хранилище гостя по id из cookie; если такого нет — создаётся новый гость. */
export function guestStore(id) {
  let g = id && /^g[a-f0-9]{24}$/.test(id) ? guests.get(id) : null;
  if (!g) {
    sweep();
    id = 'g' + crypto.randomBytes(12).toString('hex');
    g = { store: new MemoryStore() };
    guests.set(id, g);
  } else {
    guests.delete(id); // переставляем в конец: порядок Map = давность активности
    guests.set(id, g);
  }
  g.seenAt = Date.now();
  return { id, store: g.store };
}

/** Забрать переписку гостя (при регистрации) и забыть гостя. */
export function takeGuest(id) {
  const g = guests.get(id);
  guests.delete(id);
  return g?.store.state || null;
}

/** Писал ли гость хоть что-то (иначе переносить нечего). */
export function guestHasMessages(state) {
  if (!state) return false;
  const chars = Object.values(state.characters);
  return chars.length > 1 || chars.some((c) => c.messages.some((m) => m.role === 'user'));
}

export const _guestCount = () => guests.size;
