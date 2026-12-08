import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store, DATA_DIR } from './store/store.js';
import { getCharacter, TEMPERAMENTS, localTime } from './core/persona.js';
import { moodSummary } from './core/mood.js';
import { closeness } from './core/closeness.js';
import { PARAMS, TOPICS, TOPIC_LIMITS, FEEDBACK_RULES } from './core/adaptation.js';
import { openSession, skipTime, sendMessage, retryMessage, rateMessage, styleFeedback, serialized, requireCharacter } from './core/conversation.js';
import { createCharacter, updateCharacter, deleteCharacter, generatePersona, characterSummary } from './core/characters.js';
import { providerStatus, publicSettings, updateSettings, testProvider, listModels, runtime } from './llm/client.js';
import { getNews, feedsFor } from './news/news.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const app = express();
const store = new Store();
const UPLOADS = process.env.UPLOADS_DIR || path.join(DATA_DIR, 'uploads');

app.use(cors());
app.use(express.json({ limit: '3mb' }));

const err = (status, message) => Object.assign(new Error(message), { status });

function characterList() {
  const s = store.state;
  return Object.keys(s.characters).map((id) => characterSummary(s, id))
    .sort((a, b) => (b.lastMessage?.ts || b.createdAt || '').localeCompare(a.lastMessage?.ts || a.createdAt || ''));
}

/** Полное состояние одного персонажа для интерфейса. */
function characterState(id) {
  const ch = getCharacter(store.state, id);
  if (!ch) return null;
  const { persona: p, rec, arcs } = ch;
  return {
    id,
    builtin: ch.builtin,
    persona: p,
    arcsSource: ch.builtin ? 'authored' : rec.arcsSource,
    localTime: localTime(p),
    messages: rec.messages,
    mood: { ...moodSummary(rec.mood, p.gender), log: rec.mood.log.slice(-60), baseline: p.baselineMood },
    memory: rec.memory,
    closeness: closeness(rec),
    stories: {
      day: rec.stories.day,
      arcs: arcs.map((a) => ({ id: a.id, title: a.title, topic: a.topic, friend: a.friend, total: a.steps.length, done: rec.stories.progress[a.id] ?? 0 })),
    },
    adaptation: { ...rec.adaptation, log: rec.adaptation.log.slice(-80) },
  };
}

const meta = () => ({
  params: PARAMS, topics: TOPICS, topicLimits: TOPIC_LIMITS,
  feedback: Object.fromEntries(Object.entries(FEEDBACK_RULES).map(([k, v]) => [k, v.label])),
  temperaments: Object.fromEntries(Object.entries(TEMPERAMENTS).map(([k, v]) => [k, v.label])),
});

const system = () => ({ providers: providerStatus(), simulateFailure: runtime.simulateFailure });

/** Обёртка: ответ всегда содержит актуальное состояние персонажа и список чатов (и при ошибке тоже). */
const wrap = (fn) => async (req, res) => {
  const id = () => req.params.id || req.body?.characterId;
  try {
    const out = (await fn(req, res)) || {};
    const cid = out.id || id();
    res.json({ ...out, character: cid ? characterState(cid) : undefined, characters: characterList(), system: system() });
  } catch (e) {
    if (e.status !== 404 && e.status !== 400) console.error('[api]', e.message);
    res.status(e.status || 500).json({
      error: e.message, attempts: e.attempts, messageId: e.messageId,
      character: id() ? characterState(id()) : undefined, characters: characterList(), system: system(),
    });
  }
};

app.get('/api/health', (req, res) => res.json({ ok: true }));

// ---------- Персонажи и чат ----------
app.get('/api/bootstrap', wrap(async () => ({ id: store.state.activeId in store.state.characters ? store.state.activeId : 'vera', meta: meta() })));
app.get('/api/characters/:id/state', wrap(async (req) => { requireCharacter(store, req.params.id); return {}; }));

app.post('/api/characters/:id/open', wrap(async (req) => {
  requireCharacter(store, req.params.id);
  store.update((s) => { s.activeId = req.params.id; });
  return openSession(store, req.params.id);
}));
app.post('/api/characters/:id/time-skip', wrap(async (req) => skipTime(store, req.params.id)));

app.post('/api/characters/:id/chat', wrap(async (req) => {
  const text = String(req.body?.text || '').trim();
  if (!text) throw err(400, 'Пустое сообщение');
  if (text.length > 2000) throw err(400, 'Сообщение слишком длинное (макс. 2000 символов)');
  return sendMessage(store, req.params.id, { text, newsId: req.body?.newsId || null });
}));
app.post('/api/characters/:id/chat/retry', wrap(async (req) => retryMessage(store, req.params.id, req.body?.messageId)));
app.post('/api/characters/:id/feedback', wrap(async (req) => rateMessage(store, req.params.id, { messageId: req.body?.messageId, rating: Math.sign(Number(req.body?.rating) || 0) })));
app.post('/api/characters/:id/style', wrap(async (req) => styleFeedback(store, req.params.id, req.body?.kind)));

app.post('/api/characters/:id/reset', wrap(async (req) => serialized(async () => {
  const part = req.body?.part || 'all';
  store.resetCharacter(req.params.id, part);
  return { reset: part };
})));

app.get('/api/characters/:id/news', async (req, res) => {
  const ch = getCharacter(store.state, req.params.id);
  if (!ch) return res.status(404).json({ error: 'Персонаж не найден' });
  const city = ch.persona.city;
  const n = await getNews({ city, force: req.query.force === '1' });
  res.json({ city, items: n.items, fetchedAt: n.fetchedAt, offline: n.offline, stale: n.stale || false, errors: n.errors, feeds: feedsFor(city).map((f) => f.name) });
});

// Создание своего персонажа (сюжеты придумывает AI, без него — шаблон)
app.post('/api/characters', wrap(async (req) => serialized(() => createCharacter(store, req.body || {}))));
app.put('/api/characters/:id', wrap(async (req) => serialized(() => updateCharacter(store, req.params.id, req.body || {}, { regenerateArcs: Boolean(req.body?.regenerateArcs) }))));
app.delete('/api/characters/:id', async (req, res) => {
  try {
    await serialized(async () => deleteCharacter(store, req.params.id));
    res.json({ deleted: req.params.id, characters: characterList(), id: store.state.activeId });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
// Черновик персонажа по описанию (нужна настоящая модель)
app.post('/api/characters/generate', async (req, res) => {
  try { res.json(await generatePersona(req.body?.description)); } catch (e) {
    res.status(e.status || 502).json({ error: e.message, attempts: e.attempts });
  }
});

// ---------- Фото ----------
app.use('/api/avatars', express.static(path.join(DATA_DIR, 'avatars'), { maxAge: '1d', index: false }));
app.use('/api/uploads', express.static(UPLOADS, { maxAge: '1d', index: false }));
app.get('/api/avatars/gallery', (req, res) => {
  const dir = path.join(DATA_DIR, 'avatars', 'gallery');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort() : [];
  res.json({ items: files.map((f) => '/api/avatars/gallery/' + f) });
});
app.post('/api/uploads', (req, res) => {
  const m = String(req.body?.dataUrl || '').match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return res.status(400).json({ error: 'Нужна картинка JPEG, PNG или WebP' });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 2 * 1024 * 1024) return res.status(400).json({ error: 'Файл больше 2 МБ' });
  fs.mkdirSync(UPLOADS, { recursive: true });
  const name = crypto.randomBytes(8).toString('hex') + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
  fs.writeFileSync(path.join(UPLOADS, name), buf);
  res.json({ url: '/api/uploads/' + name });
});

// ---------- Настройки AI (ключи хранятся на сервере, клиенту — только маска) ----------
app.get('/api/settings', (req, res) => res.json(publicSettings()));
app.put('/api/settings', (req, res) => {
  try { updateSettings(req.body || {}); res.json(publicSettings()); } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});
app.post('/api/settings/test', async (req, res) => {
  try { res.json({ ok: true, ...(await testProvider(req.body?.provider, req.body?.draft || {})) }); } catch (e) {
    res.status(200).json({ ok: false, error: e.message });
  }
});
app.post('/api/settings/models', async (req, res) => {
  try { res.json({ ok: true, models: await listModels(req.body?.provider, req.body?.draft || {}) }); } catch (e) {
    res.status(200).json({ ok: false, error: e.message });
  }
});

// Диагностика: имитация сбоя AI-сервиса, чтобы проверить сохранность переписки и UI ошибок
app.post('/api/debug/simulate-failure', (req, res) => { runtime.simulateFailure = Boolean(req.body?.on); res.json({ system: system() }); });
// Полный сброс приложения: свои персонажи удаляются, Вера — с чистого листа
app.post('/api/reset-all', async (req, res) => { await serialized(async () => store.resetAll()); res.json({ id: 'vera', characters: characterList() }); });

app.use('/api', (req, res) => res.status(404).json({ error: 'Нет такого метода API' }));

// Продакшн-сборка клиента (npm run build) раздаётся тем же сервером
const dist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

const PORT = Number(process.env.SERVER_PORT) || 3001;
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(PORT, () => {
    console.log(`Сервер «Живого собеседника»: http://localhost:${PORT}`);
    console.log('Провайдеры LLM:', providerStatus().map((p) => `${p.id}${p.configured ? '' : ' (нет ключа)'}`).join(' → '));
    getNews().then((n) => console.log(`Новости: ${n.items.length} шт.${n.offline ? ' (офлайн-примеры)' : ''}`));
  });
}
