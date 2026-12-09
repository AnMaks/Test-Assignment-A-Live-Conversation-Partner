// Свои персонажи пользователя: создание, редактирование, удаление и генерация их жизни.
// Устойчивые черты задаёт пользователь (или AI по описанию — пользователь их проверяет).
// Сюжетные арки придумывает AI один раз при создании; без AI берутся шаблонные арки.
import { chat } from '../llm/client.js';
import { normalizePersona, getCharacter, BUILTIN, g } from './persona.js';
import { createCustomRecord } from './initialState.js';
import { TOPICS } from './adaptation.js';
import { moodLabel } from './mood.js';
import { closeness } from './closeness.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const jsonFrom = (text) => {
  const raw = String(text).match(/\{[\s\S]*\}/)?.[0];
  if (!raw) throw new Error('модель не вернула JSON');
  return JSON.parse(raw);
};

// ---------- Арки ----------

/** Проверка арок от модели: темы из списка, 3–5 шагов, изменение настроения в границах. */
export function validateArcs(raw, persona) {
  const friendIds = new Set((persona.friends || []).map((f) => f.id));
  const arcs = (Array.isArray(raw) ? raw : []).slice(0, 4).map((a, i) => ({
    id: 'a' + (i + 1),
    title: str(a.title, 80),
    topic: a.topic in TOPICS && a.topic !== 'news' && a.topic !== 'user_life' ? a.topic : 'work',
    friend: friendIds.has(a.friend) ? a.friend : null,
    steps: (Array.isArray(a.steps) ? a.steps : []).slice(0, 5).map((s) => ({
      summary: str(s.summary),
      firstPerson: str(s.firstPerson) || null,
      mood: { valence: clamp(num(s.mood?.valence), -0.3, 0.3), energy: clamp(num(s.mood?.energy), -0.3, 0.3) },
      moodReason: str(s.moodReason, 120) || 'событие в жизни',
    })).filter((s) => s.summary),
  })).filter((a) => a.title && a.steps.length >= 3);
  if (arcs.length < 2) throw new Error('модель вернула слишком мало сюжетов');
  return arcs;
}

const ARCS_PROMPT = (p) => `Придумай собственную жизнь персонажа на ближайшие дни: 3 сюжетные линии по 4 шага.
Персонаж: ${p.name}, ${p.age} лет, ${p.gender === 'm' ? 'мужчина' : 'женщина'}, ${p.city}. Работа: ${p.occupation}.
Характер: ${p.traits.join('; ')}. Интересы: ${p.interests.join('; ') || '—'}.
Близкие (id: имя — кто): ${(p.friends || []).map((f) => `${f.id}: ${f.name} — ${f.relation}`).join('; ') || 'нет'}.
Требования:
- линии: одна про работу (topic "work"), одна про близкого человека (topic "friends", поле friend = его id, если близкие есть), одна про увлечение (topic "hobby") или город (topic "city");
- шаги идут строго по порядку и не противоречат друг другу; у каждой линии есть развитие и развязка;
- summary — от третьего лица, 1–2 предложения (например: «${p.shortName} ${g(p, 'получила', 'получил')} заказ…»);
- firstPerson — то же самое от первого лица, живо, как в мессенджере;
- mood — изменение настроения персонажа: valence и energy от -0.3 до 0.3; moodReason — короткая причина;
- обычная бытовая жизнь, без трагедий, без реальных знаменитостей и без выдуманных городских новостей.
Верни ТОЛЬКО JSON: {"arcs":[{"title":"…","topic":"work","friend":null,"steps":[{"summary":"…","firstPerson":"…","mood":{"valence":0.1,"energy":0},"moodReason":"…"}]}]}`;

export async function generateArcs(persona) {
  const res = await chat({
    json: true, temperature: 0.9, maxTokens: 2200,
    messages: [{ role: 'system', content: 'Ты сценарист бытовых историй. Отвечаешь только JSON.' }, { role: 'user', content: ARCS_PROMPT(persona) }],
    mock: { kind: 'none' },
  });
  return { arcs: validateArcs(jsonFrom(res.text).arcs, persona), source: `${res.provider}/${res.model}` };
}

/** Шаблонные арки, если AI недоступен. Формулировки нейтральны к имени и падежам. */
export function templateArcs(p) {
  const name = p.shortName || p.name;
  const f = p.friends?.[0];
  const hobby = p.interests?.[0] || 'новое увлечение';
  const step = (summary, firstPerson, valence, energy, moodReason) => ({ summary, firstPerson, mood: { valence, energy }, moodReason });
  const arcs = [
    {
      id: 'a1', title: 'Важный проект на работе', topic: 'work', friend: null,
      steps: [
        step(`${name}: на работе появился новый крупный проект.`, 'На работе дали новый крупный проект — волнуюсь, но интересно.', 0.15, 0.1, 'новый проект'),
        step(`${name}: проект забуксовал, сроки горят.`, 'Проект забуксовал, сроки горят. Сижу допоздна.', -0.2, -0.2, 'проект буксует'),
        step(`${name}: удалось найти решение, дело пошло.`, 'Кажется, я нашёл выход — дело наконец пошло!'.replace('нашёл', g(p, 'нашла', 'нашёл')), 0.2, 0.1, 'нашлось решение'),
        step(`${name}: проект сдан, его похвалили.`, 'Сдал проект, и его даже похвалили. Выдыхаю.'.replace('Сдал', g(p, 'Сдала', 'Сдал')), 0.25, -0.05, 'проект сдан'),
      ],
    },
    {
      id: 'a2', title: `Увлечение: ${hobby}`, topic: 'hobby', friend: null,
      steps: [
        step(`${name}: решено всерьёз заняться увлечением (${hobby}).`, `Решил${g(p, 'а', '')} всерьёз заняться: ${hobby}. Посмотрим, надолго ли меня хватит.`, 0.1, 0.1, 'новая цель'),
        step(`${name}: первые попытки не очень удачные.`, 'Первые попытки — так себе. Немного обидно.', -0.1, -0.05, 'неудача'),
        step(`${name}: появился первый настоящий успех в увлечении.`, 'Есть первый настоящий успех! Очень радует.', 0.2, 0.15, 'успех в увлечении'),
      ],
    },
  ];
  if (f) {
    arcs.splice(1, 0, {
      id: 'a3', title: `Новости у близкого человека (${f.name})`, topic: 'friends', friend: f.id,
      steps: [
        step(`${f.name} делится важной новостью: впереди большие перемены.`, `${f.name} огорошил${/а$|я$/.test(f.name.split(' ')[0]) ? 'а' : ''} меня новостью: впереди большие перемены.`, 0.05, 0.05, `новость от: ${f.name}`),
        step(`${f.name} сомневается и просит совета у персонажа (${name}).`, `${f.name} сомневается и просит у меня совета. Не знаю, что сказать.`, -0.1, -0.05, 'переживает за близкого'),
        step(`${f.name} принимает решение, и всё складывается хорошо.`, `${f.name} всё-таки решил${/а$|я$/.test(f.name.split(' ')[0]) ? 'а' : ''}ся — и, кажется, всё складывается хорошо.`, 0.2, 0.05, 'у близкого всё хорошо'),
      ],
    });
  }
  return arcs;
}

async function arcsFor(persona) {
  try { return await generateArcs(persona); } catch (e) {
    console.warn('[characters] арки по шаблону:', e.message);
    return { arcs: templateArcs(persona), source: 'template', error: e.message };
  }
}

// ---------- Генерация персонажа по описанию ----------

const PERSONA_PROMPT = `Создай персонажа для дружеской переписки по описанию пользователя. Это вымышленный обычный человек (не знаменитость и не реальное лицо).
Верни ТОЛЬКО JSON с полями:
{"name":"Имя Фамилия","shortName":"Имя","gender":"f или m","age":30,"city":"город","country":"страна","timezone":"IANA, например Europe/Moscow","district":"район","occupation":"работа","bio":"одна фраза для профиля","biography":["2–4 предложения о прошлом"],"traits":["4–6 черт характера"],"habits":["3–5 привычек"],"interests":["3–6 интересов"],"dislikes":["2–3 вещи"],"friends":[{"name":"Имя","relation":"кто это","about":"коротко"}],"pet":null,"voice":["2–4 особенности речи"],"temperament":"cheerful|calm|energetic|melancholic"}
Близких 2–3. pet — либо null, либо {"name":"…","about":"…"}. Пиши по-русски.
Часовой пояс — точный для города: Москва, Петербург, Казань, Нижний Новгород, Минск — Europe/Moscow (Минск — Europe/Minsk); Самара — Europe/Samara; Екатеринбург — Asia/Yekaterinburg; Новосибирск — Asia/Novosibirsk; Владивосток — Asia/Vladivostok.`;

export async function generatePersona(description) {
  const d = str(description, 1000);
  if (d.length < 5) throw Object.assign(new Error('Опишите персонажа хотя бы парой слов'), { status: 400 });
  let res, j;
  try {
    res = await chat({
      json: true, temperature: 0.9, maxTokens: 1400,
      messages: [{ role: 'system', content: PERSONA_PROMPT }, { role: 'user', content: `Описание: «${d}»` }],
      mock: { kind: 'none' },
    });
    j = jsonFrom(res.text);
  } catch (e) {
    throw Object.assign(new Error('Не получилось придумать персонажа: AI не настроен или не ответил. Добавьте ключ в «Настройки AI» или заполните поля вручную.'), { status: 502, attempts: e.attempts });
  }
  return { draft: normalizePersona(j), provider: res.provider, model: res.model };
}

// ---------- CRUD ----------

const newId = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

export async function createCharacter(store, input) {
  const persona = normalizePersona(input);
  const { arcs, source, error } = await arcsFor(persona);
  const id = newId();
  store.update((s) => {
    s.characters[id] = createCustomRecord(id, persona, arcs, source);
    s.activeId = id;
  });
  return { id, arcsSource: source, arcsError: error || null };
}

/** Редактирование своего персонажа. Если поменялись близкие — сюжеты придумываются заново. */
export async function updateCharacter(store, id, input, { regenerateArcs = false } = {}) {
  const ch = getCharacter(store.state, id);
  if (!ch) throw Object.assign(new Error('Персонаж не найден'), { status: 404 });
  if (ch.builtin) throw Object.assign(new Error('Встроенного персонажа менять нельзя — создайте своего'), { status: 403 });
  const persona = normalizePersona(input);
  const friendsChanged = JSON.stringify(persona.friends.map((f) => f.name)) !== JSON.stringify(ch.persona.friends.map((f) => f.name));
  let arcsInfo = null;
  if (regenerateArcs || friendsChanged) arcsInfo = await arcsFor(persona);
  store.update((s) => {
    const rec = s.characters[id];
    rec.persona = persona;
    for (const f of persona.friends) rec.memory.friends[f.id] ||= [];
    if (arcsInfo) {
      // Новые сюжеты начинаются с начала; уже случившиеся события остаются в таймлайне как прошлое
      rec.arcs = arcsInfo.arcs;
      rec.arcsSource = arcsInfo.source;
      rec.stories.progress = Object.fromEntries(arcsInfo.arcs.map((a) => [a.id, 0]));
      for (const ev of rec.memory.timeline) ev.arcId = 'old:' + ev.arcId;
    }
  });
  return { id, arcsRegenerated: Boolean(arcsInfo), arcsSource: arcsInfo?.source || null };
}

export function deleteCharacter(store, id) {
  if (BUILTIN[id]) throw Object.assign(new Error('Встроенного персонажа удалить нельзя'), { status: 403 });
  if (!Object.hasOwn(store.state.characters, id)) throw Object.assign(new Error('Персонаж не найден'), { status: 404 });
  store.update((s) => {
    delete s.characters[id];
    if (s.activeId === id) s.activeId = 'vera';
  });
  return { deleted: id };
}

/** Строка в списке чатов. */
export function characterSummary(state, id) {
  const ch = getCharacter(state, id);
  const p = ch.persona;
  const last = ch.rec.messages.filter((m) => m.role !== 'event').at(-1);
  return {
    id,
    builtin: ch.builtin,
    name: p.name,
    shortName: p.shortName,
    photo: p.photo || null,
    gender: p.gender,
    city: p.city,
    occupation: p.occupation,
    bio: p.bio || '',
    mood: moodLabel(ch.rec.mood, p.gender),
    lastMessage: last ? { role: last.role, text: last.text.replace(/\s*\[news:[a-f0-9]+\]/g, '').slice(0, 120), ts: last.ts, status: last.status } : null,
    untold: ch.rec.memory.timeline.filter((e) => !e.told).length,
    createdAt: ch.rec.createdAt,
    // Для каталога: карточка, «сериалы» из жизни и близость
    age: p.age,
    temperament: p.temperament,
    interests: (p.interests || []).slice(0, 4),
    traits: (p.traits || []).slice(0, 3),
    msgCount: ch.rec.messages.filter((m) => m.role === 'user' || m.role === 'assistant').length,
    closeness: closeness(ch.rec),
    series: (ch.arcs || []).map((a) => {
      const events = ch.rec.memory.timeline.filter((e) => e.arcId === a.id);
      return {
        id: a.id,
        title: a.title,
        total: a.steps.length,
        done: ch.rec.stories.progress[a.id] ?? 0,
        fresh: events.some((e) => !e.told),
        last: events.at(-1)?.text?.slice(0, 140) || null,
      };
    }),
  };
}
