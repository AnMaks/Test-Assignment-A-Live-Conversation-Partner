import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle } from 'lucide-react';

// Своё окно подтверждения вместо системного confirm(): в стиле сайта и удобное на телефоне
// (на узком экране выезжает снизу, кнопки на всю ширину).
// Использование: if (await ask({ text, ok: 'Удалить', danger: true })) …

let show = null;

/** Спросить подтверждение. Возвращает Promise<boolean>. */
export function ask({ title, text, ok = 'Да', cancel = 'Отмена', danger = false }) {
  if (!show) return Promise.resolve(window.confirm(text)); // окно ещё не смонтировано
  return new Promise((resolve) => show({ title, text, ok, cancel, danger, resolve }));
}

export default function ConfirmHost() {
  const [q, setQ] = useState(null);
  const okRef = useRef(null);
  useEffect(() => { show = setQ; return () => { show = null; }; }, []);
  const close = (v) => { q?.resolve(v); setQ(null); };
  useEffect(() => {
    if (!q) return;
    okRef.current?.focus();
    const h = (e) => { if (e.key === 'Escape') close(false); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  if (!q) return null;
  const Ico = q.danger ? AlertTriangle : HelpCircle;
  return (
    <div className="modal-backdrop confirm-backdrop" onClick={() => close(false)}>
      <div className={`modal confirm ${q.danger ? 'danger' : ''}`} role="alertdialog" aria-modal="true" aria-label={q.title || 'Подтверждение'} onClick={(e) => e.stopPropagation()}>
        <span className="confirm-ico"><Ico size={24} /></span>
        <b className="confirm-title">{q.title || (q.danger ? 'Точно?' : 'Подтвердите')}</b>
        <p>{q.text}</p>
        <div className="confirm-btns">
          <button className="btn" onClick={() => close(false)}>{q.cancel}</button>
          <button ref={okRef} className={`btn ${q.danger ? 'danger' : 'grad'}`} onClick={() => close(true)}>{q.ok}</button>
        </div>
      </div>
    </div>
  );
}
