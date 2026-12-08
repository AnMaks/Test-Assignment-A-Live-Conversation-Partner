import { persona, storyArcs } from './persona.js';
import { defaultAdaptation } from './adaptation.js';

export function createInitialState() {
  const now = new Date().toISOString();
  return {
    version: 1,
    createdAt: now,
    // Переписка: {id, role: 'user'|'assistant'|'event', text, ts, status, meta}
    messages: [],
    // Текущее настроение (меняется) — отдельно от устойчивых черт (persona.json)
    mood: {
      valence: persona.baselineMood.valence, // -1 грусть … +1 радость
      energy: persona.baselineMood.energy,   //  0 вялость … 1 бодрость
      updatedAt: now,
      log: [], // {id, ts, source, reason, dValence, dEnergy, valence, energy, link?}
    },
    // Память о событиях и фактах
    memory: {
      user: [],      // факты о пользователе {id, text, ts, sourceMsgId}
      character: [], // что Вера сказала о себе нового (чтобы не противоречить)
      friends: Object.fromEntries(persona.friends.map((f) => [f.id, []])),
      timeline: [],  // события жизни Веры {id, ts, day, arcId, step, text, fictional: true}
    },
    stories: {
      progress: Object.fromEntries(storyArcs.map((a) => [a.id, 0])), // сколько шагов уже произошло
      day: 1,               // «виртуальный день» жизни персонажа
      lastAdvanceAt: now,
    },
    adaptation: defaultAdaptation(),
    session: {
      lastActivityAt: null,
      openedAt: null,
      pendingInitiative: null, // тема, которую Вера подняла сама и ждёт реакции
    },
    discussedNews: [],
  };
}
