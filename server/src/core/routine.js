// Распорядок дня персонажа: чем он занят прямо сейчас (по местному времени и дню недели).
// Живой человек ночью спит, на работе отвечает урывками, вечером свободнее — и это слышно
// в переписке. Распорядок выводится из анкеты (работа, привычки), без запроса к AI.
import { localTime } from './persona.js';

const WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const DAY_RE = { 1: /понедельн/i, 2: /вторник/i, 3: /сред[ауы]/i, 4: /четверг/i, 5: /пятниц/i, 6: /суббот/i, 0: /воскресен/i };

function weekday(persona, date) {
  const name = new Intl.DateTimeFormat('ru-RU', { timeZone: persona?.timezone || 'Europe/Moscow', weekday: 'long' }).format(date);
  return Math.max(0, WEEKDAYS.indexOf(name.toLowerCase()));
}

/** Подработка или смены по выходным, если они упомянуты в анкете («по субботам и воскресеньям — бариста»). */
function weekendJob(occupation = '') {
  const m = occupation.match(/(?:по\s+)?(суббот[а-я]*(?:\s+и\s+воскресень[а-я]*)?|выходн[а-я]*)\s*[—–-]\s*([^;,.]+)/i);
  return m ? m[2].trim() : null;
}
const mainJob = (occupation = '') => occupation.split(/[;,(]/)[0].trim() || 'работа';

/** Привычка, привязанная к дню недели («по средам — настолки у Лёши»). */
function dayHabit(persona, wd) {
  return (persona.habits || []).find((h) => DAY_RE[wd]?.test(h)) || null;
}

/**
 * @returns {{ activity: string, busy: number, asleep: boolean, hint: string, weekday: string }}
 *   busy — 0 (свободен) … 1 (занят, отвечает урывками)
 */
export function currentRoutine(persona, date = new Date()) {
  const { hour } = localTime(persona, date);
  const wd = weekday(persona, date);
  const weekend = wd === 0 || wd === 6;
  const lateOwl = (persona.habits || []).some((h) => /поздно|сова|ночами/i.test(h));
  const wake = lateOwl ? 9 : 8;
  const sleep = lateOwl ? 2 : 0;
  const side = weekendJob(persona.occupation);
  const habit = dayHabit(persona, wd);
  const job = mainJob(persona.occupation);
  const G = (f, m) => (persona.gender === 'm' ? m : f);
  let r;

  if (hour < sleep) {
    r = { activity: 'ночь, ещё не спишь', busy: 0.3, hint: `Глубокая ночь, но ты ещё не ${G('легла', 'лёг')}: тихий, неспешный разговор.` };
  } else if (hour < wake) {
    r = { activity: 'спишь (тебя разбудило уведомление)', busy: 0.9, asleep: true, hint: `Ты ${G('сонная', 'сонный')}: отвечай очень коротко, можно сказать, что ${G('проснулась', 'проснулся')} от сообщения и скоро снова спать.` };
  } else if (hour < wake + 2) {
    r = { activity: `только ${G('проснулась', 'проснулся')}, утро, кофе`, busy: 0.3, hint: `Утро: ещё не до конца ${G('проснулась', 'проснулся')}, фразы покороче.` };
  } else if (weekend && side && hour < 18) {
    r = { activity: `на смене: ${side}`, busy: 0.75, hint: 'Ты на работе: отвечаешь урывками, коротко, можешь написать, что сейчас поток людей и ответишь подробнее позже.' };
  } else if (!weekend && hour < 13) {
    r = { activity: `работаешь (${job})`, busy: 0.55, hint: 'Рабочее время: отвечаешь между делом, без длинных простыней.' };
  } else if (!weekend && hour < 14) {
    r = { activity: 'обед', busy: 0.2, hint: 'Обеденный перерыв: можно поболтать.' };
  } else if (!weekend && hour < 18) {
    r = { activity: `работаешь (${job})`, busy: 0.5, hint: 'Рабочее время: можно упомянуть, над чем сейчас сидишь.' };
  } else if (weekend && hour < 18) {
    r = { activity: `выходной, днём ${G('свободна', 'свободен')}`, busy: 0.2, hint: 'Выходной день: можно спокойно болтать.' };
  } else if (habit && hour < 23) {
    r = { activity: `вечер, по плану: ${habit}`, busy: 0.6, hint: 'У тебя вечерние планы: отвечаешь не сразу и коротко, можешь упомянуть, где ты.' };
  } else if (hour < 23) {
    r = { activity: weekend ? `выходной вечер, ${G('свободна', 'свободен')}` : `вечер дома, ${G('свободна', 'свободен')}`, busy: 0.1, hint: 'Свободное время: можно болтать подробнее.' };
  } else {
    r = { activity: 'поздний вечер, собираешься спать', busy: 0.4, hint: `Поздно: ты немного ${G('сонная', 'сонный')}, но не прочь поболтать.` };
  }
  return { asleep: false, ...r, weekday: WEEKDAYS[wd] };
}

/** План на весь сегодняшний день — чтобы персонаж не придумывал вечером смену, которой у него нет. */
export function dayPlan(persona, date = new Date()) {
  const wd = weekday(persona, date);
  const weekend = wd === 0 || wd === 6;
  const side = weekendJob(persona.occupation);
  const habit = dayHabit(persona, wd);
  const parts = [];
  if (weekend && side) parts.push(`днём смена: ${side}`);
  else if (weekend) parts.push('выходной, без работы');
  else parts.push(`днём работа: ${mainJob(persona.occupation)}`);
  parts.push(habit ? `вечером: ${habit}` : 'вечер свободный');
  return `${WEEKDAYS[wd]}; ${parts.join('; ')}`;
}
