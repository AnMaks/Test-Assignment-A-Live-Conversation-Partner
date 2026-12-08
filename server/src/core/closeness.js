// Уровень близости с пользователем (идея из Replika/Nomi: отношения растут по мере общения).
// Считается только из уже сохранённых данных и ничего не меняет в характере персонажа:
// сообщения пользователя, факты, которые персонаж о нём запомнил, и положительные оценки.

export const LEVELS = [
  { min: 0, label: 'Знакомство', emoji: '👋' },
  { min: 8, label: 'Приятели', emoji: '🙂' },
  { min: 25, label: 'Друзья', emoji: '🤝' },
  { min: 60, label: 'Близкие друзья', emoji: '💛' },
];

export function closeness(rec) {
  const userMsgs = rec.messages.filter((m) => m.role === 'user').length;
  const facts = rec.memory.user.length;
  const likes = rec.messages.filter((m) => m.rating === 'up').length;
  const points = userMsgs + facts * 3 + likes * 2;
  let i = 0;
  while (i + 1 < LEVELS.length && points >= LEVELS[i + 1].min) i++;
  const next = LEVELS[i + 1];
  const progress = next ? (points - LEVELS[i].min) / (next.min - LEVELS[i].min) : 1;
  return {
    level: i,
    label: LEVELS[i].label,
    emoji: LEVELS[i].emoji,
    points,
    next: next ? { label: next.label, need: next.min - points } : null,
    progress: Math.round(progress * 100) / 100,
    parts: { userMsgs, facts, likes },
  };
}
