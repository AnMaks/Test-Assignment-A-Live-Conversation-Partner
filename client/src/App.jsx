import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import Avatar from './components/Avatar.jsx';
import CharacterCard from './components/CharacterCard.jsx';
import Chat from './components/Chat.jsx';
import SidePanel from './components/SidePanel.jsx';

function useNarrow() {
  const q = '(max-width: 960px)';
  const [narrow, setNarrow] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const h = () => setNarrow(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);
  return narrow;
}

const RESET_TEXT = {
  all: 'Сбросить всё: переписку, память, настроение, истории и адаптацию?',
  adaptation: 'Вернуть параметры стиля и важность тем к начальным значениям?',
  memory: 'Забыть все факты о вас, друзьях и хронику событий?',
  mood: 'Вернуть настроение Веры к обычному?',
  stories: 'Начать истории Веры заново?',
};

export default function App() {
  const [state, setState] = useState(null);
  const [pending, setPending] = useState(null); // 'reply' | 'skip' | 'open' | null
  const [fatal, setFatal] = useState(null);
  const [toasts, setToasts] = useState([]);
  // Вкладку можно открыть ссылкой: http://localhost:5173/#adapt (mood, memory, stories, news, adapt, diag)
  const [tab, setTab] = useState(() => location.hash.slice(1) || 'mood');
  const [drawer, setDrawer] = useState(false);
  const [newsDraft, setNewsDraft] = useState(null);
  const narrow = useNarrow();
  const opened = useRef(false);

  const toast = useCallback((text, kind = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  const describeChanges = (changes = []) => changes.map((c) => {
    const label = state?.adaptation.meta.params[c.target]?.label || (c.target.startsWith('topic:') ? 'тема «' + (state?.adaptation.meta.topics[c.target.slice(6)] || '') + '»' : c.target);
    return `${label}: ${c.before} → ${c.after}`;
  }).join(', ');

  /** Выполнить запрос; state берём из ответа даже при ошибке — так сохранённая переписка всегда на экране. */
  const run = useCallback(async (kind, fn, onOk) => {
    setPending(kind);
    try {
      const r = await fn();
      setState(r.state);
      setFatal(null);
      onOk?.(r);
      return r;
    } catch (e) {
      if (e.state) setState(e.state);
      if (e.network) setFatal(e.message);
      else toast(e.message, 'error');
    } finally {
      setPending(null);
    }
  }, [toast]);

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    api.state().then((r) => setState(r.state)).catch((e) => setFatal(e.message));
    run('open', api.open, (r) => {
      if (r.error) toast('Вера не смогла написать первой: ' + r.error, 'error');
      if (r.events?.length) toast(`Пока вас не было, у Веры произошло событий: ${r.events.length}`);
    });
  }, [run, toast]);

  if (!state) {
    return (
      <div className="splash">
        {fatal ? <div className="error-box">{fatal}<br /><button onClick={() => location.reload()}>Обновить</button></div> : <div className="typing big"><span /><span /><span /></div>}
      </div>
    );
  }

  const onSend = (text, newsId) => run('reply', () => api.send(text, newsId), (r) => {
    const ch = r.reply?.meta?.adaptationChanges;
    if (ch?.length) toast('Адаптация: ' + describeChanges(ch));
    if (r.reply?.meta?.fallbackUsed) toast(`Основной AI-провайдер не ответил, ответил запасной: ${r.reply.meta.provider}`, 'warn');
  });
  const onRetry = (id) => run('reply', () => api.retry(id));
  const onRate = (id, rating) => run(null, () => api.rate(id, rating), (r) => r.changes?.length && toast('Учтено: ' + describeChanges(r.changes)));
  const onStyle = (kind) => run(null, () => api.style(kind), (r) => toast(r.limitReached ? 'Уже на границе допустимого диапазона — дальше Вера не меняется, чтобы остаться собой.' : 'Стиль: ' + describeChanges(r.changes), r.limitReached ? 'warn' : 'info'));
  const onSkip = () => run('skip', api.skip, (r) => r.error && toast('Вера не смогла рассказать: ' + r.error, 'error'));
  const onReset = (part) => { if (confirm(RESET_TEXT[part])) run(null, () => api.reset(part), () => toast('Сброшено')); };
  const onToggleFailure = (on) => run(null, () => api.simulateFailure(on), () => toast(on ? 'Сбой AI включён: следующие ответы не придут' : 'Сбой AI выключен', on ? 'warn' : 'info'));
  const onDiscuss = (n) => {
    setNewsDraft({ newsId: n.id, title: n.title, text: `Видела новость «${n.title}»? Что думаешь?` });
    setDrawer(false);
  };

  const failingAll = state.providers.every((p) => p.id === 'mock' || !p.configured);
  const panel = (
    <SidePanel
      state={state} tab={tab} setTab={setTab} pending={pending}
      onReset={onReset} onSkip={() => { setDrawer(false); onSkip(); }} onDiscuss={onDiscuss} onToggleFailure={onToggleFailure}
      extraTabs={narrow ? [{ id: 'vera', label: 'Вера', icon: '👩‍🎨' }] : []}
      renderExtra={(t) => t === 'vera' && <CharacterCard state={state} />}
    />
  );

  return (
    <div className={`app ${narrow ? 'narrow' : 'wide'}`} style={{ '--mood': state.mood.color }}>
      {fatal && <div className="banner error">{fatal}</div>}
      {failingAll && !state.simulateFailure && <div className="banner warn">Ключи AI не заданы — работает офлайн-режим (шаблонные ответы). Добавьте бесплатный ключ в <code>.env</code>, см. README.</div>}
      {state.simulateFailure && <div className="banner error">Включена имитация сбоя AI (вкладка «Диагностика»)</div>}

      {narrow && (
        <header className="mobile-head">
          <Avatar mood={state.mood} size={44} />
          <div className="grow">
            <b>{state.persona.shortName}</b>
            <div className="small muted">{state.mood.emoji} {state.mood.label}</div>
          </div>
          <button className="chip" onClick={() => { setTab('vera'); setDrawer(true); }}>Внутренний мир</button>
        </header>
      )}

      <div className="layout">
        {!narrow && <CharacterCard state={state} />}
        <Chat
          state={state} pending={pending} onSend={onSend} onRate={onRate} onRetry={onRetry} onStyle={onStyle} onSkip={onSkip}
          newsDraft={newsDraft} clearNewsDraft={() => setNewsDraft(null)}
        />
        {!narrow && panel}
      </div>

      {narrow && drawer && (
        <div className="drawer-backdrop" onClick={() => setDrawer(false)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <button className="drawer-close" onClick={() => setDrawer(false)} aria-label="Закрыть">✕</button>
            {panel}
          </div>
        </div>
      )}

      <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>
    </div>
  );
}
