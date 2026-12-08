import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import Avatar from './components/Avatar.jsx';
import ChatList from './components/ChatList.jsx';
import ChatView from './components/ChatView.jsx';
import Profile from './components/Profile.jsx';
import CharacterEditor from './components/CharacterEditor.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import Discover from './components/Discover.jsx';
import NavRail from './components/NavRail.jsx';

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

const RESET_TEXT = {
  all: 'Очистить историю чата? Удалятся переписка, память, настроение, истории и адаптация этого персонажа. Сам персонаж останется.',
  adaptation: 'Вернуть параметры стиля и важность тем к начальным значениям?',
  memory: 'Забыть все факты о вас, близких персонажа и хронику событий?',
  mood: 'Вернуть настроение персонажа к обычному?',
  stories: 'Начать истории персонажа заново?',
};

// Ссылкой можно открыть сразу нужный экран: #discover (каталог, он же стартовый), #adapt, #mood, #memory, #stories, #news (профиль), #settings, #new, #chat;
// ?open=<id> — чат с конкретным персонажем (удобно для скриншотов)
const HASH = location.hash.slice(1);
const OPEN = new URLSearchParams(location.search).get('open');
const PROFILE_TABS = ['mood', 'memory', 'stories', 'news', 'adapt'];
const START_VIEW = HASH === 'discover' || (!HASH && !OPEN) ? 'discover' : 'chat';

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
  const [view, setView] = useState(START_VIEW); // 'discover' — каталог, 'chat' — переписка
  const [newsDraft, setNewsDraft] = useState(null);
  const [theme, setTheme] = useState(() => new URLSearchParams(location.search).get('theme') || localStorage.getItem('theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const narrow = useMedia('(max-width: 760px)');
  const wide = useMedia('(min-width: 1180px)');
  const activeRef = useRef(null);
  const started = useRef(false);
  const opened = useRef(new Set()); // с кем в этой вкладке уже начата сессия

  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('theme', theme); }, [theme]);
  useEffect(() => { if (ch) document.title = `${ch.persona.name} · Живой собеседник`; }, [ch?.persona.name]);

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
      apply(e);
      if (e.network) setFatal(e.message);
      else toast(e.message, 'error');
    } finally {
      if (kind) setPending((p) => (p?.id === id ? null : p));
    }
  }, [apply, toast]);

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

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api.bootstrap().then((r) => {
      setMeta(r.meta);
      apply(r);
      if (window.matchMedia('(max-width: 760px)').matches && !PROFILE_TABS.includes(HASH) && HASH !== 'chat') setMobileView('list');
      const first = OPEN && r.characters.some((c) => c.id === OPEN) ? OPEN : r.id;
      // В каталоге только показываем состояние; первое сообщение персонаж пишет, когда открыт чат
      if (START_VIEW === 'chat') openChat(first); else select(first);
    }).catch((e) => setFatal(e.message));
  }, [apply, openChat, select]);

  if (!ch || !meta) {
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
    if (c?.length) toast('Адаптация: ' + describeChanges(c));
    if (r.reply?.meta?.fallbackUsed) toast(`Основной AI-провайдер не ответил, ответил запасной: ${r.reply.meta.provider}`, 'warn');
  });
  const onRetry = (mid) => run('reply', id, () => api.retry(id, mid));
  const onRate = (mid, rating) => run(null, id, () => api.rate(id, mid, rating), (r) => r.changes?.length && toast('Учтено: ' + describeChanges(r.changes)));
  const onStyle = (kind) => run(null, id, () => api.style(id, kind), (r) => toast(r.limitReached ? 'Уже на границе допустимого диапазона — дальше персонаж не меняется, чтобы остаться собой.' : 'Стиль: ' + describeChanges(r.changes), r.limitReached ? 'warn' : 'info'));
  const onSkip = () => run('skip', id, () => api.skip(id), (r) => r.error && toast('Не получилось рассказать: ' + r.error, 'error'));
  const onReset = (part) => { if (confirm(RESET_TEXT[part])) run(null, id, () => api.reset(id, part), () => toast('Сброшено')); };
  const onToggleFailure = (on) => run(null, id, () => api.simulateFailure(on), () => toast(on ? 'Сбой AI включён: следующие ответы не придут' : 'Сбой AI выключен', on ? 'warn' : 'info'));
  const onDiscuss = (n) => {
    setNewsDraft({ newsId: n.id, title: n.title, text: `Видел(а) новость «${n.title}»? Что думаешь?` });
    if (narrow) setMobileView('chat');
  };
  const onDelete = async () => {
    if (!confirm(`Удалить персонажа «${ch.persona.name}» вместе со всей перепиской? Это нельзя отменить.`)) return;
    try {
      const r = await api.deleteCharacter(id);
      setCharacters(r.characters);
      setProfileOpen(false);
      toast('Персонаж удалён');
      openChat(r.id || 'vera');
    } catch (e) { toast(e.message, 'error'); }
  };
  const onResetAll = async () => {
    if (!confirm('Сбросить всё приложение? Ваши персонажи и вся переписка будут удалены. Это нельзя отменить.')) return;
    try { const r = await api.resetAll(); setCharacters(r.characters); setSettings(false); openChat('vera'); toast('Приложение сброшено'); } catch (e) { toast(e.message, 'error'); }
  };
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
          {fatal || (system.simulateFailure ? 'Включена имитация сбоя AI — ответы не приходят.' : 'AI не настроен — работают офлайн-шаблоны.')}
          {!fatal && <button className="link" onClick={() => setSettings(true)}>{system.simulateFailure ? 'Выключить' : 'Добавить API-ключ'}</button>}
        </div>
      )}
      <div className="layout">
        {!narrow && (
          <NavRail view={view} onView={onView} onCreate={() => setEditor({ mode: 'new' })} onSettings={() => setSettings(true)}
            theme={theme} onTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')} unread={unreadTotal} />
        )}
        {view === 'discover' && <Discover characters={characters} onOpen={onOpen} onCreate={() => setEditor({ mode: 'new' })} />}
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
        <NavRail bottom view={view} onView={onView} onCreate={() => setEditor({ mode: 'new' })} onSettings={() => setSettings(true)} unread={unreadTotal} />
      )}

      {menu && (
        <div className="drawer-backdrop" onClick={() => setMenu(false)}>
          <nav className="drawer" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-hero">
              <Avatar name={ch.persona.name} photo={ch.persona.photo} size={56} />
              <b>Живой собеседник</b>
              <span className="small">AI: {system.providers.filter((p) => p.configured).map((p) => p.label).join(' → ') || 'не настроен'}</span>
            </div>
            <button onClick={() => { setMenu(false); setEditor({ mode: 'new' }); }}>👤 Создать персонажа</button>
            <button onClick={() => { setMenu(false); setSettings(true); }}>🔑 Настройки AI (API-ключи)</button>
            <button onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? '☀️ Светлая тема' : '🌙 Тёмная тема'}</button>
            <button onClick={() => { setMenu(false); openProfile(); }}>ℹ️ Профиль: {ch.persona.shortName}</button>
            <div className="drawer-foot small muted">Прототип: персонаж с характером, настроением, памятью, своими историями и реальными новостями города.</div>
          </nav>
        </div>
      )}

      {editor && (
        <CharacterEditor
          initial={editor.mode === 'edit' ? editor.ch : null} temperaments={meta.temperaments}
          onClose={() => setEditor(null)} onSaved={onSaved} toast={toast}
        />
      )}
      {settings && (
        <SettingsModal
          system={system} onClose={() => setSettings(false)} toast={toast}
          onSaved={() => api.state(id).then(apply).catch(() => {})}
          onToggleFailure={onToggleFailure} onResetAll={onResetAll}
        />
      )}

      <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>
    </div>
  );
}
