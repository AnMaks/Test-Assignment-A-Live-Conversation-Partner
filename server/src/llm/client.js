// Единый клиент для бесплатных LLM с OpenAI-совместимым API.
// Порядок провайдеров, ключи и модели задаются в интерфейсе («Настройки AI»), а если там
// пусто — в .env (LLM_PROVIDER, LLM_FALLBACKS, *_API_KEY, *_MODEL). При ошибке идём по цепочке.
// Последний рубеж — mock: работает без сети и ключей, чтобы прототип можно было проверить бесплатно.
import { mockReply } from './mock.js';
import { loadSettings, saveSettings, mask } from './settings.js';

export const PROVIDERS = {
  groq: {
    label: 'Groq',
    url: 'https://api.groq.com/openai/v1',
    keyEnv: 'GROQ_API_KEY',
    modelEnv: 'GROQ_MODEL',
    defaultModel: 'qwen/qwen3.8-27b,openai/gpt-oss-120b',
    // Анализ реплик — отдельной лёгкой моделью: у Groq лимиты считаются на каждую модель отдельно
    analysisModel: 'openai/gpt-oss-20b,qwen/qwen3.8-27b',
    keyUrl: 'https://console.groq.com/keys',
  },
  openrouter: {
    label: 'OpenRouter',
    url: 'https://openrouter.ai/api/v1',
    keyEnv: 'OPENROUTER_API_KEY',
    modelEnv: 'OPENROUTER_MODEL',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    headers: { 'HTTP-Referer': 'http://localhost:5173', 'X-Title': 'Zhivoy Sobesednik' },
    keyUrl: 'https://openrouter.ai/keys',
  },
  gemini: {
    label: 'Google Gemini',
    url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyEnv: 'GEMINI_API_KEY',
    modelEnv: 'GEMINI_MODEL',
    defaultModel: 'gemini-2.0-flash',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  custom: {
    label: 'Свой OpenAI-совместимый',
    url: null, // задаётся пользователем: Ollama, LM Studio, DeepSeek, Mistral и т. д.
    keyEnv: 'CUSTOM_API_KEY',
    modelEnv: 'CUSTOM_MODEL',
    urlEnv: 'CUSTOM_BASE_URL',
    defaultModel: '',
    keyOptional: true, // локальным серверам (Ollama) ключ не нужен
  },
  mock: { label: 'Офлайн-шаблоны', offline: true },
};

export const runtime = {
  /** Флаг для демонстрации сбоя: все провайдеры (включая mock) «падают». */
  simulateFailure: false,
};

/** Итоговая конфигурация провайдера: интерфейс → .env → значения по умолчанию. */
export function providerConfig(id) {
  const p = PROVIDERS[id];
  const ui = loadSettings().providers[id] || {};
  if (p.offline) return { id, ...p, configured: true, model: 'offline-templates' };
  const key = ui.apiKey || process.env[p.keyEnv] || '';
  const baseUrl = (ui.baseUrl || (p.urlEnv && process.env[p.urlEnv]) || p.url || '').replace(/\/+$/, '');
  const model = ui.model || process.env[p.modelEnv] || p.defaultModel;
  const analysisModel = ui.analysisModel || process.env[p.modelEnv.replace('_MODEL', '_ANALYSIS_MODEL')] || p.analysisModel || model;
  return {
    id, ...p, key, baseUrl, model, analysisModel,
    keySource: ui.apiKey ? 'ui' : process.env[p.keyEnv] ? 'env' : null,
    configured: Boolean(baseUrl && model && (key || p.keyOptional)),
  };
}

export function providerChain() {
  const ui = loadSettings().order;
  if (Array.isArray(ui) && ui.length) return [...new Set(ui)].filter((p) => PROVIDERS[p]);
  const main = (process.env.LLM_PROVIDER || 'groq').trim();
  const fallbacks = (process.env.LLM_FALLBACKS ?? 'openrouter,gemini,mock').split(',').map((s) => s.trim()).filter(Boolean);
  return [...new Set([main, ...fallbacks])].filter((p) => PROVIDERS[p]);
}

export function providerStatus() {
  return providerChain().map((id) => {
    const c = providerConfig(id);
    return { id, label: c.label, configured: c.configured, model: String(c.model).split(',')[0].trim() };
  });
}

/** Что видит интерфейс настроек: ключи только в замаскированном виде. */
export function publicSettings() {
  const order = providerChain();
  return {
    order,
    providers: Object.keys(PROVIDERS).map((id) => {
      const c = providerConfig(id);
      return {
        id, label: c.label, offline: Boolean(c.offline), enabled: order.includes(id),
        keyMasked: c.offline ? null : mask(c.key), keySource: c.keySource || null,
        model: c.offline ? '' : (loadSettings().providers[id]?.model || ''),
        analysisModel: c.offline ? '' : (loadSettings().providers[id]?.analysisModel || ''),
        baseUrl: id === 'custom' ? (loadSettings().providers[id]?.baseUrl || '') : '',
        defaultModel: c.defaultModel || '', defaultAnalysisModel: PROVIDERS[id].analysisModel || '',
        effectiveModel: c.offline ? 'offline-templates' : c.model,
        keyUrl: c.keyUrl || null, configured: c.configured, keyOptional: Boolean(c.keyOptional),
      };
    }),
  };
}

/**
 * Обновить настройки из интерфейса.
 * apiKey: строка — новый ключ; '' или null — удалить сохранённый в интерфейсе; undefined — не менять.
 */
export function updateSettings({ order, providers = {} } = {}) {
  const s = structuredClone(loadSettings());
  if (Array.isArray(order)) {
    const clean = [...new Set(order.filter((id) => PROVIDERS[id]))];
    if (!clean.length) throw Object.assign(new Error('Нужен хотя бы один провайдер'), { status: 400 });
    s.order = clean;
  }
  for (const [id, v] of Object.entries(providers)) {
    if (!PROVIDERS[id] || PROVIDERS[id].offline || !v || typeof v !== 'object') continue;
    const cur = (s.providers[id] ||= {});
    if (typeof v.apiKey === 'string' && v.apiKey.trim()) cur.apiKey = v.apiKey.trim().slice(0, 300);
    else if (v.apiKey === '' || v.apiKey === null) delete cur.apiKey;
    for (const k of ['model', 'analysisModel', 'baseUrl']) {
      if (typeof v[k] === 'string') { const t = v[k].trim().slice(0, 300); if (t) cur[k] = t; else delete cur[k]; }
    }
    if (cur.baseUrl && !/^https?:\/\//i.test(cur.baseUrl)) throw Object.assign(new Error('Адрес API должен начинаться с http:// или https://'), { status: 400 });
  }
  s.updatedAt = new Date().toISOString();
  saveSettings(s);
  return publicSettings();
}

export class LLMError extends Error {
  constructor(message, attempts) { super(message); this.attempts = attempts; }
}

/** Один запрос к одной модели. */
async function callModel(c, model, { messages, json, temperature, maxTokens }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Number(process.env.LLM_TIMEOUT_MS) || 25000);
  try {
    const body = { model, messages, temperature, max_tokens: maxTokens };
    if (json) body.response_format = { type: 'json_object' };
    const res = await fetch(c.baseUrl + '/chat/completions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(c.key ? { Authorization: `Bearer ${c.key}` } : {}), ...(c.headers || {}) },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      // Сколько секунд просит подождать провайдер (заголовок retry-after или «try again in 4.2s»)
      const wait = Number(res.headers.get('retry-after')) || Number(t.match(/try again in ([\d.]+)s/)?.[1]) || null;
      throw Object.assign(new Error(`${model}: HTTP ${res.status}: ${t.slice(0, 160)}`), { status: res.status, retryAfter: wait });
    }
    const data = await res.json();
    // Некоторые модели (Qwen, DeepSeek) могут вернуть рассуждения в <think> — убираем
    const text = (data?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (!text) throw new Error(`${model}: пустой ответ модели`);
    return { text, model };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`${model}: таймаут запроса`);
    if (e.cause?.code === 'ECONNREFUSED') throw new Error(`${model}: сервер ${c.baseUrl} недоступен`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Запрос к провайдеру. В модели можно указать несколько вариантов через запятую:
 * если модель снята с поддержки (404) или перегружена (429/5xx), пробуем следующую.
 */
export async function callProvider(id, req, override = null) {
  const c = override || providerConfig(id);
  if (!c.configured) throw new Error(c.baseUrl ? 'нет ключа или модели' : 'не задан адрес API');
  const list = req.purpose === 'analysis' ? c.analysisModel : c.model;
  const models = String(list).split(',').map((m) => m.trim()).filter(Boolean);
  const errors = [];
  for (const model of models) {
    try {
      try {
        return await callModel(c, model, req);
      } catch (e) {
        // Строгий JSON-режим иногда отклоняет ответ модели — повторяем без него, JSON разберёт вызывающий код
        if (req.json && e.status === 400 && /json/i.test(e.message)) return await callModel(c, model, { ...req, json: false });
        throw e;
      }
    } catch (e) {
      // Лимит бесплатного тарифа: если ждать недолго — ждём и повторяем ту же модель один раз
      if (e.status === 429 && e.retryAfter && e.retryAfter <= 12) {
        await new Promise((r) => setTimeout(r, e.retryAfter * 1000 + 300));
        try { return await callModel(c, model, req); } catch (e2) { e = e2; }
      }
      errors.push(e.message);
      // Ошибка ключа (401/403) не исправится сменой модели
      if (e.status === 401 || e.status === 403) break;
    }
  }
  throw new Error(errors.join(' | '));
}

/** Проверка подключения из интерфейса. Можно передать ещё не сохранённые ключ/модель/адрес. */
export async function testProvider(id, draft = {}) {
  if (!PROVIDERS[id] || PROVIDERS[id].offline) throw Object.assign(new Error('Этот провайдер нельзя проверить'), { status: 400 });
  const base = providerConfig(id);
  const c = {
    ...base,
    key: draft.apiKey?.trim() || base.key,
    baseUrl: (draft.baseUrl?.trim() || base.baseUrl || '').replace(/\/+$/, ''),
    model: draft.model?.trim() || base.model,
  };
  c.configured = Boolean(c.baseUrl && c.model && (c.key || c.keyOptional));
  const t = Date.now();
  const r = await callProvider(id, { messages: [{ role: 'user', content: 'Ответь одним словом: привет' }], temperature: 0, maxTokens: 20 }, c);
  return { ok: true, model: r.model, reply: r.text.slice(0, 80), ms: Date.now() - t };
}

/** Список моделей провайдера (GET /models) — чтобы не гадать с названием модели. */
export async function listModels(id, draft = {}) {
  const base = providerConfig(id);
  const key = draft.apiKey?.trim() || base.key;
  const url = (draft.baseUrl?.trim() || base.baseUrl || '').replace(/\/+$/, '');
  if (!url) throw Object.assign(new Error('Не задан адрес API'), { status: 400 });
  const res = await fetch(url + '/models', { headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(base.headers || {}) }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`), { status: 502 });
  const data = await res.json();
  return (data.data || data.models || []).map((m) => String(m.id || m.name || '').replace(/^models\//, '')).filter(Boolean).sort();
}

/**
 * @param {{messages: Array, json?: boolean, temperature?: number, maxTokens?: number, purpose?: string, mock?: object}} req
 *   mock — контекст для офлайн-ответа (kind: 'reply' | 'analysis' | 'opener', ...)
 */
// Суточный потолок обращений к платным/лимитированным API на весь сервер (LLM_DAILY_LIMIT).
// Когда он исчерпан, ответы идут из офлайн-режима, а не тратят ключ дальше.
const budget = { day: '', used: 0 };
export function llmBudget() {
  const limit = Number(process.env.LLM_DAILY_LIMIT) || 3000;
  const day = new Date().toISOString().slice(0, 10);
  if (budget.day !== day) Object.assign(budget, { day, used: 0 });
  return { limit, used: budget.used, left: Math.max(0, limit - budget.used) };
}

export async function chat(req) {
  const attempts = [];
  if (runtime.simulateFailure) {
    throw new LLMError('Сбой AI-сервиса (имитация включена в настройках)', [{ provider: 'all', error: 'simulated' }]);
  }
  const { mock: mockCtx, ...llmReq } = req;
  for (const id of providerChain()) {
    try {
      if (id === 'mock') {
        if (mockCtx?.kind === 'none') throw new Error('офлайн-режим не умеет это делать');
        const text = mockReply(mockCtx || {});
        return { text, provider: 'mock', model: 'offline-templates', attempts, fallbackUsed: attempts.some((a) => !a.skipped) };
      }
      if (!providerConfig(id).configured) { attempts.push({ provider: id, error: 'не настроен', skipped: true }); continue; }
      if (llmBudget().left <= 0) { attempts.push({ provider: id, error: 'исчерпан суточный лимит запросов к AI', skipped: true }); continue; }
      budget.used++;
      const r = await callProvider(id, { temperature: 0.85, maxTokens: 600, ...llmReq });
      return { ...r, provider: id, attempts, fallbackUsed: attempts.some((a) => !a.skipped) };
    } catch (e) {
      attempts.push({ provider: id, error: e.message });
      console.warn(`[llm] ${id} не ответил: ${e.message}`);
    }
  }
  throw new LLMError('Ни один AI-провайдер не ответил', attempts);
}

