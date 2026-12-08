import { useEffect, useRef, useState } from 'react';

const fmtTime = (iso) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const sign = (x) => (x > 0 ? '+' : '') + x;

/** Текст сообщения: метки [news:id] превращаются в кликабельные сноски на источник. */
function MessageText({ text, newsRefs = [] }) {
  const parts = text.split(/(\[news:[a-f0-9]+\])/g);
  return (
    <>
      {parts.map((part, i) => {
        const m = part.match(/^\[news:([a-f0-9]+)\]$/);
        if (!m) return <span key={i}>{part}</span>;
        const n = newsRefs.find((x) => x.id === m[1]);
        if (!n) return null;
        return <a key={i} className="news-ref" href={n.link} target="_blank" rel="noreferrer" title={n.title}>📰 {n.source}</a>;
      })}
    </>
  );
}

function NewsCard({ n }) {
  return (
    <a className="news-card" href={n.link} target="_blank" rel="noreferrer">
      <span className="badge badge-news">Проверяемая новость · {n.source}</span>
      <b>{n.title}</b>
      {n.publishedAt && <span className="small muted">{new Date(n.publishedAt).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · открыть источник ↗</span>}
    </a>
  );
}

function Why({ meta, timeline }) {
  const ev = meta.tellEventId ? timeline.find((e) => e.id === meta.tellEventId) : null;
  return (
    <div className="why">
      <div><b>Настроение:</b> {meta.mood?.emoji} {meta.mood?.label} (valence {meta.mood?.valence}, energy {meta.mood?.energy})</div>
      {meta.moodChanges?.length > 0 && <div><b>Что изменило настроение:</b> {meta.moodChanges.map((c) => `${c.reason} (${sign(c.dValence)})`).join('; ')}</div>}
      {meta.factsAdded?.length > 0 && <div><b>Запомнила о тебе:</b> {meta.factsAdded.join('; ')}</div>}
      {meta.usedFacts?.length > 0 && <div><b>Учитывала факты:</b> {meta.usedFacts.join('; ')}</div>}
      {meta.emotionGuess && <div><b>Гипотеза о твоём состоянии:</b> {meta.emotionGuess} (не утверждение)</div>}
      {ev && <div><b>Рассказала историю:</b> «{ev.arcTitle}», шаг {ev.step}/{ev.totalSteps} (вымысел)</div>}
      {meta.adaptationChanges?.length > 0 && <div><b>Адаптация:</b> {meta.adaptationChanges.map((c) => `${c.target} ${c.before}→${c.after} (${c.reason})`).join('; ')}</div>}
      {meta.style && <div><b>Стиль:</b> длина {meta.style.verbosity}, юмор {meta.style.humor}, вопросы {meta.style.questions}, инициатива {meta.style.initiative}</div>}
      <div className="muted"><b>Модель:</b> {meta.provider} / {meta.model}{meta.fallbackUsed ? ' (запасной провайдер)' : ''}{meta.attempts?.some((a) => !a.skipped) ? ` — до этого не ответили: ${meta.attempts.filter((a) => !a.skipped).map((a) => `${a.provider} (${a.error})`).join(', ')}` : ''}</div>
    </div>
  );
}

function Message({ m, timeline, onRate, onRetry, busy, isNew }) {
  const [open, setOpen] = useState(false);
  if (m.role === 'event') return <div className={`event-msg ${isNew ? 'anim' : ''}`}>{m.text}</div>;
  const isUser = m.role === 'user';
  const story = !isUser && m.meta?.tellEventId;
  return (
    <div className={`msg-row ${isUser ? 'from-user' : 'from-vera'} ${isNew ? 'anim' : ''}`}>
      <div className={`bubble ${isUser ? 'user' : 'vera'} ${m.status === 'failed' ? 'failed' : ''}`}>
        {story && <span className="badge badge-story">Из жизни Веры · вымысел</span>}
        {!isUser && m.meta?.initiative && !story && <span className="badge badge-init">Вера пишет первой</span>}
        <div className="text"><MessageText text={m.text} newsRefs={m.meta?.newsRefs} /></div>
        {m.meta?.newsRefs?.map((n) => <NewsCard key={n.id} n={n} />)}
        {isUser && m.meta?.factsAdded?.length > 0 && <div className="fact-note">🧠 Вера запомнила: {m.meta.factsAdded.join('; ')}</div>}
        <div className="meta-line">
          <span>{fmtTime(m.ts)}</span>
          {!isUser && (
            <>
              <button className={`icon ${m.rating > 0 ? 'on' : ''}`} onClick={() => onRate(m.id, 1)} title="Нравится — тема станет важнее">👍</button>
              <button className={`icon ${m.rating < 0 ? 'on' : ''}`} onClick={() => onRate(m.id, -1)} title="Не нравится — тема станет реже">👎</button>
              <button className="link" onClick={() => setOpen(!open)}>{open ? 'скрыть' : 'почему так?'}</button>
            </>
          )}
        </div>
        {open && m.meta && <Why meta={m.meta} timeline={timeline} />}
      </div>
      {m.status === 'failed' && (
        <div className="fail-note">
          ⚠️ Вера не ответила: {m.error}. Сообщение сохранено.
          <button onClick={() => onRetry(m.id)} disabled={busy}>Повторить</button>
        </div>
      )}
    </div>
  );
}

export default function Chat({ state, pending, onSend, onRate, onRetry, onStyle, onSkip, newsDraft, clearNewsDraft }) {
  const [text, setText] = useState('');
  const endRef = useRef(null);
  const inputRef = useRef(null);
  // Анимируем появление только новых сообщений, а не всей истории при открытии
  const initialIds = useRef(null);
  if (initialIds.current === null) initialIds.current = new Set(state.messages.map((m) => m.id));
  const firstScroll = useRef(true);
  useEffect(() => {
    // При открытии — сразу вниз, дальше — плавно
    endRef.current?.scrollIntoView({ behavior: firstScroll.current ? 'auto' : 'smooth', block: 'end' });
    firstScroll.current = false;
  }, [state.messages.length, pending]);
  useEffect(() => { if (newsDraft) { setText(newsDraft.text); inputRef.current?.focus(); } }, [newsDraft]);

  const submit = (e) => {
    e?.preventDefault();
    const t = text.trim();
    if (!t || pending) return;
    onSend(t, newsDraft?.newsId);
    setText('');
    clearNewsDraft();
  };
  const fb = state.adaptation.meta.feedback;
  const quick = ['shorter', 'longer', 'more_humor', 'serious', 'fewer_questions', 'less_initiative'];

  return (
    <main className="chat">
      <div className="messages" aria-live="polite">
        {state.messages.length === 0 && !pending && <div className="empty">Вера сейчас что-нибудь напишет…</div>}
        {state.messages.map((m) => <Message key={m.id} m={m} isNew={!initialIds.current.has(m.id)} timeline={state.memory.timeline} onRate={onRate} onRetry={onRetry} busy={!!pending} />)}
        {pending && (
          <div className="msg-row from-vera">
            <div className="bubble vera typing"><span /><span /><span /><em>{pending === 'skip' ? 'проходит день…' : 'Вера печатает'}</em></div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="composer">
        <div className="quick">
          <span className="small muted">Стиль:</span>
          {quick.map((k) => <button key={k} className="chip" onClick={() => onStyle(k)} disabled={!!pending}>{fb[k]}</button>)}
          <button className="chip chip-time" onClick={onSkip} disabled={!!pending} title="Ускорить время: в жизни Веры произойдёт следующее событие">⏩ Прошёл день</button>
        </div>
        {newsDraft && <div className="draft-note">Обсуждаем новость: <b>{newsDraft.title}</b> <button className="link" onClick={() => { clearNewsDraft(); setText(''); }}>отменить</button></div>}
        <form onSubmit={submit} className="input-row">
          <textarea
            ref={inputRef}
            value={text}
            rows={1}
            placeholder="Напиши Вере…"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) submit(e); }}
            maxLength={2000}
          />
          <button type="submit" className="send" disabled={!text.trim() || !!pending} aria-label="Отправить">➤</button>
        </form>
      </div>
    </main>
  );
}
