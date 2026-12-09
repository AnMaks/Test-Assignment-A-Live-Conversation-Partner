import { useEffect, useMemo, useRef, useState } from 'react';
import { Heart, Plus, MessageCircle, MapPin, Sparkles, Search, ArrowRight, Brain, BookOpen, Newspaper, SlidersHorizontal, ShieldCheck, Lock, Eraser, Bot, HelpCircle, FilterX, ChevronLeft, ChevronRight } from 'lucide-react';
import Logo from './Logo.jsx';
import Avatar from './Avatar.jsx';
import { photoProps } from '../photo.js';
import { Faq } from './Help.jsx';
import Footer from './Footer.jsx';

// «Обзор» — каталог персонажей. Приёмы взяты у похожих сервисов (см. docs/redesign-research.md):
// баннер-карусель, подбор по настроению, чипы фильтров и портретные карточки.

const years = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'год' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'года' : 'лет');
const msgs = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'сообщение' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'сообщения' : 'сообщений'}`;
const g = (c, f, m) => (c.gender === 'm' ? m : f);

// Подбор собеседника по вашему настроению: какой персонаж сейчас подойдёт и с чего начать
export const VIBES = [
  { id: 'chat', emoji: '😊', label: 'Хочу поболтать', draft: 'Привет! Как проходит твой день?',
    score: (c) => ({ excited: 3, happy: 3, calm: 1 }[c.mood.id] || 0) + (c.temperament === 'cheerful' || c.temperament === 'energetic' ? 1 : 0) },
  { id: 'sad', emoji: '😔', label: 'Грустно', draft: 'Мне сегодня грустновато. Поговоришь со мной?',
    score: (c) => ({ calm: 3, happy: 2 }[c.mood.id] || 0) + (c.temperament === 'calm' ? 2 : 0) },
  { id: 'tired', emoji: '😴', label: 'Тяжёлый день', draft: 'День был тяжёлый. Расскажи что-нибудь спокойное?',
    score: (c) => ({ calm: 3, tired: 2, neutral: 1 }[c.mood.id] || 0) + (c.temperament === 'calm' || c.temperament === 'melancholic' ? 1 : 0) },
  { id: 'stories', emoji: '🍿', label: 'Хочу историй', draft: 'Что у тебя нового? Рассказывай!',
    score: (c) => c.untold * 3 + c.series.reduce((s, a) => s + a.done, 0) * 0.1 },
  { id: 'city', emoji: '🏙️', label: 'Что в городе?', draft: 'Что интересного сейчас происходит в городе?',
    score: (c) => (c.city ? 1 : 0) + c.msgCount * 0.01 },
];

const HERO_MS = 9000;
// Фильтры и сортировка нужны, только когда есть из чего выбирать
const FILTERS_FROM = 4;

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
    const c = characters[0];
    if (c) s.push({ key: 'news', kicker: 'Реальные новости', title: `${c.city}: свежие новости с источниками`, text: `${c.shortName} читает местные новости и может обсудить их со ссылкой на источник.`, photo: c.photo, name: c.name, cta: 'Обсудить', act: () => onOpen(c.id, { tab: 'news' }) });
    return s.slice(0, 5);
  }, [characters, onOpen, onCreate]);
  const [i, setI] = useState(0);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [took, setTook] = useState(false); // человек сам листал — больше не перелистываем за него
  // Автопрокрутка только там, где есть наведение мышью (на телефоне её не остановить),
  // не чаще раза в 9 секунд и без неё при «уменьшении движения» в системе
  const auto = useMemo(() => window.matchMedia('(hover: hover) and (pointer: fine)').matches && !window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const playing = auto && !took && !hover && !focus && slides.length > 1;
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => { if (!document.hidden) setI((x) => (x + 1) % slides.length); }, HERO_MS);
    return () => clearInterval(t);
  }, [playing, slides.length, i]);
  const go = (k) => { setTook(true); setI((k + slides.length) % slides.length); };
  const touch = useRef(null);
  if (!slides.length) return null;
  const cur = slides[i % slides.length];
  return (
    <section
      className="hero sec-hero" aria-roledescription="карусель" aria-label="Главное сейчас"
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
      onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => { const dx = e.changedTouches[0].clientX - (touch.current ?? 0); if (Math.abs(dx) > 40) go(i + (dx < 0 ? 1 : -1)); touch.current = null; }}
    >
      <div key={cur.key} className="hero-slide anim" aria-live={playing ? 'off' : 'polite'}>
        <div className="hero-text">
          <span className="hero-kicker">{cur.kicker}</span>
          <h2>{cur.title}</h2>
          <p>{cur.text}</p>
          <button className="btn grad" onClick={cur.act}>{cur.cta} <ArrowRight size={17} /></button>
        </div>
        {cur.photo ? <img className="hero-photo" {...photoProps(cur.photo, '(max-width: 760px) 45vw, 380px')} alt={cur.name} loading="lazy" decoding="async" /> : <div className="hero-photo hero-plus"><Plus size={96} strokeWidth={1.4} /></div>}
      </div>
      {slides.length > 1 && (
        <div className="hero-nav">
          <button className="hero-arrow" onClick={() => go(i - 1)} aria-label="Предыдущий слайд"><ChevronLeft size={20} /></button>
          <div className="hero-dots">
            {slides.map((sl, k) => (
              <button key={sl.key} className={k === i % slides.length ? 'on' : ''} onClick={() => go(k)} aria-label={`Слайд ${k + 1} из ${slides.length}`} aria-current={k === i % slides.length}>
                <span style={k === i % slides.length && playing ? { '--hero-ms': HERO_MS + 'ms' } : undefined} className={k === i % slides.length && playing ? 'run' : ''} />
              </button>
            ))}
          </div>
          <button className="hero-arrow" onClick={() => go(i + 1)} aria-label="Следующий слайд"><ChevronRight size={20} /></button>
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

/** «Как это устроено» (идея блока «What makes Replika special»): каждая плитка ведёт туда, где это видно. */
function HowItWorks({ characters, onOpen }) {
  const c = characters.find((x) => x.id === 'vera') || characters[0];
  if (!c) return null;
  const items = [
    { Ico: Brain, title: 'Помнит вас', text: 'Имя, работу, питомца — всё, что вы рассказали. Запомненное видно и стирается одной кнопкой.', tab: 'memory', cta: 'Что помнит' },
    { Ico: BookOpen, title: 'Живёт своей жизнью', text: `Между разговорами у ${g(c, 'неё', 'него')} случаются события, и ${g(c, 'она сама', 'он сам')} о них рассказывает.`, tab: 'stories', cta: 'Хроника' },
    { Ico: Newspaper, title: 'Настоящие новости', text: 'Обсуждает свежие новости своего города, всегда со ссылкой на источник.', tab: 'news', cta: 'Новости' },
    { Ico: SlidersHorizontal, title: 'Подстраивается', text: 'Попросите короче или серьёзнее — стиль изменится, а характер останется прежним.', tab: 'adapt', cta: 'Стиль общения' },
  ];
  return (
    <section className="sec-how">
      <div className="section-row"><h2>Чем {c.shortName} отличается от чат-бота</h2></div>
      <div className="how">
        {items.map(({ Ico, title, text, tab, cta }) => (
          <button key={tab} className="how-item" onClick={() => onOpen(c.id, { tab })}>
            <span className="how-ico"><Ico size={22} /></span>
            <b>{title}</b>
            <span className="small muted">{text}</span>
            <span className="how-cta small">{cta} <ArrowRight size={14} /></span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** «Ваши данные» (как «Privacy by default» у Kindroid): коротко и честно, что где хранится. */
function Trust({ guest }) {
  const items = [
    [Lock, guest ? 'Сейчас вы гость: разговор доступен, пока открыт браузер, и удаляется через 6 часов без сообщений. С аккаунтом он сохраняется.' : 'Переписка хранится только на этом сервере, в вашем аккаунте. Пароль — в виде хэша.'],
    [Eraser, 'Память, настроение, истории и весь чат можно сбросить в профиле персонажа в любой момент.'],
    [Bot, 'Персонажи — это AI: истории из их жизни — вымысел и помечены в чате, а новости — настоящие, с источником.'],
  ];
  return (
    <section className="trust">
      <div className="trust-head"><ShieldCheck size={22} /><h2>Ваши данные под контролем</h2></div>
      <ul>{items.map(([Ico, t]) => <li key={t}><Ico size={17} /><span>{t}</span></li>)}</ul>
    </section>
  );
}

/**
 * Первый экран: о чём сайт одной фразой и одно главное действие — написать первому собеседнику.
 * Рядом знакомим с Верой, чтобы дальше («Чем Вера отличается…») было понятно, о ком речь.
 */
function Intro({ characters, onOpen }) {
  const c = characters.find((x) => x.id === 'vera') || characters[0];
  if (!c) return null;
  const talked = c.msgCount > 0;
  const start = () => onOpen(c.id);
  return (
    <header className="discover-head intro">
      <div className="intro-logo"><Logo size={36} /></div>
      <div className="intro-text">
        <h1>AI-собеседник, который помнит вас и живёт своей жизнью</h1>
        <p>Расскажите о себе — {g(c, 'она', 'он')} запомнит. Вернитесь завтра — у {g(c, 'неё', 'него')} будут свои новости.</p>
        <button className="btn grad big intro-cta" onClick={start}>{talked ? 'Продолжить разговор' : 'Начать разговор'} <ArrowRight size={18} /></button>
        <span className="small muted">Без регистрации. Аккаунт понадобится, только чтобы сохранить разговор.</span>
      </div>
      <button className="intro-meet" onClick={start}>
        {c.photo ? <img {...photoProps(c.photo, '(max-width: 760px) 96px, 300px')} alt="" fetchPriority="high" /> : <Avatar name={c.name} size={120} />}
        <span className="intro-meet-text">
          <span className="small">Знакомьтесь</span>
          <b>{c.shortName}, {c.age}</b>
          <span className="small">{c.occupation.split(/[;,]/)[0]} · {c.city}</span>
          <span className="small">{c.mood.emoji} сейчас {c.mood.label}</span>
        </span>
      </button>
    </header>
  );
}

function Card({ c, fav, onFav, onOpen }) {
  return (
    <article className="card" onClick={() => onOpen(c.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen(c.id)}>
      <div className="card-photo">
        {c.photo ? <img {...photoProps(c.photo, '(max-width: 760px) 50vw, 240px')} alt={c.name} loading="lazy" decoding="async" /> : <Avatar name={c.name} size={120} />}
        <span className="card-shade" />
        <span className="card-mood" title={`Настроение сейчас: ${c.mood.label}`}>{c.mood.emoji}<span className="card-mood-text"> {c.mood.label}</span></span>
        <button className={`card-fav ${fav ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); onFav(c.id); }} aria-label={fav ? 'Убрать из избранного' : 'В избранное'} title={fav ? 'Убрать из избранного' : 'В избранное'}><Heart size={18} fill={fav ? 'currentColor' : 'none'} /></button>
        {c.untold > 0 && <span className="badge-new card-new">Новое: {c.untold}</span>}
        <div className="card-over">
          <b>{c.shortName}, {c.age}</b>
          <span className="small card-job" title={c.occupation}>{c.occupation.split(/[;,]/)[0]}</span>
          <span className="small card-city"><MapPin size={12} /> {c.city}</span>
        </div>
      </div>
      <div className="card-body">
        <p className="card-tagline">{c.bio || c.traits.join(', ')}</p>
        <div className="card-tags" title={c.interests.join(', ')}>{c.interests.slice(0, 2).map((t) => <span key={t} className="chip-sm">{t}</span>)}{c.interests.length > 2 && <span className="chip-sm chip-more">+{c.interests.length - 2}</span>}</div>
        <div className="card-foot">
          <span className="small muted" title="Сообщений в переписке"><MessageCircle size={13} /> {msgs(c.msgCount)}</span>
          <span className="small muted" title={`Близость: ${c.closeness.points} очков`}>{c.closeness.emoji} {c.closeness.label}</span>
        </div>
        <button className="btn grad card-cta" onClick={(e) => { e.stopPropagation(); onOpen(c.id); }}>Написать</button>
      </div>
    </article>
  );
}

export default function Discover({ characters, onOpen, onCreate, guest, onRegister, onHelp, onChats, onAccount, onTelegram }) {
  const [fav, toggleFav] = useFavorites();
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('recent');
  const [q, setQ] = useState('');
  const cities = [...new Set(characters.map((c) => c.city))];
  const filters = [
    ['all', 'Все'], ['fav', 'Избранное', Heart], ['fresh', 'С новостями', Sparkles], ['builtin', 'Готовые'], ['mine', 'Мои'], ['f', 'Женщины'], ['m', 'Мужчины'],
    ...(cities.length > 1 ? cities.map((c) => ['city:' + c, c, MapPin]) : []),
  ];
  const test = {
    all: () => true, fav: (c) => fav.includes(c.id), fresh: (c) => c.untold > 0, builtin: (c) => c.builtin, mine: (c) => !c.builtin,
    f: (c) => c.gender !== 'm', m: (c) => c.gender === 'm',
  };
  const many = characters.length >= FILTERS_FROM;
  // Пустые фильтры не показываем: только те, под которые кто-то подходит (и выбранный сейчас)
  const match = (k) => characters.filter(k.startsWith('city:') ? (c) => c.city === k.slice(5) : test[k]).length;
  const shownFilters = filters.filter(([k]) => k === 'all' || k === filter || (match(k) > 0 && match(k) < characters.length));
  const list = characters
    .filter(!many ? test.all : filter.startsWith('city:') ? (c) => c.city === filter.slice(5) : test[filter])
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
        <Intro characters={characters} onOpen={onOpen} />

        <section className="sec-chars">
          <div className="section-row">
            <h2>Персонажи</h2>
            {many && (
              <label className="search discover-search">
                <Search size={18} />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Имя, профессия, интерес" />
              </label>
            )}
            {many && (
              <select value={sort} onChange={(e) => setSort(e.target.value)} className="sort" aria-label="Сортировка">
                {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            )}
          </div>
          {many && (
            <div className="chips">
              {shownFilters.map(([k, label, Ico]) => <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{Ico && <Ico size={14} />}{label}</button>)}
            </div>
          )}
          <div className="cards">
            <button className="card card-create" onClick={onCreate}>
              <span className="card-create-plus"><Plus size={30} /></span>
              <b>Создать персонажа</b>
              <span className="small">Опишите в двух словах, а AI заполнит анкету и придумает истории</span>
            </button>
            {list.map((c) => <Card key={c.id} c={c} fav={fav.includes(c.id)} onFav={toggleFav} onOpen={onOpen} />)}
          </div>
          {list.length === 0 && (
            <div className="empty-state">
              <span className="muted">Под {q ? 'поиск' : 'фильтр'} никто не подошёл.</span>
              <button className="btn" onClick={() => { setFilter('all'); setQ(''); }}><FilterX size={16} /> Показать всех</button>
            </div>
          )}
        </section>

        <VibePicker characters={characters} onOpen={onOpen} />
        <HowItWorks characters={characters} onOpen={onOpen} />
        <Hero characters={characters} onOpen={onOpen} onCreate={onCreate} />
        <Trust guest={guest} />

        <section className="faq-section">
          <div className="section-row"><h2>Частые вопросы</h2><button className="link" onClick={onHelp}><HelpCircle size={16} /> Вся помощь</button></div>
          <Faq />
        </section>
      </div>
      <Footer onChats={onChats} onCreate={onCreate} onHelp={onHelp} onAccount={onAccount} onTelegram={onTelegram} guest={guest} onRegister={onRegister} characters={characters.length} />
    </main>
  );
}
