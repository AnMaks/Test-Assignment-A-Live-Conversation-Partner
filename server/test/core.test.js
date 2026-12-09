import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { applyMoodChange, decayMood, moodLabel, MAX_STEP } from '../src/core/mood.js';
import { defaultAdaptation, applyStyleFeedback, applyRating, applyImplicitSignals, PARAMS, styleInstructions } from '../src/core/adaptation.js';
import { advanceStories, stepsForPause } from '../src/core/stories.js';
import { heuristicAnalysis, isDuplicateFact } from '../src/core/analyzer.js';
import { BUILTIN, normalizePersona } from '../src/core/persona.js';
import { createInitialState as _ci, migrateState } from '../src/core/initialState.js';
import { templateArcs, validateArcs } from '../src/core/characters.js';
import { mockReply } from '../src/llm/mock.js';

const persona = BUILTIN.vera.persona;
const storyArcs = BUILTIN.vera.arcs;
const vera = () => _ci().characters.vera;
import { Store } from '../src/store/store.js';

test('настроение: изменение журналируется с причиной и ограничено MAX_STEP', () => {
  const mood = vera().mood;
  const e = applyMoodChange(mood, { source: 'test', reason: 'огромное событие', dValence: 5, dEnergy: -5 });
  assert.equal(e.reason, 'огромное событие');
  assert.equal(e.dValence, MAX_STEP);
  assert.equal(e.dEnergy, -MAX_STEP);
  assert.equal(mood.log.length, 1);
});

test('настроение: значения не выходят за границы', () => {
  const mood = vera().mood;
  for (let i = 0; i < 20; i++) applyMoodChange(mood, { source: 't', reason: 'r', dValence: -0.3, dEnergy: -0.3 });
  assert.equal(mood.valence, -1);
  assert.equal(mood.energy, 0);
  assert.equal(moodLabel(mood).id, 'sad');
});

test('настроение: со временем возвращается к базовой линии характера', () => {
  const mood = vera().mood;
  applyMoodChange(mood, { source: 't', reason: 'r', dValence: -0.3 });
  const before = Math.abs(mood.valence - persona.baselineMood.valence);
  decayMood(mood, 24, persona.baselineMood);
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
  applyRating(ad, { rating: 1, topic: 'work', wasInitiative: true });
  assert.ok(ad.topicWeights.work > 1);
  assert.ok(ad.params.initiative > PARAMS.initiative.start);
  applyRating(ad, { rating: -1, topic: 'news', wasInitiative: false });
  assert.ok(ad.topicWeights.news < 1);
});

test('адаптация: неявные сигналы — поддержал тему / проигнорировал', () => {
  const ad = defaultAdaptation();
  applyImplicitSignals(ad, { userText: 'О, расскажи подробнее про обложку, очень интересно!', pendingInitiative: { topic: 'work' }, analysisTopics: ['work'] });
  assert.ok(ad.topicWeights.work > 1);
  applyImplicitSignals(ad, { userText: 'ок', pendingInitiative: { topic: 'hobby' }, analysisTopics: [] });
  assert.ok(ad.topicWeights.hobby < 1);
});

test('истории: шаги идут строго по порядку и связаны с изменением настроения', () => {
  const s = vera();
  const total = storyArcs.reduce((n, a) => n + a.steps.length, 0);
  const evs = advanceStories(s, storyArcs, total + 5, { rnd: () => 0.42 });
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
  st.update((s) => { s.characters.vera.messages.push({ id: 'u1', role: 'user', text: 'привет', status: 'failed' }); });
  const again = new Store(file);
  assert.equal(again.state.characters.vera.messages[0].text, 'привет');
  again.resetCharacter('vera', 'adaptation');
  assert.equal(new Store(file).state.characters.vera.messages.length, 1, 'сброс адаптации не трогает переписку');
});

test('хранилище: повреждённый файл не роняет приложение', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vera-')), 'state.json');
  fs.writeFileSync(file, '{ broken');
  const st = new Store(file);
  assert.deepEqual(st.state.characters.vera.messages, []);
});

test('миграция: состояние v1 (одна Вера) переносится без потери переписки и тем', () => {
  const v1 = { version: 1, messages: [{ id: 'u1', role: 'user', text: 'старое', status: 'ok' }], mood: vera().mood,
    memory: { user: [{ id: 'f', text: 'Зовут Андрей' }], friends: {}, timeline: [{ id: 'e1', topic: 'art' }] },
    stories: { progress: {}, day: 3 }, adaptation: { params: { initiative: 0.5, verbosity: 0.35, humor: 0.6, questions: 0.5 }, topicWeights: { art: 1.4, music: 0.7 }, log: [] },
    session: {}, discussedNews: [] };
  const s = migrateState(v1);
  assert.equal(s.version, 2);
  const r = s.characters.vera;
  assert.equal(r.messages[0].text, 'старое');
  assert.equal(r.adaptation.topicWeights.work, 1.4);
  assert.equal(r.adaptation.topicWeights.hobby, 0.7);
  assert.equal(r.memory.timeline[0].topic, 'work');
});

test('свой персонаж: проверка полей и темперамент задаёт базовое настроение', () => {
  assert.throws(() => normalizePersona({}), /имя/);
  const p = normalizePersona({ name: 'Игорь Петров', gender: 'm', age: 300, temperament: 'energetic', interests: 'рыбалка, шахматы', photo: 'https://evil.example/x.jpg', friends: [{ name: 'Саша', relation: 'брат' }, { name: '' }] });
  assert.equal(p.shortName, 'Игорь');
  assert.equal(p.age, 30, 'возраст вне границ заменяется');
  assert.equal(p.photo, null, 'чужие ссылки на фото не принимаются');
  assert.deepEqual(p.interests, ['рыбалка', 'шахматы']);
  assert.equal(p.friends.length, 1);
  assert.equal(p.friends[0].id, 'f1');
  assert.equal(p.baselineMood.energy, 0.75);
});

test('свой персонаж: шаблонные арки проходят ту же проверку, что и арки от AI', () => {
  const p = normalizePersona({ name: 'Игорь', gender: 'm', friends: [{ name: 'Саша', relation: 'брат' }], interests: ['рыбалка'] });
  const arcs = validateArcs(templateArcs(p), p);
  assert.ok(arcs.length >= 3);
  assert.ok(arcs.some((a) => a.friend === 'f1'));
  for (const a of arcs) for (const st of a.steps) assert.ok(Math.abs(st.mood.valence) <= 0.3 && st.firstPerson);
  // от модели: настроение обрезается, неизвестная тема и чужой друг отбрасываются
  const v = validateArcs([
    { title: 'A', topic: 'зло', friend: 'x', steps: [1, 2, 3].map(() => ({ summary: 's', mood: { valence: 5 } })) },
    { title: 'B', topic: 'hobby', steps: [1, 2, 3].map(() => ({ summary: 's' })) },
  ], p);
  assert.equal(v[0].topic, 'work');
  assert.equal(v[0].friend, null);
  assert.equal(v[0].steps[0].mood.valence, 0.3);
});

test('офлайн-модель говорит от лица любого персонажа и в его роде', () => {
  const p = normalizePersona({ name: 'Игорь', gender: 'm', occupation: 'Повар', city: 'Казань' });
  const hi = mockReply({ kind: 'opener', persona: p, hoursAway: Infinity, mood: { id: 'calm' } });
  assert.match(hi, /Я Игорь/);
  assert.doesNotMatch(hi, /Вера|Пиксел/);
  const r = mockReply({ kind: 'reply', persona: p, userText: 'давай короче', analysis: { styleFeedback: ['shorter'] } });
  assert.match(r, /Понял/);
  assert.throws(() => mockReply({ kind: 'none' }));
});

import { closeness } from '../src/core/closeness.js';

test('closeness: растёт от сообщений, фактов и лайков, уровни по порядку', () => {
  const rec = _ci().characters.vera;
  assert.equal(closeness(rec).label, 'Знакомство');
  assert.equal(closeness(rec).next.need, 8);
  for (let i = 0; i < 5; i++) rec.messages.push({ role: 'user', text: 'привет' }, { role: 'assistant', text: 'ок', rating: i < 2 ? 'up' : null });
  rec.memory.user.push({ text: 'у меня собака Рекс' });
  const c = closeness(rec); // 5 сообщений + 3 за факт + 4 за лайки = 12
  assert.equal(c.points, 12);
  assert.equal(c.label, 'Приятели');
  assert.ok(c.progress > 0 && c.progress < 1);
  for (let i = 0; i < 60; i++) rec.messages.push({ role: 'user', text: 'x' });
  assert.equal(closeness(rec).label, 'Близкие друзья');
  assert.equal(closeness(rec).next, null);
});

// ---------- Реалистичность переписки ----------
import { splitBubbles, scrub, limitQuestions, humanize } from '../src/core/humanize.js';
import { currentRoutine } from '../src/core/routine.js';

test('ответ делится на 1–3 коротких сообщения', () => {
  assert.deepEqual(splitBubbles('привет!\n||\nкак ты?'), ['привет!', 'как ты?']);
  assert.deepEqual(splitBubbles('раз||два||три||четыре'), ['раз', 'два', 'три четыре'], 'не больше трёх');
  assert.deepEqual(splitBubbles('первый абзац\n\nвторой абзац'), ['первый абзац', 'второй абзац']);
  const long = 'Это длинное предложение про мой день и работу. '.repeat(8).trim();
  assert.equal(splitBubbles(long).length, 2, 'длинное полотно делится пополам по предложению');
  assert.equal(splitBubbles('коротко и ясно').length, 1);
  assert.deepEqual(splitBubbles('сижу за планшетом.' + String.fromCharCode(10) + 'а вечером настолки'), ['сижу за планшетом.', 'а вечером настолки'], 'перенос строки тоже разделяет');
});

test('шаблоны ассистента, markdown и лишние эмодзи убираются', () => {
  assert.equal(scrub('Отличный вопрос! Я думаю, что да.'), 'Я думаю, что да.');
  assert.equal(scrub('Конечно! Пойдём гулять. Надеюсь, это поможет!'), 'Пойдём гулять.');
  assert.equal(scrub('Ну да. Если тебе нужна помощь, обращайся.'), 'Ну да.');
  assert.equal(scrub('**Важно**: - раз'), 'Важно: - раз');
  assert.equal(scrub('ура 🎉🎉 праздник 😀'), 'ура 🎉 праздник');
  assert.deepEqual(humanize('да, бывает||Чем ещё могу помочь?'), ['да, бывает'], 'шаблон отдельным сообщением убирается');
  assert.deepEqual(humanize('Чем ещё могу помочь?'), ['Чем ещё могу помочь?'], 'если больше ничего нет — текст не пропадает');
  assert.equal(scrub('«Идиот» или «Бесы»'), '«Идиот» или «Бесы»', 'кавычки названий на месте');
});

test('третий вопрос подряд в конце ответа убирается', () => {
  const recent = ['как ты?', 'а что вчера делал?'];
  assert.deepEqual(limitQuestions(['понятно, у меня тоже завал. а у тебя как?'], recent), ['понятно, у меня тоже завал.']);
  assert.deepEqual(limitQuestions(['а у тебя как?'], recent), ['а у тебя как?'], 'единственный вопрос не трогаем');
  assert.deepEqual(limitQuestions(['ясно. а ты?'], ['ок', 'как ты?']), ['ясно. а ты?'], 'если прошлые ответы без вопросов — оставляем');
  assert.deepEqual(limitQuestions(['ясно. а ты?'], recent, { questions: 0.8 }), ['ясно. а ты?'], 'любопытный стиль — можно');
  assert.deepEqual(humanize('Конечно! ну бывает||а ты что думаешь?', { recentReplies: recent }), ['Ну бывает']);
});

test('распорядок дня: ночью спит, по выходным на смене, в среду вечером настолки', () => {
  const vera = { gender: 'f', timezone: 'Europe/Moscow', occupation: 'иллюстратор-фрилансер; по субботам и воскресеньям — бариста в кофейне', habits: ['засыпает поздно', 'по средам — настолки у Лёши'] };
  const at = (iso) => currentRoutine(vera, new Date(iso));
  assert.equal(at('2026-12-09T01:30:00Z').asleep, true, '4:30 по Москве — спит');
  assert.match(at('2026-12-12T09:00:00Z').activity, /смене: бариста/, 'суббота, 12:00 — смена в кофейне');
  assert.match(at('2026-12-09T17:00:00Z').activity, /настолки/, 'среда, 20:00 — настолки');
  assert.match(at('2026-12-08T08:00:00Z').activity, /работаешь/, 'вторник, 11:00 — работа');
  assert.ok(!/\(/.test(at('2026-12-08T06:00:00Z').hint), 'подсказки без форм вида «(а)»');
});

test('план дня: смены в кофейне только по выходным, по средам вечером настолки', async () => {
  const { dayPlan } = await import('../src/core/routine.js');
  const vera = { gender: 'f', timezone: 'Europe/Moscow', occupation: 'иллюстратор-фрилансер; по субботам и воскресеньям — бариста в кофейне', habits: ['по средам — настолки у Лёши'] };
  const wed = dayPlan(vera, new Date('2026-12-09T10:00:00Z'));
  assert.match(wed, /^среда; днём работа: иллюстратор-фрилансер; вечером: по средам — настолки/);
  assert.ok(!/бариста/.test(wed));
  assert.match(dayPlan(vera, new Date('2026-12-12T10:00:00Z')), /смена: бариста/);
});

test('имена близких — с большой буквы, обычные слова не трогаем', async () => {
  const { capitalizeNames } = await import('../src/core/humanize.js');
  assert.equal(capitalizeNames('пиксель спит, у пикселя миска, маринад с мариной', ['Пиксель', 'Марина']), 'Пиксель спит, у Пикселя миска, маринад с Мариной');
});

test('humanize: вопрос убирается, а источник новости остаётся', () => {
  const recent = ['а?', 'б?'];
  assert.deepEqual(limitQuestions(['Видела новость про мост. Слышал? [news:abcdef12]'], recent), ['Видела новость про мост. [news:abcdef12]']);
  assert.deepEqual(limitQuestions(['Ну бывает. Как дела? 😄'], recent), ['Ну бывает.']);
  assert.deepEqual(limitQuestions(['мост закрыли', 'слышал? [news:abcdef12]'], recent), ['мост закрыли [news:abcdef12]']);
  assert.deepEqual(limitQuestions(['стоит 3.5 тысячи. берём?'], recent), ['стоит 3.5 тысячи.'], 'числа не рвутся');
});

test('capitalizeNames: обычные слова не трогает, скобки в имени не ломают ответ', async () => {
  const { capitalizeNames } = await import('../src/core/humanize.js');
  assert.equal(capitalizeNames('если дашь совет, спрошу дашу про пиксели', ['Даша', 'Пиксель']), 'если дашь совет, спрошу Дашу про пиксели');
  assert.equal(capitalizeNames('барсик спит, у барсика миска', ['Барсик']), 'Барсик спит, у Барсика миска');
  assert.equal(capitalizeNames('читаю роман', ['Роман']), 'читаю роман');
  assert.equal(capitalizeNames('привет', ['Пушок (кот)', 'Ира(Ирина']), 'привет');
});

test('распорядок: ночью не утро, днём в выходной не вечер', () => {
  const vera = BUILTIN.vera.persona;
  assert.match(currentRoutine(vera, new Date('2026-12-09T00:30:00+03:00')).activity, /ночь, ещё не спишь/);
  assert.equal(currentRoutine(vera, new Date('2026-12-09T03:00:00+03:00')).asleep, true);
  const teacher = { gender: 'm', timezone: 'Europe/Moscow', occupation: 'учитель', habits: ['по субботам — бассейн'] };
  assert.match(currentRoutine(teacher, new Date('2026-12-12T12:00:00+03:00')).activity, /выходной, днём свободен/);
  assert.match(currentRoutine(teacher, new Date('2026-12-12T20:00:00+03:00')).activity, /бассейн/);
  assert.equal(currentRoutine(teacher, new Date('2026-12-09T00:30:00+03:00')).asleep, true);
});

test('офлайн-режим: на «что делаешь?» отвечает по распорядку, а не общей фразой', async () => {
  const { mockReply } = await import('../src/llm/mock.js');
  const routine = { activity: 'работаешь (учитель)', busy: 0.5 };
  assert.match(mockReply({ kind: 'reply', persona: BUILTIN.vera.persona, userText: 'привет, что делаешь?', routine }), /работаю \(учитель\)/);
});

test('humanize: мат смягчается, перенос строки рядом с «||» тоже делит сообщения', async () => {
  const { humanize } = await import('../src/core/humanize.js');
  assert.deepEqual(humanize('это кайф и пиздец одновременно'), ['это кайф и жесть одновременно']);
  assert.deepEqual(humanize('Бля, забыла зонт. употребляла кофе'), ['Блин, забыла зонт. употребляла кофе']);
  assert.deepEqual(humanize('ну привет, Олег\nя сейчас у Лёши||а ты как?'), ['ну привет, Олег', 'я сейчас у Лёши', 'а ты как?']);
});

test('офлайн-режим: имя — знакомство, а плохая новость не «интересна»', async () => {
  const { mockReply } = await import('../src/llm/mock.js');
  const say = (userText, analysis) => mockReply({ kind: 'reply', persona: BUILTIN.vera.persona, userText, analysis });
  assert.match(say('привет, я Олег', { newFacts: ['Зовут Олег'] }), /Олег, приятно познакомиться/);
  assert.doesNotMatch(say('я сегодня уволился, страшновато', { newFacts: ['Сегодня уволился'], tone: 'sad' }), /интересно|Запомню/);
});

test('«Прошёл день» двигает календарь персонажа, а пауза видна модели', async () => {
  const { characterNow, localTime } = await import('../src/core/persona.js');
  const { historyForLLM } = await import('../src/core/conversation.js');
  const { buildSystemPrompt } = await import('../src/core/prompt.js');
  const { createInitialState } = await import('../src/core/initialState.js');
  const { persona, arcs } = BUILTIN.vera;
  const rec = createInitialState().characters.vera;
  rec.stories.dayOffset = 2;
  assert.equal(Math.round((characterNow(rec) - Date.now()) / 864e5), 2);
  const day = localTime(persona, characterNow(rec)).text.split(',')[0];
  assert.match(buildSystemPrompt({ persona, rec, arcs }), new RegExp(`План на сегодня: ${day}`));
  rec.memory.user.push({ text: 'Сегодня тяжёлый день', ts: new Date().toISOString(), dayOffset: 0 }, { text: 'Есть кот', ts: new Date().toISOString(), dayOffset: 2 });
  assert.match(buildSystemPrompt({ persona, rec, arcs }), /- Сегодня тяжёлый день \(рассказано 2 дн\. назад\)\n- Есть кот\n/);
  delete rec.stories.dayOffset; // сохранённое раньше состояние
  assert.ok(Math.abs(characterNow(rec) - Date.now()) < 1000);

  const ts = new Date().toISOString();
  const h = historyForLLM([
    { role: 'user', text: 'сегодня тяжёлый день', ts }, { role: 'assistant', text: 'держись', ts },
    { role: 'event', text: 'Прошёл день', ts, meta: { timeSkip: true } }, { role: 'user', text: 'привет', ts },
  ]);
  assert.deepEqual(h.map((m) => m.content), ['[служебно: написано 1 дн. назад] сегодня тяжёлый день', 'держись', 'привет']);
  const old = new Date(Date.now() - 3 * 864e5).toISOString();
  assert.match(historyForLLM([{ role: 'user', text: 'привет', ts: old }])[0].content, /3 дн\. назад/, 'настоящая пауза тоже учитывается');
});

test('близкие: персонаж знает о них только то, что есть в хронике', async () => {
  const { mentionedFriends } = await import('../src/core/persona.js');
  const { friendsNews } = await import('../src/core/prompt.js');
  const { createInitialState } = await import('../src/core/initialState.js');
  const p = BUILTIN.vera.persona;
  const who = (t) => mentionedFriends(p, t).map((f) => f.id);
  assert.deepEqual(who('Как там Леша?'), ['lesha']);
  assert.deepEqual(who('что у Даши и Марины Петровны'), ['dasha', 'marina']);
  assert.equal(who('что нового у твоих друзей?').length, 3);
  assert.deepEqual(who('дашь совет?'), []);
  const rec = createInitialState().characters.vera;
  rec.memory.timeline.push({ friend: 'lesha', text: 'Лёша собрал группу' });
  assert.match(friendsNews(p, rec), /Лёша: последнее — Лёша собрал группу\n- Даша: новостей не было/);
});

test('анализ без AI: «я Андрей» запоминается как имя', async () => {
  const { heuristicAnalysis } = await import('../src/core/analyzer.js');
  const facts = (t) => heuristicAnalysis(t, BUILTIN.vera.persona).newFacts;
  assert.deepEqual(facts('Привет, я Андрей. Сегодня тяжёлый день'), ['Зовут Андрей']);
  assert.deepEqual(facts('я Петербург люблю'), []);
  assert.deepEqual(facts('Ну я пойду.'), []);
});
