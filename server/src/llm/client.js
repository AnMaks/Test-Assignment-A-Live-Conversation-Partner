// Единый клиент для бесплатных LLM с OpenAI-совместимым API.
// Провайдер выбирается в .env (LLM_PROVIDER), при ошибке идём по цепочке LLM_FALLBACKS.
// Последний рубеж — mock: работает без сети и ключей, чтобы прототип можно было проверить бесплатно.
import { mockReply } from './mock.js';

export const PROVIDERS = {
  groq: {
    url: 'https://api.groq.com/openai/v1/chat/completions',
    keyEnv: 'GROQ_API_KEY',
    modelEnv: 'GROQ_MODEL',
    defaultModel: 'qwen/qwen3.8-27b,openai/gpt-oss-120b',
    // Анализ реплик — отдельной лёгкой моделью: у Groq лимиты считаются на каждую модель отдельно
    analysisModel: 'openai/gpt-oss-20b,qwen/qwen3.8-27b',
  },
  openrouter: {
    url: 'https://openrouter.ai/api/v1/chat/completions',
    keyEnv: 'OPENROUTER_API_KEY',
    modelEnv: 'OPENROUTER_MODEL',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    headers: { 'HTTP-Referer': 'http://localhost:5173', 'X-Title': 'Zhivoy Sobesednik' },
  },
  gemini: {
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    keyEnv: 'GEMINI_API_KEY',
    modelEnv: 'GEMINI_MODEL',
    defaultModel: 'gemini-2.0-flash',
  },
  mock: { offline: true },
};

export const runtime = {
  /** Флаг для демонстрации сбоя: все провайдеры (включая mock) «падают». */
  simulateFailure: false,
};

export function providerChain() {
  const main = (process.env.LLM_PROVIDER || 'groq').trim();
  const fallbacks = (process.env.LLM_FALLBACKS ?? 'openrouter,gemini,mock').split(',').map((s) => s.trim()).filter(Boolean);
  return [...new Set([main, ...fallbacks])].filter((p) => PROVIDERS[p]);
}

export function providerStatus() {
  return providerChain().map((id) => {
    const p = PROVIDERS[id];
    return {
      id,
      configured: p.offline ? true : Boolean(process.env[p.keyEnv]),
      model: p.offline ? 'offline-templates' : (process.env[p.modelEnv] || p.defaultModel).split(',')[0].trim(),
    };
  });
}

export class LLMError extends Error {
  constructor(message, attempts) { super(message); this.attempts = attempts; }
}

/** Один запрос к одной модели. */
async function callModel(p, key, model, { messages, json, temperature, maxTokens }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Number(process.env.LLM_TIMEOUT_MS) || 25000);
  try {
    const body = { model, messages, temperature, max_tokens: maxTokens };
    if (json) body.response_format = { type: 'json_object' };
    const res = await fetch(p.url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, ...(p.headers || {}) },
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
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Запрос к провайдеру. В *_MODEL можно указать несколько моделей через запятую:
 * если модель снята с поддержки (404) или перегружена (429/5xx), пробуем следующую.
 */
async function callOpenAICompatible(id, req) {
  const p = PROVIDERS[id];
  const key = process.env[p.keyEnv];
  if (!key) throw new Error(`нет ключа ${p.keyEnv}`);
  const analysisEnv = p.modelEnv.replace('_MODEL', '_ANALYSIS_MODEL');
  const list = req.purpose === 'analysis'
    ? process.env[analysisEnv] || p.analysisModel || process.env[p.modelEnv] || p.defaultModel
    : process.env[p.modelEnv] || p.defaultModel;
  const models = list.split(',').map((m) => m.trim()).filter(Boolean);
  const errors = [];
  for (const model of models) {
    try {
      try {
        return await callModel(p, key, model, req);
      } catch (e) {
        // Строгий JSON-режим иногда отклоняет ответ модели — повторяем без него, JSON разберёт вызывающий код
        if (req.json && e.status === 400 && /json/i.test(e.message)) return await callModel(p, key, model, { ...req, json: false });
        throw e;
      }
    } catch (e) {
      // Лимит бесплатного тарифа: если ждать недолго — ждём и повторяем ту же модель один раз
      if (e.status === 429 && e.retryAfter && e.retryAfter <= 12) {
        await new Promise((r) => setTimeout(r, e.retryAfter * 1000 + 300));
        try { return await callModel(p, key, model, req); } catch (e2) { e = e2; }
      }
      errors.push(e.message);
      // Ошибка ключа (401/403) не исправится сменой модели
      if (e.status === 401 || e.status === 403) break;
    }
  }
  throw new Error(errors.join(' | '));
}

/**
 * @param {{messages: Array, json?: boolean, temperature?: number, maxTokens?: number, mock?: object}} req
 *   mock — контекст для офлайн-ответа (kind: 'reply' | 'analysis' | 'opener', ...)
 */
export async function chat(req) {
  const attempts = [];
  if (runtime.simulateFailure) {
    throw new LLMError('Сбой AI-сервиса (симуляция включена в панели «Диагностика»)', [{ provider: 'all', error: 'simulated' }]);
  }
  for (const id of providerChain()) {
    try {
      if (id === 'mock') {
        const text = mockReply(req.mock || {});
        return { text, provider: 'mock', model: 'offline-templates', attempts, fallbackUsed: attempts.some((a) => !a.skipped) };
      }
      if (!process.env[PROVIDERS[id].keyEnv]) { attempts.push({ provider: id, error: 'нет ключа', skipped: true }); continue; }
      const { mock: _m, ...llmReq } = req;
      const r = await callOpenAICompatible(id, { temperature: 0.85, maxTokens: 600, ...llmReq });
      return { ...r, provider: id, attempts, fallbackUsed: attempts.some((a) => !a.skipped) };
    } catch (e) {
      attempts.push({ provider: id, error: e.message });
      console.warn(`[llm] ${id} не ответил: ${e.message}`);
    }
  }
  throw new LLMError('Ни один AI-провайдер не ответил', attempts);
}
