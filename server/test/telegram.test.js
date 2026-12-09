// Telegram-бот: привязка по коду и переписка с персонажем. Вместо настоящего Bot API —
// подделка, которая записывает вызовы; ответы персонажа — офлайн-провайдер.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vera-tg-'));
process.env.ACCOUNTS_FILE = path.join(tmp, 'accounts.json');
process.env.DB_FILE = path.join(tmp, 'app.db');
process.env.USERS_DIR = path.join(tmp, 'users');
process.env.STATE_FILE = path.join(tmp, 'legacy.json');
process.env.SETTINGS_FILE = path.join(tmp, 'settings.json');
process.env.LLM_PROVIDER = 'mock';
process.env.LLM_FALLBACKS = '';
process.env.NEWS_LIVE = '0';
process.env.TYPING_DELAY = '0';
for (const k of ['GROQ_API_KEY', 'OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'CUSTOM_API_KEY']) delete process.env[k];

const accounts = await import('../src/auth/accounts.js');
const { handleUpdate, formatMessage, setBotToken, esc } = await import('../src/telegram/bot.js');

const fakeApi = () => {
  const calls = [];
  return { calls, sent: () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.params), call: async (method, params) => { calls.push({ method, params }); return { message_id: calls.length }; } };
};
const msg = (text, chatId = 777) => ({ update_id: 1, message: { chat: { id: chatId, type: 'private' }, from: { username: 'tester', first_name: 'Тест' }, text } });

test('бот: без привязки просит привязать аккаунт, привязка по одноразовому коду', async () => {
  const api = fakeApi();
  await handleUpdate(msg('привет'), api);
  assert.match(api.sent()[0].text, /привяжите аккаунт/);

  const u = accounts.register({ login: 'andrey', password: 'secret-pass1' });
  const { code } = accounts.createLinkCode(u.id);
  await handleUpdate(msg('/start неверныйкод'), api);
  assert.match(api.sent().at(-1).text, /не подошёл/);
  await handleUpdate(msg('/start ' + code), api);
  const linked = api.sent().at(-1);
  assert.match(linked.text, /привязан к аккаунту <b>andrey<\/b>/);
  assert.equal(linked.reply_markup.inline_keyboard[0][0].callback_data, 'pick:vera');
  assert.equal(accounts.getUser(u.id).telegram.username, 'tester');
  await handleUpdate(msg('/start ' + code), api);
  assert.match(api.sent().at(-1).text, /не подошёл/, 'код одноразовый');
});

test('бот: выбор персонажа, переписка общая с сайтом, /day и /who', async () => {
  const api = fakeApi();
  const u = accounts.userByChatId(777);
  await handleUpdate({ update_id: 2, callback_query: { id: 'q1', data: 'pick:vera', message: { chat: { id: 777 } } } }, api);
  assert.ok(api.sent().some((m) => /Теперь вы пишете <b>Вера Соколова<\/b>/.test(m.text)));
  assert.match(api.sent().at(-1).text, /как зовут/, 'знакомство — отдельным сообщением');

  await handleUpdate(msg('Меня зовут Андрей, у меня собака Рекс'), api);
  const reply = api.sent().at(-1);
  assert.equal(reply.parse_mode, 'HTML');
  assert.match(reply.text, /^<b>Вера<\/b>/);
  const rec = accounts.storeFor(u.id).state.characters.vera;
  const userMsg = rec.messages.find((m) => m.role === 'user');
  assert.equal(userMsg.meta.channel, 'telegram', 'сообщение помечено как пришедшее из Telegram');
  assert.ok(rec.memory.user.some((f) => f.text === 'Зовут Андрей'), 'память та же, что у сайта');

  await handleUpdate(msg('/day'), api);
  assert.ok(api.sent().some((m) => /День \d/.test(m.text)));
  await handleUpdate(msg('/who'), api);
  assert.match(api.sent().at(-1).text, /Вера Соколова/);
  await handleUpdate(msg('/непонятно'), api);
  assert.match(api.sent().at(-1).text, /Не знаю такой команды/);
});

test('бот: группы игнорируются, HTML экранируется, токен проверяется', async () => {
  const api = fakeApi();
  await handleUpdate({ update_id: 3, message: { chat: { id: 1, type: 'group' }, text: 'привет' } }, api);
  assert.equal(api.calls.length, 0);
  assert.equal(esc('<b>&"'), '&lt;b&gt;&amp;&quot;');
  const ch = { persona: { shortName: 'Вера', gender: 'f' }, rec: { mood: { valence: 0.3, energy: 0.5 } } };
  const t = formatMessage(ch, { text: 'Видела <это> [news:abc123]', meta: { newsRefs: [{ id: 'abc123', link: 'https://x.ru/a', source: 'Фонтанка', title: 'Заголовок' }] } });
  assert.match(t, /Видела &lt;это&gt; \(<a href="https:\/\/x.ru\/a">Фонтанка<\/a>\)/);
  assert.match(t, /📰 <a href="https:\/\/x.ru\/a">Заголовок<\/a>/);
  await assert.rejects(() => setBotToken('не-токен'), /не похоже на токен/);
});

test('бот целиком: запуск по токену, long polling, ответ через Bot API (поддельный сервер Telegram)', async () => {
  const http = await import('node:http');
  const token = '123456:TEST_fake_token_for_local_server_only';
  const seen = [];
  let served = false;
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const method = req.url.split('/').pop();
      assert.ok(req.url.startsWith(`/bot${token}/`));
      const params = body ? JSON.parse(body) : {};
      seen.push({ method, params });
      const ok = (result) => res.end(JSON.stringify({ ok: true, result }));
      if (method === 'getMe') return ok({ id: 1, is_bot: true, username: 'live_test_bot' });
      if (method === 'getUpdates') {
        if (!served) { served = true; return ok([{ update_id: 10, message: { chat: { id: 777, type: 'private' }, from: { username: 'tester' }, text: '/who' } }]); }
        return setTimeout(() => ok([]), 200);
      }
      return ok(true);
    });
  });
  await new Promise((r) => srv.listen(0, r));
  process.env.TELEGRAM_API_BASE = `http://localhost:${srv.address().port}`;
  const { stopBot, telegramStatus } = await import('../src/telegram/bot.js');
  const st = await setBotToken(token);
  assert.equal(st.running, true);
  assert.equal(st.username, 'live_test_bot');
  assert.equal(telegramStatus({ admin: true }).tokenMasked, '1234…only');
  for (let i = 0; i < 50 && !seen.some((c) => c.method === 'sendMessage'); i++) await new Promise((r) => setTimeout(r, 50));
  const sent = seen.find((c) => c.method === 'sendMessage');
  assert.equal(sent.params.chat_id, 777);
  assert.match(sent.params.text, /Вера Соколова/);
  assert.ok(seen.some((c) => c.method === 'setMyCommands'));
  stopBot();
  await setBotToken('').catch(() => {});
  srv.close();
});
