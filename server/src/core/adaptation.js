// Адаптация стиля общения. Меняет ТОЛЬКО параметры стиля в жёстких границах.
// Личность (persona) адаптация не трогает: персонаж остаётся ироничной и прямолинейной,
// даже если пользователь просит «серьёзнее» — юмор просто станет реже.

export const PARAMS = {
  initiative: { label: 'Инициатива', hint: 'как часто персонаж сам поднимает темы', start: 0.6, min: 0.2, max: 0.9 },
  verbosity: { label: 'Длина ответов', hint: 'короче ↔ подробнее', start: 0.5, min: 0.2, max: 0.8 },
  humor: { label: 'Юмор', hint: 'серьёзнее ↔ больше шуток', start: 0.6, min: 0.3, max: 0.9 },
  questions: { label: 'Вопросы', hint: 'как часто персонаж задаёт встречные вопросы', start: 0.5, min: 0.2, max: 0.8 },
};

export const TOPICS = {
  work: 'работа и дела',
  city: 'город и прогулки',
  friends: 'друзья и близкие',
  news: 'новости города',
  hobby: 'увлечения',
  user_life: 'жизнь собеседника',
};
export const TOPIC_LIMITS = { start: 1, min: 0.3, max: 2 };

/** Быстрые кнопки обратной связи → изменения параметров. */
export const FEEDBACK_RULES = {
  shorter: { param: 'verbosity', delta: -0.15, label: 'Короче' },
  longer: { param: 'verbosity', delta: +0.15, label: 'Подробнее' },
  more_humor: { param: 'humor', delta: +0.15, label: 'Больше юмора' },
  serious: { param: 'humor', delta: -0.15, label: 'Серьёзнее' },
  fewer_questions: { param: 'questions', delta: -0.15, label: 'Меньше вопросов' },
  more_questions: { param: 'questions', delta: +0.15, label: 'Больше вопросов' },
  less_initiative: { param: 'initiative', delta: -0.15, label: 'Реже предлагай темы' },
  more_initiative: { param: 'initiative', delta: +0.15, label: 'Чаще рассказывай о себе' },
};

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const round = (v) => Math.round(v * 100) / 100;

export function defaultAdaptation() {
  return {
    params: Object.fromEntries(Object.entries(PARAMS).map(([k, p]) => [k, p.start])),
    topicWeights: Object.fromEntries(Object.keys(TOPICS).map((k) => [k, TOPIC_LIMITS.start])),
    log: [], // {id, ts, signal, reason, target, before, after}
  };
}

function logChange(ad, { signal, reason, target, before, after }) {
  if (before === after) return null;
  const entry = {
    id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    ts: new Date().toISOString(),
    signal, reason, target, before, after,
  };
  ad.log.push(entry);
  if (ad.log.length > 200) ad.log.splice(0, ad.log.length - 200);
  return entry;
}

export function changeParam(ad, param, delta, signal, reason) {
  const p = PARAMS[param];
  if (!p) return null;
  const before = ad.params[param];
  const after = round(clamp(before + delta, p.min, p.max));
  ad.params[param] = after;
  return logChange(ad, { signal, reason, target: param, before, after });
}

export function changeTopic(ad, topic, delta, signal, reason) {
  if (!(topic in TOPICS)) return null;
  const before = ad.topicWeights[topic];
  const after = round(clamp(before + delta, TOPIC_LIMITS.min, TOPIC_LIMITS.max));
  ad.topicWeights[topic] = after;
  return logChange(ad, { signal, reason, target: 'topic:' + topic, before, after });
}

/** Явная кнопка стиля (или просьба, распознанная анализатором). */
export function applyStyleFeedback(ad, kind, signal = 'кнопка') {
  const r = FEEDBACK_RULES[kind];
  if (!r) return [];
  return [changeParam(ad, r.param, r.delta, signal, `«${r.label}»`)].filter(Boolean);
}

/** 👍 / 👎 на конкретном сообщении персонажа. */
export function applyRating(ad, { rating, topic, wasInitiative }) {
  const out = [];
  if (rating > 0) {
    if (topic) out.push(changeTopic(ad, topic, +0.1, '👍', `понравился ответ на тему «${TOPICS[topic]}»`));
    if (wasInitiative) out.push(changeParam(ad, 'initiative', +0.03, '👍', 'понравилась тема, которую персонаж поднял сам'));
  } else if (rating < 0) {
    if (topic) out.push(changeTopic(ad, topic, -0.15, '👎', `не понравился ответ на тему «${TOPICS[topic]}»`));
    if (wasInitiative) out.push(changeParam(ad, 'initiative', -0.05, '👎', 'не понравилась тема, которую персонаж поднял сам'));
  }
  return out.filter(Boolean);
}

/**
 * Неявные сигналы: как пользователь отреагировал на тему, которую персонаж поднял сам,
 * и какой длины он пишет.
 */
export function applyImplicitSignals(ad, { userText, pendingInitiative, analysisTopics = [], recentUserLengths = [] }) {
  const out = [];
  const len = userText.trim().length;
  if (pendingInitiative?.topic) {
    const t = pendingInitiative.topic;
    // Вовлечённость: пользователь продолжил тему. Игнор: ответил односложно или ушёл в другую тему.
    const onTopic = analysisTopics.includes(t);
    const otherTopic = analysisTopics.some((x) => x !== t && x !== 'user_life');
    const engaged = onTopic && len >= 20;
    const ignored = !onTopic && (len < 25 || otherTopic);
    if (engaged) {
      out.push(changeTopic(ad, t, +0.1, 'вовлечённость', `поддержал тему «${TOPICS[t]}», которую поднял персонаж`));
      out.push(changeParam(ad, 'initiative', +0.02, 'вовлечённость', 'инициатива персонажа встречена с интересом'));
    } else if (ignored) {
      out.push(changeTopic(ad, t, -0.05, 'игнор темы', `не поддержал тему «${TOPICS[t]}» (ответил коротко или о другом)`));
      out.push(changeParam(ad, 'initiative', -0.03, 'игнор темы', 'инициатива персонажа осталась без отклика'));
    }
  }
  // Пользователь стабильно пишет коротко → персонаж тоже чуть сокращает ответы (не ниже 0.35)
  const lens = [...recentUserLengths, len].slice(-5);
  if (lens.length >= 4) {
    const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
    if (avg < 35 && ad.params.verbosity > 0.35) {
      out.push(changeParam(ad, 'verbosity', -0.03, 'длина реплик', `собеседник пишет коротко (в среднем ${Math.round(avg)} симв.)`));
    } else if (avg > 220 && ad.params.verbosity < 0.65) {
      out.push(changeParam(ad, 'verbosity', +0.03, 'длина реплик', `собеседник пишет развёрнуто (в среднем ${Math.round(avg)} симв.)`));
    }
  }
  return out.filter(Boolean);
}

/** Перевод чисел в конкретные инструкции для модели. */
export function styleInstructions(ad) {
  const { initiative, verbosity, humor, questions } = ad.params;
  const lines = [];
  if (verbosity <= 0.35) lines.push('Отвечай очень коротко: 1–2 предложения.');
  else if (verbosity < 0.6) lines.push('Отвечай коротко: 2–4 предложения.');
  else lines.push('Можно отвечать развёрнуто: до 6–7 предложений, с деталями.');
  if (humor <= 0.45) lines.push('Шути редко, держись спокойного тона (но ирония — часть характера, совсем её не убирай).');
  else if (humor < 0.75) lines.push('Лёгкий юмор уместен.');
  else lines.push('Шути охотно, самоирония приветствуется.');
  if (questions <= 0.35) lines.push('Почти не задавай встречных вопросов — максимум один за несколько сообщений.');
  else if (questions < 0.65) lines.push('Иногда задавай встречный вопрос, не в каждом сообщении.');
  else lines.push('Проявляй любопытство: часто задавай собеседнику вопросы.');
  if (initiative <= 0.4) lines.push('Сама новые темы почти не поднимай, следуй за собеседником.');
  else if (initiative < 0.7) lines.push('Иногда сама рассказывай о своей жизни или предлагай тему.');
  else lines.push('Часто проявляй инициативу: рассказывай о своём дне, друзьях, новостях.');
  const fav = Object.entries(ad.topicWeights).sort((a, b) => b[1] - a[1]);
  const liked = fav.filter(([, w]) => w >= 1.2).map(([k]) => TOPICS[k]);
  const disliked = fav.filter(([, w]) => w <= 0.7).map(([k]) => TOPICS[k]);
  if (liked.length) lines.push('Собеседнику особенно интересны темы: ' + liked.join(', ') + '.');
  if (disliked.length) lines.push('Реже заводи сама темы: ' + disliked.join(', ') + '.');
  return lines;
}

/** Выбор темы для собственной инициативы с учётом весов. */
export function pickWeightedTopic(ad, candidates, rnd = Math.random) {
  const items = candidates.map((c) => ({ c, w: ad.topicWeights[c.topic] ?? 1 }));
  const total = items.reduce((s, i) => s + i.w, 0);
  if (!total) return null;
  let r = rnd() * total;
  for (const i of items) { r -= i.w; if (r <= 0) return i.c; }
  return items[items.length - 1].c;
}
