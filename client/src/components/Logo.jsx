// Логотип «Живо»: две реплики, которые перебивают друг друга. Исходник иконки — public/favicon.svg.

const Bubbles = ({ gap }) => (
  <g transform="translate(0.5 -1.5)">
    <circle cx="38" cy="28" r="15" fill="#5B63FF" />
    <path d="M45 40 L52 53 L39 42 Z" fill="#5B63FF" />
    <circle cx="26" cy="32" r="17.5" fill={gap} />
    <circle cx="26" cy="32" r="15" fill="#FF5A4E" />
    <path d="M17 42 L10 54 L24 46 Z" fill="#FF5A4E" />
    <rect x="18.5" y="28" width="3" height="8" rx="1.5" fill="#fff" />
    <rect x="24.5" y="25" width="3" height="14" rx="1.5" fill="#fff" />
    <rect x="30.5" y="27" width="3" height="10" rx="1.5" fill="#fff" />
  </g>
);

/** Иконка сайта: знак на графитовой плитке. */
export const LogoIcon = ({ size = 44 }) => (
  <svg className="logo-icon" viewBox="0 0 64 64" width={size} height={size} role="img" aria-label="Живо">
    <rect width="64" height="64" rx="15" fill="#14161F" />
    <Bubbles gap="#14161F" />
  </svg>
);

/** Знак и слово «живо». Просвет между репликами — цвет фона под логотипом (--logo-bg). */
export default function Logo({ size = 40, tagline = false }) {
  return (
    <span className="logo" style={{ '--logo-size': `${size}px` }}>
      <svg viewBox="8 9 48 46" width={size * 1.04} height={size} aria-hidden="true"><Bubbles gap="var(--logo-bg)" /></svg>
      <span className="logo-text"><b>живо</b>{tagline && <span>живое общение</span>}</span>
    </span>
  );
}
