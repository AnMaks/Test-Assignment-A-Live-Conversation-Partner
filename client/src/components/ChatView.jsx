import { useEffect, useRef, useState } from 'react';
import { ThumbsUp, ThumbsDown, Info, X, ChevronLeft, FastForward, Menu, SendHorizontal, Send, Clock3, CheckCheck, BookOpen, Mail, Brain, Newspaper, ExternalLink, AlertCircle, RotateCcw, ShieldCheck } from 'lucide-react';
import Avatar from './Avatar.jsx';

const fmtTime = (iso) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const sign = (x) => (x > 0 ? '+' : '') + x;
const dayLabel = (iso) => {
  const d = new Date(iso);
  const now = new Date();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'Сегодня';
  if (d.toDateString() === y.toDateString()) return 'Вчера';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
};
const g = (p, f, m) => (p.gender === 'm' ? m : f);
/** Пауза «печатает…» перед следующим сообщением серии (та же формула, что у Telegram-бота на сервере). */
const typingDelay = (text) => Math.round(Math.min(3200, Math.max(700, 450 + String(text).length * 28)));

/** Текст сообщения: метки [news:id] превращаются в ссылки на источник. */
function MessageText({ text, newsRefs = [] }) {
  const parts = text.split(/(\[news:[a-f0-9]+\])/g);
  return parts.map((part, i) => {
    const m = part.match(/^\[news:([a-f0-9]+)\]$/);
    if (!m) return <span key={i}>{part}</span>;
    const n = newsRefs.find((x) => x.id === m[1]);
    if (!n) return null;
    return <a key={i} className="news-ref" href={n.link} target="_blank" rel="noreferrer" title={n.title}>{n.source}</a>;
  });
}

/** Превью ссылки как в Telegram: полоска слева, источник, заголовок. */
function NewsPreview({ n }) {
  return (
    <a className="link-preview" href={n.link} target="_blank" rel="noreferrer">
      <span className="lp-site"><Newspaper size={13} /> {n.source} · проверяемая новость</span>
      <b className="lp-title">{n.title}</b>
      {n.summary && <span className="lp-text">{n.summary.slice(0, 140)}{n.summary.length > 140 ? '…' : ''}</span>}
      {n.publishedAt && <span className="lp-date">{new Date(n.publishedAt).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · открыть источник <ExternalLink size={11} /></span>}
    </a>
  );
}

function Why({ meta, timeline, persona }) {
  const evId = meta.tellEventId || meta.storyRef;
  const ev = evId ? timeline.find((e) => e.id === evId) : null;
  return (
    <div className="why">
      <div><b>Настроение:</b> {meta.mood?.emoji} {meta.mood?.label} (радость {meta.mood?.valence}, энергия {meta.mood?.energy})</div>
      {meta.moodChanges?.length > 0 && <div><b>Что изменило настроение:</b> {meta.moodChanges.map((c) => `${c.reason} (${sign(c.dValence)})`).join('; ')}</div>}
      {meta.routine && <div><b>{g(persona, 'Была занята', 'Был занят')}:</b> {meta.routine}{meta.weather ? ` · за окном ${meta.weather}` : ''}</div>}
      {meta.factsAdded?.length > 0 && <div><b>{g(persona, 'Запомнила', 'Запомнил')} о тебе:</b> {meta.factsAdded.join('; ')}</div>}
      {meta.usedFacts?.length > 0 && <div><b>{g(persona, 'Учитывала', 'Учитывал')} факты:</b> {meta.usedFacts.join('; ')}</div>}
      {meta.emotionGuess && <div><b>Гипотеза о твоём состоянии:</b> {meta.emotionGuess} (не утверждение)</div>}
      {ev && <div><b>{g(persona, 'Рассказала', 'Рассказал')} историю:</b> «{ev.arcTitle}», шаг {ev.step}/{ev.totalSteps} (вымысел)</div>}
      {meta.adaptationChanges?.length > 0 && <div><b>Стиль общения:</b> {meta.adaptationChanges.map((c) => `${c.target} ${c.before}→${c.after} (${c.reason})`).join('; ')}</div>}
      {meta.style && <div><b>Стиль:</b> длина {meta.style.verbosity}, юмор {meta.style.humor}, вопросы {meta.style.questions}, инициатива {meta.style.initiative}</div>}
      <div className="muted"><b>Модель:</b> {meta.provider} / {meta.model}{meta.fallbackUsed ? ' (запасной провайдер)' : ''}{meta.attempts?.some((a) => !a.skipped) ? ` — до этого не ответили: ${meta.attempts.filter((a) => !a.skipped).map((a) => `${a.provider} (${a.error})`).join(', ')}` : ''}</div>
    </div>
  );
}

function Message({ m, persona, timeline, onRate, onRetry, busy, isNew, groupEnd, lastIn }) {
  const [open, setOpen] = useState(false);
  if (m.role === 'event') {
    // Эмодзи ⏩ из текста события (его же видит Telegram) в вебе заменяем иконкой
    const skip = /^⏩\s*/.test(m.text);
    return <div className={`service-msg ${isNew ? 'anim' : ''}`}><span>{skip && <FastForward size={14} className="inline-ico" />} {m.text.replace(/^⏩\s*/, '')}</span></div>;
  }
  const isUser = m.role === 'user';
  const story = !isUser && m.meta?.tellEventId;
  return (
    <div className={`msg-row ${isUser ? 'out' : 'in'} ${groupEnd ? 'tail' : ''} ${isNew ? 'anim' : ''} ${lastIn ? 'last-in' : ''} ${open ? 'why-open' : ''}`}>
      <div className={`bubble ${m.status === 'failed' ? 'failed' : ''}`}>
        {story && <span className="tag tag-story"><BookOpen size={12} /> История из жизни · вымысел</span>}
        {!isUser && m.meta?.initiative && !story && <span className="tag tag-init"><Mail size={12} /> {g(persona, 'Написала первой', 'Написал первым')}</span>}
        <span className="text"><MessageText text={m.text} newsRefs={m.meta?.newsRefs} /></span>
        {m.meta?.newsRefs?.map((n) => <NewsPreview key={n.id} n={n} />)}
        {isUser && m.meta?.factsAdded?.length > 0 && <span className="fact-note"><Brain size={13} /> {g(persona, 'Запомнила', 'Запомнил')}: {m.meta.factsAdded.join('; ')}</span>}
        <span className="bubble-meta">
          {m.rating > 0 && <ThumbsUp size={12} className="rated" />}{m.rating < 0 && <ThumbsDown size={12} className="rated" />}
          {m.meta?.channel === 'telegram' && <span className="via-tg" title={isUser ? 'Отправлено из Telegram' : 'Ответ ушёл в Telegram'}><Send size={11} /></span>}
          <span>{fmtTime(m.ts)}</span>
          {isUser && <span className={`ticks ${m.status}`} title={m.status === 'failed' ? 'не доставлено' : m.status === 'pending' ? 'отправляется' : 'прочитано'}>{m.status === 'failed' ? <AlertCircle size={14} /> : m.status === 'pending' ? <Clock3 size={13} /> : <CheckCheck size={15} />}</span>}
        </span>
        {!isUser && (
          <span className="reactions">
            <button className={m.rating > 0 ? 'on' : ''} onClick={() => onRate(m.id, 1)} title="Нравится — тема станет важнее" aria-label="Нравится"><ThumbsUp size={14} /></button>
            <button className={m.rating < 0 ? 'on' : ''} onClick={() => onRate(m.id, -1)} title="Не нравится — тема станет реже" aria-label="Не нравится"><ThumbsDown size={14} /></button>
            <button className={open ? 'on' : ''} onClick={() => setOpen(!open)} title={g(persona, 'Почему она так ответила?', 'Почему он так ответил?')} aria-label={g(persona, 'Почему она так ответила?', 'Почему он так ответил?')}><Info size={14} /></button>
          </span>
        )}
        {open && m.meta && <Why meta={m.meta} timeline={timeline} persona={persona} />}
      </div>
      {m.status === 'failed' && (
        <div className="fail-note">
          <span>Не доставлено: {m.error}. Сообщение сохранено.</span>
          <button onClick={() => onRetry(m.id)} disabled={busy}><RotateCcw size={13} /> Повторить</button>
        </div>
      )}
    </div>
  );
}

function BotMenu({ feedback, onStyle, onSkip, onClose, persona }) {
  const items = ['shorter', 'longer', 'more_humor', 'serious', 'fewer_questions', 'more_questions', 'less_initiative', 'more_initiative'];
  return (
    <div className="bot-menu" onClick={(e) => e.stopPropagation()}>
      <div className="bot-menu-title">Стиль общения</div>
      {items.map((k) => <button key={k} onClick={() => { onStyle(k); onClose(); }}>/{k} <span>{feedback[k]}</span></button>)}
      <div className="bot-menu-title">Время</div>
      <button onClick={() => { onSkip(); onClose(); }}>/day <span><FastForward size={14} className="inline-ico" /> Прошёл день — в жизни {persona.shortName} что-то произойдёт</span></button>
    </div>
  );
}

/** Подсказки ответа (как быстрые ответы у talkie/pi): из того, что уже известно, без запроса к AI. */
export function suggestions(ch) {
  const p = ch.persona;
  const out = [];
  const userCount = ch.messages.filter((m) => m.role === 'user').length;
  if (ch.memory.timeline.some((e) => !e.told)) out.push({ text: 'Что у тебя нового?' });
  if (ch.memory.user.length === 0) out.push({ text: 'Меня зовут ', label: 'Рассказать о себе…', fill: true });
  const friends = p.friends || [];
  if (friends.length) out.push({ text: `Как там ${friends[(ch.stories.day + userCount) % friends.length].name}?` });
  if (p.pet) out.push({ text: `Как поживает ${p.pet.name}?` });
  const interests = p.interests || [];
  if (interests.length) out.push({ text: `Расскажи про ${interests[userCount % interests.length]}` });
  out.push({ text: 'Что интересного в городе?' });
  out.push({ text: 'Как твоё настроение?' });
  // Подсказки меняются по ходу разговора, но не больше трёх за раз
  const shift = out.length > 3 ? userCount % (out.length - 2) : 0;
  return [...out.slice(0, 1), ...out.slice(1).slice(shift), ...out.slice(1, 1 + shift)].slice(0, 3);
}

export default function ChatView({ ch, meta, pending, onSend, onRate, onRetry, onStyle, onSkip, newsDraft, clearNewsDraft, onBack, onProfile, narrow, guest, onRegister }) {
  const { persona, messages } = ch;
  const [text, setText] = useState('');
  const [menu, setMenu] = useState(false);
  const [nudgeHidden, setNudgeHidden] = useState(() => sessionStorage.getItem('nudge-hidden') === '1');
  const endRef = useRef(null);
  const inputRef = useRef(null);
  // Анимируем появление только новых сообщений, а не всей истории при открытии
  const initialIds = useRef(null);
  if (initialIds.current === null) initialIds.current = new Set(messages.map((m) => m.id));
  // Ответ из нескольких сообщений показываем по очереди: перед каждым следующим — «печатает…»,
  // пауза зависит от длины, как у живого человека
  const revealAt = useRef(new Map());
  const [, setTick] = useState(0);
  const now = Date.now();
  let prevAt = now;
  for (const m of messages) {
    if (initialIds.current.has(m.id) || m.role !== 'assistant') { prevAt = now; continue; }
    if (!revealAt.current.has(m.id)) revealAt.current.set(m.id, m.meta?.burst?.i > 0 ? Math.max(prevAt, now) + typingDelay(m.text) : now);
    prevAt = revealAt.current.get(m.id);
  }
  const hiddenIds = new Set(messages.filter((m) => (revealAt.current.get(m.id) || 0) > now).map((m) => m.id));
  const shown = hiddenIds.size ? messages.filter((m) => !hiddenIds.has(m.id)) : messages;
  useEffect(() => {
    if (!hiddenIds.size) return;
    const next = Math.min(...[...hiddenIds].map((id) => revealAt.current.get(id)));
    const t = setTimeout(() => setTick((x) => x + 1), Math.max(30, next - Date.now()));
    return () => clearTimeout(t);
  });
  const firstScroll = useRef(true);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: firstScroll.current ? 'auto' : 'smooth', block: 'end' });
    firstScroll.current = false;
  }, [shown.length, pending, hiddenIds.size]);
  useEffect(() => { if (newsDraft) { setText(newsDraft.text); inputRef.current?.focus(); } }, [newsDraft]);
  useEffect(() => {
    // Авто-высота поля ввода, как в Telegram
    const el = inputRef.current;
    if (el) { el.style.height = 'auto'; el.style.height = Math.min(160, el.scrollHeight) + 'px'; }
  }, [text]);

  const submit = (e) => {
    e?.preventDefault();
    const t = text.trim();
    if (!t || pending) return;
    if (t === '/day') { onSkip(); setText(''); return; }
    const cmd = t.match(/^\/(\w+)$/)?.[1];
    if (cmd && meta.feedback[cmd]) { onStyle(cmd); setText(''); return; }
    onSend(t, newsDraft?.newsId);
    setText('');
    clearNewsDraft();
  };
  const onSuggest = (sg) => {
    if (sg.fill) { setText(sg.text); inputRef.current?.focus(); return; }
    onSend(sg.text);
  };
  const userMsgs = messages.filter((m) => m.role === 'user').length;
  // Как у pi.ai («войдите, чтобы сохранить историю»): гостю, который уже разговорился, мягко предлагаем сохранить переписку
  const showNudge = guest && !nudgeHidden && userMsgs >= 3;
  const hideNudge = () => { sessionStorage.setItem('nudge-hidden', '1'); setNudgeHidden(true); };
  const quick = !text.trim() && !pending && !hiddenIds.size && messages.length > 0 ? suggestions(ch) : [];

  const typingMore = hiddenIds.size > 0;
  const status = pending === 'reply' || pending === 'open' || typingMore ? 'печатает…' : pending === 'skip' ? 'проходит день…' : <>в сети · {ch.mood.emoji}<span className="status-mood"> {ch.mood.label}</span></>;
  const typingNow = pending === 'reply' || pending === 'open' || pending === 'skip' || typingMore;

  // Разделители дат и группировка подряд идущих сообщений (хвостик только у последнего)
  const rows = [];
  let lastDay = null;
  const lastInId = [...shown].reverse().find((m) => m.role === 'assistant')?.id;
  shown.forEach((m, i) => {
    const day = new Date(m.ts).toDateString();
    if (day !== lastDay) { rows.push(<div key={'d' + m.id} className="date-sep"><span>{dayLabel(m.ts)}</span></div>); lastDay = day; }
    const next = shown[i + 1];
    const groupEnd = !next || next.role !== m.role || new Date(next.ts).toDateString() !== day || m.status === 'failed';
    rows.push(<Message key={m.id} m={m} persona={persona} timeline={ch.memory.timeline} isNew={!initialIds.current.has(m.id)} groupEnd={groupEnd} lastIn={m.id === lastInId} onRate={onRate} onRetry={onRetry} busy={!!pending} />);
  });

  return (
    <main className="chat" onClick={() => setMenu(false)}>
      <header className="chat-head">
        {narrow && (
          <button className="icon-btn" onClick={onBack} aria-label="Назад к чатам">
            <ChevronLeft size={26} />
          </button>
        )}
        <button className="chat-head-main" onClick={onProfile} title="Профиль">
          <Avatar name={persona.name} photo={persona.photo} size={42} />
          <span className="chat-head-text">
            <b className="ellipsis">{persona.name}</b>
            <span className={`small ellipsis ${typingNow ? 'accent' : 'muted'}`}>{status}</span>
          </span>
        </button>
        <button className="icon-btn" onClick={onSkip} disabled={!!pending} title={`Прошёл день: в жизни ${persona.shortName} произойдёт следующее событие`} aria-label="Прошёл день"><FastForward size={21} /></button>
        <button className="icon-btn" onClick={onProfile} title="Профиль и внутренний мир" aria-label="Профиль">
          <Info size={22} />
        </button>
      </header>

      <div className="messages" aria-live="polite">
        <div className="messages-inner">
          {messages.length === 0 && !pending && <div className="service-msg"><span>{persona.shortName} сейчас что-нибудь напишет…</span></div>}
          {rows}
          {showNudge && !pending && (
            <div className="nudge anim">
              <ShieldCheck size={22} />
              <div className="grow">
                <b>Сохранить разговор?</b>
                <div className="small">Создайте аккаунт за 10 секунд — переписка и всё, что {g(persona, 'она', 'он')} о вас {g(persona, 'запомнила', 'запомнил')}, перенесутся в него. Без аккаунта разговор пропадёт, если закрыть браузер или не заходить 6 часов.</div>
                <div className="row-btns"><button className="btn grad" onClick={onRegister}>Создать аккаунт</button><button className="btn" onClick={hideNudge}>Позже</button></div>
              </div>
            </div>
          )}
          {typingNow && (
            <div className="msg-row in tail">
              <div className="bubble typing"><span /><span /><span /></div>
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <div className="composer-wrap">
        {quick.length > 0 && (
          <div className="suggest" aria-label="Подсказки ответа">
            {quick.map((sg) => <button key={sg.text} onClick={() => onSuggest(sg)}>{sg.label || sg.text}</button>)}
          </div>
        )}
        {newsDraft?.newsId && (
          <div className="reply-bar">
            <span className="reply-bar-line" />
            <span className="reply-bar-text"><b className="accent">Обсуждаем новость</b><span className="ellipsis">{newsDraft.title}</span></span>
            <button className="icon-btn" onClick={() => { clearNewsDraft(); setText(''); }} aria-label="Отменить"><X size={20} /></button>
          </div>
        )}
        {userMsgs < 2 && !pending && <div className="ai-note small">{persona.shortName} — AI-персонаж и может ошибаться.<span className="more"> Истории из жизни — вымысел, новости — со ссылкой на источник.</span></div>}
        <form onSubmit={submit} className="composer" onClick={(e) => e.stopPropagation()}>
          <button type="button" className={`bot-btn ${menu ? 'on' : ''}`} onClick={() => setMenu(!menu)} title="Команды: стиль общения и «прошёл день»">
            <Menu size={18} strokeWidth={2.4} />
            <span>Меню</span>
          </button>
          {menu && <BotMenu feedback={meta.feedback} onStyle={onStyle} onSkip={onSkip} onClose={() => setMenu(false)} persona={persona} />}
          <textarea
            ref={inputRef}
            value={text}
            rows={1}
            placeholder="Сообщение"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) submit(e); }}
            maxLength={2000}
          />
          <button type="submit" className="send" disabled={!text.trim() || !!pending} aria-label="Отправить">
            <SendHorizontal size={22} />
          </button>
        </form>
      </div>
    </main>
  );
}
