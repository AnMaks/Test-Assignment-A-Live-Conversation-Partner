// Общение с персонажами через Telegram-бота. Бот работает на сервере через long polling
// (getUpdates), поэтому не нужен публичный адрес и вебхук. Без сторонних библиотек.
//
// Привязка: на сайте «Аккаунт → Подключить Telegram» выдаёт одноразовый код,
// пользователь открывает t.me/<бот>?start=<код>. Дальше Telegram-чат работает
// с теми же персонажами и той же перепиской, что и сайт.
import { loadSettings, saveSettings, mask } from '../llm/settings.js';
import { consumeLinkCode, userByChatId, storeFor } from '../auth/accounts.js';
import { getCharacter } from '../core/persona.js';
import { moodLabel } from '../core/mood.js';
import { openSession, skipTime, sendMessage, retryMessage } from '../core/conversation.js';
import { characterSummary } from '../core/characters.js';
import { getNews } from '../news/news.js';
import { telegramAllowed } from '../auth/limits.js';
import { typingDelay } from '../core/humanize.js';

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
/** Несколько коротких сообщений подряд, перед каждым следующим — «печатает…» (как живой человек). */
async function sendBurst(api, chatId, ch, msgs, prefix = '') {
  for (let i = 0; i < msgs.length; i++) {
    if (i > 0) {
      await api.call('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
      if (process.env.TYPING_DELAY !== '0') await sleep(typingDelay(msgs[i].text));
    }
    await api.call('sendMessage', { chat_id: chatId, text: (i === 0 ? prefix : '') + formatMessage(ch, msgs[i]), parse_mode: 'HTML', disable_web_page_preview: true });
  }
}

const API_BASE = () => process.env.TELEGRAM_API_BASE || 'https://api.telegram.org';

export const COMMANDS = [
  { command: 'chars', description: 'Выбрать собеседника' },
  { command: 'who', description: 'С кем я сейчас говорю' },
  { command: 'day', description: 'Прошёл день: что нового в жизни персонажа' },
  { command: 'news', description: 'Новости города персонажа' },
  { command: 'retry', description: 'Повторить последнее неотвеченное сообщение' },
  { command: 'help', description: 'Что умеет бот' },
];

export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Тонкий клиент Bot API. Токен не попадает в тексты ошибок. */
export class TelegramApi {
  constructor(token) { this.token = token; }
  async call(method, params = {}, { signal } = {}) {
    let res;
    try {
      res = await fetch(`${API_BASE()}/bot${this.token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params), signal,
      });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new Error('Telegram недоступен: ' + String(e.cause?.code || e.message).replaceAll(this.token, '***'));
    }
    const data = await res.json().catch(() => ({}));
    if (!data.ok) throw Object.assign(new Error(`Telegram: ${data.description || 'ошибка ' + res.status}`.replaceAll(this.token, '***')), { code: data.error_code || res.status });
    return data.result;
  }
}

// ---------- Форматирование ----------
const LINK_HELP = 'Чтобы общаться, привяжите аккаунт: на сайте откройте «Аккаунт» → «Подключить Telegram» и перейдите по ссылке (или отправьте сюда <code>/start КОД</code>).';

/** Сообщение персонажа → HTML для Telegram: имя, настроение, пометка «вымысел», источники новостей. */
export function formatMessage(ch, m) {
  const p = ch.persona;
  const refs = m.meta?.newsRefs || [];
  let body = esc(m.text).replace(/\s*\[news:([a-f0-9]+)\]/g, (_, id) => {
    const n = refs.find((x) => x.id === id);
    return n ? ` (<a href="${esc(n.link)}">${esc(n.source)}</a>)` : '';
  });
  const mood = m.meta?.mood?.emoji || moodLabel(ch.rec.mood, p.gender).emoji;
  const head = `<b>${esc(p.shortName)}</b> ${mood}` + (m.meta?.tellEventId ? '\n<i>📖 история из жизни · вымысел</i>' : '');
  const sources = refs.map((n) => `📰 <a href="${esc(n.link)}">${esc(n.title)}</a> — ${esc(n.source)}`).join('\n');
  return `${head}\n${body}${sources ? '\n\n' + sources : ''}`;
}

function charsKeyboard(store) {
  const s = store.state;
  const rows = Object.keys(s.characters).map((id) => {
    const c = characterSummary(s, id);
    return [{ text: `${c.mood.emoji} ${c.name}${id === s.activeId ? ' ✓' : ''}${c.untold ? ` · новое: ${c.untold}` : ''}`, callback_data: 'pick:' + id }];
  });
  return { inline_keyboard: rows };
}

function activeCharacter(store) {
  const s = store.state;
  const id = s.characters[s.activeId] ? s.activeId : 'vera';
  return getCharacter(s, id);
}

// ---------- Обработка обновлений ----------
/**
 * Обработать одно обновление Telegram.
 * @param {object} update объект из getUpdates
 * @param {{call: Function}} api клиент Bot API (в тестах — подделка)
 */
export async function handleUpdate(update, api) {
  if (update.callback_query) return handleCallback(update.callback_query, api);
  const msg = update.message;
  if (!msg?.chat || msg.chat.type !== 'private') return; // в группах и каналах бот не разговаривает
  const chatId = msg.chat.id;
  const send = (text, extra = {}) => api.call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  const text = String(msg.text || '').trim();
  if (!text) return send('Пока я понимаю только текст 🙂');

  const [cmd, ...rest] = text.split(/\s+/);
  const command = cmd.startsWith('/') ? cmd.slice(1).split('@')[0].toLowerCase() : null;

  if (command === 'start' && rest[0]) {
    const user = consumeLinkCode(rest[0], { chatId, username: msg.from?.username, firstName: msg.from?.first_name });
    if (!user) return send('Код не подошёл или устарел. Получите новый на сайте: «Аккаунт» → «Подключить Telegram».');
    const store = storeFor(user.id);
    return send(`Готово! Telegram привязан к аккаунту <b>${esc(user.login)}</b>.\nПереписка общая с сайтом. Выберите собеседника:`, { reply_markup: charsKeyboard(store) });
  }

  const user = userByChatId(chatId);
  if (!user) return send(`Привет! Это бот «Живого собеседника».\n${LINK_HELP}`);
  const store = storeFor(user.id);
  const ch = activeCharacter(store);

  switch (command) {
    case 'start':
    case 'chars':
      return send('С кем поговорим?', { reply_markup: charsKeyboard(store) });
    case 'help':
      return send([
        '<b>Живой собеседник</b> — персонажи с характером, настроением, памятью и своей жизнью.',
        'Просто пишите сообщения — ответит выбранный персонаж. Переписка общая с сайтом.',
        '', ...COMMANDS.map((c) => `/${c.command} — ${esc(c.description)}`),
      ].join('\n'));
    case 'who': {
      const m = moodLabel(ch.rec.mood, ch.persona.gender);
      return send(`Сейчас вы говорите с <b>${esc(ch.persona.name)}</b>, ${ch.persona.age}, ${esc(ch.persona.city)}.\n${esc(ch.persona.bio || ch.persona.occupation)}\nНастроение: ${m.emoji} ${esc(m.label)}`);
    }
    case 'news': {
      const n = await getNews({ city: ch.persona.city });
      if (!n.items.length) return send('Новости сейчас недоступны.');
      const list = n.items.slice(0, 5).map((x, i) => `${i + 1}. <a href="${esc(x.link)}">${esc(x.title)}</a> — ${esc(x.source)}`).join('\n');
      return send(`📰 <b>${esc(ch.persona.city)}</b>${n.offline ? ' (офлайн-примеры)' : ''}\n${list}\n\nСпросите ${esc(ch.persona.shortName)}, что ${ch.persona.gender === 'm' ? 'он' : 'она'} думает о новости.`);
    }
    case 'day': {
      await api.call('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
      const r = await skipTime(store, ch.id);
      const fresh = getCharacter(store.state, ch.id);
      const events = (r.events || []).map((e) => `⏩ День ${e.day}: «${esc(e.arcTitle)}»`).join('\n');
      if (events) await send(`<i>${events}</i>`);
      if (r.openers?.length) return sendBurst(api, chatId, fresh, r.openers);
      return send(r.error ? 'Персонаж не смог рассказать: ' + esc(r.error) : 'Ничего нового не произошло.');
    }
    case 'retry': {
      const failed = [...ch.rec.messages].reverse().find((m) => m.role === 'user' && m.status === 'failed');
      if (!failed) return send('Неотвеченных сообщений нет.');
      return reply(api, chatId, store, ch.id, () => retryMessage(store, ch.id, failed.id));
    }
    default:
      if (command) return send('Не знаю такой команды. /help — список команд.');
      if (text.length > 2000) return send('Слишком длинное сообщение (максимум 2000 символов).');
      if (!telegramAllowed(user.id)) return send('Слишком много сообщений за час. Передохните немного и напишите снова.');
      return reply(api, chatId, store, ch.id, () => sendMessage(store, ch.id, { text, channel: 'telegram' }));
  }
}

async function reply(api, chatId, store, id, fn) {
  await api.call('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
  try {
    const r = await fn();
    return sendBurst(api, chatId, getCharacter(store.state, id), r.replies?.length ? r.replies : [r.reply]);
  } catch (e) {
    // Сообщение пользователя уже сохранено — его можно повторить отсюда или с сайта
    return api.call('sendMessage', { chat_id: chatId, text: `⚠️ Не получилось ответить: ${esc(e.message)}\nСообщение сохранено — отправьте /retry, когда AI снова будет доступен.`, parse_mode: 'HTML' });
  }
}

async function handleCallback(q, api) {
  const chatId = q.message?.chat?.id;
  const answer = (text) => api.call('answerCallbackQuery', { callback_query_id: q.id, text }).catch(() => {});
  const user = chatId && userByChatId(chatId);
  if (!user) return answer('Сначала привяжите аккаунт на сайте');
  const store = storeFor(user.id);
  const id = String(q.data || '').replace(/^pick:/, '');
  const ch = getCharacter(store.state, id);
  if (!ch) return answer('Персонаж не найден');
  store.update((s) => { s.activeId = id; });
  await answer(`Пишете: ${ch.persona.name}`);
  await api.call('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
  const r = await openSession(store, id);
  const fresh = getCharacter(store.state, id);
  const last = r.openers?.length ? r.openers : [[...fresh.rec.messages].reverse().find((m) => m.role === 'assistant')].filter(Boolean);
  const intro = `Теперь вы пишете <b>${esc(ch.persona.name)}</b>.`;
  if (!last.length) return api.call('sendMessage', { chat_id: chatId, parse_mode: 'HTML', text: intro });
  return sendBurst(api, chatId, fresh, last, `${intro}

`);
}

// ---------- Запуск и настройки ----------
const status = { running: false, username: null, error: null, startedAt: null };
let current = null; // { api, controller }

export function botToken() {
  return loadSettings().telegram?.botToken || process.env.TELEGRAM_BOT_TOKEN || '';
}

export function telegramStatus({ admin = false } = {}) {
  const token = botToken();
  return {
    configured: Boolean(token),
    running: status.running,
    username: status.username,
    error: status.error,
    ...(admin ? { tokenMasked: mask(token), tokenSource: loadSettings().telegram?.botToken ? 'ui' : process.env.TELEGRAM_BOT_TOKEN ? 'env' : null } : {}),
  };
}

export function stopBot() {
  current?.controller.abort();
  current = null;
  Object.assign(status, { running: false, username: null, startedAt: null });
}

/** Запустить бота с текущим токеном (перезапуск, если уже работает). */
export async function startBot() {
  stopBot();
  status.error = null;
  const token = botToken();
  if (!token) return telegramStatus();
  const api = new TelegramApi(token);
  const controller = new AbortController();
  current = { api, controller };
  try {
    const me = await api.call('getMe');
    Object.assign(status, { running: true, username: me.username, startedAt: new Date().toISOString() });
    await api.call('setMyCommands', { commands: COMMANDS }).catch(() => {});
    await api.call('deleteWebhook').catch(() => {});
  } catch (e) {
    status.error = e.code === 401 || e.code === 404 ? 'Неверный токен бота' : e.message;
    current = null;
    return telegramStatus();
  }
  poll(api, controller.signal);
  return telegramStatus();
}

async function poll(api, signal) {
  let offset = 0;
  while (!signal.aborted) {
    try {
      const updates = await api.call('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, { signal });
      status.error = null;
      for (const u of updates) {
        offset = u.update_id + 1;
        await handleUpdate(u, api).catch((e) => console.error('[telegram]', e.message));
      }
    } catch (e) {
      if (signal.aborted) break;
      status.error = e.code === 409 ? 'Этот бот уже запущен в другом месте (getUpdates конфликт)' : e.message;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

/** Сохранить токен бота из интерфейса (пустая строка — убрать) и перезапустить бота. */
export async function setBotToken(token) {
  const t = String(token ?? '').trim();
  if (t && !/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(t)) throw Object.assign(new Error('Это не похоже на токен бота. Его выдаёт @BotFather, формат 123456:ABC…'), { status: 400 });
  const s = loadSettings();
  s.telegram = { ...(s.telegram || {}), botToken: t || undefined };
  if (!t) delete s.telegram.botToken;
  saveSettings(s);
  return startBot();
}
