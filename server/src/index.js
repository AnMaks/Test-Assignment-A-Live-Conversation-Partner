import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Store } from './store/store.js';
import { persona, storyArcs } from './core/persona.js';
import { moodSummary } from './core/mood.js';
import { PARAMS, TOPICS, TOPIC_LIMITS, FEEDBACK_RULES } from './core/adaptation.js';
import { openSession, skipTime, sendMessage, retryMessage, rateMessage, styleFeedback, serialized } from './core/conversation.js';
import { providerStatus, runtime } from './llm/client.js';
import { getNews, FEEDS } from './news/news.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const app = express();
const store = new Store();

app.use(cors());
app.use(express.json({ limit: '100kb' }));

function publicState() {
  const s = store.state;
  return {
    persona: {
      name: persona.name, shortName: persona.shortName, age: persona.age, city: persona.city, country: persona.country,
      district: persona.district, occupation: persona.occupation, biography: persona.biography, traits: persona.traits,
      habits: persona.habits, interests: persona.interests, friends: persona.friends, timezone: persona.timezone,
    },
    messages: s.messages,
    mood: { ...moodSummary(s.mood), log: s.mood.log.slice(-60), baseline: persona.baselineMood },
    memory: s.memory,
    stories: {
      day: s.stories.day,
      arcs: storyArcs.map((a) => ({ id: a.id, title: a.title, topic: a.topic, friend: a.friend, total: a.steps.length, done: s.stories.progress[a.id] })),
    },
    adaptation: { ...s.adaptation, log: s.adaptation.log.slice(-80), meta: { params: PARAMS, topics: TOPICS, topicLimits: TOPIC_LIMITS, feedback: Object.fromEntries(Object.entries(FEEDBACK_RULES).map(([k, v]) => [k, v.label])) } },
    providers: providerStatus(),
    simulateFailure: runtime.simulateFailure,
  };
}

const wrap = (fn) => async (req, res) => {
  try {
    const out = await fn(req, res);
    res.json({ ...out, state: publicState() });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message, attempts: e.attempts, messageId: e.messageId, state: publicState() });
  }
};

app.get('/api/health', (req, res) => res.json({ ok: true }));
app.get('/api/state', wrap(async () => ({})));
app.post('/api/session/open', wrap(async () => openSession(store)));
app.post('/api/time-skip', wrap(async () => skipTime(store)));

app.post('/api/chat', wrap(async (req) => {
  const text = String(req.body?.text || '').trim();
  if (!text) throw Object.assign(new Error('Пустое сообщение'), { status: 400 });
  if (text.length > 2000) throw Object.assign(new Error('Сообщение слишком длинное (макс. 2000 символов)'), { status: 400 });
  return sendMessage(store, { text, newsId: req.body?.newsId || null });
}));
app.post('/api/chat/retry', wrap(async (req) => retryMessage(store, req.body?.messageId)));
app.post('/api/feedback', wrap(async (req) => rateMessage(store, { messageId: req.body?.messageId, rating: Math.sign(Number(req.body?.rating) || 0) })));
app.post('/api/style', wrap(async (req) => styleFeedback(store, req.body?.kind)));

app.get('/api/news', async (req, res) => {
  const n = await getNews({ force: req.query.force === '1' });
  res.json({ items: n.items, fetchedAt: n.fetchedAt, offline: n.offline, stale: n.stale || false, errors: n.errors, feeds: FEEDS.map((f) => f.name) });
});

app.post('/api/reset', wrap(async (req) => serialized(async () => {
  const part = req.body?.part || 'all';
  store.reset(part);
  return { reset: part };
})));

// Диагностика: имитация сбоя AI-сервиса, чтобы проверить сохранность переписки и UI ошибок
app.post('/api/debug/simulate-failure', wrap(async (req) => { runtime.simulateFailure = Boolean(req.body?.on); return {}; }));

// Продакшн-сборка клиента (npm run build) раздаётся тем же сервером
const dist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

const PORT = Number(process.env.SERVER_PORT) || 3001;
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(PORT, () => {
    console.log(`Сервер Веры: http://localhost:${PORT}`);
    console.log('Провайдеры LLM:', providerStatus().map((p) => `${p.id}${p.configured ? '' : ' (нет ключа)'}`).join(' → '));
    getNews().then((n) => console.log(`Новости: ${n.items.length} шт.${n.offline ? ' (офлайн-примеры)' : ''}`));
  });
}
