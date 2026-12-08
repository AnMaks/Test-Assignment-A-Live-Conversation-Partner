// Панель навигации иконками (как у botfans/lovix): слева на широком экране, снизу на телефоне.
const I = {
  discover: <path d="M12 3a9 9 0 100 18 9 9 0 000-18zm3.5 5.5l-2 5-5 2 2-5z" />,
  chats: <path d="M4 5h16v11H8l-4 4z" />,
  create: <path d="M12 5v14M5 12h14" />,
  settings: <><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M17 6l3 3M14 9l2 2" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5" /></>,
  moon: <path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z" />,
};
import Avatar from './Avatar.jsx';

const Icon = ({ d }) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;

export default function NavRail({ view, onView, onCreate, onSettings, theme, onTheme, unread = 0, bottom = false, user, onAccount }) {
  const item = (id, label, d, onClick, active, badge) => (
    <button key={id} className={`rail-item ${active ? 'on' : ''}`} onClick={onClick} title={label} aria-label={label} aria-current={active ? 'page' : undefined}>
      <Icon d={d} />{badge > 0 && <span className="rail-badge">{badge}</span>}
      <span className="rail-label">{label}</span>
    </button>
  );
  return (
    <nav className={bottom ? 'bottom-nav' : 'rail'}>
      {!bottom && <div className="rail-logo" title="Живой собеседник">ЖС</div>}
      {item('discover', 'Обзор', I.discover, () => onView('discover'), view === 'discover')}
      {item('chats', 'Чаты', I.chats, () => onView('chat'), view === 'chat', unread)}
      {item('create', 'Создать', I.create, onCreate, false)}
      {!bottom && <span className="grow" />}
      {onSettings && item('settings', 'AI-ключи', I.settings, onSettings, false)}
      {!bottom && item('theme', theme === 'dark' ? 'Светлая' : 'Тёмная', theme === 'dark' ? I.sun : I.moon, onTheme, false)}
      {!user && onAccount && (
        <button className="rail-item rail-login" onClick={onAccount} title="Войти или создать аккаунт, чтобы переписка сохранялась" aria-label="Войти">
          <Icon d={<><path d="M15 3h4a2 2 0 012 2v14a2 2 0 01-2 2h-4" /><path d="M10 17l5-5-5-5M15 12H3" /></>} />
          <span className="rail-label">Войти</span>
        </button>
      )}
      {user && (
        <button className="rail-item rail-account" onClick={onAccount} title={`Аккаунт: ${user.name}`} aria-label="Аккаунт">
          <Avatar name={user.name} size={bottom ? 24 : 32} />
          {user.telegram && <span className="rail-tg" title="Telegram привязан">✈</span>}
          <span className="rail-label">{bottom ? 'Аккаунт' : user.name.split(' ')[0].slice(0, 9)}</span>
        </button>
      )}
    </nav>
  );
}
