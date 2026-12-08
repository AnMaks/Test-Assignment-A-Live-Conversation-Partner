// Аватар Веры, нарисованный в SVG. Настроение меняет лицо плавно:
// valence → изгиб рта и брови, energy → открытость глаз, ярлык → цвет фона.
export default function Avatar({ mood, size = 96 }) {
  const v = mood?.valence ?? 0.3;
  const e = mood?.energy ?? 0.5;
  const color = mood?.color || '#8fb3d9';
  const mouthCurve = 6 + v * 10; // >0 — улыбка, <0 — грусть
  const eyeOpen = 1.2 + e * 3.2;
  const browTilt = v < -0.15 ? (e > 0.55 ? 3 : -3) : 0; // раздражение — брови «домиком» вниз, грусть — вверх
  return (
    <svg className="avatar" width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={`Вера: ${mood?.label || ''}`}>
      <defs>
        <radialGradient id="avbg" cx="50%" cy="40%" r="70%">
          <stop offset="0%" stopColor={color} stopOpacity="0.55" />
          <stop offset="100%" stopColor={color} stopOpacity="0.95" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="50" r="49" fill="url(#avbg)" style={{ transition: 'all .8s' }} />
      {/* волосы (каре) */}
      <path d="M22 52 C20 24, 80 24, 78 52 L78 70 L68 70 L68 46 C60 40, 40 40, 32 46 L32 70 L22 70 Z" fill="#3b2a24" />
      {/* лицо */}
      <ellipse cx="50" cy="54" rx="19" ry="22" fill="#f6d7c3" />
      {/* чёлка */}
      <path d="M31 46 C36 30, 64 30, 69 46 C60 40, 50 44, 42 40 C38 44, 34 45, 31 46 Z" fill="#3b2a24" />
      {/* брови */}
      <line x1="39" y1={46 + browTilt} x2="46" y2={46 - browTilt} stroke="#3b2a24" strokeWidth="1.6" strokeLinecap="round" style={{ transition: 'all .6s' }} />
      <line x1="54" y1={46 - browTilt} x2="61" y2={46 + browTilt} stroke="#3b2a24" strokeWidth="1.6" strokeLinecap="round" style={{ transition: 'all .6s' }} />
      {/* глаза */}
      <ellipse cx="42.5" cy="52" rx="2.6" ry={eyeOpen} fill="#2b2b33" style={{ transition: 'all .6s' }} className="eye" />
      <ellipse cx="57.5" cy="52" rx="2.6" ry={eyeOpen} fill="#2b2b33" style={{ transition: 'all .6s' }} className="eye" />
      {/* щёки */}
      <circle cx="38" cy="60" r="3" fill="#f1a7a0" opacity={0.25 + Math.max(0, v) * 0.5} />
      <circle cx="62" cy="60" r="3" fill="#f1a7a0" opacity={0.25 + Math.max(0, v) * 0.5} />
      {/* рот */}
      <path d={`M43 66 Q50 ${66 + mouthCurve * 0.6} 57 66`} stroke="#9a3c3c" strokeWidth="1.8" fill="none" strokeLinecap="round" style={{ transition: 'all .6s' }} />
      {/* шарф */}
      <path d="M30 80 C40 74, 60 74, 70 80 L74 100 L26 100 Z" fill="#c8553d" />
      <path d="M44 78 L40 98 L48 98 Z" fill="#a8432f" />
    </svg>
  );
}
