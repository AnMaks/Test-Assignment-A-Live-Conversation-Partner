import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { UserPlus, LogIn, UserRound, KeyRound, Sun, Moon, Info, Hand, HelpCircle } from 'lucide-react';
import { api } from './api.js';
import Avatar from './components/Avatar.jsx';
import ChatList from './components/ChatList.jsx';
import ChatView from './components/ChatView.jsx';
import Profile from './components/Profile.jsx';
import Discover from './components/Discover.jsx';
import NavRail from './components/NavRail.jsx';
// Окна, которые нужны не сразу, грузятся по требованию — главный экран открывается быстрее
const CharacterEditor = lazy(() => import('./components/CharacterEditor.jsx'));
const SettingsModal = lazy(() => import('./components/SettingsModal.jsx'));
const AuthScreen = lazy(() => import('./components/AuthScreen.jsx'));
const AccountModal = lazy(() => import('./components/AccountModal.jsx'));
const HelpModal = lazy(() => import('./components/Help.jsx'));
const Welcome = lazy(() => import('./components/Welcome.jsx'));
const WELCOMED_KEY = 'welcomed';
import ConfirmHost, { ask } from './components/Confirm.jsx';

function useMedia(q) {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const h = () => setM(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, [q]);
  return m;
}

const RESET_OK = { all: 'Очистить', adaptation: 'Сбросить', memory: 'Забыть', mood: 'Сбросить', stories: 'Начать заново' };
const RESET_TEXT = {
  all: 'Очистить историю чата? Удалятся переписка, память, настроение, истории и адаптация этого персонажа. Сам персонаж останется.',
  adaptation: 'Вернуть параметры стиля и важность тем к начальным значениям?',
  memory: 'Забыть все факты о вас, близких персонажа и хронику событий?',
  mood: 'Вернуть настроение персонажа к обычному?',
  stories: 'Начать истории персонажа заново?',
};

// Ссылкой можно открыть сразу нужный экран: #discover (каталог, он же стартовый), #adapt, #mood, #memory, #stories, #news (профиль), #settings, #account, #new, #chat;
// ?open=<id> — чат с конкретным персонажем (удобно для скриншотов)
const HASH = location.hash.slice(1);
const OPEN = new URLSearchParams(location.search).get('open');
const PROFILE_TABS = ['mood', 'memory', 'stories', 'news', 'adapt'];
const START_VIEW = HASH === 'discover' || (!HASH && !OPEN) ? 'discover' : 'chat';
// Знакомство показываем один раз, на стартовом экране (не при переходе по ссылке на конкретный экран)
const SHOW_WELCOME = HASH === 'welcome' || (START_VIEW === 'discover' && !HASH && !localStorage.getItem(WELCOMED_KEY) && !new URLSearchParams(location.search).has('nowelcome'));

export default function App() {
  const [characters, setCharacters] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [ch, setCh] = useState(null);
  const [meta, setMeta] = useState(null);
  const [system, setSystem] = useState({ providers: [], simulateFailure: false });
  const [pending, setPending] = useState(null); // { id, kind: 'reply'|'skip'|'open' }
  const [fatal, setFatal] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [tab, setTab] = useState(PROFILE_TABS.includes(HASH) ? HASH : 'mood');
  const [profileOpen, setProfileOpen] = useState(PROFILE_TABS.includes(HASH));
  const [mobileView, setMobileView] = useState(PROFILE_TABS.includes(HASH) ? 'profile' : 'chat');
  const [editor, setEditor] = useState(HASH === 'new' ? { mode: 'new' } : null);
  const [settings, setSettings] = useState(HASH === 'settings');
  const [menu, setMenu] = useState(false);
  const [me, setMe] = useState(null); // { user, telegram }
  const [auth, setAuth] = useState(null); // открыто окно входа: { mode, reason }
  const [account, setAccount] = useState(HASH === 'account');
  const [view, setView] = useState(START_VIEW); // 'discover' — каталог, 'chat' — переписка
  const [newsDraft, setNewsDraft] = useState(null);
  const [help, setHelp] = useState(HASH === 'help');
  const [welcome, setWelcome] = useState(SHOW_WELCOME);
  const [theme, setTheme] = useState(() => new URLSearchParams(location.search).get('theme') || localStorage.getItem('theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const narrow = useMedia('(max-width: 760px)');
  const wide = useMedia('(min-width: 1180px)');
  const activeRef = useRef(null);
  const started = useRef(false);
  const opened = useRef(new Set()); // с кем в этой вкладке уже начата сессия
  const pendingRef = useRef(null);
  const chRef = useRef(null);
  pendingRef.current = pending;
  chRef.current = ch;

  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('theme', theme); }, [theme]);
  useEffect(() => {
    document.title = view === 'chat' && ch ? `${ch.persona.name} · Живой собеседник` : 'Живой собеседник — AI-собеседник, который помнит вас';
  }, [view, ch?.persona.name]);
  // Гость, который что-то написал: только ему потом есть смысл говорить «прошлый разговор удалён»
  const guestTalked = Boolean(me && !me.user && ch?.messages.some((m) => m.role === 'user'));
  useEffect(() => { if (guestTalked) localStorage.setItem('guest-talked', '1'); }, [guestTalked]);
  // Пока открыто окно, с клавиатуры нельзя уйти на страницу под ним; после закрытия фокус возвращается на кнопку
  const modalOpen = Boolean(auth || editor || help || (welcome && characters.length > 0) || (account && me?.user) || (settings && me?.user?.admin));
  const lastFocus = useRef(null);
  useEffect(() => { if (!modalOpen && lastFocus.current?.isConnected) lastFocus.current.focus({ preventScroll: true }); }, [modalOpen]);

  /** Окно входа/регистрации поверх приложения (гость может закрыть его и продолжить). */
  const openAuth = useCallback((mode = 'register', reason = null) => {
    setAuth({ mode, reason });
  }, []);
  const onAuthDone = (r) => {
    setAuth(null); setMe(r); setFatal(null);
    if (r.movedChats) toast(`Переписка сохранена в аккаунте (чатов: ${r.movedChats})`);
    else toast(`Добро пожаловать, ${r.user.name}!`);
    boot();
  };

  const toast = useCallback((text, kind = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  /** Применить ответ сервера: список чатов, состояние текущего персонажа, статус AI. */
  const apply = useCallback((r) => {
    if (!r) return;
    if (r.characters) setCharacters(r.characters);
    if (r.character && r.character.id === activeRef.current) setCh(r.character);
    if (r.system) setSystem(r.system);
  }, []);

  /** Запрос с индикатором; состояние берём из ответа даже при ошибке — сохранённая переписка всегда на экране. */
  const run = useCallback(async (kind, id, fn, onOk) => {
    if (kind) setPending({ id, kind });
    try {
      const r = await fn();
      apply(r);
      setFatal(null);
      onOk?.(r);
      return r;
    } catch (e) {
      if (e.auth) { openAuth('register', e.message); return; }
      apply(e);
      if (e.network) setFatal(e.message);
      else toast(e.message, 'error');
    } finally {
      if (kind) setPending((p) => (p?.id === id ? null : p));
    }
  }, [apply, toast, openAuth]);

  const select = useCallback(async (id) => {
    activeRef.current = id;
    setActiveId(id);
    setNewsDraft(null);
    try { apply(await api.state(id)); } catch (e) { apply(e); if (e.network) setFatal(e.message); }
  }, [apply]);

  const openChat = useCallback(async (id) => {
    await select(id);
    opened.current.add(id);
    return run('open', id, () => api.open(id), (r) => {
      if (r.error) toast('Персонаж не смог написать первым: ' + r.error, 'error');
      if (r.events?.length) toast(`Пока вас не было, произошло событий: ${r.events.length}`);
    });
  }, [select, run, toast]);

  const boot = useCallback(() => {
    opened.current = new Set();
    api.bootstrap().then((r) => {
      setMe({ user: r.user, telegram: r.telegram, needsAdmin: r.needsAdmin });
      const talked = localStorage.getItem('guest-talked');
      if (r.guestLost || r.user) localStorage.removeItem('guest-talked');
      if (r.guestLost && talked) toast('Прошлый гостевой разговор удалён: без аккаунта переписка хранится 6 часов. Чтобы ничего не терялось, создайте аккаунт.', 'warn');
      setMeta(r.meta);
      apply(r);
      if (window.matchMedia('(max-width: 760px)').matches && !PROFILE_TABS.includes(HASH) && HASH !== 'chat') setMobileView('list');
      const first = OPEN && r.characters.some((c) => c.id === OPEN) ? OPEN : r.id;
      // В каталоге только показываем состояние; первое сообщение персонаж пишет, когда открыт чат
      if (START_VIEW === 'chat') openChat(first); else select(first);
    }).catch((e) => {
      setFatal(e.message);
    });
  }, [apply, openChat, select, toast]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    boot();
  }, [boot]);

  // Если привязан Telegram, сообщения могут приходить и оттуда — тихо подтягиваем переписку
  const tgLinked = Boolean(me?.user?.telegram);
  useEffect(() => {
    if (!tgLinked || !activeId || view !== 'chat') return;
    const t = setInterval(() => {
      if (document.hidden || pendingRef.current) return;
      api.state(activeRef.current).then((r) => {
        if (r.character?.messages.length !== chRef.current?.messages.length) apply(r);
      }).catch(() => {});
    }, 6000);
    return () => clearInterval(t);
  }, [tgLinked, activeId, view, apply]);



  if (!ch || !meta) {
    if (auth) return <Suspense fallback={null}><AuthScreen mode={auth.mode} reason={auth.reason} onDone={onAuthDone} onClose={() => setAuth(null)} /></Suspense>;
    return (
      <div className="splash">
        {fatal ? <div className="error-box">{fatal}<br /><button className="btn" onClick={() => location.reload()}>Обновить</button></div> : <div className="typing big"><span /><span /><span /></div>}
      </div>
    );
  }

  const id = ch.id;
  const myPending = pending?.id === id ? pending.kind : null;
  const describeChanges = (changes = []) => changes.map((c) => {
    const label = meta.params[c.target]?.label || (c.target.startsWith('topic:') ? 'тема «' + (meta.topics[c.target.slice(6)] || '') + '»' : c.target);
    return `${label}: ${c.before} → ${c.after}`;
  }).join(', ');

  const onSend = (text, newsId) => run('reply', id, () => api.send(id, text, newsId), (r) => {
    const c = r.reply?.meta?.adaptationChanges;
    if (c?.length) toast('Стиль общения: ' + describeChanges(c));
    if (r.reply?.meta?.fallbackUsed) toast(`Основной AI-провайдер не ответил, ответил запасной: ${r.reply.meta.provider}`, 'warn');
  });
  const onRetry = (mid) => run('reply', id, () => api.retry(id, mid));
  const onRate = (mid, rating) => run(null, id, () => api.rate(id, mid, rating), (r) => r.changes?.length && toast('Учтено: ' + describeChanges(r.changes)));
  const onStyle = (kind) => run(null, id, () => api.style(id, kind), (r) => toast(r.limitReached ? 'Уже на границе допустимого диапазона — дальше персонаж не меняется, чтобы остаться собой.' : 'Стиль: ' + describeChanges(r.changes), r.limitReached ? 'warn' : 'info'));
  const onSkip = () => run('skip', id, () => api.skip(id), (r) => r.error && toast('Не получилось рассказать: ' + r.error, 'error'));
  const onReset = async (part) => { if (await ask({ text: RESET_TEXT[part], ok: RESET_OK[part] || 'Сбросить', danger: true })) run(null, id, () => api.reset(id, part), () => toast('Сброшено')); };
  const onToggleFailure = (on) => run(null, id, () => api.simulateFailure(on), () => toast(on ? 'Сбой AI включён: следующие ответы не придут' : 'Сбой AI выключен', on ? 'warn' : 'info'));
  const onDiscuss = (n) => {
    setNewsDraft({ newsId: n.id, title: n.title, text: `Ты ${ch.persona.gender === 'm' ? 'видел' : 'видела'} новость «${n.title}»? Что думаешь?` });
    if (narrow) setMobileView('chat');
  };
  const onDelete = async () => {
    if (!(await ask({ title: 'Удалить персонажа?', text: `«${ch.persona.name}» удалится вместе со всей перепиской. Это нельзя отменить.`, ok: 'Удалить', danger: true }))) return;
    try {
      const r = await api.deleteCharacter(id);
      setCharacters(r.characters);
      setProfileOpen(false);
      toast('Персонаж удалён');
      openChat(r.id || 'vera');
    } catch (e) { toast(e.message, 'error'); }
  };
  const onResetAll = async () => {
    if (!(await ask({ title: 'Удалить все данные?', text: 'Удалятся все ваши персонажи и вся переписка этого аккаунта. Вера начнёт с чистого листа. Это нельзя отменить.', ok: 'Удалить всё', danger: true }))) return;
    try { const r = await api.resetAll(); setCharacters(r.characters); setSettings(false); setAccount(false); openChat('vera'); toast('Данные аккаунта сброшены'); } catch (e) { toast(e.message, 'error'); }
  };
  const onLogout = async () => {
    try { await api.logout(); } catch {}
    setAccount(false); setSettings(false); setMenu(false);
    setCh(null); setCharacters([]); setMe(null); activeRef.current = null; setActiveId(null);
    toast('Вы вышли. Теперь вы гость: переписка не сохраняется.');
    boot();
  };
  const admin = Boolean(me?.user?.admin);
  const guest = me && !me.user;
  const onAccount = () => (guest ? openAuth('register') : setAccount(true));
  const onTelegram = () => (guest ? openAuth('register', 'Писать персонажам из Telegram можно из аккаунта: создайте его, а затем привяжите Telegram в разделе «Аккаунт».') : setAccount('telegram'));
  const onSaved = (r) => {
    setEditor(null);
    apply(r);
    if (editor?.mode === 'new') {
      toast(r.arcsSource === 'template' ? 'Персонаж создан. AI недоступен — истории взяты из шаблона.' : 'Персонаж создан, его жизнь придумана');
      setView('chat');
      openChat(r.id);
    } else {
      setCh(r.character);
      toast(r.arcsRegenerated ? 'Сохранено. Истории придуманы заново.' : 'Сохранено');
    }
  };

  const noAI = system.providers.every((p) => p.id === 'mock' || !p.configured);
  const showProfile = narrow ? mobileView === 'profile' : profileOpen;
  /** Из каталога: открыть чат (и при необходимости вкладку профиля или черновик первой фразы). */
  const onOpen = async (cid, { draft, tab: t } = {}) => {
    setView('chat');
    if (t) { setTab(t); setProfileOpen(true); }
    setMobileView(t ? 'profile' : 'chat');
    if (cid !== id || !opened.current.has(cid)) await openChat(cid);
    if (draft) setNewsDraft({ text: draft });
  };
  const onView = (v) => {
    setView(v);
    if (v === 'chat') {
      if (narrow) setMobileView('list');
      if (!opened.current.has(id)) openChat(id);
    }
  };
  const unreadTotal = characters.reduce((s, c) => s + (c.untold || 0), 0);
  const openProfile = () => (narrow ? setMobileView('profile') : setProfileOpen((v) => !v));

  return (
    <div className={`app ${narrow ? 'narrow' : ''} ${wide ? 'wide' : ''} view-${mobileView} screen-${view}`}>
      {(fatal || system.simulateFailure || noAI) && (
        <div className={`banner ${fatal || system.simulateFailure ? 'error' : 'warn'}`}>
          {fatal || (system.simulateFailure ? 'Включена имитация сбоя AI: ответы не приходят.' : admin ? 'Персонажи отвечают в упрощённом режиме: AI ещё не подключён.' : 'Сейчас персонажи отвечают в упрощённом режиме — коротко и по шаблону.')}
          {!fatal && admin && <button className="link" onClick={() => setSettings(true)}>{system.simulateFailure ? 'Выключить' : 'Подключить AI'}</button>}
        </div>
      )}
      <div className="layout" inert={modalOpen} onFocusCapture={(e) => { lastFocus.current = e.target.closest('button'); }}>
        {!narrow && (
          <NavRail view={view} onView={onView} onCreate={() => setEditor({ mode: 'new' })} onSettings={admin ? () => setSettings(true) : null}
            theme={theme} onTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')} unread={unreadTotal} user={me?.user} onAccount={onAccount} onHelp={() => setHelp(true)} />
        )}
        {view === 'discover' && <Discover characters={characters} onOpen={onOpen} onCreate={() => setEditor({ mode: 'new' })} guest={guest} onRegister={() => openAuth('register')} onHelp={() => setHelp(true)} onChats={() => onView('chat')} onAccount={onAccount} onTelegram={onTelegram} />}
        {view === 'chat' && (!narrow || mobileView === 'list') && (
          <ChatList
            characters={characters} activeId={narrow ? null : id} typingId={pending?.kind === 'reply' || pending?.kind === 'open' ? pending.id : null} theme={theme}
            onSelect={(cid) => { setMobileView('chat'); if (cid !== id || !opened.current.has(cid)) openChat(cid); }}
            onCreate={() => setEditor({ mode: 'new' })} onMenu={() => setMenu(true)}
          />
        )}
        {view === 'chat' && (!narrow || mobileView === 'chat') && (
          <ChatView
            key={id} ch={ch} meta={meta} pending={myPending} narrow={narrow}
            onSend={onSend} onRate={onRate} onRetry={onRetry} onStyle={onStyle} onSkip={onSkip}
            newsDraft={newsDraft} clearNewsDraft={() => setNewsDraft(null)}
            onBack={() => setMobileView('list')} onProfile={openProfile}
            guest={guest} onRegister={() => openAuth('register')}
          />
        )}
        {view === 'chat' && showProfile && (
          <Profile
            ch={ch} meta={meta} tab={tab} setTab={setTab} pending={myPending} narrow={narrow}
            onClose={() => (narrow ? setMobileView('chat') : setProfileOpen(false))}
            onReset={onReset} onSkip={onSkip} onDiscuss={onDiscuss}
            onEdit={() => setEditor({ mode: 'edit', ch })} onDelete={onDelete}
            scrollToTabs={PROFILE_TABS.includes(HASH) && HASH !== 'mood'}
          />
        )}
      </div>

      {narrow && (view === 'discover' || mobileView === 'list') && (
        <NavRail bottom view={view} onView={onView} onCreate={() => setEditor({ mode: 'new' })} unread={unreadTotal} user={me?.user} onAccount={onAccount} />
      )}

      {menu && (
        <div className="drawer-backdrop" onClick={() => setMenu(false)}>
          <nav className="drawer" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-hero">
              <Avatar name={ch.persona.name} photo={ch.persona.photo} size={56} />
              <b>Живой собеседник</b>
              {admin && <span className="small">AI: {system.providers.filter((p) => p.configured).map((p) => p.label).join(' → ') || 'не подключён'}</span>}
            </div>
            <button onClick={() => { setMenu(false); setEditor({ mode: 'new' }); }}><UserPlus size={20} /> Создать персонажа</button>
            <button onClick={() => { setMenu(false); onAccount(); }}>{guest ? <><LogIn size={20} /> Войти или создать аккаунт</> : <><UserRound size={20} /> Аккаунт и Telegram</>}</button>
            {admin && <button onClick={() => { setMenu(false); setSettings(true); }}><KeyRound size={20} /> Настройки AI (API-ключи)</button>}
            <button onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <><Sun size={20} /> Светлая тема</> : <><Moon size={20} /> Тёмная тема</>}</button>
            <button onClick={() => { setMenu(false); openProfile(); }}><Info size={20} /> Профиль: {ch.persona.shortName}</button>
            <button onClick={() => { setMenu(false); setHelp(true); }}><HelpCircle size={20} /> Помощь и частые вопросы</button>
            <div className="drawer-foot small muted">Помнит вас · живёт своей жизнью · обсуждает новости города</div>
          </nav>
        </div>
      )}

      <Suspense fallback={null}>
        {editor && (
          <CharacterEditor
            initial={editor.mode === 'edit' ? editor.ch : null} temperaments={meta.temperaments}
            onClose={() => setEditor(null)} onSaved={onSaved} toast={toast}
          />
        )}
        {help && <HelpModal onClose={() => setHelp(false)} guest={guest} onRegister={() => { setHelp(false); openAuth('register'); }} onRestartTour={() => { setHelp(false); setView('discover'); setWelcome(true); }} />}
        {welcome && characters.length > 0 && <Welcome characters={characters} initialName={me?.user?.name} onOpen={onOpen} onCreate={() => setEditor({ mode: 'new' })} onClose={() => setWelcome(false)} />}
        {auth && <AuthScreen overlay mode={auth.mode} reason={auth.reason} onDone={onAuthDone} onClose={() => setAuth(null)} />}
        {account && me?.user && (
          <AccountModal
            me={me} setMe={setMe} onClose={() => setAccount(false)} toast={toast} focus={account === 'telegram' ? 'telegram' : null}
            onLogout={onLogout} onResetAll={onResetAll} onSettings={() => { setAccount(false); setSettings(true); }}
          />
        )}
        {settings && admin && (
          <SettingsModal
            system={system} onClose={() => setSettings(false)} toast={toast}
            onSaved={() => api.state(id).then(apply).catch(() => {})}
            onToggleFailure={onToggleFailure} onResetAll={onResetAll}
          />
        )}
      </Suspense>

      <ConfirmHost />
      <div className="toasts" role="status" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : undefined}>{t.text}</div>)}</div>
    </div>
  );
}
