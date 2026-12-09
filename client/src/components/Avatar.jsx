import { photoProps } from '../photo.js';
// Аватар как в Telegram: круглое фото, а если фото нет — цветной круг с инициалами.
// Опционально — эмодзи настроения в уголке.
const COLORS = ['#e17076', '#7bc862', '#65aadd', '#a695e7', '#ee7aae', '#6ec9cb', '#faa774'];

export const initials = (name = '?') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const colorFor = (name = '') => COLORS[[...name].reduce((s, c) => s + c.charCodeAt(0), 0) % COLORS.length];

export default function Avatar({ name, photo, size = 48, mood, online = false, onClick, className = '' }) {
  return (
    <span
      className={`avatar ${onClick ? 'clickable' : ''} ${className}`}
      style={{ width: size, height: size, fontSize: size * 0.4 }}
      onClick={onClick}
      title={name}
    >
      {photo
        ? <img {...photoProps(photo, `${size}px`)} alt={name} loading="lazy" decoding="async" draggable="false" />
        : <span className="avatar-initials" style={{ background: colorFor(name) }}>{initials(name)}</span>}
      {mood && <span className="avatar-mood" style={{ fontSize: Math.max(12, size * 0.3) }} title={mood.label}>{mood.emoji}</span>}
      {online && !mood && <span className="avatar-online" />}
    </span>
  );
}
