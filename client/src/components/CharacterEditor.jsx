import { useEffect, useRef, useState } from 'react';
import { X, Sparkles } from 'lucide-react';
import { api } from '../api.js';
import Avatar from './Avatar.jsx';
import { photoProps } from '../photo.js';

const TIMEZONES = [
  ['Europe/Kaliningrad', 'Калининград (UTC+2)'], ['Europe/Moscow', 'Москва, Петербург, Казань (UTC+3)'], ['Europe/Samara', 'Самара (UTC+4)'],
  ['Asia/Yekaterinburg', 'Екатеринбург (UTC+5)'], ['Asia/Omsk', 'Омск (UTC+6)'], ['Asia/Novosibirsk', 'Новосибирск (UTC+7)'],
  ['Asia/Irkutsk', 'Иркутск (UTC+8)'], ['Asia/Yakutsk', 'Якутск (UTC+9)'], ['Asia/Vladivostok', 'Владивосток (UTC+10)'],
  ['Europe/Minsk', 'Минск (UTC+3)'], ['Europe/Kyiv', 'Киев'], ['Asia/Almaty', 'Алматы'], ['Asia/Tbilisi', 'Тбилиси (UTC+4)'],
  ['Europe/Berlin', 'Берлин'], ['Europe/London', 'Лондон'], ['America/New_York', 'Нью-Йорк'],
];

const EMPTY = {
  name: '', gender: 'f', age: 28, city: 'Санкт-Петербург', country: 'Россия', timezone: 'Europe/Moscow', district: '',
  occupation: '', bio: '', photo: null, traits: '', interests: '', habits: '', dislikes: '', voice: '', biography: '',
  temperament: 'calm', friends: [{ name: '', relation: '', about: '', photo: null }], pet: { name: '', about: '' },
};

const toText = (v) => (Array.isArray(v) ? v.join('\n') : v || '');
const toForm = (p) => ({
  ...EMPTY, ...p,
  traits: toText(p.traits), interests: toText(p.interests), habits: toText(p.habits), dislikes: toText(p.dislikes), voice: toText(p.voice), biography: toText(p.biography),
  friends: p.friends?.length ? p.friends.map((f) => ({ name: f.name, relation: f.relation, about: f.about, photo: f.photo || null })) : EMPTY.friends,
  pet: p.pet ? { name: p.pet.name, about: p.pet.about } : { name: '', about: '' },
  temperament: p.temperament || 'calm',
});
const lines = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);

/** Уменьшаем фото в браузере до 512 px и сохраняем в WebP, чтобы не гонять мегабайты. */
function resizeImage(file, max = 512) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.min(img.width, img.height));
      const side = Math.min(img.width, img.height);
      const c = document.createElement('canvas');
      c.width = c.height = Math.round(side * k);
      // Обрезаем по центру в квадрат — аватар всё равно круглый
      c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, c.width, c.height);
      // WebP заметно легче JPEG; если браузер его не умеет, toDataURL вернёт PNG — тогда берём JPEG
      const webp = c.toDataURL('image/webp', 0.82);
      resolve(webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', 0.88));
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => reject(new Error('Не удалось прочитать картинку'));
    img.src = URL.createObjectURL(file);
  });
}

function PhotoPicker({ value, onChange, onClose }) {
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const fileRef = useRef(null);
  useEffect(() => { api.gallery().then((r) => setItems(r.items)).catch((e) => setErr(e.message)); }, []);
  const upload = async (file) => {
    if (!file) return;
    setBusy(true); setErr(null);
    try { const { url } = await api.upload(await resizeImage(file)); onChange(url); onClose(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="picker" onClick={(e) => e.stopPropagation()}>
      <div className="row-between"><b>Выберите фото</b><button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть"><X size={20} /></button></div>
      <div className="picker-grid">
        <button type="button" className="picker-upload" onClick={() => fileRef.current?.click()} disabled={busy}>{busy ? '…' : '⬆︎'}<span>Загрузить</span></button>
        {items.map((u) => (
          <button type="button" key={u} className={`picker-item ${value === u ? 'on' : ''}`} onClick={() => { onChange(u); onClose(); }}><img {...photoProps(u, '96px')} alt="" loading="lazy" decoding="async" /></button>
        ))}
        {value && <button type="button" className="picker-none" onClick={() => { onChange(null); onClose(); }}>без фото</button>}
      </div>
      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => upload(e.target.files?.[0])} />
      {err && <div className="error-box small">{err}</div>}
      <div className="small muted">Галерея — сгенерированные StyleGAN лица несуществующих людей (см. CREDITS). Можно загрузить своё (JPEG/PNG/WebP, до 2 МБ).</div>
    </div>
  );
}

export default function CharacterEditor({ initial, temperaments, onClose, onSaved, toast }) {
  const editing = Boolean(initial);
  const [f, setF] = useState(() => (initial ? toForm(initial.persona) : EMPTY));
  const [desc, setDesc] = useState('');
  const [stage, setStage] = useState(null); // 'generate' | 'save'
  const [error, setError] = useState(null);
  const [picker, setPicker] = useState(null); // 'main' | номер друга
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const setFriend = (i, k, v) => setF((x) => ({ ...x, friends: x.friends.map((fr, j) => (j === i ? { ...fr, [k]: v } : fr)) }));

  const generate = async () => {
    setStage('generate'); setError(null);
    try {
      const r = await api.generateCharacter(desc);
      setF((x) => ({ ...toForm(r.draft), photo: x.photo }));
      toast?.(`Черновик готов (${r.provider}). Проверьте поля и выберите фото.`);
    } catch (e) { setError(e.message); } finally { setStage(null); }
  };

  const save = async (e) => {
    e.preventDefault();
    setStage('save'); setError(null);
    const body = {
      ...f,
      age: Number(f.age),
      traits: lines(f.traits), interests: lines(f.interests), habits: lines(f.habits), dislikes: lines(f.dislikes), voice: lines(f.voice), biography: lines(f.biography),
      friends: f.friends.filter((x) => x.name.trim()),
      pet: f.pet.name.trim() ? f.pet : null,
    };
    try {
      const r = editing ? await api.updateCharacter(initial.id, body) : await api.createCharacter(body);
      onSaved(r);
    } catch (e2) { setError(e2.message); setStage(null); }
  };

  const busy = Boolean(stage);
  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <form className="modal editor" role="dialog" aria-modal="true" aria-label="Анкета персонажа" onSubmit={save} onClick={(e) => { e.stopPropagation(); setPicker(null); }}>
        <header className="modal-head">
          <button type="button" className="icon-btn" onClick={onClose} disabled={busy} aria-label="Закрыть"><X size={22} /></button>
          <b>{editing ? 'Изменить персонажа' : 'Новый персонаж'}</b>
          <span className="grow" />
          <button type="submit" className="btn primary" disabled={busy || !f.name.trim()}>{editing ? 'Сохранить' : 'Создать'}</button>
        </header>

        <div className="modal-body">
          {!editing && (
            <section className="ai-fill">
              <label className="field">
                <span><Sparkles size={15} className="inline-ico accent" /> Опишите персонажа — AI заполнит поля</span>
                <textarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Например: добродушный пожилой рыбак из Мурманска, много шутит, держит пса" />
              </label>
              <button type="button" className="btn" onClick={generate} disabled={busy || desc.trim().length < 5}>{stage === 'generate' ? 'Придумываю…' : 'Придумать'}</button>
              <div className="small muted">Нужен настроенный AI-провайдер. Можно и без него — просто заполните поля вручную.</div>
            </section>
          )}

          <section className="editor-top">
            <div className="photo-slot" onClick={(e) => e.stopPropagation()}>
              <Avatar name={f.name || '?'} photo={f.photo} size={96} onClick={() => setPicker('main')} />
              <button type="button" className="link small" onClick={() => setPicker('main')}>{f.photo ? 'сменить фото' : 'выбрать фото'}</button>
              {picker === 'main' && <PhotoPicker value={f.photo} onChange={(v) => set('photo', v)} onClose={() => setPicker(null)} />}
            </div>
            <div className="grid2">
              <label className="field"><span>Имя и фамилия *</span><input value={f.name} onChange={(e) => set('name', e.target.value)} required maxLength={60} placeholder="Игорь Петров" /></label>
              <label className="field"><span>Пол</span>
                <select value={f.gender} onChange={(e) => set('gender', e.target.value)}><option value="f">женский</option><option value="m">мужской</option></select>
              </label>
              <label className="field"><span>Возраст</span><input type="number" min={14} max={99} value={f.age} onChange={(e) => set('age', e.target.value)} /></label>
              <label className="field"><span>Темперамент (обычное настроение)</span>
                <select value={f.temperament} onChange={(e) => set('temperament', e.target.value)}>{Object.entries(temperaments).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              </label>
            </div>
          </section>

          <section className="grid2">
            <label className="field"><span>Город (для реальных новостей)</span><input value={f.city} onChange={(e) => set('city', e.target.value)} maxLength={60} /></label>
            <label className="field"><span>Часовой пояс</span>
              <select value={f.timezone} onChange={(e) => set('timezone', e.target.value)}>
                {!TIMEZONES.some(([z]) => z === f.timezone) && <option value={f.timezone}>{f.timezone}</option>}
                {TIMEZONES.map(([z, l]) => <option key={z} value={z}>{l}</option>)}
              </select>
            </label>
            <label className="field"><span>Район</span><input value={f.district} onChange={(e) => set('district', e.target.value)} maxLength={120} /></label>
            <label className="field"><span>Работа</span><input value={f.occupation} onChange={(e) => set('occupation', e.target.value)} maxLength={160} placeholder="Повар в грузинском ресторане" /></label>
          </section>
          <label className="field"><span>О себе (строка в профиле)</span><input value={f.bio} onChange={(e) => set('bio', e.target.value)} maxLength={200} /></label>

          <section className="grid2">
            <label className="field"><span>Характер — по одной черте в строке</span><textarea rows={4} value={f.traits} onChange={(e) => set('traits', e.target.value)} placeholder={'добрый\nупрямый\nчестно говорит «не знаю»'} /></label>
            <label className="field"><span>Интересы</span><textarea rows={4} value={f.interests} onChange={(e) => set('interests', e.target.value)} placeholder={'рыбалка\nшахматы'} /></label>
            <label className="field"><span>Привычки</span><textarea rows={3} value={f.habits} onChange={(e) => set('habits', e.target.value)} /></label>
            <label className="field"><span>Не любит</span><textarea rows={3} value={f.dislikes} onChange={(e) => set('dislikes', e.target.value)} /></label>
            <label className="field"><span>Манера речи</span><textarea rows={3} value={f.voice} onChange={(e) => set('voice', e.target.value)} placeholder={'короткие фразы\nлюбит поговорки'} /></label>
            <label className="field"><span>Биография</span><textarea rows={3} value={f.biography} onChange={(e) => set('biography', e.target.value)} /></label>
          </section>

          <section>
            <div className="section-title">Близкие люди <span className="small muted">— о них будут истории</span></div>
            {f.friends.map((fr, i) => (
              <div key={i} className="friend-row" onClick={(e) => e.stopPropagation()}>
                <span className="photo-slot small-slot">
                  <Avatar name={fr.name || '?'} photo={fr.photo} size={40} onClick={() => setPicker(i)} />
                  {picker === i && <PhotoPicker value={fr.photo} onChange={(v) => setFriend(i, 'photo', v)} onClose={() => setPicker(null)} />}
                </span>
                <input value={fr.name} onChange={(e) => setFriend(i, 'name', e.target.value)} placeholder="Имя" maxLength={40} />
                <input value={fr.relation} onChange={(e) => setFriend(i, 'relation', e.target.value)} placeholder="Кто это (сестра, коллега…)" maxLength={80} />
                <input value={fr.about} onChange={(e) => setFriend(i, 'about', e.target.value)} placeholder="Коротко о нём/ней" maxLength={200} />
                <button type="button" className="icon-btn" onClick={() => setF((x) => ({ ...x, friends: x.friends.filter((_, j) => j !== i) }))} aria-label="Убрать"><X size={18} /></button>
              </div>
            ))}
            {f.friends.length < 5 && <button type="button" className="link" onClick={() => setF((x) => ({ ...x, friends: [...x.friends, { name: '', relation: '', about: '', photo: null }] }))}>+ добавить близкого</button>}
          </section>
          <section className="grid2">
            <label className="field"><span>Питомец (необязательно)</span><input value={f.pet.name} onChange={(e) => set('pet', { ...f.pet, name: e.target.value })} placeholder="Кличка" maxLength={30} /></label>
            <label className="field"><span>Какой он</span><input value={f.pet.about} onChange={(e) => set('pet', { ...f.pet, about: e.target.value })} maxLength={120} /></label>
          </section>

          {editing && <div className="small muted">Если поменять список близких, истории персонажа будут придуманы заново (прошлые события останутся в хронике).</div>}
          {error && <div className="error-box">{error}</div>}
        </div>

        {stage === 'save' && (
          <div className="modal-busy">
            <div className="typing big"><span /><span /><span /></div>
            <div>{editing ? 'Сохраняю…' : `Придумываю жизнь персонажа: работа, близкие, увлечения…`}</div>
            <div className="small muted">Это может занять до 30 секунд. Если AI недоступен — возьму шаблонные истории.</div>
          </div>
        )}
      </form>
    </div>
  );
}
