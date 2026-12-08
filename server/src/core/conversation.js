// Сервис диалога: связывает память, настроение, истории, новости, адаптацию и LLM.
import { chat } from '../llm/client.js';
import { analyzeMessage, isDuplicateFact } from './analyzer.js';
import { applyMoodChange, decayMood, moodFromUserTone, moodLabel } from './mood.js';
import { applyStyleFeedback, applyImplicitSignals, applyRating, FEEDBACK_RULES } from './adaptation.js';
import { advanceStories, stepsForPause } from './stories.js';
import { buildSystemPrompt } from './prompt.js';
import { localTime } from './persona.js';
import { getNews, findNews } from '../news/news.js';

const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const hoursSince = (iso, now = Date.now()) => (iso ? (now - new Date(iso).getTime()) / 3.6e6 : Infinity);

// Все изменения состояния — строго по очереди, чтобы параллельные запросы не перетирали друг друга.
let queue = Promise.resolve();
export function serialized(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

function historyForLLM(state, limit = 12) {
  return state.messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.status !== 'failed')
    .slice(-limit)
    .map((m) => ({ role: m.role, content: m.text }));
}

function extractNewsRefs(text, newsList) {
  const ids = [...text.matchAll(/\[news:([a-f0-9]{6,12})\]/g)].map((m) => m[1]);
  return [...new Set(ids)].map((id) => newsList.find((n) => n.id === id) || findNews(id)).filter(Boolean);
}

function cleanReply(text) {
  return text.replace(/^(Вера|Vera)\s*:\s*/i, '').replace(/\*\*/g, '').trim();
}

/** Первое сообщение от Веры: она сама поднимает тему. */
async function generateOpener(store, { hoursAway = 0, reason = 'session' } = {}) {
  const state = store.state;
  const untold = state.memory.timeline.filter((e) => !e.told);
  const tellEvent = untold[0] || null;
  const news = (await getNews()).items.slice(0, 6);
  const firstMeeting = !Number.isFinite(hoursAway);
  // Сама Вера чаще заводит разговор о городской жизни, а не о политике и войне (обсуждать их можно, если спросят)
  const light = news.filter((n) => !/^(Власть|Политика)$/i.test(n.category || '') && !/СВО|БПЛА|атак|обстрел|мобилиз/i.test(n.title));
  const pool = light.length ? light : news;
  const featuredNews = !tellEvent && !firstMeeting && pool.length ? pool[Math.floor(Math.random() * Math.min(3, pool.length))] : null;
  const system = buildSystemPrompt(state, { news: featuredNews ? [featuredNews] : firstMeeting ? [] : news.slice(0, 3), tellEvent, opener: true });
  const res = await chat({
    messages: [
      { role: 'system', content: system },
      ...historyForLLM(state, 10),
      { role: 'user', content: `[служебно: собеседник открыл чат${!Number.isFinite(hoursAway) ? ', это ваше ПЕРВОЕ знакомство — коротко представься и спроси, как зовут собеседника' : ''}${hoursAway > 1 && hoursAway < 1e6 ? `, не общались около ${Math.round(hoursAway)} ч` : ''}. Напиши первой.]` },
    ],
    mock: { kind: 'opener', mood: moodLabel(state.mood), event: tellEvent, news: featuredNews, userFacts: state.memory.user, hoursAway },
  });
  const text = cleanReply(res.text);
  const newsRefs = extractNewsRefs(text, news);
  store.update((s) => {
    if (tellEvent) { const ev = s.memory.timeline.find((e) => e.id === tellEvent.id); if (ev) ev.told = true; }
    s.session.pendingInitiative = tellEvent ? { topic: tellEvent.topic, eventId: tellEvent.id } : newsRefs.length ? { topic: 'news', newsId: newsRefs[0].id } : { topic: 'user_life' };
    s.messages.push({
      id: uid('a'), role: 'assistant', text, ts: new Date().toISOString(), status: 'ok',
      meta: {
        initiative: true, reason, provider: res.provider, model: res.model, fallbackUsed: res.fallbackUsed, attempts: res.attempts,
        mood: { ...moodLabel(s.mood), valence: s.mood.valence, energy: s.mood.energy },
        tellEventId: tellEvent?.id || null, newsRefs, topic: s.session.pendingInitiative.topic,
        usedFacts: s.memory.user.slice(-25).map((f) => f.text),
      },
    });
  });
  return store.state.messages.at(-1);
}

/** Пользователь открыл чат: учитываем паузу (жизнь продолжалась), при необходимости Вера пишет первой. */
export function openSession(store) {
  return serialized(async () => {
    const state = store.state;
    const hours = hoursSince(state.session.lastActivityAt);
    const events = [];
    store.update((s) => {
      if (Number.isFinite(hours)) {
        decayMood(s.mood, hours);
        const steps = stepsForPause(hours);
        if (steps) events.push(...advanceStories(s, steps));
        if (hours >= 1) {
          const t = localTime();
          if ((t.partOfDay === 'ночь' || t.partOfDay === 'утро') && s.mood.energy > 0.35) {
            applyMoodChange(s.mood, { source: 'time_of_day', reason: t.partOfDay === 'ночь' ? 'ночь — Вера сонная' : 'утро, кофе ещё не подействовал', dEnergy: -0.1 });
          }
        }
      }
      if (events.length) {
        s.messages.push({
          id: uid('e'), role: 'event', ts: new Date().toISOString(), status: 'ok',
          text: `Пока вас не было (≈${Math.round(hours)} ч), в жизни Веры произошло событий: ${events.length}. Подробности — во вкладке «Истории».`,
          meta: { events: events.map((e) => e.id) },
        });
      }
      s.session.openedAt = new Date().toISOString();
    });
    const untold = store.state.memory.timeline.some((e) => !e.told);
    const lastIsAssistant = store.state.messages.filter((m) => m.role !== 'event').at(-1)?.role === 'assistant';
    const shouldOpen = store.state.messages.length === 0
      || (untold && !lastIsAssistant)
      || (hours >= 3 && !lastIsAssistant && Math.random() < store.state.adaptation.params.initiative);
    let opener = null, error = null;
    if (shouldOpen) {
      try { opener = await generateOpener(store, { hoursAway: hours }); } catch (e) { error = e.message; }
    }
    store.update((s) => { s.session.lastActivityAt = new Date().toISOString(); });
    return { opener, events, error };
  });
}

/** Кнопка «Прошёл день»: ускоряем жизнь персонажа для демонстрации. */
export function skipTime(store) {
  return serialized(async () => {
    let events = [];
    store.update((s) => {
      decayMood(s.mood, 12);
      events = advanceStories(s, 1);
      s.messages.push({
        id: uid('e'), role: 'event', ts: new Date().toISOString(), status: 'ok',
        text: events.length ? `⏩ Прошёл день (день ${s.stories.day}). У Веры: «${events[0].arcTitle}», шаг ${events[0].step}/${events[0].totalSteps}.` : '⏩ Прошёл день. Все истории Веры уже завершены — сбросьте истории в настройках.',
        meta: { events: events.map((e) => e.id), timeSkip: true },
      });
    });
    let opener = null, error = null;
    try { opener = await generateOpener(store, { hoursAway: 24, reason: 'time_skip' }); } catch (e) { error = e.message; }
    store.update((s) => { s.session.lastActivityAt = new Date().toISOString(); });
    return { events, opener, error };
  });
}

/** Сообщение пользователя. Сохраняется ДО обращения к LLM — при сбое переписка не теряется. */
export function sendMessage(store, { text, newsId = null }) {
  return serialized(async () => {
    const userMsg = { id: uid('u'), role: 'user', text: text.trim(), ts: new Date().toISOString(), status: 'pending', meta: { newsId } };
    store.update((s) => { s.messages.push(userMsg); });
    return respond(store, userMsg.id);
  });
}

export function retryMessage(store, messageId) {
  return serialized(() => respond(store, messageId, { retry: true }));
}

async function respond(store, userMsgId, { retry = false } = {}) {
  const state = store.state;
  const userMsg = state.messages.find((m) => m.id === userMsgId && m.role === 'user');
  if (!userMsg) throw Object.assign(new Error('Сообщение не найдено'), { status: 404 });
  const history = state.messages.filter((m) => m.ts < userMsg.ts && m.role !== 'event');

  // 1. Анализ реплики (не критичен: при сбое — эвристики)
  const analysis = await analyzeMessage(userMsg.text, { knownFacts: state.memory.user.map((f) => f.text), history });

  // 2–4. Память, настроение, адаптация. При повторной попытке не применяем повторно.
  const changes = { facts: [], mood: [], adaptation: [] };
  if (!retry) {
    store.update((s) => {
      for (const f of analysis.newFacts) {
        if (!isDuplicateFact(f, s.memory.user)) {
          const fact = { id: uid('f'), text: f, ts: new Date().toISOString(), sourceMsgId: userMsg.id };
          s.memory.user.push(fact);
          changes.facts.push(fact);
        }
      }
      const mc = moodFromUserTone(analysis);
      if (mc) { const e = applyMoodChange(s.mood, { ...mc, link: { type: 'message', id: userMsg.id } }); if (e) changes.mood.push(e); }
      for (const k of analysis.styleFeedback) changes.adaptation.push(...applyStyleFeedback(s.adaptation, k, 'просьба в тексте'));
      const recentUserLengths = s.messages.filter((m) => m.role === 'user' && m.id !== userMsg.id).slice(-4).map((m) => m.text.length);
      changes.adaptation.push(...applyImplicitSignals(s.adaptation, {
        userText: userMsg.text, pendingInitiative: s.session.pendingInitiative, analysisTopics: analysis.topics, recentUserLengths,
      }));
      s.session.pendingInitiative = null;
      const m = s.messages.find((x) => x.id === userMsg.id);
      m.meta = { ...m.meta, analysis: { tone: analysis.tone, topics: analysis.topics, styleFeedback: analysis.styleFeedback, source: analysis.source, emotionGuess: analysis.userEmotionGuess }, factsAdded: changes.facts.map((f) => f.text) };
    });
  }

  // 5. Решаем, рассказать ли свежую историю из жизни (зависит от инициативы)
  const s = store.state;
  const untold = s.memory.timeline.filter((e) => !e.told);
  const asksAboutHer = /(как (ты|дела|жизнь|поживаешь)|что (у тебя )?нового|расскажи (о себе|что-нибудь)|как прош[её]л)/i.test(userMsg.text);
  const tellEvent = untold.length && (asksAboutHer || Math.random() < s.adaptation.params.initiative * 0.5) ? untold[0] : null;

  // 6. Новости: конкретная (кнопка «Обсудить») или список свежих заголовков
  const newsData = await getNews();
  // Чтобы экономить лимиты бесплатных API, полный список новостей — только когда о них спрашивают
  let news = newsData.items.slice(0, analysis.asksAboutNews ? 5 : 2);
  const focusNews = userMsg.meta?.newsId ? findNews(userMsg.meta.newsId) : null;
  if (focusNews) news = [focusNews, ...news.filter((n) => n.id !== focusNews.id).slice(0, 2)];

  // 7. Промпт и генерация
  const system = buildSystemPrompt(s, { news, tellEvent, userEmotionGuess: analysis.userEmotionGuess });
  let userContent = focusNews ? `${userMsg.text}\n[служебно: собеседник хочет обсудить новость [news:${focusNews.id}] «${focusNews.title}»]` : userMsg.text;
  if (analysis.styleFeedback.length) {
    userContent += `\n[служебно: собеседник просит изменить стиль (${analysis.styleFeedback.map((k) => FEEDBACK_RULES[k]?.label).join(', ')}). Коротко покажи, что услышала, и СРАЗУ следуй новому стилю. Характер не меняй.]`;
  }
  let res;
  try {
    res = await chat({
      messages: [{ role: 'system', content: system }, ...historyForLLM({ messages: history }), { role: 'user', content: userContent }],
      mock: {
        kind: 'reply', userText: userMsg.text, mood: moodLabel(s.mood), analysis, userFacts: s.memory.user, untoldEvent: tellEvent,
        news: focusNews || (analysis.asksAboutNews ? news[0] : null), style: s.adaptation.params,
        knownFacts: s.memory.timeline.filter((e) => e.told),
      },
    });
  } catch (e) {
    store.update((st) => {
      const m = st.messages.find((x) => x.id === userMsg.id);
      m.status = 'failed';
      m.error = e.message;
      m.attempts = e.attempts || [];
    });
    const err = new Error(e.message);
    err.status = 502;
    err.attempts = e.attempts;
    err.messageId = userMsg.id;
    throw err;
  }

  // 8. Сохраняем ответ вместе с объяснением «почему так»
  const text = cleanReply(res.text);
  const newsRefs = extractNewsRefs(text, news);
  // Если обсуждали конкретную новость, источник показываем всегда, даже если модель забыла метку
  if (focusNews && !newsRefs.some((n) => n.id === focusNews.id)) newsRefs.unshift(focusNews);
  const topic = tellEvent?.topic || (newsRefs.length ? 'news' : analysis.topics.find((t) => t !== 'user_life') || 'user_life');
  let reply;
  store.update((st) => {
    const m = st.messages.find((x) => x.id === userMsg.id);
    m.status = 'ok'; delete m.error; delete m.attempts;
    if (tellEvent) { const ev = st.memory.timeline.find((e) => e.id === tellEvent.id); if (ev) ev.told = true; }
    if (tellEvent) st.session.pendingInitiative = { topic: tellEvent.topic, eventId: tellEvent.id };
    else if (newsRefs.length && !focusNews) st.session.pendingInitiative = { topic: 'news', newsId: newsRefs[0].id };
    if (newsRefs.length) for (const n of newsRefs) if (!st.discussedNews.includes(n.id)) st.discussedNews.push(n.id);
    reply = {
      id: uid('a'), role: 'assistant', text, ts: new Date().toISOString(), status: 'ok', replyTo: userMsg.id,
      meta: {
        provider: res.provider, model: res.model, fallbackUsed: res.fallbackUsed, attempts: res.attempts,
        mood: { ...moodLabel(st.mood), valence: st.mood.valence, energy: st.mood.energy },
        moodChanges: changes.mood.map((c) => ({ reason: c.reason, dValence: c.dValence, dEnergy: c.dEnergy })),
        factsAdded: changes.facts.map((f) => f.text),
        usedFacts: st.memory.user.slice(-25).map((f) => f.text),
        adaptationChanges: changes.adaptation.map((c) => ({ target: c.target, before: c.before, after: c.after, reason: c.reason })),
        style: { ...st.adaptation.params },
        tellEventId: tellEvent?.id || null,
        initiative: Boolean(tellEvent),
        newsRefs,
        topic,
        analysisSource: analysis.source,
        emotionGuess: analysis.userEmotionGuess,
      },
    };
    st.messages.push(reply);
    st.session.lastActivityAt = new Date().toISOString();
  });
  return { reply, userMessage: store.state.messages.find((x) => x.id === userMsg.id) };
}

/** 👍/👎 на сообщении Веры. */
export function rateMessage(store, { messageId, rating }) {
  return serialized(async () => {
    let changes = [];
    store.update((s) => {
      const m = s.messages.find((x) => x.id === messageId && x.role === 'assistant');
      if (!m) throw Object.assign(new Error('Сообщение не найдено'), { status: 404 });
      if (m.rating === rating) return;
      m.rating = rating;
      changes = applyRating(s.adaptation, { rating, topic: m.meta?.topic, wasInitiative: m.meta?.initiative });
      m.meta.ratingChanges = changes.map((c) => ({ target: c.target, before: c.before, after: c.after }));
    });
    return { changes };
  });
}

/** Быстрые кнопки стиля. */
export function styleFeedback(store, kind) {
  return serialized(async () => {
    if (!FEEDBACK_RULES[kind]) throw Object.assign(new Error('Неизвестный тип обратной связи'), { status: 400 });
    let changes = [];
    store.update((s) => { changes = applyStyleFeedback(s.adaptation, kind, 'кнопка'); });
    return { changes, limitReached: changes.length === 0 };
  });
}
