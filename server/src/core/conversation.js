// Сервис диалога: связывает память, настроение, истории, новости, адаптацию и LLM.
// Все функции работают с конкретным персонажем: (store, characterId, ...).
import { chat } from '../llm/client.js';
import { analyzeMessage, isDuplicateFact } from './analyzer.js';
import { applyMoodChange, decayMood, moodFromUserTone, moodLabel } from './mood.js';
import { applyStyleFeedback, applyImplicitSignals, applyRating, FEEDBACK_RULES } from './adaptation.js';
import { advanceStories, stepsForPause } from './stories.js';
import { buildSystemPrompt, friendsNews } from './prompt.js';
import { localTime, characterNow, mentionedFriends, getCharacter, g } from './persona.js';
import { currentRoutine } from './routine.js';
import { getNews, findNews } from '../news/news.js';
import { getWeather } from '../news/weather.js';
import { humanize, BUBBLE_SEP } from './humanize.js';

const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const hoursSince = (iso, now = Date.now()) => (iso ? (now - new Date(iso).getTime()) / 3.6e6 : Infinity);

// Все изменения состояния — строго по очереди, чтобы параллельные запросы не перетирали друг друга.
let queue = Promise.resolve();
export function serialized(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

/** Персонаж или ошибка 404. */
export function requireCharacter(store, id) {
  const ch = getCharacter(store.state, id);
  if (!ch) throw Object.assign(new Error('Персонаж не найден'), { status: 404 });
  return ch;
}

/** Изменить состояние одного персонажа и сохранить. */
function updateRec(store, id, fn) {
  store.update((s) => fn(s.characters[id]));
  return store.state.characters[id];
}

/** История для модели: несколько коротких сообщений персонажа подряд склеиваются через «||» — так модель видит свой формат. */
export function historyForLLM(messages, limit = 12) {
  const out = [];
  let skipsAfter = messages.filter((m) => m.meta?.timeSkip).length;
  for (const m of messages) {
    if (m.meta?.timeSkip) skipsAfter -= 1;
    if ((m.role !== 'user' && m.role !== 'assistant') || m.status === 'failed') continue;
    // Подписываем старые реплики собеседника: иначе его «сегодня» недельной давности модель считает сегодняшним
    const days = skipsAfter + Math.round((Date.now() - new Date(m.ts)) / 864e5);
    const text = m.role === 'user' && days > 0 ? `[служебно: написано ${days} дн. назад] ${m.text}` : m.text;
    const prev = out.at(-1);
    if (prev && prev.role === m.role) prev.content += m.role === 'assistant' ? `
${BUBBLE_SEP}
${text}` : `
${text}`;
    else out.push({ role: m.role, content: text });
  }
  return out.slice(-limit);
}

/** Последние ответы персонажа целиком (несколько сообщений подряд = один ответ), от старых к новым. */
function recentReplies(messages, n = 4) {
  const out = [];
  for (const m of messages) {
    if (m.role === 'event') continue;
    if (m.role !== 'assistant') { out.push(null); continue; }
    if (out.at(-1)) out[out.length - 1] += ' ' + m.text; else out.push(m.text);
  }
  return out.filter(Boolean).slice(-n);
}
const openingOf = (t) => t.replace(/\[news:[a-f0-9]+\]/g, '').trim().split(/\s+/).slice(0, 3).join(' ').replace(/[,.!?…:;]+$/, '');

/** Имена из анкеты: питомец, друзья (первое слово — «Марина Петровна» → «Марина», «Петровна»). */
const personNames = (p) => [p.pet?.name, ...(p.friends || []).map((f) => f.name)].flatMap((n) => String(n || '').split(/\s+/)).filter((n) => n && /^[А-ЯЁ]/.test(n));

/** Кого из близких персонаж упоминал в двух последних ответах — чтобы не возвращаться к ним каждый раз. */
function recentlyMentioned(p, messages) {
  const text = recentReplies(messages, 2).join(' ').toLowerCase();
  const who = [p.pet?.name, ...(p.friends || []).map((f) => f.name)].filter(Boolean);
  return who.filter((n) => text.includes(n.toLowerCase().slice(0, Math.max(3, n.length - 2))));
}

/** Как пишет собеседник: длина и манера последних сообщений — чтобы персонаж отвечал в том же ритме. */
function userStyleHint(messages) {
  const last = messages.filter((m) => m.role === 'user').slice(-4).map((m) => m.text);
  if (!last.length) return null;
  const avg = last.reduce((a, t) => a + t.length, 0) / last.length;
  const lower = last.filter((t) => /^[а-яёa-z]/.test(t)).length >= Math.ceil(last.length / 2);
  const size = avg < 25 ? 'очень коротко' : avg < 80 ? 'коротко' : avg < 250 ? 'средними сообщениями' : 'развёрнуто, длинными сообщениями';
  return `${size} (в среднем ~${Math.round(avg)} символов)${lower ? ', с маленькой буквы, неформально' : ''}`;
}

/** Ответ модели → 1–3 сообщения в переписке. Подробности «почему так ответил» — у последнего. */
function burstMessages(text, { persona, rec, news, idPrefix = 'a', baseMeta = {}, fullMeta = {}, extra = {} }) {
  const bubbles = humanize(cleanReply(text, persona), { recentReplies: recentReplies(rec.messages), style: rec.adaptation.params, names: personNames(persona) });
  const burstId = bubbles.length > 1 ? uid('b') : null;
  const ts = Date.now();
  // Пометка «История из жизни» — на сообщении с самой историей (самом длинном), «Написала первой» — на первом
  const storyIdx = bubbles.reduce((best, b, i) => (b.length > bubbles[best].length ? i : best), 0);
  return bubbles.map((b, i) => {
    const last = i === bubbles.length - 1;
    const refs = extractNewsRefs(b, news);
    return {
      id: uid(idPrefix), role: 'assistant', text: b, ts: new Date(ts + i).toISOString(), status: 'ok', ...extra,
      meta: {
        ...baseMeta, ...(last ? fullMeta : {}), newsRefs: refs,
        ...(burstId ? { burst: { id: burstId, i, n: bubbles.length } } : {}),
        tellEventId: i === storyIdx ? baseMeta.tellEventId || null : null,
        initiative: i === 0 ? Boolean(baseMeta.initiative) : false,
        ...(i !== storyIdx && baseMeta.tellEventId ? { storyRef: baseMeta.tellEventId } : {}),
      },
    };
  });
}

function extractNewsRefs(text, newsList) {
  const ids = [...text.matchAll(/\[news:([a-f0-9]{6,12})\]/g)].map((m) => m[1]);
  return [...new Set(ids)].map((id) => newsList.find((n) => n.id === id) || findNews(id)).filter(Boolean);
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function cleanReply(text, persona) {
  const names = [persona.name, persona.shortName].filter(Boolean).map(escRe).join('|');
  return text.replace(new RegExp(`^(${names})\\s*:\\s*`, 'i'), '').replace(/\*\*/g, '').trim();
}

const moodMeta = (rec, persona) => ({ ...moodLabel(rec.mood, persona.gender), valence: rec.mood.valence, energy: rec.mood.energy });
const mockPersona = (p) => ({ name: p.name, shortName: p.shortName, gender: p.gender, occupation: p.occupation, city: p.city, district: p.district, pet: p.pet, interests: p.interests, bio: p.bio });

/** Первое сообщение от персонажа: он сам поднимает тему. */
async function generateOpener(store, id, { hoursAway = 0, reason = 'session' } = {}) {
  const ch = requireCharacter(store, id);
  const { persona: p, rec } = ch;
  const untold = rec.memory.timeline.filter((e) => !e.told);
  const tellEvent = untold[0] || null;
  const news = (await getNews({ city: p.city })).items.slice(0, 6);
  const firstMeeting = !Number.isFinite(hoursAway);
  // Сам персонаж чаще заводит разговор о городской жизни, а не о политике и войне (обсуждать их можно, если спросят)
  const light = news.filter((n) => !/^(Власть|Политика)$/i.test(n.category || '') && !/СВО|БПЛА|атак|обстрел|мобилиз/i.test(n.title));
  const pool = light.length ? light : news;
  const featuredNews = !tellEvent && !firstMeeting && pool.length ? pool[Math.floor(Math.random() * Math.min(3, pool.length))] : null;
  const weather = await getWeather(p.city);
  const system = buildSystemPrompt(ch, { news: featuredNews ? [featuredNews] : firstMeeting ? [] : news.slice(0, 3), tellEvent, opener: true, weather, recentOpenings: recentReplies(rec.messages).map(openingOf) });
  const res = await chat({
    messages: [
      { role: 'system', content: system },
      ...historyForLLM(rec.messages, 10),
      { role: 'user', content: `[служебно: собеседник открыл чат${firstMeeting ? ', это ваше ПЕРВОЕ знакомство — коротко представься и спроси, как зовут собеседника' : ''}${hoursAway > 1 && hoursAway < 1e6 ? `, не общались около ${Math.round(hoursAway)} ч` : ''}. ${g(p, 'Напиши первой', 'Напиши первым')}.]` },
    ],
    mock: { kind: 'opener', persona: mockPersona(p), mood: moodLabel(rec.mood, p.gender), event: tellEvent, news: featuredNews, userFacts: rec.memory.user, hoursAway, routine: currentRoutine(p, characterNow(rec)), weather },
  });
  const newsRefs = extractNewsRefs(res.text, news);
  let burst = [];
  updateRec(store, id, (s) => {
    if (tellEvent) { const ev = s.memory.timeline.find((e) => e.id === tellEvent.id); if (ev) ev.told = true; }
    s.session.pendingInitiative = tellEvent ? { topic: tellEvent.topic, eventId: tellEvent.id } : newsRefs.length ? { topic: 'news', newsId: newsRefs[0].id } : { topic: 'user_life' };
    burst = burstMessages(res.text, {
      persona: p, rec: s, news,
      baseMeta: { initiative: true, reason, provider: res.provider, model: res.model, mood: moodMeta(s, p), tellEventId: tellEvent?.id || null, topic: s.session.pendingInitiative.topic },
      fullMeta: { fallbackUsed: res.fallbackUsed, attempts: res.attempts, usedFacts: s.memory.user.slice(-25).map((f) => f.text), routine: currentRoutine(p, characterNow(s)).activity, weather: weather?.line || null },
    });
    s.messages.push(...burst);
  });
  return burst;
}

/** Пользователь открыл чат: учитываем паузу (жизнь продолжалась), при необходимости персонаж пишет первым. */
export function openSession(store, id) {
  return serialized(async () => {
    const { persona: p, arcs, rec } = requireCharacter(store, id);
    const hours = hoursSince(rec.session.lastActivityAt);
    const events = [];
    updateRec(store, id, (s) => {
      if (Number.isFinite(hours)) {
        decayMood(s.mood, hours, p.baselineMood);
        const steps = stepsForPause(hours);
        if (steps) events.push(...advanceStories(s, arcs, steps));
        if (hours >= 1) {
          const t = localTime(p);
          if ((t.partOfDay === 'ночь' || t.partOfDay === 'утро') && s.mood.energy > 0.35) {
            applyMoodChange(s.mood, { source: 'time_of_day', reason: t.partOfDay === 'ночь' ? `ночь — ${p.shortName} ${g(p, 'сонная', 'сонный')}` : 'утро, кофе ещё не подействовал', dEnergy: -0.1 });
          }
        }
      }
      if (events.length) {
        s.messages.push({
          id: uid('e'), role: 'event', ts: new Date().toISOString(), status: 'ok',
          text: `Пока вас не было (≈${Math.round(hours)} ч), в жизни персонажа произошло событий: ${events.length}. Подробности — в профиле, вкладка «Истории».`,
          meta: { events: events.map((e) => e.id) },
        });
      }
      s.session.openedAt = new Date().toISOString();
    });
    const r = store.state.characters[id];
    const untold = r.memory.timeline.some((e) => !e.told);
    const lastIsAssistant = r.messages.filter((m) => m.role !== 'event').at(-1)?.role === 'assistant';
    const shouldOpen = r.messages.length === 0
      || (untold && !lastIsAssistant)
      || (hours >= 3 && !lastIsAssistant && Math.random() < r.adaptation.params.initiative);
    let openers = [], error = null;
    if (shouldOpen) {
      try { openers = await generateOpener(store, id, { hoursAway: hours }); } catch (e) { error = e.message; }
    }
    updateRec(store, id, (s) => { s.session.lastActivityAt = new Date().toISOString(); });
    return { opener: openers.at(-1) || null, openers, events, error };
  });
}

/** Кнопка «Прошёл день»: ускоряем жизнь персонажа для демонстрации. */
export function skipTime(store, id) {
  return serialized(async () => {
    const { persona: p, arcs } = requireCharacter(store, id);
    let events = [];
    updateRec(store, id, (s) => {
      decayMood(s.mood, 12, p.baselineMood);
      events = advanceStories(s, arcs, 1);
      s.stories.dayOffset = (s.stories.dayOffset || 0) + 1;
      const today = localTime(p, characterNow(s)).text.replace(/\s+в\s+\d.*$/, '');
      s.messages.push({
        id: uid('e'), role: 'event', ts: new Date().toISOString(), status: 'ok',
        text: events.length
          ? `⏩ Прошёл день, у персонажа теперь ${today}. История «${events[0].arcTitle}», шаг ${events[0].step}/${events[0].totalSteps}.`
          : `⏩ Прошёл день, у персонажа теперь ${today}. Все истории уже завершены — их можно сбросить в профиле.`,
        meta: { events: events.map((e) => e.id), timeSkip: true },
      });
    });
    let openers = [], error = null;
    try { openers = await generateOpener(store, id, { hoursAway: 24, reason: 'time_skip' }); } catch (e) { error = e.message; }
    updateRec(store, id, (s) => { s.session.lastActivityAt = new Date().toISOString(); });
    return { events, opener: openers.at(-1) || null, openers, error };
  });
}

/** Сообщение пользователя. Сохраняется ДО обращения к LLM — при сбое переписка не теряется. */
export function sendMessage(store, id, { text, newsId = null, channel = 'web' }) {
  return serialized(async () => {
    requireCharacter(store, id);
    const userMsg = { id: uid('u'), role: 'user', text: text.trim(), ts: new Date().toISOString(), status: 'pending', meta: { newsId, channel: channel === 'telegram' ? 'telegram' : 'web' } };
    updateRec(store, id, (s) => { s.messages.push(userMsg); });
    return respond(store, id, userMsg.id);
  });
}

export function retryMessage(store, id, messageId) {
  return serialized(() => respond(store, id, messageId, { retry: true }));
}

async function respond(store, id, userMsgId, { retry = false } = {}) {
  const ch = requireCharacter(store, id);
  const { persona: p, rec } = ch;
  const userMsg = rec.messages.find((m) => m.id === userMsgId && m.role === 'user');
  if (!userMsg) throw Object.assign(new Error('Сообщение не найдено'), { status: 404 });
  const history = rec.messages.filter((m) => m.ts < userMsg.ts);

  // 1. Анализ реплики (не критичен: при сбое — эвристики)
  const analysis = await analyzeMessage(userMsg.text, { knownFacts: rec.memory.user.map((f) => f.text), history, persona: p });

  // 2–4. Память, настроение, адаптация. При повторной попытке не применяем повторно.
  const changes = { facts: [], mood: [], adaptation: [] };
  if (!retry) {
    updateRec(store, id, (s) => {
      for (const f of analysis.newFacts) {
        if (!isDuplicateFact(f, s.memory.user)) {
          const fact = { id: uid('f'), text: f, ts: new Date().toISOString(), dayOffset: s.stories.dayOffset || 0, sourceMsgId: userMsg.id };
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
  const s = store.state.characters[id];
  const untold = s.memory.timeline.filter((e) => !e.told);
  const asksAbout = /(как (ты|дела|жизнь|поживаешь)|что (у тебя )?нового|расскажи (о себе|что-нибудь)|как прош[её]л)/i.test(userMsg.text);
  // Спросили о ком-то из близких — рассказываем событие именно о нём, если оно есть
  const askedFriends = mentionedFriends(p, userMsg.text);
  const friendEvent = untold.find((e) => askedFriends.some((f) => f.id === e.friend));
  const tellEvent = friendEvent || (!askedFriends.length && untold.length && (asksAbout || Math.random() < s.adaptation.params.initiative * 0.5) ? untold[0] : null);

  // 6. Новости города персонажа: конкретная (кнопка «Обсудить») или список свежих заголовков
  const newsData = await getNews({ city: p.city });
  // Чтобы экономить лимиты бесплатных API, полный список новостей — только когда о них спрашивают
  let news = newsData.items.slice(0, analysis.asksAboutNews ? 5 : 2);
  const focusNews = userMsg.meta?.newsId ? findNews(userMsg.meta.newsId) : null;
  if (focusNews) news = [focusNews, ...news.filter((n) => n.id !== focusNews.id).slice(0, 2)];

  // 7. Промпт и генерация
  const weather = await getWeather(p.city);
  const routine = currentRoutine(p, characterNow(s));
  const system = buildSystemPrompt({ ...ch, rec: s }, {
    news, tellEvent, userEmotionGuess: analysis.userEmotionGuess, weather,
    userStyle: userStyleHint(s.messages), recentOpenings: recentReplies(s.messages).map(openingOf),
    greeted: history.some((m) => m.role === 'assistant'),
    avoidMentions: recentlyMentioned(p, s.messages),
  });
  let userContent = focusNews ? `${userMsg.text}\n[служебно: собеседник хочет обсудить новость [news:${focusNews.id}] «${focusNews.title}»]` : userMsg.text;
  if (analysis.styleFeedback.length) {
    userContent += `\n[служебно: собеседник просит изменить стиль (${analysis.styleFeedback.map((k) => FEEDBACK_RULES[k]?.label).join(', ')}). Коротко покажи, что ${g(p, 'услышала', 'услышал')}, и СРАЗУ следуй новому стилю. Характер не меняй.]`;
  }
  if (askedFriends.length) {
    userContent += `\n[служебно: о близких известно только это, новых событий не придумывай:\n${friendsNews(p, s, askedFriends)}]`;
  }
  let res;
  try {
    res = await chat({
      messages: [{ role: 'system', content: system }, ...historyForLLM([...history, { ...userMsg, status: 'ok', text: userContent }], 13)],
      mock: {
        kind: 'reply', persona: mockPersona(p), userText: userMsg.text, mood: moodLabel(s.mood, p.gender), analysis, userFacts: s.memory.user, untoldEvent: tellEvent,
        news: focusNews || (analysis.asksAboutNews ? news[0] : null), style: s.adaptation.params,
        knownFacts: s.memory.timeline.filter((e) => e.told), routine, weather,
      },
    });
  } catch (e) {
    updateRec(store, id, (st) => {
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
  const newsRefs = extractNewsRefs(res.text, news);
  // Если обсуждали конкретную новость, источник показываем всегда, даже если модель забыла метку
  if (focusNews && !newsRefs.some((n) => n.id === focusNews.id)) newsRefs.unshift(focusNews);
  const topic = tellEvent?.topic || (newsRefs.length ? 'news' : analysis.topics.find((t) => t !== 'user_life') || 'user_life');
  let burst = [];
  const r = updateRec(store, id, (st) => {
    const m = st.messages.find((x) => x.id === userMsg.id);
    m.status = 'ok'; delete m.error; delete m.attempts;
    if (tellEvent) { const ev = st.memory.timeline.find((e) => e.id === tellEvent.id); if (ev) ev.told = true; }
    if (tellEvent) st.session.pendingInitiative = { topic: tellEvent.topic, eventId: tellEvent.id };
    else if (newsRefs.length && !focusNews) st.session.pendingInitiative = { topic: 'news', newsId: newsRefs[0].id };
    if (newsRefs.length) for (const n of newsRefs) if (!st.discussedNews.includes(n.id)) st.discussedNews.push(n.id);
    burst = burstMessages(res.text, {
      persona: p, rec: st, news, extra: { replyTo: userMsg.id },
      baseMeta: { provider: res.provider, model: res.model, mood: moodMeta(st, p), topic, channel: userMsg.meta?.channel || 'web', tellEventId: tellEvent?.id || null, initiative: Boolean(tellEvent) },
      fullMeta: {
        fallbackUsed: res.fallbackUsed, attempts: res.attempts, routine: routine.activity, weather: weather?.line || null,
        moodChanges: changes.mood.map((c) => ({ reason: c.reason, dValence: c.dValence, dEnergy: c.dEnergy })),
        factsAdded: changes.facts.map((f) => f.text),
        usedFacts: st.memory.user.slice(-25).map((f) => f.text),
        adaptationChanges: changes.adaptation.map((c) => ({ target: c.target, before: c.before, after: c.after, reason: c.reason })),
        style: { ...st.adaptation.params },
        analysisSource: analysis.source,
        emotionGuess: analysis.userEmotionGuess,
      },
    });
    // Источник обсуждаемой новости показываем, даже если модель забыла метку
    if (focusNews && !burst.some((b) => b.meta.newsRefs.some((n) => n.id === focusNews.id))) burst.at(-1).meta.newsRefs.unshift(focusNews);
    st.messages.push(...burst);
    st.session.lastActivityAt = new Date().toISOString();
  });
  return { reply: burst.at(-1), replies: burst, userMessage: r.messages.find((x) => x.id === userMsg.id) };
}

/** 👍/👎 на сообщении персонажа. */
export function rateMessage(store, id, { messageId, rating }) {
  return serialized(async () => {
    requireCharacter(store, id);
    let changes = [];
    updateRec(store, id, (s) => {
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
export function styleFeedback(store, id, kind) {
  return serialized(async () => {
    requireCharacter(store, id);
    if (!FEEDBACK_RULES[kind]) throw Object.assign(new Error('Неизвестный тип обратной связи'), { status: 400 });
    let changes = [];
    updateRec(store, id, (s) => { changes = applyStyleFeedback(s.adaptation, kind, 'кнопка'); });
    return { changes, limitReached: changes.length === 0 };
  });
}
