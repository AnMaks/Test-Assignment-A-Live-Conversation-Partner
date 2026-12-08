// Офлайн-«модель»: шаблонные ответы на основе того же контекста, что получает настоящая LLM.
// Нужна, чтобы проект запускался и проверялся без ключей и при недоступности сервисов.
// Ответы проще, чем у LLM, но используют память, настроение, истории и новости.

const pick = (arr, seed = Math.random()) => arr[Math.floor(seed * arr.length) % arr.length];

const moodOpeners = {
  excited: ['Слушай, у меня сегодня прям подъём!', 'Я сегодня на волне, честно.'],
  happy: ['Привет-привет!', 'О, рада тебя видеть.'],
  calm: ['Привет. Сижу с кофе на подоконнике.', 'Привет, у меня тихий вечер.'],
  tired: ['Привет… я немного выжатая сегодня.', 'Ох, привет. Я как варёная макаронина.'],
  neutral: ['Привет.', 'Привет, как ты?'],
  irritated: ['Привет. Сразу предупреждаю: я немного на взводе.', 'Привет. День, мягко говоря, так себе.'],
  sad: ['Привет… у меня немного грустно сегодня.', 'Привет. Честно — настроение не очень.'],
};

const lc = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const q = (title) => (/^[«"]/.test(title) ? title : `«${title}»`);

/** Пересказ события от первого лица: «Вера устала» → «Я устала». */
function shortStory(ev) {
  return ev.text
    .replace(/Вере/g, 'мне').replace(/Веру/g, 'меня').replace(/Верой/g, 'мной').replace(/Веры/g, 'меня')
    .replace(/Вера/g, 'я')
    .replace(/(^|[.!?]\s+)я /g, (m, p) => p + 'Я ');
}

export function mockReply(ctx) {
  if (ctx.kind === 'analysis') return JSON.stringify(ctx.analysis || {});
  if (ctx.kind === 'opener') return opener(ctx);
  return reply(ctx);
}

function opener({ mood, event, news, userFacts = [], hoursAway }) {
  const first = !Number.isFinite(hoursAway);
  const parts = first
    ? ['Привет! Я Вера — рисую книжки и картинки, живу на Петроградке с котом Пикселем. Давай знакомиться: как тебя зовут?']
    : [pick(moodOpeners[mood?.id] || moodOpeners.neutral)];
  if (!first && hoursAway > 6) parts.push('Давно не болтали!');
  if (event) parts.push(`Новость из моей жизни: ${shortStory(event)}`);
  else if (news && !first) parts.push(`Видела новость: ${q(news.title)} [news:${news.id}]. Ты слышал(а)? Я сама толком не знаю подробностей, только заголовок.`);
  if (userFacts.length && (!event || Math.random() < 0.5)) {
    const f = userFacts[Math.floor(Math.random() * userFacts.length)];
    parts.push(pick([`Кстати, я помню: ${lc(f.text)}. Как с этим дела?`, `Слушай, ты же говорил(а): «${lc(f.text)}» — что-нибудь новое?`]));
  }
  return parts.join(' ');
}

function reply({ userText = '', mood, analysis = {}, userFacts = [], untoldEvent, news, style = {}, knownFacts = [] }) {
  const t = userText.toLowerCase();
  const out = [];
  const short = (style.verbosity ?? 0.5) < 0.35;

  if (analysis.styleFeedback?.length) out.push('Поняла, учту. Но характер свой не переделаю, сразу говорю 🙂');
  if (analysis.newFacts?.length) {
    out.push(pick([`Запомню: ${lc(analysis.newFacts[0])}.`, `О, ${lc(analysis.newFacts[0])} — это интересно.`]));
  }
  if (analysis.tone === 'sad') out.push('Мне кажется, тебе сейчас непросто — или я ошибаюсь? Если хочешь, расскажи.');
  if (analysis.tone === 'rude') out.push('Эй, давай без резкостей. Я не против спора, но по-человечески.');
  if (analysis.tone === 'funny' && (style.humor ?? 0.6) > 0.4) out.push('Ха, смешно. Пиксель бы тоже оценил.');

  if (/что ты (помнишь|знаешь) обо мне|помнишь меня|что я тебе рассказ/.test(t)) {
    out.push(userFacts.length
      ? 'Помню вот что: ' + userFacts.slice(-4).map((f) => f.text).join('; ') + '.'
      : 'Честно, пока почти ничего — ты мне о себе ещё не рассказывал(а).');
  } else if (news && /новост|слышал|что там|в городе|произошло/.test(t)) {
    out.push(`Вот что пишут: ${q(news.title)} [news:${news.id}]. Я знаю только то, что в заголовке и анонсе, так что подробности лучше смотреть в источнике.`);
    if (news.summary) out.push('Если коротко: ' + news.summary.slice(0, 160) + (news.summary.length > 160 ? '…' : ''));
  } else if (/(как|что) (у тебя|ты).*(дела|нового|жизнь|поживаешь)|как ты\??$|что нового/.test(t)) {
    if (untoldEvent) out.push('Да вот: ' + shortStory(untoldEvent));
    else if (knownFacts.length) out.push('Всё по-старому: ' + shortStory(knownFacts[knownFacts.length - 1]).slice(0, 180));
    else out.push(pick(['Рисую, пью кофе, Пиксель опять спал на моём скетчбуке.', 'Работаю над заказом и смотрю в окно на мокрый двор.']));
  } else if (/\?$/.test(userText.trim()) && !out.length) {
    out.push(pick([
      'Хм, не знаю точно. Не хочу придумывать — могу только поделиться своим мнением.',
      'Хороший вопрос. Честно — не уверена, но мне кажется, тут всё зависит от деталей.',
    ]));
  } else if (!out.length) {
    out.push(pick([
      'Понимаю. Расскажи подробнее?',
      'Интересно. Я, кстати, тут не совсем согласна — мне кажется, всё не так однозначно.',
      'Ага, слышу тебя.',
    ]));
  }

  if (!short && untoldEvent && !out.some((s) => s.includes(shortStory(untoldEvent).slice(0, 20))) && (style.initiative ?? 0.6) > 0.5) {
    out.push('А у меня, кстати, новость: ' + shortStory(untoldEvent));
  }
  if ((style.questions ?? 0.5) > 0.55 && !out.some((s) => s.endsWith('?'))) out.push('А у тебя как день прошёл?');
  if (mood?.id === 'tired' && !short) out.push('(Извини, если туплю — устала.)');
  const text = out.join(' ');
  return short ? out.slice(0, 2).join(' ') : text;
}
