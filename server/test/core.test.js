import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { applyMoodChange, decayMood, moodLabel, MAX_STEP } from '../src/core/mood.js';
import { defaultAdaptation, applyStyleFeedback, applyRating, applyImplicitSignals, PARAMS, styleInstructions } from '../src/core/adaptation.js';
import { advanceStories, stepsForPause } from '../src/core/stories.js';
import { createInitialState } from '../src/core/initialState.js';
import { heuristicAnalysis, isDuplicateFact } from '../src/core/analyzer.js';
import { persona, storyArcs } from '../src/core/persona.js';
import { Store } from '../src/store/store.js';

test('настроение: изменение журналируется с причиной и ограничено MAX_STEP', () => {
  const mood = createInitialState().mood;
  const e = applyMoodChange(mood, { source: 'test', reason: 'огромное событие', dValence: 5, dEnergy: -5 });
  assert.equal(e.reason, 'огромное событие');
  assert.equal(e.dValence, MAX_STEP);
  assert.equal(e.dEnergy, -MAX_STEP);
  assert.equal(mood.log.length, 1);
});

test('настроение: значения не выходят за границы', () => {
  const mood = createInitialState().mood;
  for (let i = 0; i < 20; i++) applyMoodChange(mood, { source: 't', reason: 'r', dValence: -0.3, dEnergy: -0.3 });
  assert.equal(mood.valence, -1);
  assert.equal(mood.energy, 0);
  assert.equal(moodLabel(mood).id, 'sad');
});

test('настроение: со временем возвращается к базовой линии характера', () => {
  const mood = createInitialState().mood;
  applyMoodChange(mood, { source: 't', reason: 'r', dValence: -0.3 });
  const before = Math.abs(mood.valence - persona.baselineMood.valence);
  decayMood(mood, 24);
  const after = Math.abs(mood.valence - persona.baselineMood.valence);
  assert.ok(after < before, 'должно приблизиться к базе');
  assert.equal(mood.log.at(-1).source, 'time');
});

test('адаптация: параметры не выходят за границы (личность не стирается)', () => {
  const ad = defaultAdaptation();
  for (let i = 0; i < 10; i++) applyStyleFeedback(ad, 'shorter');
  assert.equal(ad.params.verbosity, PARAMS.verbosity.min);
  for (let i = 0; i < 10; i++) applyStyleFeedback(ad, 'serious');
  assert.equal(ad.params.humor, PARAMS.humor.min);
  // на границе новых записей в лог не появляется
  const n = ad.log.length;
  assert.deepEqual(applyStyleFeedback(ad, 'shorter'), []);
  assert.equal(ad.log.length, n);
  // даже при минимальном юморе инструкция сохраняет иронию как черту характера
  assert.ok(styleInstructions(ad).some((s) => s.includes('ирония')));
});

test('адаптация: каждое изменение имеет сигнал, причину и значения до/после', () => {
  const ad = defaultAdaptation();
  const [c] = applyStyleFeedback(ad, 'fewer_questions', 'кнопка');
  assert.equal(c.target, 'questions');
  assert.equal(c.before, PARAMS.questions.start);
  assert.ok(c.after < c.before);
  assert.equal(c.signal, 'кнопка');
});

test('адаптация: 👍/👎 меняют важность темы и инициативу', () => {
  const ad = defaultAdaptation();
  applyRating(ad, { rating: 1, topic: 'art', wasInitiative: true });
  assert.ok(ad.topicWeights.art > 1);
  assert.ok(ad.params.initiative > PARAMS.initiative.start);
  applyRating(ad, { rating: -1, topic: 'news', wasInitiative: false });
  assert.ok(ad.topicWeights.news < 1);
});

test('адаптация: неявные сигналы — поддержал тему / проигнорировал', () => {
  const ad = defaultAdaptation();
  applyImplicitSignals(ad, { userText: 'О, расскажи подробнее про обложку, очень интересно!', pendingInitiative: { topic: 'art' }, analysisTopics: ['art'] });
  assert.ok(ad.topicWeights.art > 1);
  applyImplicitSignals(ad, { userText: 'ок', pendingInitiative: { topic: 'music' }, analysisTopics: [] });
  assert.ok(ad.topicWeights.music < 1);
});

test('истории: шаги идут строго по порядку и связаны с изменением настроения', () => {
  const s = createInitialState();
  const total = storyArcs.reduce((n, a) => n + a.steps.length, 0);
  const evs = advanceStories(s, total + 5, { rnd: () => 0.42 });
  assert.equal(evs.length, total, 'после окончания всех арок новые события не придумываются');
  for (const arc of storyArcs) {
    const steps = s.memory.timeline.filter((e) => e.arcId === arc.id).map((e) => e.step);
    assert.deepEqual(steps, arc.steps.map((_, i) => i + 1));
  }
  for (const ev of s.memory.timeline) {
    assert.ok(ev.fictional);
    const m = s.mood.log.find((l) => l.id === ev.moodEntryId);
    if (m) assert.deepEqual(m.link, { type: 'timeline', id: ev.id });
  }
});

test('истории: пауза между разговорами превращается в шаги', () => {
  assert.equal(stepsForPause(2), 0);
  assert.equal(stepsForPause(13), 1);
  assert.equal(stepsForPause(200), 3);
});

test('анализатор: факты, тон и просьбы о стиле на русском', () => {
  const a = heuristicAnalysis('Привет! Меня зовут Андрей, у меня есть собака Рекс. Я работаю учителем.');
  assert.deepEqual(a.newFacts.sort(), ['Есть собака Рекс', 'Зовут Андрей', 'Работает учителем'].sort());
  assert.equal(heuristicAnalysis('сегодня очень грустно').tone, 'sad');
  assert.deepEqual(heuristicAnalysis('давай покороче и без вопросов').styleFeedback.sort(), ['fewer_questions', 'shorter']);
  assert.ok(isDuplicateFact('Зовут Андрей', [{ text: 'зовут андрей.' }]));
});

test('хранилище: состояние сохраняется на диск и переживает перезапуск', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vera-')), 'state.json');
  const st = new Store(file);
  st.update((s) => { s.messages.push({ id: 'u1', role: 'user', text: 'привет', status: 'failed' }); });
  const again = new Store(file);
  assert.equal(again.state.messages[0].text, 'привет');
  again.reset('adaptation');
  assert.equal(new Store(file).state.messages.length, 1, 'сброс адаптации не трогает переписку');
});

test('хранилище: повреждённый файл не роняет приложение', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vera-')), 'state.json');
  fs.writeFileSync(file, '{ broken');
  const st = new Store(file);
  assert.deepEqual(st.state.messages, []);
});
