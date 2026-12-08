// Интеграционный тест API на офлайн-провайдере: переписка не теряется при сбое AI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.STATE_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vera-api-')), 'state.json');
process.env.LLM_PROVIDER = 'mock';
process.env.LLM_FALLBACKS = '';
process.env.NEWS_LIVE = '0';

const { app } = await import('../src/index.js');
let server, base;
before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://localhost:${server.address().port}/api`; });
after(() => server.close());
const post = async (p, body) => { const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); return { status: r.status, ...(await r.json()) }; };

test('сценарий: знакомство → память → прошёл день → сбой → повтор', async () => {
  const open = await post('/session/open');
  assert.ok(open.opener?.text, 'Вера пишет первой');

  const r1 = await post('/chat', { text: 'Привет! Меня зовут Андрей, у меня есть собака Рекс.' });
  assert.equal(r1.status, 200);
  assert.ok(r1.state.memory.user.some((f) => f.text === 'Зовут Андрей'));

  const skip = await post('/time-skip');
  assert.equal(skip.events.length, 1);
  assert.ok(skip.opener.meta.tellEventId, 'после «прошёл день» Вера рассказывает новое событие');

  await post('/debug/simulate-failure', { on: true });
  const fail = await post('/chat', { text: 'Ты тут?' });
  assert.equal(fail.status, 502);
  const saved = fail.state.messages.find((m) => m.id === fail.messageId);
  assert.equal(saved.text, 'Ты тут?');
  assert.equal(saved.status, 'failed');

  await post('/debug/simulate-failure', { on: false });
  const retry = await post('/chat/retry', { messageId: fail.messageId });
  assert.equal(retry.status, 200);
  assert.equal(retry.state.messages.filter((m) => m.text === 'Ты тут?').length, 1, 'повтор не дублирует сообщение');

  const style = await post('/style', { kind: 'shorter' });
  assert.equal(style.state.adaptation.params.verbosity, 0.35);
  const reset = await post('/reset', { part: 'adaptation' });
  assert.equal(reset.state.adaptation.params.verbosity, 0.5);
  assert.ok(reset.state.messages.length > 0, 'сброс адаптации не удаляет переписку');
});
