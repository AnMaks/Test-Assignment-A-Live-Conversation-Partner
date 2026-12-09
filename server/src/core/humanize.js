// «Очеловечивание» ответа модели — то, что выдаёт бота в переписке:
//  • одно длинное полотно вместо пары коротких сообщений → делим на 1–3 «пузыря»;
//  • шаблоны ассистента («Надеюсь, это поможет», «Чем ещё могу помочь?») → убираем;
//  • markdown, списки, эмодзи через слово → чистим;
//  • вопрос в конце КАЖДОГО сообщения → если два из трёх прошлых ответов кончались вопросом, этот не спрашивает.
// Приёмы собраны по опыту компаньон-ботов (Nomi, Kindroid, SillyTavern-пресеты с «запрещёнными фразами»,
// Telegram-боты с «двойными сообщениями» и паузой «печатает…»), см. docs/realism-research.md.

export const BUBBLE_SEP = '||';
const MAX_BUBBLES = 3;

// Фразы, по которым сразу видно ассистента, а не человека. Удаляются целиком (до конца предложения).
const CLICHES = [
  /надеюсь,? (это|мой ответ) (поможет|помогло|было полезно)[^.!?\n]*[.!?]?/gi,
  /если (тебе |вам )?(нужна|понадобится|потребуется) (ещё |еще )?(какая-(то|нибудь) )?помощь[^.!?\n]*[.!?]?/gi,
  /(чем|как) (ещё |еще )?(я )?(могу|можно) (тебе |вам )?помочь[^.!?\n]*[.!?]?/gi,
  /не стесняйся (обращаться|спрашивать|писать)[^.!?\n]*[.!?]?/gi,
  /обращайся,? если (что|нужно)[^.!?\n]*[.!?]?/gi,
  /я (всегда )?здесь,? чтобы (выслушать|помочь|поддержать)[^.!?\n]*[.!?]?/gi,
  /(как|будучи) (языковая модель|ии|искусственный интеллект|ai)[^.!?\n]*[.!?]?/gi,
  /^(отличный|хороший|интересный|замечательный) вопрос[!.,]*\s*/gim,
  /^(конечно|безусловно|разумеется)[!,]\s*/gim,
];

// Мат запрещён промптом, но модели иногда срываются: самые частые слова заменяем мягкими
const SWEARS = [[/(?<!\p{L})пиздец(?!\p{L})/giu, 'жесть'], [/(?<!\p{L})бля(?:ть|дь)?(?!\p{L})/giu, 'блин'], [/(?<!\p{L})(?:охуе|ахуе)(?:нно|ть)(?!\p{L})/giu, 'офигеть'], [/(?<!\p{L})на ?хуй(?!\p{L})/giu, 'нафиг']];

const EMOJI = /\p{Extended_Pictographic}(️|‍\p{Extended_Pictographic})*/gu;

/** Убрать шаблоны, markdown и лишние эмодзи из одного сообщения. Пустая строка — сообщение целиком было шаблоном. */
export function scrub(text) {
  const before = String(text || '');
  let t = before
    .replace(/\*\*|__|^#{1,6}\s+/gm, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '') // маркеры списков
    .replace(/^\s*["«]([^"«»]*)["»]\s*$/, '$1'); // весь ответ в кавычках
  for (const re of CLICHES) t = t.replace(re, '');
  for (const [re, soft] of SWEARS) t = t.replace(re, (m) => (/^[А-ЯЁ]/.test(m) ? soft[0].toUpperCase() + soft.slice(1) : soft));
  // Модели иногда «проскакивают» на другой язык посреди русской фразы (иероглифы, хангыль, кана) — убираем
  t = t.replace(/[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]+/gu, '');
  // Не больше одного эмодзи на сообщение
  let seen = 0;
  t = t.replace(EMOJI, (m) => (++seen > 1 ? '' : m));
  t = t.replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.!?…])/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
  // Первая буква после удалённой фразы — заглавная, если так было в оригинале
  if (t && /^[А-ЯЁA-Z]/.test(before.trim()) && /^[а-яёa-z]/.test(t)) t = t[0].toUpperCase() + t.slice(1);
  return t;
}

const sentences = (t) => t.match(/[^.!?…]+(?:[.!?…]+|$)\s*/g)?.map((s) => s.trim()).filter(Boolean) || [t];

/** Разделить ответ на 1–3 сообщения: по «||», по пустой строке или, если полотно длинное, по предложениям. */
export function splitBubbles(text) {
  const raw = String(text || '').trim();
  let parts = raw.split(/\s*\n?\s*\|{2,}\s*\n?\s*/).map((s) => s.trim()).filter(Boolean);
  if (parts.length === 1) {
    const paras = raw.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
    // Модели часто разделяют реплики просто переносом строки — 2–3 строки = 2–3 сообщения
    const lines = raw.split(/\n/).map((s) => s.trim()).filter(Boolean);
    if (paras.length > 1 && paras.length <= 4) parts = paras;
    else if (lines.length > 1 && lines.length <= 3 && lines.every((l) => l.length >= 4)) parts = lines;
    else if (raw.length > 280) {
      // Длинное полотно — два сообщения, граница по предложению ближе к середине
      const ss = sentences(raw);
      if (ss.length >= 3) {
        let acc = 0, cut = 1;
        for (let i = 0; i < ss.length - 1; i++) { acc += ss[i].length; if (acc >= raw.length / 2) { cut = i + 1; break; } cut = i + 1; }
        parts = [ss.slice(0, cut).join(' '), ss.slice(cut).join(' ')];
      }
    }
  }
  // «||» вперемешку с переносами строк: строки внутри сообщения — тоже отдельные сообщения, если помещаются в лимит
  const flat = parts.flatMap((x) => x.split(/\n+/).map((s) => s.trim()).filter(Boolean));
  if (parts.length > 1 && flat.length <= MAX_BUBBLES && flat.every((l) => l.length >= 4)) parts = flat;
  if (parts.length > MAX_BUBBLES) parts = [...parts.slice(0, MAX_BUBBLES - 1), parts.slice(MAX_BUBBLES - 1).join(' ')];
  return parts.length ? parts : [raw];
}

// Хвост после последней фразы: эмодзи и метки источников [news:id]
const TAIL = /(?:\s*(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*|\[news:[a-f0-9]+\]))+\s*$/u;
const NEWS_TAG = /\[news:[a-f0-9]+\]/g;
const withoutTail = (t) => String(t || '').trim().replace(TAIL, '').trimEnd();
const endsWithQuestion = (t) => withoutTail(t).endsWith('?');

/**
 * Если два из трёх предыдущих ответов уже заканчивались вопросом, а этот снова кончается вопросом —
 * убираем последний вопрос (если без него что-то остаётся). Так собеседника не «допрашивают».
 * @param {string[]} bubbles
 * @param {string[]} recentReplies последние ответы персонажа (полные тексты), от старых к новым
 */
export function limitQuestions(bubbles, recentReplies, { questions = 0.5 } = {}) {
  if (questions >= 0.65 || recentReplies.length < 2) return bubbles;
  // Два из трёх последних ответов уже заканчивались вопросом — хватит
  if (recentReplies.slice(-3).filter(endsWithQuestion).length < 2) return bubbles;
  const last = bubbles.at(-1);
  if (!endsWithQuestion(last)) return bubbles;
  // Убираем сам вопрос вместе с эмодзи после него, но метки источников новостей сохраняем
  const body = withoutTail(last);
  const question = sentences(body).at(-1);
  const rest = body.slice(0, body.lastIndexOf(question)).trimEnd();
  if (!rest && bubbles.length === 1) return bubbles;
  const kept = rest ? [...bubbles.slice(0, -1), rest] : bubbles.slice(0, -1);
  const lost = (last.match(NEWS_TAG) || []).filter((tag) => !kept.at(-1).includes(tag));
  if (lost.length) kept[kept.length - 1] += ' ' + lost.join(' ');
  return kept;
}

// Падежные окончания по последней букве имени: «Даша» → даши, даше, дашу (но не глагол «дашь»)
const ENDINGS = { а: 'а|ы|и|е|у|ой|ей|ою|ею', я: 'я|и|е|ю|ей|ею', ь: 'ь|я|ю|ем|ём|е', й: 'й|я|ю|ем|е' };
// Имена, которые совпадают с обычными словами («читаю роман», «нет веры»), не трогаем
const COMMON_WORDS = new Set(['роман', 'вера', 'надежда', 'любовь', 'лев', 'слава', 'мир', 'роза', 'лилия', 'марк', 'рая']);
const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Имена (питомец, друзья) — с большой буквы, даже если сообщение написано строчными. */
export function capitalizeNames(text, names = []) {
  let t = text;
  for (const n of names) {
    if (!n || n.length < 3 || COMMON_WORDS.has(n.toLowerCase())) continue;
    const byLast = ENDINGS[n.at(-1).toLowerCase()];
    const stem = byLast ? n.slice(0, -1) : n;
    const ends = byLast ? `(?:${byLast})` : /[бвгджзклмнпрстфхцчшщ]$/i.test(n) ? '(?:а|у|ом|ем|е)?' : '';
    t = t.replace(new RegExp(`(?<!\\p{L})${escRe(stem.toLowerCase())}(${ends})(?!\\p{L})`, 'gu'), (m, end) => stem + end);
  }
  return t;
}

/** Полный путь: текст модели → готовые сообщения. Если после чистки не осталось ничего, отдаём исходный текст. */
export function humanize(text, { recentReplies = [], style = {}, names = [] } = {}) {
  const raw = splitBubbles(text);
  const clean = raw.map(scrub).filter(Boolean).map((b) => capitalizeNames(b, names));
  return limitQuestions(clean.length ? clean : raw, recentReplies, style);
}

/** Пауза «печатает…» перед сообщением такой длины, мс (как у живого человека, но без мучительного ожидания). */
export const typingDelay = (text) => Math.round(Math.min(3200, Math.max(700, 450 + String(text).length * 28)));
