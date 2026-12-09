// Персонажи. Встроенная Вера загружается из файлов и не меняется.
// Свои персонажи пользователя хранятся в state.json вместе с их сюжетными арками.
// Устойчивые черты (persona) не меняются адаптацией: её может изменить только сам
// пользователь, явно отредактировав персонажа.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(__dirname, '../../data');
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));

export const BUILTIN = Object.freeze({
  vera: Object.freeze({
    id: 'vera',
    builtin: true,
    persona: Object.freeze(readJson('persona.json')),
    arcs: Object.freeze(readJson('stories.json').arcs),
  }),
});

/** Персонаж по id: { id, builtin, persona, arcs, rec } — rec это изменяемое состояние в store. */
export function getCharacter(state, id) {
  // Только собственные ключи: id вроде «constructor» или «__proto__» не должны находить свойства прототипа
  if (typeof id !== 'string' || !state.characters || !Object.hasOwn(state.characters, id)) return null;
  const rec = state.characters[id];
  if (!rec) return null;
  const b = BUILTIN[id];
  return { id, builtin: Boolean(b), persona: b ? b.persona : rec.persona, arcs: b ? b.arcs : rec.arcs, rec };
}

export function friendById(persona, id) {
  return persona.friends?.find((f) => f.id === id) || null;
}

/** Грамматический род: g(persona, 'рада', 'рад'). */
export const g = (persona, f, m) => (persona?.gender === 'm' ? m : f);

/** Текущее время в городе персонажа. */
export function localTime(persona, date = new Date()) {
  const tz = persona?.timezone || 'Europe/Moscow';
  const fmt = new Intl.DateTimeFormat('ru-RU', { timeZone: tz, weekday: 'long', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'long' });
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', hour12: false }).format(date));
  let partOfDay = 'день';
  if (hour >= 5 && hour < 11) partOfDay = 'утро';
  else if (hour >= 18 && hour < 23) partOfDay = 'вечер';
  else if (hour >= 23 || hour < 5) partOfDay = 'ночь';
  return { text: fmt.format(date), hour, partOfDay };
}

export function isValidTimezone(tz) {
  try { new Intl.DateTimeFormat('ru-RU', { timeZone: tz }); return true; } catch { return false; }
}

export const TEMPERAMENTS = {
  cheerful: { label: 'жизнерадостный', valence: 0.45, energy: 0.6 },
  calm: { label: 'спокойный', valence: 0.3, energy: 0.4 },
  energetic: { label: 'энергичный', valence: 0.35, energy: 0.75 },
  melancholic: { label: 'меланхоличный', valence: 0.05, energy: 0.35 },
};

const list = (v, max = 8, len = 120) => (Array.isArray(v) ? v : String(v || '').split(/\n|;|,(?![^(]*\))/))
  .map((x) => String(x).trim()).filter(Boolean).slice(0, max).map((x) => x.slice(0, len));
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);

/** Проверка и нормализация персонажа, созданного пользователем. */
export function normalizePersona(input = {}) {
  const name = str(input.name, 60);
  if (!name) throw Object.assign(new Error('Укажите имя персонажа'), { status: 400 });
  const shortName = str(input.shortName, 30) || name.split(/\s+/)[0];
  const age = Math.round(Number(input.age));
  const temperament = TEMPERAMENTS[input.temperament] ? input.temperament : 'calm';
  const friends = (Array.isArray(input.friends) ? input.friends : [])
    .map((f, i) => ({
      id: 'f' + (i + 1),
      name: str(f.name, 40),
      relation: str(f.relation, 80) || 'друг',
      about: str(f.about, 200),
      photo: typeof f.photo === 'string' && /^\/api\/(avatars|uploads)\//.test(f.photo) ? f.photo : null,
    }))
    .filter((f) => f.name)
    .slice(0, 5);
  const photo = typeof input.photo === 'string' && /^\/api\/(avatars|uploads)\//.test(input.photo) ? input.photo : null;
  return {
    name,
    shortName,
    gender: input.gender === 'm' ? 'm' : 'f',
    age: Number.isFinite(age) && age >= 14 && age <= 99 ? age : 30,
    city: str(input.city, 60) || 'Санкт-Петербург',
    country: str(input.country, 60) || 'Россия',
    timezone: isValidTimezone(input.timezone) ? input.timezone : 'Europe/Moscow',
    district: str(input.district, 120),
    occupation: str(input.occupation, 160) || 'работает в своё удовольствие',
    bio: str(input.bio, 200),
    photo,
    biography: list(input.biography, 6, 300),
    traits: list(input.traits, 8).length ? list(input.traits, 8) : ['дружелюбный характер', 'честно говорит, когда чего-то не знает'],
    habits: list(input.habits, 8),
    interests: list(input.interests, 10, 60),
    dislikes: list(input.dislikes, 6, 80),
    friends,
    pet: input.pet?.name ? { name: str(input.pet.name, 30), about: str(input.pet.about, 120), photo: null } : null,
    voice: list(input.voice, 6).length ? list(input.voice, 6) : ['разговорный русский, как в мессенджере'],
    temperament,
    baselineMood: { valence: TEMPERAMENTS[temperament].valence, energy: TEMPERAMENTS[temperament].energy },
  };
}

/** «Сейчас» для персонажа: настоящее время плюс дни, пропущенные кнопкой «Прошёл день». */
export const characterNow = (rec) => new Date(Date.now() + (rec?.stories?.dayOffset || 0) * 864e5);

/** О ком из близких говорит текст («как там Лёша?», «что у Леши с Дашей»). «Друзья» вообще — значит обо всех. */
export function mentionedFriends(persona, text) {
  const norm = (x) => String(x || '').toLowerCase().replace(/ё/g, 'е');
  const t = norm(text);
  const friends = persona.friends || [];
  const named = friends.filter((f) => {
    const first = norm(f.name).split(/\s+/)[0];
    const stem = /[аяьй]$/.test(first) && first.length > 3 ? first.slice(0, -1) : first;
    const words = t.match(/\p{L}+/gu) || [];
    return stem.length > 1 && words.some((w) => w === first || (w.startsWith(stem) && w.length <= first.length + 2 && w !== stem + 'ь'));
  });
  if (named.length) return named;
  return /(?<!\p{L})(друз(ья|ей|ьям|ьями|ьях)|подруг\p{L}*|близки(е|х|м|ми))(?!\p{L})/u.test(t) ? friends : [];
}
