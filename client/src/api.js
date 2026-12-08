// Тонкий клиент к серверу. Каждый ответ содержит актуальное state,
// поэтому UI всегда показывает то, что реально сохранено на сервере.
async function request(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch('/api' + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Object.assign(new Error('Сервер недоступен. Проверьте, что запущен npm run dev.'), { network: true });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Ошибка ${res.status}`), data);
  return data;
}

export const api = {
  state: () => request('/state'),
  open: () => request('/session/open', { method: 'POST' }),
  send: (text, newsId) => request('/chat', { method: 'POST', body: { text, newsId } }),
  retry: (messageId) => request('/chat/retry', { method: 'POST', body: { messageId } }),
  rate: (messageId, rating) => request('/feedback', { method: 'POST', body: { messageId, rating } }),
  style: (kind) => request('/style', { method: 'POST', body: { kind } }),
  skip: () => request('/time-skip', { method: 'POST' }),
  news: (force) => request('/news' + (force ? '?force=1' : '')),
  reset: (part) => request('/reset', { method: 'POST', body: { part } }),
  simulateFailure: (on) => request('/debug/simulate-failure', { method: 'POST', body: { on } }),
};
