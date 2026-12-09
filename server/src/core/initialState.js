import { BUILTIN } from './persona.js';
import { defaultAdaptation } from './adaptation.js';

export const STATE_VERSION = 2;

/** Изменяемое состояние одного персонажа: переписка, настроение, память, истории, адаптация. */
export function createCharacterState(persona, arcs) {
  const now = new Date().toISOString();
  return {
    createdAt: now,
    // Переписка: {id, role: 'user'|'assistant'|'event', text, ts, status, meta}
    messages: [],
    // Текущее настроение (меняется) — отдельно от устойчивых черт (persona)
    mood: {
      valence: persona.baselineMood.valence, // -1 грусть … +1 радость
      energy: persona.baselineMood.energy,   //  0 вялость … 1 бодрость
      updatedAt: now,
      log: [], // {id, ts, source, reason, dValence, dEnergy, valence, energy, link?}
    },
    memory: {
      user: [],      // факты о пользователе {id, text, ts, sourceMsgId}
      friends: Object.fromEntries((persona.friends || []).map((f) => [f.id, []])),
      timeline: [],  // события жизни персонажа {id, ts, day, arcId, step, text, fictional: true}
    },
    stories: {
      progress: Object.fromEntries(arcs.map((a) => [a.id, 0])),
      day: 1,
      dayOffset: 0, // сколько дней пропущено кнопкой «Прошёл день»: календарь персонажа впереди настоящего
      lastAdvanceAt: now,
    },
    adaptation: defaultAdaptation(),
    session: { lastActivityAt: null, openedAt: null, pendingInitiative: null },
    discussedNews: [],
  };
}

/** Запись своего персонажа: устойчивые черты и арки хранятся вместе с состоянием. */
export function createCustomRecord(id, persona, arcs, arcsSource) {
  return { id, builtin: false, persona, arcs, arcsSource, ...createCharacterState(persona, arcs) };
}

export function createInitialState() {
  const v = BUILTIN.vera;
  return {
    version: STATE_VERSION,
    activeId: 'vera',
    characters: { vera: { id: 'vera', builtin: true, ...createCharacterState(v.persona, v.arcs) } },
  };
}

/** Миграция состояния v1 (одна Вера в корне) → v2 (несколько персонажей). */
export function migrateState(raw) {
  if (raw?.version === STATE_VERSION && raw.characters) {
    const fresh = createInitialState();
    if (!raw.characters.vera) raw.characters.vera = fresh.characters.vera;
    return raw;
  }
  const fresh = createInitialState();
  if (raw && Array.isArray(raw.messages)) {
    const topicMap = { art: 'work', music: 'hobby' };
    const ad = raw.adaptation || fresh.characters.vera.adaptation;
    ad.topicWeights = Object.fromEntries(Object.entries(ad.topicWeights || {}).map(([k, w]) => [topicMap[k] || k, w]));
    for (const k of Object.keys(fresh.characters.vera.adaptation.topicWeights)) ad.topicWeights[k] ??= 1;
    for (const e of ad.log || []) if (e.target?.startsWith('topic:')) e.target = 'topic:' + (topicMap[e.target.slice(6)] || e.target.slice(6));
    for (const e of raw.memory?.timeline || []) e.topic = topicMap[e.topic] || e.topic;
    const { version, createdAt, ...rest } = raw;
    fresh.characters.vera = { ...fresh.characters.vera, ...rest, adaptation: ad, id: 'vera', builtin: true };
  }
  return fresh;
}
