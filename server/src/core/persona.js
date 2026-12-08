// Устойчивые черты персонажа. Загружаются из файла и НИКОГДА не меняются в рантайме —
// адаптация влияет только на стиль, а не на личность.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(__dirname, '../../data');

export const persona = Object.freeze(JSON.parse(fs.readFileSync(path.join(DATA, 'persona.json'), 'utf8')));
export const storyArcs = Object.freeze(JSON.parse(fs.readFileSync(path.join(DATA, 'stories.json'), 'utf8')).arcs);

export function friendById(id) {
  return persona.friends.find((f) => f.id === id) || null;
}

/** Текущее время в городе персонажа. */
export function localTime(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('ru-RU', {
    timeZone: persona.timezone, weekday: 'long', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'long',
  });
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: persona.timezone, hour: 'numeric', hour12: false }).format(date));
  let partOfDay = 'день';
  if (hour >= 5 && hour < 11) partOfDay = 'утро';
  else if (hour >= 18 && hour < 23) partOfDay = 'вечер';
  else if (hour >= 23 || hour < 5) partOfDay = 'ночь';
  return { text: fmt.format(date), hour, partOfDay };
}
