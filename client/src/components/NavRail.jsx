// Панель навигации иконками (как у botfans/lovix): слева на широком экране, снизу на телефоне.
// Иконки — набор Lucide (лицензия ISC).
import { Compass, MessageCircle, Plus, KeyRound, Sun, Moon, LogIn, Send, HelpCircle } from 'lucide-react';
import Avatar from './Avatar.jsx';
import { LogoIcon } from './Logo.jsx';

export default function NavRail({ view, onView, onCreate, onSettings, theme, onTheme, unread = 0, bottom = false, user, onAccount, onHelp }) {
  const item = (id, label, Icon, onClick, active, badge, cls = '') => (
    <button key={id} className={`rail-item ${active ? 'on' : ''} ${cls}`} onClick={onClick} title={label} aria-label={label} aria-current={active ? 'page' : undefined}>
      <span className="rail-ico"><Icon size={22} strokeWidth={active ? 2.2 : 1.9} />{badge > 0 && <span className="rail-badge">{badge}</span>}</span>
      <span className="rail-label">{label}</span>
    </button>
  );
  return (
    <nav className={bottom ? 'bottom-nav' : 'rail'}>
      {!bottom && <div className="rail-logo" title="Живо"><LogoIcon size={44} /></div>}
      {item('discover', 'Обзор', Compass, () => onView('discover'), view === 'discover')}
      {item('chats', 'Чаты', MessageCircle, () => onView('chat'), view === 'chat', unread)}
      {item('create', 'Создать', Plus, onCreate, false)}
      {!bottom && <span className="grow" />}
      {!bottom && onHelp && item('help', 'Помощь', HelpCircle, onHelp, false)}
      {onSettings && item('settings', 'AI-ключи', KeyRound, onSettings, false)}
      {!bottom && item('theme', theme === 'dark' ? 'Светлая' : 'Тёмная', theme === 'dark' ? Sun : Moon, onTheme, false)}
      {!user && onAccount && item('login', 'Войти', LogIn, onAccount, false, 0, 'rail-login')}
      {user && (
        <button className="rail-item rail-account" onClick={onAccount} title={`Аккаунт: ${user.name}`} aria-label="Аккаунт">
          <span className="rail-ico">
            <Avatar name={user.name} size={bottom ? 24 : 32} />
            {user.telegram && <span className="rail-tg" title="Telegram привязан"><Send size={9} strokeWidth={2.6} /></span>}
          </span>
          <span className="rail-label">{bottom ? 'Аккаунт' : user.name.split(' ')[0].slice(0, 9)}</span>
        </button>
      )}
    </nav>
  );
}
