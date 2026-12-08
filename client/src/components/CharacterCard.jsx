import { useEffect, useState } from 'react';
import Avatar from './Avatar.jsx';

function useClock(timezone) {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t); }, []);
  return new Intl.DateTimeFormat('ru-RU', { timeZone: timezone, hour: '2-digit', minute: '2-digit', weekday: 'short' }).format(now);
}

export default function CharacterCard({ state }) {
  const p = state.persona;
  const clock = useClock(p.timezone);
  const lastReason = state.mood.log.at(-1);
  return (
    <aside className="card">
      <div className="card-head">
        <Avatar mood={state.mood} size={112} />
        <div>
          <h1>{p.shortName}</h1>
          <div className="muted">{p.age} лет · {p.city}</div>
          <div className="muted small">🕰 {clock} по Петербургу</div>
        </div>
      </div>

      <div className="mood-pill" style={{ '--mood': state.mood.color }}>
        <span className="mood-emoji">{state.mood.emoji}</span>
        <div>
          <div className="mood-label">Сейчас {state.mood.label}</div>
          {lastReason && <div className="small muted">потому что {lastReason.reason}</div>}
        </div>
      </div>

      <section>
        <h3>О ней</h3>
        <p className="small">{p.occupation}.</p>
        <p className="small muted">{p.district}</p>
      </section>
      <section>
        <h3>Характер</h3>
        <div className="tags">{p.traits.slice(0, 4).map((t) => <span key={t} className="tag">{t.split(':')[0]}</span>)}</div>
      </section>
      <section>
        <h3>Близкие люди</h3>
        <ul className="friends">
          {p.friends.map((f) => (
            <li key={f.id}><b>{f.name}</b> — <span className="small muted">{f.relation}</span></li>
          ))}
          <li><b>Пиксель</b> — <span className="small muted">рыжий кот, главный по дому</span></li>
        </ul>
      </section>
      <p className="disclaimer small">Вера — вымышленный персонаж. Её личные истории придуманы; новости — реальные, со ссылками на источник.</p>
    </aside>
  );
}
