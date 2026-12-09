// Ограничение частоты запросов (в памяти процесса, фиксированное окно).
// Защищает вход и регистрацию от подбора паролей, а бюджет AI — от бесконечных запросов
// гостей и скриптов. Числа можно поменять в .env (см. .env.example).
const num = (name, def) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : def;
};
export const LIMITS = {
  loginPerIp: () => num('RATE_LOGIN_PER_IP', 20), // попыток входа с одного IP за 15 минут
  loginPerAccount: () => num('RATE_LOGIN_PER_ACCOUNT', 8), // неудачных попыток для одного логина за 15 минут
  registerPerIp: () => num('RATE_REGISTER_PER_IP', 6), // регистраций с одного IP за час
  guestAiPerHour: () => num('RATE_GUEST_AI_PER_HOUR', 40), // AI-запросов одного гостя за час
  guestAiPerIp: () => num('RATE_GUEST_AI_PER_IP', 80), // AI-запросов всех гостей с одного IP за час
  guestAiPerDay: () => num('GUEST_AI_DAILY_LIMIT', 1500), // AI-запросов всех гостей вместе за сутки
  userAiPerHour: () => num('RATE_USER_AI_PER_HOUR', 300), // AI-запросов одного аккаунта за час
  generatePerHour: () => num('RATE_GENERATE_PER_HOUR', 10), // черновиков персонажа по описанию за час
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const buckets = new Map(); // ключ → { n, reset }
let lastSweep = Date.now();

function sweep() {
  if (Date.now() - lastSweep < MIN) return;
  lastSweep = Date.now();
  for (const [k, b] of buckets) if (b.reset <= Date.now()) buckets.delete(k);
}

/**
 * Посчитать попытку. Если лимит исчерпан — вернуть, через сколько секунд можно снова.
 * @returns {number} 0 — можно; иначе секунды до сброса окна
 */
export function hit(key, max, windowMs) {
  sweep();
  let b = buckets.get(key);
  if (!b || b.reset <= Date.now()) { b = { n: 0, reset: Date.now() + windowMs }; buckets.set(key, b); }
  if (b.n >= max) return Math.max(1, Math.ceil((b.reset - Date.now()) / 1000));
  b.n++;
  return 0;
}
/** Только проверить, не считая попытку. */
export function blocked(key, max) {
  const b = buckets.get(key);
  return b && b.reset > Date.now() && b.n >= max ? Math.max(1, Math.ceil((b.reset - Date.now()) / 1000)) : 0;
}
export const forget = (key) => buckets.delete(key);
export const _resetLimits = () => buckets.clear();

const wait = (s) => (s < 90 ? `${s} с` : s < 5400 ? `${Math.ceil(s / 60)} мин` : `${Math.ceil(s / 3600)} ч`);
const tooMany = (res, seconds, message) => {
  res.setHeader('Retry-After', String(seconds));
  return res.status(429).json({ error: `${message} Попробуйте через ${wait(seconds)}.`, retryAfter: seconds, rateLimited: true });
};

const ip = (req) => req.ip || req.socket?.remoteAddress || 'unknown';

/** Вход: лимит на IP и отдельно на логин (считаются неудачные попытки, успех сбрасывает). */
export function loginLimiter(req, res, next) {
  const login = String(req.body?.login || '').trim().toLowerCase().slice(0, 40);
  const s = hit('login-ip:' + ip(req), LIMITS.loginPerIp(), 15 * MIN) || blocked('login-acc:' + login, LIMITS.loginPerAccount());
  if (s) return tooMany(res, s, 'Слишком много попыток входа.');
  res.on('finish', () => {
    if (res.statusCode === 401) hit('login-acc:' + login, LIMITS.loginPerAccount(), 15 * MIN);
    else if (res.statusCode === 200) forget('login-acc:' + login);
  });
  next();
}

export function registerLimiter(req, res, next) {
  const s = hit('reg-ip:' + ip(req), LIMITS.registerPerIp(), HOUR);
  if (s) return tooMany(res, s, 'Слишком много регистраций с этого адреса.');
  next();
}

export function setupCodeLimiter(req, res, next) {
  const s = hit('setup-ip:' + ip(req), 5, 15 * MIN);
  if (s) return tooMany(res, s, 'Слишком много попыток ввести код настройки.');
  next();
}

/**
 * Запросы, которые тратят AI: сообщение, повтор, открытие чата, «прошёл день», создание персонажа.
 * Гостю — лимит на себя, на IP (новая cookie не помогает) и общий суточный потолок для всех гостей.
 */
export function aiLimiter({ heavy = false } = {}) {
  return (req, res, next) => {
    let s;
    if (req.user) {
      s = hit('ai-user:' + req.user.id, LIMITS.userAiPerHour(), HOUR)
        || (heavy && hit('gen-user:' + req.user.id, LIMITS.generatePerHour(), HOUR));
      if (s) return tooMany(res, s, 'Слишком много запросов к AI за час.');
      return next();
    }
    s = hit('ai-guest-ip:' + ip(req), LIMITS.guestAiPerIp(), HOUR)
      || hit('ai-guest:' + req.guestId, LIMITS.guestAiPerHour(), HOUR)
      || (heavy && hit('gen-guest-ip:' + ip(req), Math.max(1, Math.floor(LIMITS.generatePerHour() / 2)), HOUR));
    if (s) return tooMany(res, s, 'В гостевом режиме можно отправить не так много сообщений подряд. Создайте аккаунт — лимит станет больше.');
    s = hit('ai-guests-day', LIMITS.guestAiPerDay(), 24 * HOUR);
    if (s) return tooMany(res, s, 'На сегодня гостевой лимит сообщений исчерпан. С аккаунтом можно продолжить.');
    next();
  };
}

/** Лимит для сообщений из Telegram (тот же счётчик, что у аккаунта на сайте). */
export const telegramAllowed = (uid) => hit('ai-user:' + uid, LIMITS.userAiPerHour(), HOUR) === 0;
