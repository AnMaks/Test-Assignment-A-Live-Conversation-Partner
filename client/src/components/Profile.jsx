import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { ChevronLeft, X, Info, Briefcase, MapPin, Sparkles, Target, Brain, FastForward, MessageCircle, ExternalLink, RefreshCw, Pencil, Trash2, RotateCcw, Eraser } from 'lucide-react';
import Avatar from './Avatar.jsx';
import { photoProps } from '../photo.js';

const SOURCE = { conversation: 'разговор', life_event: 'событие жизни', time: 'время', time_of_day: 'время суток' };
const MOOD_RU = {
  f: { excited: 'воодушевлена', happy: 'в хорошем настроении', calm: 'спокойна', tired: 'устала', neutral: 'ровное', irritated: 'раздражена', sad: 'грустит' },
  m: { excited: 'воодушевлён', happy: 'в хорошем настроении', calm: 'спокоен', tired: 'устал', neutral: 'ровное', irritated: 'раздражён', sad: 'грустит' },
};
const sign = (x) => (x > 0 ? '+' : '') + x;
const fmt = (iso) => new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const g = (p, f, m) => (p.gender === 'm' ? m : f);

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

function MoodTab({ ch }) {
  const m = ch.mood;
  const ru = MOOD_RU[ch.persona.gender === 'm' ? 'm' : 'f'];
  return (
    <div>
      <div className="mood-now" style={{ '--mood': m.color }}>
        <span className="mood-emoji">{m.emoji}</span>
        <div>
          <b>{m.label}</b>
          <div className="small muted">радость: {m.valence} · энергия: {m.energy}</div>
          <div className="small muted">обычное состояние: {m.baseline.valence} / {m.baseline.energy}</div>
        </div>
      </div>
      <MoodChart log={m.log} baseline={m.baseline} />
      <div className="legend small"><span className="lg-v">● радость</span> <span className="lg-e">● энергия</span> <span className="muted">— пунктир: обычное настроение</span></div>
      <h4>Что меняло настроение</h4>
      {m.log.length === 0 && <p className="small muted">Пока ничего — поговорите или нажмите «Прошёл день».</p>}
      <ul className="log">
        {[...m.log].reverse().map((e) => (
          <li key={e.id}>
            <div className="log-head"><span className="src">{SOURCE[e.source] || e.source}</span><span className="small muted">{fmt(e.ts)}</span></div>
            <div>{e.reason}</div>
            <div className="small"><span className={e.dValence >= 0 ? 'pos' : 'neg'}>радость {sign(e.dValence)}</span> · <span className={e.dEnergy >= 0 ? 'pos' : 'neg'}>энергия {sign(e.dEnergy)}</span>{e.labelBefore !== e.labelAfter && <> · <b>{ru[e.labelBefore] || e.labelBefore} → {ru[e.labelAfter] || e.labelAfter}</b></>}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Карта памяти (идея Replika): факты о вас расходятся вокруг «Вы». */
function MemoryMap({ facts }) {
  const shown = facts.slice(-8);
  const pos = shown.map((_, i) => {
    const a = (i / shown.length) * Math.PI * 2 - Math.PI / 2;
    return { x: 50 + Math.cos(a) * 31, y: 50 + Math.sin(a) * 37 };
  });
  return (
    <div className={`mem-map ${shown.length ? '' : 'empty'}`} aria-label="Карта памяти">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">{pos.map((q, i) => <line key={i} x1="50" y1="50" x2={q.x} y2={q.y} />)}</svg>
      <span className="mem-center">Вы</span>
      {shown.map((f, i) => <span key={f.id} className="mem-node" style={{ left: `${pos[i].x}%`, top: `${pos[i].y}%` }} title={f.text}>{f.text}</span>)}
      {shown.length === 0 && <span className="mem-empty small muted">Здесь появятся факты о вас</span>}
    </div>
  );
}

function MemoryTab({ ch, onReset }) {
  const mem = ch.memory;
  const p = ch.persona;
  return (
    <div>
      <MemoryMap facts={mem.user} />
      <h4>О тебе</h4>
      {mem.user.length === 0 ? <p className="small muted">{p.shortName} пока ничего о тебе не знает. Расскажи о себе: «Меня зовут…», «У меня есть…», «Я работаю…»</p> : (
        <ul className="facts">{mem.user.map((f) => <li key={f.id}><Brain size={14} className="inline-ico accent" /> {f.text} <span className="small muted">· {fmt(f.ts)}</span></li>)}</ul>
      )}
      <h4>О близких (из своих историй)</h4>
      {p.friends.length === 0 && <p className="small muted">Близкие не указаны.</p>}
      {p.friends.map((f) => (
        <div key={f.id} className="friend-mem">
          <b>{f.name}</b> <span className="small muted">— {f.relation}</span>
          {mem.friends[f.id]?.length > 0 ? <ul>{mem.friends[f.id].map((x) => <li key={x.id} className="small">день {x.day}: {x.text}</li>)}</ul> : <div className="small muted">пока без новостей</div>}
        </div>
      ))}
      <button className="btn danger-outline" onClick={() => onReset('memory')}>Забыть факты обо мне и близких</button>
    </div>
  );
}

function StoriesTab({ ch, onSkip, onReset, pending }) {
  const tl = ch.memory.timeline;
  const p = ch.persona;
  const src = ch.arcsSource === 'authored' ? 'написаны вручную' : ch.arcsSource === 'template' ? 'шаблон (AI был недоступен при создании)' : `придуманы AI (${ch.arcsSource})`;
  return (
    <div>
      <p className="small muted">Истории персонажа — <b>вымысел</b> ({src}). Они развиваются между разговорами (пауза ≥ 12 ч или «Прошёл день»). Шаги идут строго по порядку, поэтому новые события продолжают прошлые и не противоречат им.</p>
      <div className="small">День жизни: <b>{ch.stories.day}</b></div>
      <ul className="arcs">
        {ch.stories.arcs.map((a) => (
          <li key={a.id}>
            <div className="row-between"><b>{a.title}</b><span className="small muted">{a.done}/{a.total}</span></div>
            <div className="progress"><div style={{ width: `${(a.done / a.total) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
      <h4>Хроника</h4>
      {tl.length === 0 && <p className="small muted">Пока ничего не произошло.</p>}
      <ol className="timeline">
        {[...tl].reverse().map((e) => {
          const moodEntry = ch.mood.log.find((m) => m.id === e.moodEntryId);
          return (
            <li key={e.id}>
              <div className="log-head"><span className="tag tag-story">день {e.day} · {e.arcTitle}</span>{!e.told && <span className="tag tag-new">ещё не {g(p, 'рассказала', 'рассказал')}</span>}</div>
              <div>{e.text}</div>
              {moodEntry && <div className="small">→ настроение: {moodEntry.reason} (<span className={moodEntry.dValence >= 0 ? 'pos' : 'neg'}>{sign(moodEntry.dValence)}</span>)</div>}
            </li>
          );
        })}
      </ol>
      <div className="row-btns">
        <button className="btn" onClick={onSkip} disabled={!!pending}><FastForward size={16} /> Прошёл день</button>
        <button className="btn danger-outline" onClick={() => onReset('stories')}>Начать истории заново</button>
      </div>
    </div>
  );
}

function NewsTab({ ch, onDiscuss }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(null);
  const load = async (force) => {
    setLoading(true); setErr(null);
    try { setData(await api.news(ch.id, force)); } catch (e) { setErr(e.message); } finally { setLoading(false); }
  };
  useEffect(() => { setData(null); load(false); }, [ch.id]);
  return (
    <div>
      <div className="row-between">
        <span className="small muted">Реальные новости: {ch.persona.city}{data?.feeds ? ` · ${data.feeds.join(', ')}` : ''}</span>
        <button className="link" onClick={() => load(true)} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> {loading ? 'загрузка…' : 'обновить'}</button>
      </div>
      {err && <div className="error-box">Не удалось загрузить новости: {err}</div>}
      {data?.offline && <div className="warn-box">Источники недоступны — {data.items.length ? 'показаны сохранённые примеры (офлайн-данные)' : 'новостей нет'}.</div>}
      {data?.stale && <div className="warn-box">Источники не ответили — показан последний кэш.</div>}
      {loading && !data && <div className="skeleton" />}
      <ul className="news-list">
        {data?.items?.map((n) => (
          <li key={n.id}>
            <span className="tag tag-news">{n.source}{n.category ? ` · ${n.category}` : ''}</span>
            <b>{n.title}</b>
            {n.summary && <p className="small muted">{n.summary}</p>}
            <div className="row-btns">
              <button className="btn" onClick={() => onDiscuss(n)}><MessageCircle size={16} /> Обсудить</button>
              <a href={n.link} target="_blank" rel="noreferrer" className="small src-link">Источник <ExternalLink size={12} /></a>
              {n.publishedAt && <span className="small muted">{fmt(n.publishedAt)}</span>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Bar({ value, min, max, start, label, hint }) {
  const pct = (v) => v * 100;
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

function AdaptationTab({ ch, meta, onReset }) {
  const ad = ch.adaptation;
  const { params, topics, topicLimits } = meta;
  return (
    <div>
      <p className="small muted">Обратная связь меняет только <b>стиль</b> в заданных границах. Характер {ch.persona.shortName} не меняется.</p>
      {Object.entries(params).map(([k, p]) => <Bar key={k} value={ad.params[k]} min={p.min} max={p.max} start={p.start} label={p.label} hint={p.hint} />)}
      <h4>Важность тем</h4>
      <div className="topics">
        {Object.entries(topics).map(([k, label]) => {
          const w = ad.topicWeights[k] ?? 1;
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
      {ad.log.length === 0 && <p className="small muted">Пока без изменений. Используйте «Меню» в поле ввода, 👍/👎 или просто попросите «покороче».</p>}
      <ul className="log">
        {[...ad.log].reverse().map((e) => (
          <li key={e.id}>
            <div className="log-head"><span className="src">{e.signal}</span><span className="small muted">{fmt(e.ts)}</span></div>
            <div><b>{e.target.startsWith('topic:') ? 'тема ' + (topics[e.target.slice(6)] || e.target) : params[e.target]?.label}</b>: {e.before} → {e.after}</div>
            <div className="small muted">{e.reason}</div>
          </li>
        ))}
      </ul>
      <button className="btn danger-outline" onClick={() => onReset('adaptation')}>Сбросить адаптацию</button>
    </div>
  );
}

/** Уровень близости: растёт от общения, но не меняет характер. */
function Closeness({ c }) {
  return (
    <div className="closeness">
      <div className="row-between">
        <span>{c.emoji} <b>{c.label}</b></span>
        <span className="small muted">{c.next ? `до «${c.next.label}»: ${c.next.need}` : 'максимальный уровень'}</span>
      </div>
      <div className="progress grad-bar"><div style={{ width: `${c.progress * 100}%` }} /></div>
      <div className="small muted">Близость: сообщения ({c.parts.userMsgs}) + факты о вас ({c.parts.facts} × 3) + 👍 ({c.parts.likes} × 2). Стиль и характер от неё не меняются.</div>
    </div>
  );
}

export const TABS = [
  { id: 'mood', label: 'Настроение' },
  { id: 'memory', label: 'Память' },
  { id: 'stories', label: 'Истории' },
  { id: 'news', label: 'Новости' },
  { id: 'adapt', label: 'Стиль общения' },
];

/** Правая колонка: профиль персонажа как в Telegram + «внутренний мир» по вкладкам. */
export default function Profile({ ch, meta, tab, setTab, onClose, onReset, onSkip, onDiscuss, onEdit, onDelete, pending, narrow, scrollToTabs = false }) {
  const p = ch.persona;
  const tabsRef = useRef(null);
  // Открыли профиль сразу на вкладке (ссылкой #adapt и т. п.) — прокручиваем к вкладкам
  useEffect(() => { if (scrollToTabs) tabsRef.current?.scrollIntoView({ block: 'start' }); }, [scrollToTabs]);
  const untold = ch.memory.timeline.filter((e) => !e.told).length;
  const [zoom, setZoom] = useState(false);
  return (
    <aside className={`profile ${narrow ? 'full' : ''}`}>
      <header className="profile-head">
        <button className="icon-btn" onClick={onClose} aria-label="Закрыть профиль">
          {narrow
            ? <ChevronLeft size={26} />
            : <X size={22} />}
        </button>
        <b>Информация</b>
        <span className="grow" />
        {!ch.builtin && <button className="link" onClick={onEdit}><Pencil size={14} /> Изменить</button>}
      </header>
      <div className="profile-body">
        {p.photo ? (
          <div className="profile-cover" onClick={() => setZoom(true)} title="Открыть фото">
            <img {...photoProps(p.photo, '(max-width: 760px) 100vw, 400px')} alt={p.name} />
            <span className="cover-shade" />
            <div className="cover-text">
              <span className="cover-badge">{ch.builtin ? 'готовый персонаж' : 'ваш персонаж'}</span>
              <h2>{p.name}, {p.age}</h2>
              <div className="small">{ch.mood.emoji} {ch.mood.label} · {p.city}</div>
            </div>
          </div>
        ) : (
          <div className="profile-hero">
            <Avatar name={p.name} size={120} />
            <h2>{p.name}</h2>
            <div className="muted small">{ch.mood.emoji} {ch.mood.label} · {p.age} {p.age % 10 === 1 && p.age % 100 !== 11 ? 'год' : [2, 3, 4].includes(p.age % 10) && ![12, 13, 14].includes(p.age % 100) ? 'года' : 'лет'}</div>
            {ch.builtin ? <span className="tag tag-init">готовый персонаж</span> : <span className="tag tag-new">ваш персонаж</span>}
          </div>
        )}
        {ch.closeness && <Closeness c={ch.closeness} />}

        <div className="info-rows">
          {p.bio && <div className="info-row"><span className="info-ico"><Info size={20} /></span><div><div>{p.bio}</div><div className="small muted">о себе</div></div></div>}
          <div className="info-row"><span className="info-ico"><Briefcase size={20} /></span><div><div>{p.occupation}</div><div className="small muted">работа</div></div></div>
          <div className="info-row"><span className="info-ico"><MapPin size={20} /></span><div><div>{p.city}{p.district ? `, ${p.district}` : ''}</div><div className="small muted">местное время: {ch.localTime?.text}</div></div></div>
          {p.traits?.length > 0 && <div className="info-row"><span className="info-ico"><Sparkles size={20} /></span><div><div>{p.traits.join(', ')}</div><div className="small muted">характер (не меняется адаптацией)</div></div></div>}
          {p.interests?.length > 0 && <div className="info-row"><span className="info-ico"><Target size={20} /></span><div><div>{p.interests.join(', ')}</div><div className="small muted">интересы</div></div></div>}
        </div>

        {(p.friends.length > 0 || p.pet) && (
          <div className="people">
            <div className="section-title">Близкие</div>
            {p.friends.map((f) => (
              <div key={f.id} className="person">
                <Avatar name={f.name} photo={f.photo} size={44} />
                <div><b>{f.name}</b><div className="small muted">{f.relation}{f.about ? ` · ${f.about}` : ''}</div></div>
              </div>
            ))}
            {p.pet && (
              <div className="person">
                <Avatar name={p.pet.name} photo={p.pet.photo} size={44} />
                <div><b>{p.pet.name}</b><div className="small muted">питомец · {p.pet.about}</div></div>
              </div>
            )}
          </div>
        )}

        <nav className="ptabs" role="tablist" ref={tabsRef}>
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
              {t.label}{t.id === 'stories' && untold > 0 && <span className="dot" />}
            </button>
          ))}
        </nav>
        <div className="ptab-body">
          {tab === 'mood' && <MoodTab ch={ch} />}
          {tab === 'memory' && <MemoryTab ch={ch} onReset={onReset} />}
          {tab === 'stories' && <StoriesTab ch={ch} onSkip={onSkip} onReset={onReset} pending={pending} />}
          {tab === 'news' && <NewsTab ch={ch} onDiscuss={onDiscuss} />}
          {tab === 'adapt' && <AdaptationTab ch={ch} meta={meta} onReset={onReset} />}
        </div>

        <div className="profile-actions">
          <button className="btn danger-outline" onClick={() => onReset('mood')}><RotateCcw size={15} /> Сбросить настроение</button>
          <button className="btn danger-outline" onClick={() => onReset('all')}><Eraser size={15} /> Очистить историю чата</button>
          {!ch.builtin && <button className="btn danger" onClick={onDelete}><Trash2 size={15} /> Удалить персонажа</button>}
        </div>
      </div>
      {zoom && <div className="lightbox" onClick={() => setZoom(false)}><img src={p.photo} alt={p.name} /></div>}
    </aside>
  );
}
