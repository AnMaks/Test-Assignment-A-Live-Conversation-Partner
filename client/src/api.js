// Тонкий клиент к серверу. Ответы по персонажу содержат актуальное состояние (character)
// и список чатов (characters) — даже при ошибке, поэтому сохранённая переписка всегда на экране.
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
  if (!res.ok) throw Object.assign(new Error(data.error || `Ошибка ${res.status}`), data, { status: res.status, auth: res.status === 401 });
  return data;
}

const c = (id) => '/characters/' + encodeURIComponent(id);

export const api = {
  register: (data) => request('/auth/register', { method: 'POST', body: data }),
  login: (data) => request('/auth/login', { method: 'POST', body: data }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  claimAdmin: (code) => request('/auth/claim-admin', { method: 'POST', body: { code } }),
  me: () => request('/auth/me'),
  authStatus: () => request('/auth/status'),
  updateMe: (data) => request('/auth/me', { method: 'PUT', body: data }),
  changePassword: (oldPassword, newPassword) => request('/auth/password', { method: 'POST', body: { oldPassword, newPassword } }),
  telegram: () => request('/telegram'),
  telegramLink: () => request('/telegram/link', { method: 'POST' }),
  telegramUnlink: () => request('/telegram/link', { method: 'DELETE' }),
  telegramToken: (token) => request('/telegram/token', { method: 'PUT', body: { token } }),
  telegramRestart: () => request('/telegram/restart', { method: 'POST' }),

  bootstrap: () => request('/bootstrap'),
  state: (id) => request(c(id) + '/state'),
  open: (id) => request(c(id) + '/open', { method: 'POST' }),
  send: (id, text, newsId) => request(c(id) + '/chat', { method: 'POST', body: { text, newsId } }),
  retry: (id, messageId) => request(c(id) + '/chat/retry', { method: 'POST', body: { messageId } }),
  rate: (id, messageId, rating) => request(c(id) + '/feedback', { method: 'POST', body: { messageId, rating } }),
  style: (id, kind) => request(c(id) + '/style', { method: 'POST', body: { kind } }),
  skip: (id) => request(c(id) + '/time-skip', { method: 'POST' }),
  news: (id, force) => request(c(id) + '/news' + (force ? '?force=1' : '')),
  reset: (id, part) => request(c(id) + '/reset', { method: 'POST', body: { part } }),

  createCharacter: (data) => request('/characters', { method: 'POST', body: data }),
  updateCharacter: (id, data) => request(c(id), { method: 'PUT', body: data }),
  deleteCharacter: (id) => request(c(id), { method: 'DELETE' }),
  generateCharacter: (description) => request('/characters/generate', { method: 'POST', body: { description } }),
  gallery: () => request('/avatars/gallery'),
  upload: (dataUrl) => request('/uploads', { method: 'POST', body: { dataUrl } }),

  settings: () => request('/settings'),
  saveSettings: (data) => request('/settings', { method: 'PUT', body: data }),
  testProvider: (provider, draft) => request('/settings/test', { method: 'POST', body: { provider, draft } }),
  listModels: (provider, draft) => request('/settings/models', { method: 'POST', body: { provider, draft } }),

  simulateFailure: (on) => request('/debug/simulate-failure', { method: 'POST', body: { on } }),
  resetAll: () => request('/reset-all', { method: 'POST' }),
};
