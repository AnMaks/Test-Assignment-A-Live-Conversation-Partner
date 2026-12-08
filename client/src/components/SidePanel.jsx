import { useEffect, useState } from 'react';
import { api } from '../api.js';

const SOURCE = { conversation: '💬 разговор', life_event: '📖 событие жизни', time: '⏳ время', time_of_day: '🌙 время суток' };
const MOOD_RU = { excited: 'воодушевлена', happy: 'в хорошем настроении', calm: 'спокойна', tired: 'устала', neutral: 'ровное', irritated: 'раздражена', sad: 'грустит' };
const sign = (x) => (x > 0 ? '+' : '') + x;
const fmt = (iso) => new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function MoodChart({ log, baseline }) {
  const pts = log.slice(-30);
  if (pts.length < 2) return <p className="small muted">График появится после нескольких изменений настроения.</p>;
  const W = 300, H = 90;
  const x = (i) => (i / (pts.length - 1)) * W;
  const yV = (v) => H / 2 - v * (H / 2 - 6);
  const yE = (e) => H - 6 - e * (H - 12);
  const line = (f) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${f(p).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mood-chart" preserveAspectRatio="none">
      <line x1="0" x2={W} y1={yV(baseline.valence)} y2={yV(baseline.valence)} className="baseline" />
      <path d={line((p) => yE(p.energy))} className="line-energy" />
      <path d={line((p) => yV(p.valence))} className="line-valence" />
      {pts.map((p, i) => <circle key={p.id} cx={x(i)} cy={yV(p.valence)} r="2.5" className="dot-valence"><title>{p.reason}</title></circle>)}
    </svg>
  );
}

function MoodTab({ state }) {
  const m = state.mood;
  return (
    <div>
      <div className="mood-now" style={{ '--mood': m.color }}>
        <span className="mood-emoji big">{m.emoji}</span>
        <div>
          <b>{m.label}</b>
          <div className="small muted">радость (valence): {m.valence} · энергия: {m.energy}</div>
          <div className="small muted">обычное состояние: {m.baseline.valence} / {m.baseline.energy}</div>
        </div>
      </div>
      <MoodChart log={m.log} baseline={m.baseline} />
      <div className="legend small"><span className="lg-v">● радость</span> <span className="lg-e">● энергия</span> <span className="muted">— пунктир: обычное настроение</span></div>
      <h4>Что меняло настроение</h4>
      {m.log.length === 0 && <p className="small muted">Пока ничего — поговорите с Верой или нажмите «Прошёл день».</p>}
      <ul className="log">
        {[...m.log].reverse().map((e) => (
          <li key={e.id}>
            <div className="log-head"><span className="src">{SOURCE[e.source] || e.source}</span><span className="small muted">{fmt(e.ts)}</span></div>
            <div>{e.reason}</div>
            <div className="small"><span className={e.dValence >= 0 ? 'pos' : 'neg'}>радость {sign(e.dValence)}</span> · <span className={e.dEnergy >= 0 ? 'pos' : 'neg'}>энергия {sign(e.dEnergy)}</span>{e.labelBefore !== e.labelAfter && <> · <b>{MOOD_RU[e.labelBefore]} → {MOOD_RU[e.labelAfter]}</b></>}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MemoryTab({ state, onReset }) {
  const mem = state.memory;
  return (
    <div>
      <h4>О тебе</h4>
      {mem.user.length === 0 ? <p className="small muted">Вера пока ничего о тебе не знает. Расскажи о себе: «Меня зовут…», «У меня есть…», «Я работаю…»</p> : (
        <ul className="facts">{mem.user.map((f) => <li key={f.id}>🧠 {f.text} <span className="small muted">· {fmt(f.ts)}</span></li>)}</ul>
      )}
      <h4>Что Вера знает о друзьях (из своих историй)</h4>
      {state.persona.friends.map((f) => (
        <div key={f.id} className="friend-mem">
          <b>{f.name}</b> <span className="small muted">— {f.about}</span>
          {mem.friends[f.id]?.length > 0 && <ul>{mem.friends[f.id].map((x) => <li key={x.id} className="small">день {x.day}: {x.text}</li>)}</ul>}
        </div>
      ))}
      <button className="danger-outline" onClick={() => onReset('memory')}>Забыть факты обо мне и друзьях</button>
    </div>
  );
}

function StoriesTab({ state, onSkip, onReset, pending }) {
  const tl = state.memory.timeline;
  return (
    <div>
      <p className="small muted">Истории Веры — <b>вымысел</b>. Они развиваются между разговорами (реальная пауза ≥ 12 ч или кнопка «Прошёл день»). Шаги идут строго по порядку, поэтому новые события продолжают прошлые и не противоречат им.</p>
      <div className="small">Текущий день жизни Веры: <b>{state.stories.day}</b></div>
      <ul className="arcs">
        {state.stories.arcs.map((a) => (
          <li key={a.id}>
            <div className="arc-head"><b>{a.title}</b><span className="small muted">{a.done}/{a.total}</span></div>
            <div className="progress"><div style={{ width: `${(a.done / a.total) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
      <h4>Хроника</h4>
      {tl.length === 0 && <p className="small muted">Пока ничего не произошло.</p>}
      <ol className="timeline">
        {[...tl].reverse().map((e) => {
          const moodEntry = state.mood.log.find((m) => m.id === e.moodEntryId);
          return (
            <li key={e.id}>
              <div className="log-head"><span className="badge badge-story">день {e.day} · {e.arcTitle}</span>{!e.told && <span className="badge badge-new">ещё не рассказала</span>}</div>
              <div>{e.text}</div>
              {moodEntry && <div className="small">→ настроение: {moodEntry.reason} (<span className={moodEntry.dValence >= 0 ? 'pos' : 'neg'}>{sign(moodEntry.dValence)}</span>)</div>}
            </li>
          );
        })}
      </ol>
      <div className="row-btns">
        <button onClick={onSkip} disabled={!!pending}>⏩ Прошёл день</button>
        <button className="danger-outline" onClick={() => onReset('stories')}>Начать истории заново</button>
      </div>
    </div>
  );
}

function NewsTab({ onDiscuss }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(null);
  const load = async (force) => {
    setLoading(true); setErr(null);
    try { setData(await api.news(force)); } catch (e) { setErr(e.message); } finally { setLoading(false); }
  };
  useEffect(() => { load(false); }, []);
  return (
    <div>
      <div className="row-between">
        <span className="small muted">Реальные новости Петербурга из RSS{data?.feeds ? `: ${data.feeds.join(', ')}` : ''}</span>
        <button className="link" onClick={() => load(true)} disabled={loading}>{loading ? 'загрузка…' : 'обновить'}</button>
      </div>
      {err && <div className="error-box">Не удалось загрузить новости: {err}</div>}
      {data?.offline && <div className="warn-box">Источники недоступны — показаны сохранённые примеры (офлайн-данные).</div>}
      {data?.stale && <div className="warn-box">Источники не ответили — показан последний кэш.</div>}
      {loading && !data && <div className="skeleton" />}
      <ul className="news-list">
        {data?.items?.map((n) => (
          <li key={n.id}>
            <span className="badge badge-news">{n.source}{n.category ? ` · ${n.category}` : ''}</span>
            <b>{n.title}</b>
            {n.summary && <p className="small muted">{n.summary}</p>}
            <div className="row-btns">
              <button onClick={() => onDiscuss(n)}>💬 Обсудить с Верой</button>
              <a href={n.link} target="_blank" rel="noreferrer" className="small">Источник ↗</a>
              {n.publishedAt && <span className="small muted">{fmt(n.publishedAt)}</span>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Bar({ value, min, max, start, label, hint }) {
  const pct = (v) => ((v - 0) / 1) * 100;
  return (
    <div className="param">
      <div className="row-between"><span>{label}</span><b>{value}</b></div>
      <div className="bar">
        <div className="bar-range" style={{ left: `${pct(min)}%`, width: `${pct(max) - pct(min)}%` }} />
        <div className="bar-fill" style={{ width: `${pct(value)}%` }} />
        <div className="bar-start" style={{ left: `${pct(start)}%` }} title={`начальное ${start}`} />
      </div>
      <div className="small muted">{hint} · границы {min}–{max}, старт {start}</div>
    </div>
  );
}

function AdaptationTab({ state, onReset }) {
  const ad = state.adaptation;
  const { params, topics, topicLimits } = ad.meta;
  return (
    <div>
      <p className="small muted">Обратная связь меняет только <b>стиль</b> в заданных границах. Характер Веры (ирония, прямота, честность) не меняется.</p>
      {Object.entries(params).map(([k, p]) => <Bar key={k} value={ad.params[k]} min={p.min} max={p.max} start={p.start} label={p.label} hint={p.hint} />)}
      <h4>Важность тем</h4>
      <div className="topics">
        {Object.entries(topics).map(([k, label]) => {
          const w = ad.topicWeights[k];
          return (
            <div key={k} className="topic">
              <span className="small">{label}</span>
              <div className="bar small-bar"><div className="bar-fill" style={{ width: `${(w / topicLimits.max) * 100}%`, background: w > 1 ? 'var(--ok)' : w < 1 ? 'var(--warn)' : undefined }} /></div>
              <b className="small">×{w}</b>
            </div>
          );
        })}
      </div>
      <h4>Почему изменилось</h4>
      {ad.log.length === 0 && <p className="small muted">Пока без изменений. Используйте кнопки стиля, 👍/👎 или просто попросите Веру «покороче».</p>}
      <ul className="log">
        {[...ad.log].reverse().map((e) => (
          <li key={e.id}>
            <div className="log-head"><span className="src">{e.signal}</span><span className="small muted">{fmt(e.ts)}</span></div>
            <div><b>{e.target.startsWith('topic:') ? 'тема ' + (topics[e.target.slice(6)] || e.target) : params[e.target]?.label}</b>: {e.before} → {e.after}</div>
            <div className="small muted">{e.reason}</div>
          </li>
        ))}
      </ul>
      <button className="danger-outline" onClick={() => onReset('adaptation')}>Сбросить адаптацию</button>
    </div>
  );
}

function DiagTab({ state, onReset, onToggleFailure }) {
  return (
    <div>
      <h4>AI-провайдеры (по порядку)</h4>
      <ul className="providers">
        {state.providers.map((p, i) => (
          <li key={p.id}>
            <span>{i + 1}. <b>{p.id}</b> <span className="small muted">{p.model}</span></span>
            <span className={p.configured ? 'pos' : 'neg'}>{p.configured ? 'готов' : 'нет ключа'}</span>
          </li>
        ))}
      </ul>
      <p className="small muted">Провайдер и запасные задаются в <code>.env</code>. Без ключей работает офлайн-режим <b>mock</b> (шаблонные ответы).</p>
      <h4>Проверка устойчивости</h4>
      <label className="toggle">
        <input type="checkbox" checked={state.simulateFailure} onChange={(e) => onToggleFailure(e.target.checked)} />
        Имитировать сбой AI-сервиса
      </label>
      <p className="small muted">Когда включено, все запросы к AI падают. Сообщения при этом сохраняются, их можно повторить.</p>
      <h4>Сброс</h4>
      <div className="row-btns wrap">
        <button className="danger-outline" onClick={() => onReset('mood')}>Настроение</button>
        <button className="danger-outline" onClick={() => onReset('adaptation')}>Адаптация</button>
        <button className="danger-outline" onClick={() => onReset('memory')}>Память</button>
        <button className="danger-outline" onClick={() => onReset('stories')}>Истории</button>
        <button className="danger" onClick={() => onReset('all')}>Сбросить всё</button>
      </div>
      <p className="small muted">Состояние хранится на сервере в <code>server/data/state.json</code>.</p>
    </div>
  );
}

export const TABS = [
  { id: 'mood', label: 'Настроение', icon: '🌡' },
  { id: 'memory', label: 'Память', icon: '🧠' },
  { id: 'stories', label: 'Истории', icon: '📖' },
  { id: 'news', label: 'Новости', icon: '📰' },
  { id: 'adapt', label: 'Адаптация', icon: '🎛' },
  { id: 'diag', label: 'Диагностика', icon: '⚙️' },
];

export default function SidePanel({ state, tab, setTab, onReset, onSkip, onDiscuss, onToggleFailure, pending, extraTabs = [], renderExtra }) {
  const untold = state.memory.timeline.filter((e) => !e.told).length;
  const tabs = [...extraTabs, ...TABS];
  return (
    <aside className="panel">
      <nav className="tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
            <span>{t.icon}</span> <span className="tab-label">{t.label}</span>
            {t.id === 'stories' && untold > 0 && <span className="dot" />}
          </button>
        ))}
      </nav>
      <div className="panel-body">
        {renderExtra?.(tab)}
        {tab === 'mood' && <MoodTab state={state} />}
        {tab === 'memory' && <MemoryTab state={state} onReset={onReset} />}
        {tab === 'stories' && <StoriesTab state={state} onSkip={onSkip} onReset={onReset} pending={pending} />}
        {tab === 'news' && <NewsTab onDiscuss={onDiscuss} />}
        {tab === 'adapt' && <AdaptationTab state={state} onReset={onReset} />}
        {tab === 'diag' && <DiagTab state={state} onReset={onReset} onToggleFailure={onToggleFailure} />}
      </div>
    </aside>
  );
}
