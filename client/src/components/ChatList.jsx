import { useState } from 'react';
import Avatar from './Avatar.jsx';

const fmtWhen = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (now - d < 6 * 864e5) return d.toLocaleDateString('ru-RU', { weekday: 'short' });
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
};

/** Левая колонка: меню, поиск и список чатов с персонажами. */
export default function ChatList({ characters, activeId, onSelect, onCreate, onMenu, typingId, theme }) {
  const [q, setQ] = useState('');
  const list = characters.filter((c) => !q || (c.name + ' ' + c.occupation + ' ' + c.city).toLowerCase().includes(q.toLowerCase()));
  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <button className="icon-btn" onClick={onMenu} aria-label="Меню" title="Меню">
          <svg viewBox="0 0 24 24" width="22" height="22"><path d="M3 6h18M3 12h18M3 18h18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
        <label className="search">
          <svg viewBox="0 0 24 24" width="18" height="18"><circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" fill="none" /><path d="M20 20l-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск" />
        </label>
      </div>
      <ul className="chat-list">
        {list.map((c) => {
          const last = c.lastMessage;
          const typing = typingId === c.id;
          return (
            <li key={c.id}>
              <button className={`chat-item ${c.id === activeId ? 'active' : ''}`} onClick={() => onSelect(c.id)}>
                <Avatar name={c.name} photo={c.photo} size={54} mood={c.mood} />
                <span className="chat-item-body">
                  <span className="chat-item-top">
                    <b className="ellipsis">{c.name}</b>
                    {last && <span className="chat-item-time">{last.role === 'user' && <span className="ticks">{last.status === 'failed' ? '⚠' : '✓✓'}</span>} {fmtWhen(last.ts)}</span>}
                  </span>
                  <span className="chat-item-bottom">
                    <span className={`ellipsis ${typing ? 'accent' : ''}`}>
                      {typing ? 'печатает…' : last ? <>{last.role === 'user' && <span className="accent">Вы: </span>}{last.text}</> : <span className="muted">{c.occupation}</span>}
                    </span>
                    {c.untold > 0 && <span className="unread" title="Есть новости из жизни, которые ещё не рассказаны">{c.untold}</span>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
        {list.length === 0 && <li className="muted small pad">Никого не нашлось</li>}
      </ul>
      <button className="fab" onClick={onCreate} title="Создать своего персонажа" aria-label="Создать своего персонажа">
        <svg viewBox="0 0 24 24" width="26" height="26"><path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>
      </button>
      <div className="sidebar-foot small muted">{theme === 'dark' ? '🌙' : '☀️'} Живой собеседник · {characters.length} {characters.length === 1 ? 'персонаж' : characters.length < 5 ? 'персонажа' : 'персонажей'}</div>
    </aside>
  );
}
