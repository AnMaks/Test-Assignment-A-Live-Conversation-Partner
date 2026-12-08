// Модель настроения: две оси (valence — приятно/неприятно, energy — бодрость),
// из которых выводится понятный ярлык. Каждое изменение журналируется с причиной,
// чтобы в интерфейсе было видно связь «событие → изменение настроения».

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const round = (v) => Math.round(v * 100) / 100;

export const MOOD_LIMITS = { valence: [-1, 1], energy: [0, 1] };
/** Максимальный сдвиг за одно событие — чтобы одна реплика не переворачивала настроение. */
export const MAX_STEP = 0.3;
/** Доля возврата к базовой линии за каждый час без событий. */
export const DECAY_PER_HOUR = 0.08;

const LABELS = {
  excited: ['воодушевлена', 'воодушевлён', '🤩', '#f5a623'],
  happy: ['в хорошем настроении', 'в хорошем настроении', '😊', '#f7c948'],
  calm: ['спокойна и довольна', 'спокоен и доволен', '😌', '#7bc8a4'],
  tired: ['устала', 'устал', '🥱', '#9aa5b1'],
  neutral: ['ровное настроение', 'ровное настроение', '🙂', '#8fb3d9'],
  irritated: ['раздражена', 'раздражён', '😤', '#e06c5f'],
  sad: ['грустит', 'грустит', '😔', '#6b7fd7'],
};

export function moodId({ valence, energy }) {
  if (valence >= 0.45 && energy >= 0.6) return 'excited';
  if (valence >= 0.2 && energy >= 0.35) return 'happy';
  if (valence >= 0.2) return 'calm';
  if (valence > -0.15 && energy < 0.3) return 'tired';
  if (valence > -0.15) return 'neutral';
  if (energy >= 0.55) return 'irritated';
  return 'sad';
}

/** Понятный ярлык настроения с учётом рода персонажа. */
export function moodLabel(mood, gender = 'f') {
  const id = moodId(mood);
  const [f, m, emoji, color] = LABELS[id];
  return { id, label: gender === 'm' ? m : f, emoji, color };
}

export const moodLabelText = (id, gender = 'f') => (LABELS[id] ? LABELS[id][gender === 'm' ? 1 : 0] : id);

/**
 * Применить изменение настроения.
 * @param {object} mood состояние mood (мутируется)
 * @param {{source: string, reason: string, dValence?: number, dEnergy?: number, link?: object}} change
 */
export function applyMoodChange(mood, change, now = new Date()) {
  const dV = clamp(change.dValence || 0, -MAX_STEP, MAX_STEP);
  const dE = clamp(change.dEnergy || 0, -MAX_STEP, MAX_STEP);
  if (Math.abs(dV) < 0.005 && Math.abs(dE) < 0.005) return null;
  const before = moodId(mood);
  mood.valence = round(clamp(mood.valence + dV, ...MOOD_LIMITS.valence));
  mood.energy = round(clamp(mood.energy + dE, ...MOOD_LIMITS.energy));
  mood.updatedAt = now.toISOString();
  const entry = {
    id: 'm' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 5),
    ts: now.toISOString(),
    source: change.source,
    reason: change.reason,
    dValence: round(dV),
    dEnergy: round(dE),
    valence: mood.valence,
    energy: mood.energy,
    labelBefore: before,
    labelAfter: moodId(mood),
    link: change.link || null,
  };
  mood.log.push(entry);
  if (mood.log.length > 200) mood.log.splice(0, mood.log.length - 200);
  return entry;
}

/** Постепенный возврат к базовой линии характера, пропорционально прошедшему времени. */
export function decayMood(mood, hours, base, now = new Date()) {
  if (hours <= 0 || !Number.isFinite(hours)) return null;
  const k = 1 - Math.pow(1 - DECAY_PER_HOUR, hours);
  const dV = (base.valence - mood.valence) * k;
  const dE = (base.energy - mood.energy) * k;
  if (Math.abs(dV) < 0.02 && Math.abs(dE) < 0.02) return null;
  return applyMoodChange(mood, {
    source: 'time',
    reason: `прошло ~${Math.round(hours)} ч — настроение возвращается к обычному`,
    dValence: dV,
    dEnergy: dE,
  }, now);
}

/** Влияние тона пользователя (результат анализатора) на настроение. */
export function moodFromUserTone(analysis) {
  const t = analysis?.tone || 'neutral';
  const table = {
    warm: { dValence: 0.08, dEnergy: 0.04, reason: 'собеседник говорит тепло и дружелюбно' },
    funny: { dValence: 0.1, dEnergy: 0.08, reason: 'собеседник шутит — весело' },
    sad: { dValence: -0.06, dEnergy: -0.04, reason: 'собеседнику, похоже, грустно — сопереживание' },
    rude: { dValence: -0.15, dEnergy: 0.1, reason: 'собеседник резок или груб' },
    excited: { dValence: 0.08, dEnergy: 0.1, reason: 'собеседник делится радостью' },
    neutral: null,
  };
  const c = table[t];
  return c ? { source: 'conversation', ...c } : null;
}

export function moodSummary(mood, gender = 'f') {
  const l = moodLabel(mood, gender);
  const recent = mood.log.slice(-4).map((e) => `${e.reason} (${e.dValence >= 0 ? '+' : ''}${e.dValence})`);
  return { ...l, valence: mood.valence, energy: mood.energy, recentReasons: recent };
}
