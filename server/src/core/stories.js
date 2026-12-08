// Собственная жизнь персонажа между разговорами.
// Сюжеты — заготовленные арки, шаги которых происходят строго по порядку.
// Поэтому новая история никогда не противоречит уже случившимся событиям:
// каждое новое событие — продолжение предыдущего, и всё случившееся лежит в timeline.
import { storyArcs, friendById } from './persona.js';
import { applyMoodChange } from './mood.js';
import { pickWeightedTopic } from './adaptation.js';

/** Сколько реальных часов между заходами считается «прошёл день». */
export const HOURS_PER_STORY_STEP = 12;

export function activeArcs(state) {
  return storyArcs.filter((a) => state.stories.progress[a.id] < a.steps.length);
}

/**
 * Продвинуть жизнь персонажа на `steps` событий.
 * Возвращает новые события таймлайна.
 */
export function advanceStories(state, steps = 1, { rnd = Math.random, now = new Date() } = {}) {
  const events = [];
  for (let i = 0; i < steps; i++) {
    const candidates = activeArcs(state).map((a) => ({ arc: a, topic: a.topic }));
    if (!candidates.length) break;
    const picked = pickWeightedTopic(state.adaptation, candidates, rnd);
    const arc = picked.arc;
    const idx = state.stories.progress[arc.id];
    const step = arc.steps[idx];
    state.stories.progress[arc.id] = idx + 1;
    state.stories.day += 1;
    const ev = {
      id: 'e' + now.getTime().toString(36) + i + Math.random().toString(36).slice(2, 4),
      ts: now.toISOString(),
      day: state.stories.day,
      arcId: arc.id,
      arcTitle: arc.title,
      step: idx + 1,
      totalSteps: arc.steps.length,
      friend: arc.friend,
      topic: arc.topic,
      text: step.summary,
      fictional: true,
      told: false, // Вера ещё не рассказала об этом пользователю
    };
    state.memory.timeline.push(ev);
    if (arc.friend && state.memory.friends[arc.friend]) {
      state.memory.friends[arc.friend].push({ id: ev.id, text: step.summary, ts: ev.ts, day: ev.day });
    }
    const moodEntry = applyMoodChange(state.mood, {
      source: 'life_event',
      reason: step.moodReason,
      dValence: step.mood.valence,
      dEnergy: step.mood.energy,
      link: { type: 'timeline', id: ev.id },
    }, now);
    ev.moodEntryId = moodEntry?.id || null;
    events.push(ev);
  }
  state.stories.lastAdvanceAt = now.toISOString();
  return events;
}

/** Сколько шагов истории «случилось» за реальную паузу между разговорами. */
export function stepsForPause(hours) {
  if (hours < HOURS_PER_STORY_STEP) return 0;
  return Math.min(3, Math.floor(hours / HOURS_PER_STORY_STEP));
}

/** Краткий контекст историй для промпта: что уже было (по каждой арке) и что ещё не рассказано. */
export function storyContext(state) {
  const byArc = {};
  for (const ev of state.memory.timeline) (byArc[ev.arcId] ||= []).push(ev);
  const arcs = Object.entries(byArc).map(([arcId, evs]) => {
    const arc = storyArcs.find((a) => a.id === arcId);
    const friend = arc.friend ? friendById(arc.friend) : null;
    return {
      title: arc.title,
      friend: friend?.name || null,
      finished: evs.length >= arc.steps.length,
      events: evs.map((e) => ({ day: e.day, text: e.text, told: e.told })),
    };
  });
  const untold = state.memory.timeline.filter((e) => !e.told);
  return { arcs, untold, day: state.stories.day };
}
