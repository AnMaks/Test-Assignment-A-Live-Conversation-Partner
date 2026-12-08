import { useEffect, useMemo, useState } from 'react';
import Avatar from './Avatar.jsx';

// «Обзор» — каталог персонажей. Приёмы взяты у похожих сервисов (см. docs/redesign-research.md):
// баннер-карусель, подбор по настроению, чипы фильтров и портретные карточки.

const years = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'год' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'года' : 'лет');
const msgs = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'сообщение' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'сообщения' : 'сообщений'}`;
const g = (c, f, m) => (c.gender === 'm' ? m : f);

// Подбор собеседника по вашему настроению: какой персонаж сейчас подойдёт и с чего начать
const VIBES = [
  { id: 'chat', emoji: '😊', label: 'Хочу поболтать', draft: 'Привет! Как проходит твой день?',
    score: (c) => ({ excited: 3, happy: 3, calm: 1 }[c.mood.id] || 0) + (c.temperament === 'cheerful' || c.temperament === 'energetic' ? 1 : 0) },
  { id: 'sad', emoji: '😔', label: 'Грустно', draft: 'Мне сегодня грустновато. Поговоришь со мной?',
    score: (c) => ({ calm: 3, happy: 2 }[c.mood.id] || 0) + (c.temperament === 'calm' ? 2 : 0) },
  { id: 'tired', emoji: '😴', label: 'Устал(а)', draft: 'Устал(а) за день. Расскажи что-нибудь спокойное?',
    score: (c) => ({ calm: 3, tired: 2, neutral: 1 }[c.mood.id] || 0) + (c.temperament === 'calm' || c.temperament === 'melancholic' ? 1 : 0) },
  { id: 'stories', emoji: '🍿', label: 'Хочу историй', draft: 'Что у тебя нового? Рассказывай!',
    score: (c) => c.untold * 3 + c.series.reduce((s, a) => s + a.done, 0) * 0.1 },
  { id: 'city', emoji: '🏙️', label: 'Что в городе?', draft: 'Что интересного сейчас происходит в городе?',
    score: (c) => (c.city ? 1 : 0) + c.msgCount * 0.01 },
];

const SORTS = { recent: 'Недавние', popular: 'Больше сообщений', close: 'Ближе всего', new: 'Новые' };

function useFavorites() {
  const [fav, setFav] = useState(() => { try { return JSON.parse(localStorage.getItem('favorites') || '[]'); } catch { return []; } });
  const toggle = (id) => setFav((f) => {
    const next = f.includes(id) ? f.filter((x) => x !== id) : [...f, id];
    localStorage.setItem('favorites', JSON.stringify(next));
    return next;
  });
  return [fav, toggle];
}

/** Баннер-карусель: новые события у персонажей, создание своего, новости города. */
function Hero({ characters, onOpen, onCreate }) {
  const slides = useMemo(() => {
    const s = [];
    for (const c of characters) {
      const fresh = c.series.find((a) => a.fresh);
      if (fresh) s.push({ key: 'fresh-' + c.id, kicker: 'Новая история', title: `${c.shortName}: «${fresh.title}»`, text: `Шаг ${fresh.done} из ${fresh.total}. ${g(c, 'Она', 'Он')} ещё не ${g(c, 'рассказала', 'рассказал')} вам, что случилось.`, photo: c.photo, name: c.name, cta: 'Узнать', act: () => onOpen(c.id, { draft: 'Что у тебя нового? Рассказывай!' }) });
    }
    s.push({ key: 'create', kicker: 'Свой персонаж', title: 'Опишите человека, а AI придумает ему жизнь', text: 'Биография, друзья, привычки и сюжеты, которые развиваются между разговорами.', photo: null, cta: 'Создать', act: onCreate });
    const c = characters[0];
    if (c) s.push({ key: 'news', kicker: 'Реальные новости', title: `${c.city}: свежие новости с источниками`, text: `${c.shortName} читает местные новости и может обсудить их со ссылкой на источник.`, photo: c.photo, name: c.name, cta: 'Обсудить', act: () => onOpen(c.id, { tab: 'news' }) });
    return s.slice(0, 5);
  }, [characters, onOpen, onCreate]);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || slides.length < 2) return;
    const t = setInterval(() => setI((x) => (x + 1) % slides.length), 6000);
    return () => clearInterval(t);
  }, [paused, slides.length]);
  const cur = slides[i % slides.length];
  return (
    <section className="hero" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <div key={cur.key} className="hero-slide anim">
        <div className="hero-text">
          <span className="hero-kicker">{cur.kicker}</span>
          <h1>{cur.title}</h1>
          <p>{cur.text}</p>
          <button className="btn grad" onClick={cur.act}>{cur.cta} →</button>
        </div>
        {cur.photo ? <img className="hero-photo" src={cur.photo} alt={cur.name} /> : <div className="hero-photo hero-plus">＋</div>}
      </div>
      {slides.length > 1 && (
        <div className="hero-dots">
          {slides.map((s, k) => <button key={s.key} className={k === i % slides.length ? 'on' : ''} onClick={() => setI(k)} aria-label={`Слайд ${k + 1}`} />)}
        </div>
      )}
    </section>
  );
}

function VibePicker({ characters, onOpen }) {
  const [vibe, setVibe] = useState(null);
  const pick = vibe && [...characters].sort((a, b) => vibe.score(b) - vibe.score(a))[0];
  return (
    <section className="vibe">
      <div className="vibe-q">Какое у вас настроение?</div>
      <div className="vibe-opts">
        {VIBES.map((v) => (
          <button key={v.id} className={vibe?.id === v.id ? 'on' : ''} onClick={() => setVibe(vibe?.id === v.id ? null : v)}>
            <span className="vibe-emoji">{v.emoji}</span>{v.label}
          </button>
        ))}
      </div>
      {pick && (
        <div className="vibe-pick anim">
          <Avatar name={pick.name} photo={pick.photo} size={44} mood={pick.mood} />
          <div className="grow">
            <div>Вам подойдёт <b>{pick.name}</b></div>
            <div className="small muted">сейчас: {pick.mood.label}. Начнём с «{vibe.draft}»</div>
          </div>
          <button className="btn grad" onClick={() => onOpen(pick.id, { draft: vibe.draft })}>Написать</button>
        </div>
      )}
    </section>
  );
}

function Card({ c, fav, onFav, onOpen }) {
  return (
    <article className="card" onClick={() => onOpen(c.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen(c.id)}>
      <div className="card-photo">
        {c.photo ? <img src={c.photo} alt={c.name} loading="lazy" /> : <Avatar name={c.name} size={120} />}
        <span className="card-shade" />
        <span className="card-mood" title="настроение сейчас">{c.mood.emoji} {c.mood.label}</span>
        <button className={`card-fav ${fav ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); onFav(c.id); }} aria-label={fav ? 'Убрать из избранного' : 'В избранное'} title={fav ? 'Убрать из избранного' : 'В избранное'}>{fav ? '♥' : '♡'}</button>
        {c.untold > 0 && <span className="badge-new card-new">Новое: {c.untold}</span>}
        <div className="card-over">
          <b>{c.shortName}, {c.age}</b>
          <span className="small">{c.occupation.split(/[;,]/)[0]} · {c.city}</span>
        </div>
      </div>
      <div className="card-body">
        <p className="card-tagline">{c.bio || c.traits.join(', ')}</p>
        <div className="card-tags">{c.interests.slice(0, 3).map((t) => <span key={t} className="chip-sm">{t}</span>)}</div>
        <div className="card-foot">
          <span className="small muted" title="Сообщений в переписке">💬 {msgs(c.msgCount)}</span>
          <span className="small muted" title={`Близость: ${c.closeness.points} очков`}>{c.closeness.emoji} {c.closeness.label}</span>
        </div>
        <button className="btn grad card-cta" onClick={(e) => { e.stopPropagation(); onOpen(c.id); }}>Написать</button>
      </div>
    </article>
  );
}

export default function Discover({ characters, onOpen, onCreate }) {
  const [fav, toggleFav] = useFavorites();
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('recent');
  const [q, setQ] = useState('');
  const cities = [...new Set(characters.map((c) => c.city))];
  const filters = [
    ['all', 'Все'], ['fav', '♥ Избранное'], ['fresh', '✨ С новостями'], ['builtin', 'Встроенные'], ['mine', 'Мои'], ['f', 'Женщины'], ['m', 'Мужчины'],
    ...(cities.length > 1 ? cities.map((c) => ['city:' + c, '📍 ' + c]) : []),
  ];
  const test = {
    all: () => true, fav: (c) => fav.includes(c.id), fresh: (c) => c.untold > 0, builtin: (c) => c.builtin, mine: (c) => !c.builtin,
    f: (c) => c.gender !== 'm', m: (c) => c.gender === 'm',
  };
  const list = characters
    .filter(filter.startsWith('city:') ? (c) => c.city === filter.slice(5) : test[filter])
    .filter((c) => !q || [c.name, c.occupation, c.city, ...c.interests].join(' ').toLowerCase().includes(q.toLowerCase()))
    .sort({
      recent: () => 0,
      popular: (a, b) => b.msgCount - a.msgCount,
      close: (a, b) => b.closeness.points - a.closeness.points,
      new: (a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''),
    }[sort]);

  return (
    <main className="discover">
      <div className="discover-inner">
        <header className="discover-head">
          <div>
            <h2>Обзор</h2>
            <span className="small muted">Собеседники с характером, настроением, памятью и своей жизнью</span>
          </div>
          <label className="search discover-search">
            <svg viewBox="0 0 24 24" width="18" height="18"><circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" fill="none" /><path d="M20 20l-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Имя, профессия, интерес" />
          </label>
        </header>

        <Hero characters={characters} onOpen={onOpen} onCreate={onCreate} />
        <VibePicker characters={characters} onOpen={onOpen} />

        <section>
          <div className="section-row">
            <h3>Персонажи</h3>
            <select value={sort} onChange={(e) => setSort(e.target.value)} className="sort" aria-label="Сортировка">
              {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div className="chips">
            {filters.map(([k, label]) => <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{label}</button>)}
          </div>
          <div className="cards">
            <button className="card card-create" onClick={onCreate}>
              <span className="card-create-plus">＋</span>
              <b>Создать персонажа</b>
              <span className="small">Опишите в двух словах, а AI заполнит анкету и придумает истории</span>
            </button>
            {list.map((c) => <Card key={c.id} c={c} fav={fav.includes(c.id)} onFav={toggleFav} onOpen={onOpen} />)}
          </div>
          {list.length === 0 && <p className="muted small">Под фильтр никто не подошёл.</p>}
        </section>
      </div>
    </main>
  );
}
