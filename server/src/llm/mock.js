// Офлайн-«модель»: шаблонные ответы на основе того же контекста, что получает настоящая LLM.
// Нужна, чтобы проект запускался и проверялся без ключей и при недоступности сервисов.
// Ответы проще, чем у LLM, но используют персонажа, память, настроение, истории и новости.

const pick = (arr, seed = Math.random()) => arr[Math.floor(seed * arr.length) % arr.length];
const G = (p, f, m) => (p?.gender === 'm' ? m : f);

const moodOpeners = (p) => ({
  excited: ['Слушай, у меня сегодня прям подъём!', 'Я сегодня на волне, честно.'],
  happy: ['Привет-привет!', `О, ${G(p, 'рада', 'рад')} тебя видеть.`],
  calm: ['Привет. Сижу с чаем, никуда не тороплюсь.', 'Привет, у меня тихий вечер.'],
  tired: [`Привет… я немного ${G(p, 'выжатая', 'выжатый')} сегодня.`, `Ох, привет. Я ${G(p, 'уставшая', 'уставший')} как не знаю кто.`],
  neutral: ['Привет.', 'Привет, как ты?'],
  irritated: ['Привет. Сразу предупреждаю: я немного на взводе.', 'Привет. День, мягко говоря, так себе.'],
  sad: ['Привет… у меня немного грустно сегодня.', 'Привет. Честно — настроение не очень.'],
});

const lc = (s) => s.charAt(0).toLowerCase() + s.slice(1);
// Как живой человек в мессенджере: 1–3 коротких сообщения подряд (разделитель «||» понимает сервер)
const bubbles = (parts) => {
  const xs = parts.filter(Boolean);
  return (xs.length > 3 ? [...xs.slice(0, 2), xs.slice(2).join(' ')] : xs).join('\n||\n');
};
// Распорядок описан для промпта («работаешь», «спишь») — в устах персонажа нужно от первого лица
const firstPerson = (a) => a.replace(/спишь \(тебя разбудило уведомление\)/, 'вообще-то сплю').replace(/работаешь/, 'работаю').replace(/собираешься/, 'собираюсь').replace(/не спишь/, 'не сплю').replace(/по плану: /, '');
const q = (title) => (/^[«"]/.test(title) ? title : `«${title}»`);
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Пересказ события от первого лица. Если у шага есть готовый текст от первого лица — берём его. */
function shortStory(ev, p) {
  if (ev.firstPerson) return ev.firstPerson;
  let t = ev.text;
  const name = p?.shortName || p?.name;
  if (name && name.length >= 3) {
    const stem = escRe(name.slice(0, -1));
    // «Вера устала» → «я устала»; «Вере», «Веру» … → «мне», «меня»
    t = t.replace(new RegExp(`${stem}(е|и)(?!\\p{L})`, 'gu'), 'мне')
      .replace(new RegExp(`${stem}(у|ю|ы)(?!\\p{L})`, 'gu'), 'меня')
      .replace(new RegExp(`${stem}(ой|ей|ом)(?!\\p{L})`, 'gu'), 'мной')
      .replace(new RegExp(`${escRe(name)}(?!\\p{L})`, 'gu'), 'я');
  }
  return t.replace(/(^|[.!?]\s+)я /g, (m, pre) => pre + 'Я ');
}

export function mockReply(ctx) {
  if (ctx.kind === 'analysis') return JSON.stringify(ctx.analysis || {});
  if (ctx.kind === 'opener') return opener(ctx);
  if (ctx.kind === 'none') throw new Error('Для этой функции нужна настоящая модель: добавьте API-ключ в настройках AI');
  return reply(ctx);
}

function intro(p) {
  if (!p) return 'Привет! Давай знакомиться: как тебя зовут?';
  const job = lc(String(p.occupation || 'просто человек').split(/[;,(]/)[0].trim());
  const pet = p.pet?.name ? ` Со мной живёт ${p.pet.name}.` : '';
  return `Привет! Я ${p.shortName || p.name}, ${job}. Мой город — ${p.city}.${pet}\n||\nА тебя как зовут?`;
}

function opener({ persona: p, mood, event, news, userFacts = [], hoursAway, routine, weather }) {
  const first = !Number.isFinite(hoursAway);
  const parts = first ? [intro(p)] : [pick(moodOpeners(p)[mood?.id] || moodOpeners(p).neutral)];
  if (!first && hoursAway > 6) parts[0] += ' Давно не болтали!';
  if (!first && routine?.busy >= 0.7) parts.push(`я сейчас ${firstPerson(routine.activity).replace(/^(на смене: )/, 'на смене — ')}, так что пишу урывками`);
  else if (!first && weather && Math.random() < 0.4) parts.push(`у нас ${weather.line}, ${/дождь|морось|снег/.test(weather.text) ? 'сижу дома и никуда не хочу' : 'хоть гулять иди'}`);
  if (event) parts.push(`Новость из моей жизни: ${shortStory(event, p)}`);
  else if (news && !first) parts.push(`${G(p, 'Видела', 'Видел')} новость: ${q(news.title)} [news:${news.id}]. Попадалось тебе? Я толком не знаю подробностей, только заголовок.`);
  if (userFacts.length && (!event || Math.random() < 0.5)) {
    const f = userFacts[Math.floor(Math.random() * userFacts.length)];
    parts.push(pick([`Кстати, я помню: ${lc(f.text)}. Как с этим дела?`, `Слушай, помню про «${lc(f.text)}» — есть что-нибудь новое?`]));
  }
  return bubbles(parts);
}

function reply({ persona: p, userText = '', mood, analysis = {}, userFacts = [], untoldEvent, news, style = {}, knownFacts = [], routine }) {
  const t = userText.toLowerCase();
  const out = [];
  // Короткая реплика собеседника или занятость персонажа — короткий ответ
  const short = (style.verbosity ?? 0.5) < 0.35 || userText.trim().length < 12 || (routine?.busy ?? 0) >= 0.75;

  if (analysis.styleFeedback?.length) out.push(`${G(p, 'Поняла', 'Понял')}, учту. Но характер свой не переделаю, сразу говорю 🙂`);
  const name = analysis.newFacts?.map((f) => /^зовут\s+(\S+)/i.exec(f)?.[1]).find(Boolean);
  if (name) out.push(`${name}, приятно познакомиться`);
  else if (analysis.newFacts?.length && analysis.tone !== 'sad') {
    out.push(pick([`Запомню: ${lc(analysis.newFacts[0])}.`, `О, ${lc(analysis.newFacts[0])} — это интересно.`]));
  }
  if (analysis.tone === 'sad') out.push('Мне кажется, тебе сейчас непросто — или я ошибаюсь? Если хочешь, расскажи.');
  if (analysis.tone === 'rude') out.push('Эй, давай без резкостей. Я не против спора, но по-человечески.');
  if (analysis.tone === 'funny' && (style.humor ?? 0.6) > 0.4) out.push(p?.pet?.name ? `Ха, смешно. ${p.pet.name} бы тоже оценил.` : 'Ха, смешно.');

  if (/что ты (помнишь|знаешь) обо мне|помнишь меня|что я тебе рассказ/.test(t)) {
    out.push(userFacts.length
      ? 'Помню вот что: ' + userFacts.slice(-4).map((f) => f.text).join('; ') + '.'
      : 'Честно, пока почти ничего. Расскажи о себе — я запомню.');
  } else if (news && /новост|слышал|что там|в городе|произошло|обсуд/.test(t)) {
    out.push(`Вот что пишут: ${q(news.title)} [news:${news.id}]. Я знаю только то, что в заголовке и анонсе, так что подробности лучше смотреть в источнике.`);
    if (news.summary) out.push('Если коротко: ' + news.summary.slice(0, 160) + (news.summary.length > 160 ? '…' : ''));
  } else if (/(как|что) (у тебя|ты).*(дела|нового|жизнь|поживаешь)|как ты\??$|что нового/.test(t)) {
    if (untoldEvent) out.push('Да вот: ' + shortStory(untoldEvent, p));
    else if (knownFacts.length) out.push('Всё по-старому: ' + shortStory(knownFacts[knownFacts.length - 1], p).slice(0, 180));
    else {
      const hobby = p?.interests?.[0];
      out.push(pick([
        `Да потихоньку: работа, ${hobby ? lc(hobby) : 'дела'}, обычная жизнь.`,
        `Ничего особенного — ${p?.city ? `в ${p.city === 'Санкт-Петербург' ? 'Питере' : 'городе'}` : 'тут'} всё как всегда.`,
      ]));
    }
  } else if (routine && /(что|чем) (ты )?(сейчас |сегодня )?(делаешь|занят|занята|занимаешься)|ты где|чем заним/.test(t)) {
    out.push(`да вот: ${firstPerson(routine.activity)}`);
    if (routine.busy >= 0.6) out.push('так что отвечаю урывками, не обижайся');
  } else if (/\?$/.test(userText.trim()) && !out.length) {
    out.push(pick([
      'Хм, не знаю точно. Не хочу придумывать — могу только поделиться своим мнением.',
      `Честно — не ${G(p, 'уверена', 'уверен')}, но мне кажется, тут всё зависит от деталей.`,
    ]));
  } else if (/^(ага|угу|да|ну да|ок|окей|понятно|ясно|ладно|хм+|ахах+|хах+)[.!)]*$/i.test(t.trim())) {
    out.push(pick(['ну вот', 'ага 🙂', 'вот-вот', 'ахах, да']));
  } else if (!out.length) {
    out.push(pick([
      'хм, а почему так?',
      `Я, кстати, тут не совсем ${G(p, 'согласна', 'согласен')} — мне кажется, всё не так однозначно.`,
      'да, понимаю тебя',
      'вот это поворот. и что дальше?',
    ]));
  }
  if (routine?.asleep && !out.some((x) => /сплю|спать/.test(x))) out.unshift(`ммм, я уже почти ${G(p, 'спала', 'спал')} 😴`);

  if (!short && untoldEvent && !out.some((s) => s.includes(shortStory(untoldEvent, p).slice(0, 20))) && (style.initiative ?? 0.6) > 0.5) {
    out.push('А у меня, кстати, новость: ' + shortStory(untoldEvent, p));
  }
  if ((style.questions ?? 0.5) > 0.55 && !out.some((s) => s.endsWith('?'))) out.push('А у тебя как день прошёл?');
  if (mood?.id === 'tired' && !short) out.push(`извини, если туплю — ${G(p, 'устала', 'устал')}`);
  return bubbles(short ? out.slice(0, 2) : out);
}
