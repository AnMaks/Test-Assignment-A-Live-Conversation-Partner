import { useEffect, useState } from 'react';
import { X, Brain, BookOpen, Newspaper, ArrowRight, Wand2, ShieldCheck } from 'lucide-react';
import Avatar from './Avatar.jsx';
import { VIBES } from './Discover.jsx';

// Знакомство при первом входе. Приёмы: pi.ai первым делом спрашивает, как к вам обращаться;
// Kindroid предлагает выбрать, зачем вы пришли («поболтать», «выговориться»…). Два коротких шага,
// любой можно пропустить; в конце открывается чат с готовой первой фразой — её можно поправить.

export const NAME_KEY = 'myName';
export const WELCOMED_KEY = 'welcomed';

export default function Welcome({ characters, initialName = '', onOpen, onCreate, onClose }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState(initialName || localStorage.getItem(NAME_KEY) || '');
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && finish();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  const finish = () => { localStorage.setItem(WELCOMED_KEY, '1'); onClose(); };
  const saveName = () => { const n = name.trim(); if (n) localStorage.setItem(NAME_KEY, n); else localStorage.removeItem(NAME_KEY); };
  const choose = (v) => {
    saveName();
    const pick = [...characters].sort((a, b) => v.score(b) - v.score(a))[0];
    const n = name.trim();
    finish();
    onOpen(pick.id, { draft: n ? `Привет! Меня зовут ${n}. ${v.draft.replace(/^Привет!\s*/, '')}` : v.draft });
  };
  const create = () => { saveName(); finish(); onCreate(); };
  const vera = characters.find((c) => c.id === 'vera') || characters[0];

  return (
    <div className="modal-backdrop welcome-backdrop">
      <div className="modal welcome" role="dialog" aria-modal="true" aria-label="Знакомство">
        <button className="icon-btn welcome-close" onClick={finish} aria-label="Пропустить знакомство" title="Пропустить"><X size={22} /></button>
        <div className="welcome-steps" aria-hidden="true"><span className={step === 0 ? 'on' : ''} /><span className={step === 1 ? 'on' : ''} /></div>

        {step === 0 && (
          <form className="welcome-body anim" onSubmit={(e) => { e.preventDefault(); saveName(); setStep(1); }}>
            <div className="welcome-faces">{characters.slice(0, 3).map((c) => <Avatar key={c.id} name={c.name} photo={c.photo} size={64} />)}</div>
            <h2>Привет! Давайте познакомимся</h2>
            <ul className="welcome-points">
              <li><Brain size={18} /> Помнят, что вы рассказали, — и всё запомненное можно посмотреть и стереть</li>
              <li><BookOpen size={18} /> Между разговорами у них идёт своя жизнь, и они сами о ней рассказывают</li>
              <li><Newspaper size={18} /> Обсуждают настоящие новости своего города — со ссылкой на источник</li>
            </ul>
            <label className="field">
              <span>Как вас называть?</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, Андрей" maxLength={40} autoFocus autoComplete="given-name" />
            </label>
            <button className="btn grad big">Дальше <ArrowRight size={18} /></button>
            <span className="small muted center"><ShieldCheck size={14} className="inline-ico" /> Имя остаётся в вашем браузере. Персонаж узнает его, только когда вы сами ему напишете.</span>
          </form>
        )}

        {step === 1 && (
          <div className="welcome-body anim">
            <h2>{name.trim() ? `${name.trim()}, с чего начнём?` : 'С чего начнём?'}</h2>
            <p className="muted small center">Подберём собеседника по его настроению сейчас и подготовим первую фразу.</p>
            <div className="welcome-vibes">
              {VIBES.map((v) => (
                <button key={v.id} onClick={() => choose(v)}>
                  <span className="vibe-emoji">{v.emoji}</span>
                  <span><b>{v.label}</b><span className="small muted">«{v.draft}»</span></span>
                </button>
              ))}
              <button onClick={create} className="welcome-create">
                <span className="vibe-emoji"><Wand2 size={22} /></span>
                <span><b>Создать своего персонажа</b><span className="small muted">Опишите человека в двух словах — AI придумает ему жизнь</span></span>
              </button>
            </div>
            <div className="row-between">
              <button className="link small" onClick={() => setStep(0)}>Назад</button>
              <button className="link small" onClick={() => { finish(); onOpen(vera.id); }}>Пропустить и открыть чат</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
