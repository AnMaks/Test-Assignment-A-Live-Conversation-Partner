// Анализ реплики пользователя: факты о нём, тон, темы, просьбы о стиле.
// Основной путь — LLM в JSON-режиме; эвристики работают всегда (как страховка и как
// источник для mock-провайдера), а их результаты объединяются с ответом модели.
import { chat } from '../llm/client.js';
import { TOPICS, FEEDBACK_RULES } from './adaptation.js';

const TONES = ['warm', 'funny', 'sad', 'rude', 'excited', 'neutral'];

// В JS \b не работает с кириллицей, поэтому границы слова задаём через Unicode-lookaround.
const W = (src, flags = 'iu') => new RegExp(src.replaceAll('<B>', '(?<!\\p{L})').replaceAll('<E>', '(?!\\p{L})'), flags);

const FACT_PATTERNS = [
  W('<B>[Мм]еня зовут\\s+\\p{Lu}[\\p{Ll}-]+', 'u'),
  W('<B>[Яя]\\s+\\p{Lu}\\p{Ll}{2,}(?=\\s*(?:[,.!)]|$))', 'u'), // «привет, я Андрей»
  W('<B>[Мм]не\\s+\\d{1,2}\\s+(год|года|лет)<E>', 'u'),
  W('<B>я\\s+(работаю|учусь|живу|переехал|переехала|родился|родилась)<E>[^.!?,]{2,60}'),
  W('<B>я\\s+(люблю|обожаю|ненавижу|не люблю|увлекаюсь|занимаюсь)<E>[^.!?,]{2,60}'),
  W('<B>у меня\\s+(есть\\s+)?(собака|пёс|кот|кошка|сын|дочь|дети|ребёнок|муж|жена|девушка|парень|брат|сестра|машина|велосипед|экзамен|собеседование|день рождения|отпуск)<E>[^.!?,]{0,50}'),
  W('<B>я\\s+(программист|дизайнер|врач|учитель|студент|студентка|инженер|менеджер|разработчик)<E>[^.!?,]{0,40}'),
  W('<B>я из\\s+\\p{Lu}[^.!?,]{1,30}', 'u'),
];

const TONE_WORDS = {
  rude: W('<B>(дура|тупая|заткнись|бесишь|идиот|отстань|глупая)<E>'),
  sad: W('(грустно|плохо|устал|тяжело|тяжёл|тяжел|одиноко|печаль|депресс|расстро|не очень|паршиво|тоскливо|болею|довели|достали|вымотал|нет сил)'),
  funny: W('(ахах|хаха|лол|😂|🤣|ржу|смешно)'),
  excited: W('(<B>ура<E>|класс!|супер|круто!|получилось|<B>сдал|наконец-то|!!!)'),
  warm: W('(спасибо|<B>рада?<E>|приятно|мило|обнимаю|❤|😊|привет)'),
};

const TOPIC_WORDS = {
  work: W('(работ|рису|обложк|иллюстр|скетч|художни|заказ|клиент|проект|дедлайн|офис|смен[аеуы]|<B>арт)'),
  city: W('(петербург|питер|<B>спб<E>|<B>нев[аыу]<E>|метро|улиц|двор|прогул|погод|карповк|<B>мост)'),
  friends: W('(сосед|<B>друг|<B>друз|подруг|<B>кот<E>|кошк|собак|питом|родител|<B>мам|<B>пап|брат|сестр)'),
  news: W('(новост|слышал|произошл|пишут|в городе|<B>сми<E>|стать)'),
  hobby: W('(музык|групп|фестивал|концерт|песн|барабан|хобби|увлеч|игр|кино|фильм|книг|спорт|бег|велосипед|настолк|рыбал|готов)'),
  user_life: W('<B>(я|мне|меня|мой|моя|у меня)<E>'),
};

const STYLE_WORDS = {
  shorter: W('(короче|покороче|кратко|меньше текста|слишком длинно|многобукв)'),
  longer: W('((пиши|отвечай|говори) (по)?подробнее|(пиши|отвечай) длиннее|слишком коротко)'),
  more_humor: W('(больше юмора|шути больше|пошути|повеселее)'),
  serious: W('(серьёзнее|серьезнее|без шуток|не шути)'),
  fewer_questions: W('(меньше вопрос|без вопрос|не задавай вопрос|хватит спрашивать|перестань спрашивать)'),
  more_questions: W('(спрашивай больше|задавай (мне )?вопрос)'),
  less_initiative: W('(не рассказывай о себе|меньше о себе|не навязывай)'),
  more_initiative: W('(рассказывай о себе|расскажи о себе больше)'),
};

const VERB_3RD = {
  работаю: 'работает', учусь: 'учится', живу: 'живёт', люблю: 'любит', обожаю: 'обожает', ненавижу: 'ненавидит',
  увлекаюсь: 'увлекается', занимаюсь: 'занимается', переехал: 'переехал', переехала: 'переехала', родился: 'родился', родилась: 'родилась',
  программист: 'программист', дизайнер: 'дизайнер', врач: 'врач', учитель: 'учитель', студент: 'студент', студентка: 'студентка',
  инженер: 'инженер', менеджер: 'менеджер', разработчик: 'разработчик',
};

/** «я работаю врачом» → «Работает врачом» — чтобы факты в памяти читались одинаково. */
function normalizeFact(s) {
  return s
    .trim()
    .replace(W('^меня зовут'), 'Зовут')
    .replace(W('^[Яя]\\s+(?=\\p{Lu}\\p{Ll}+$)', 'u'), 'Зовут ')
    .replace(W('^мне (\\d+)'), 'Возраст: $1')
    .replace(W('^я из'), 'Родом из')
    .replace(W('^у меня (есть )?'), 'Есть ')
    .replace(W('^я\\s+(не\\s+)?(\\p{L}+)'), (m, neg, verb) => (neg || '') + (VERB_3RD[verb.toLowerCase()] || verb))
    .replace(/^\p{Ll}/u, (c) => c.toUpperCase());
}

export function heuristicAnalysis(text, persona = null) {
  // Убираем просьбы о стиле, чтобы «покороче» не путалось с фактами
  const newFacts = [];
  for (const re of FACT_PATTERNS) {
    const m = text.match(re);
    if (m) newFacts.push(normalizeFact(m[0]));
  }
  let tone = 'neutral';
  for (const t of ['rude', 'sad', 'funny', 'excited', 'warm']) if (TONE_WORDS[t].test(text)) { tone = t; break; }
  const topics = Object.entries(TOPIC_WORDS).filter(([, re]) => re.test(text)).map(([k]) => k);
  // Имена близких конкретного персонажа (и питомца) — тоже тема «друзья»
  const names = [...(persona?.friends || []).map((f) => f.name), persona?.pet?.name].filter(Boolean)
    .map((n) => n.split(/\s+/)[0].slice(0, Math.max(3, n.split(/\s+/)[0].length - 1)).toLowerCase());
  if (!topics.includes('friends') && names.some((n) => text.toLowerCase().includes(n))) topics.push('friends');
  const styleFeedback = Object.entries(STYLE_WORDS).filter(([, re]) => re.test(text)).map(([k]) => k);
  return {
    newFacts,
    tone,
    topics,
    styleFeedback,
    userEmotionGuess: tone === 'sad' ? 'возможно, грустно или тяжело' : tone === 'excited' ? 'возможно, радуется' : null,
    asksAboutNews: TOPIC_WORDS.news.test(text),
    source: 'heuristics',
  };
}

const ANALYSIS_PROMPT = `Ты — модуль анализа реплик в чате. Проанализируй ОДНО сообщение пользователя (только его, без учёта прошлых реплик) и верни ТОЛЬКО один JSON-объект без пояснений.
Поля:
- newFacts: массив коротких устойчивых фактов о пользователе ('Зовут Андрей', 'Есть собака по кличке Рекс'). Только то, что он явно сказал о СЕБЕ. Иначе [].
- tone: одно из ${TONES.map((t) => `"${t}"`).join(', ')}.
- topics: массив из ${Object.keys(TOPICS).map((t) => `"${t}"`).join(', ')}.
- styleFeedback: массив из ${Object.keys(FEEDBACK_RULES).map((t) => `"${t}"`).join(', ')} — ТОЛЬКО если пользователь явно просит изменить МАНЕРУ общения в целом (не путать с «расскажи подробнее про X»). Иначе [].
- userEmotionGuess: строка с осторожной гипотезой ('возможно, устал') или null.
- asksAboutNews: true или false.
Пример ответа: {"newFacts":["Работает врачом"],"tone":"sad","topics":["user_life"],"styleFeedback":[],"userEmotionGuess":"возможно, устал после смены","asksAboutNews":false}
Не выдумывай факты. Уже известные факты не повторяй: KNOWN`;

export async function analyzeMessage(text, { knownFacts = [], history = [], persona = null } = {}) {
  const h = heuristicAnalysis(text, persona);
  const lastReply = history.filter((m) => m.role === 'assistant').at(-1)?.text;
  try {
    const res = await chat({
      json: true,
      purpose: 'analysis',
      temperature: 0.1,
      maxTokens: 300,
      messages: [
        // Историю не передаём отдельными репликами: иначе модель приписывает последнему сообщению старые просьбы.
        // Достаточно последней реплики персонажа как контекста (чтобы понять ответы вида «да, слышал»).
        { role: 'system', content: ANALYSIS_PROMPT.replace('KNOWN', JSON.stringify(knownFacts.slice(-20)))
          + (lastReply ? `
Контекст (НЕ анализировать): предыдущая реплика собеседника: «${lastReply.slice(0, 300)}»` : '') },
        { role: 'user', content: `Сообщение для анализа: «${text}»` },
      ],
      mock: { kind: 'analysis', analysis: h },
    });
    if (res.provider === 'mock') return h;
    const raw = res.text.match(/\{[\s\S]*\}/)?.[0];
    if (!raw) throw new Error('модель не вернула JSON');
    const j = JSON.parse(raw);
    const arr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
    return {
      newFacts: arr(j.newFacts).slice(0, 5),
      tone: TONES.includes(j.tone) ? j.tone : h.tone,
      topics: [...new Set([...arr(j.topics).filter((t) => t in TOPICS), ...h.topics])],
      // Просьбы о стиле берём у модели: она отличает «расскажи подробнее про X» от «пиши подробнее»
      styleFeedback: [...new Set(arr(j.styleFeedback).filter((t) => t in FEEDBACK_RULES))],
      userEmotionGuess: typeof j.userEmotionGuess === 'string' ? j.userEmotionGuess : null,
      asksAboutNews: Boolean(j.asksAboutNews) || h.asksAboutNews,
      source: res.provider,
    };
  } catch (e) {
    // Анализ — не критичная часть: при сбое продолжаем на эвристиках
    return { ...h, error: e.message };
  }
}

/** Убираем дубли фактов (нечувствительно к регистру и пунктуации). */
export function isDuplicateFact(fact, known) {
  const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
  const f = norm(fact);
  if (!f) return true;
  return known.some((k) => { const n = norm(k.text); return n === f || n.includes(f) || f.includes(n); });
}
