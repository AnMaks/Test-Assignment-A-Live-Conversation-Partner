// Собственная жизнь персонажа между разговорами.
// Сюжеты — заранее заданные арки (у Веры написаны вручную, у своих персонажей
// придуманы AI при создании). Шаги происходят строго по порядку, поэтому новая
// история не противоречит уже случившемуся: всё произошедшее лежит в timeline.
import { friendById } from './persona.js';
import { applyMoodChange } from './mood.js';
import { pickWeightedTopic } from './adaptation.js';

/** Сколько реальных часов между заходами считается «прошёл день». */
export const HOURS_PER_STORY_STEP = 12;

export function activeArcs(rec, arcs) {
  return arcs.filter((a) => (rec.stories.progress[a.id] ?? 0) < a.steps.length);
}

/** Продвинуть жизнь персонажа на `steps` событий. Возвращает новые события таймлайна. */
export function advanceStories(rec, arcs, steps = 1, { rnd = Math.random, now = new Date() } = {}) {
  const events = [];
  for (let i = 0; i < steps; i++) {
    const candidates = activeArcs(rec, arcs).map((a) => ({ arc: a, topic: a.topic }));
    if (!candidates.length) break;
    const arc = pickWeightedTopic(rec.adaptation, candidates, rnd).arc;
    const idx = rec.stories.progress[arc.id] ?? 0;
    const step = arc.steps[idx];
    rec.stories.progress[arc.id] = idx + 1;
    rec.stories.day += 1;
    const ev = {
      id: 'e' + now.getTime().toString(36) + i + Math.random().toString(36).slice(2, 4),
      ts: now.toISOString(),
      day: rec.stories.day,
      arcId: arc.id,
      arcTitle: arc.title,
      step: idx + 1,
      totalSteps: arc.steps.length,
      friend: arc.friend || null,
      topic: arc.topic,
      text: step.summary,
      firstPerson: step.firstPerson || null,
      fictional: true,
      told: false,
    };
    rec.memory.timeline.push(ev);
    if (arc.friend) (rec.memory.friends[arc.friend] ||= []).push({ id: ev.id, text: step.summary, ts: ev.ts, day: ev.day });
    const moodEntry = applyMoodChange(rec.mood, {
      source: 'life_event',
      reason: step.moodReason,
      dValence: step.mood?.valence || 0,
      dEnergy: step.mood?.energy || 0,
      link: { type: 'timeline', id: ev.id },
    }, now);
    ev.moodEntryId = moodEntry?.id || null;
    events.push(ev);
  }
  rec.stories.lastAdvanceAt = now.toISOString();
  return events;
}

/** Сколько шагов истории «случилось» за реальную паузу между разговорами. */
export function stepsForPause(hours) {
  if (!Number.isFinite(hours) || hours < HOURS_PER_STORY_STEP) return 0;
  return Math.min(3, Math.floor(hours / HOURS_PER_STORY_STEP));
}

/** Контекст историй для промпта: что уже было (по каждой арке) и что ещё не рассказано. */
export function storyContext(rec, arcs, persona) {
  const byArc = {};
  for (const ev of rec.memory.timeline) (byArc[ev.arcId] ||= []).push(ev);
  const list = Object.entries(byArc).map(([arcId, evs]) => {
    const arc = arcs.find((a) => a.id === arcId);
    const friend = arc?.friend ? friendById(persona, arc.friend) : null;
    return {
      title: arc?.title || evs[0].arcTitle,
      friend: friend?.name || null,
      finished: arc ? evs.length >= arc.steps.length : true,
      events: evs.map((e) => ({ day: e.day, text: e.text, told: e.told })),
    };
  });
  return { arcs: list, untold: rec.memory.timeline.filter((e) => !e.told), day: rec.stories.day };
}
