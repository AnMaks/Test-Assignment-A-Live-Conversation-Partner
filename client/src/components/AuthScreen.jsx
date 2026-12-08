import { useState } from 'react';
import { api } from '../api.js';

/** Вход и регистрация (окно поверх приложения). Первый зарегистрированный аккаунт становится администратором. */
export default function AuthScreen({ onDone, onClose, firstRun, mode: initialMode = 'register', reason, overlay = false }) {
  const [mode, setMode] = useState(initialMode);
  const [form, setForm] = useState({ login: '', password: '', name: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try { onDone(await (mode === 'login' ? api.login(form) : api.register(form))); } catch (er) { setError(er.message); } finally { setBusy(false); }
  };
  return (
    <div className={`auth ${overlay ? 'overlay' : ''}`} onClick={overlay ? onClose : undefined}>
      <section className="auth-promo">
        <div className="rail-logo big">ЖС</div>
        <h1>Живой собеседник</h1>
        <p>Персонажи с характером, настроением и памятью. Между разговорами у них идёт своя жизнь, а новости города — настоящие, со ссылками.</p>
        <ul>
          <li>💬 Переписка на сайте и в Telegram — одна и та же</li>
          <li>🧠 Персонаж помнит вас и своих близких</li>
          <li>📖 Свои истории, которые продолжаются день за днём</li>
          <li>👤 У каждого аккаунта свои персонажи и чаты</li>
        </ul>
      </section>
      <form className="auth-card" onSubmit={submit} onClick={(e) => e.stopPropagation()}>
        {onClose && <button type="button" className="icon-btn auth-close" onClick={onClose} aria-label="Закрыть" title="Продолжить как гость">✕</button>}
        {reason && <div className="warn-box">{reason}</div>}
        <div className="small muted">{mode === 'register' ? 'Аккаунт сохраняет переписку, память и истории персонажей. Всё, о чём вы уже говорили как гость, перенесётся в него.' : 'Войдите, чтобы вернуться к своим персонажам. Гостевая переписка в существующий аккаунт не переносится.'}</div>
        <div className="auth-tabs">
          <button type="button" className={mode === 'login' ? 'on' : ''} onClick={() => setMode('login')}>Вход</button>
          <button type="button" className={mode === 'register' ? 'on' : ''} onClick={() => setMode('register')}>Регистрация</button>
        </div>
        {mode === 'register' && (
          <label className="field"><span>Как к вам обращаться</span><input value={form.name} onChange={set('name')} placeholder="Андрей" maxLength={60} autoComplete="nickname" /></label>
        )}
        <label className="field"><span>Логин</span><input value={form.login} onChange={set('login')} placeholder="andrey" required autoComplete="username" autoFocus /></label>
        <label className="field"><span>Пароль</span><input type="password" value={form.password} onChange={set('password')} required minLength={6} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
        {mode === 'register' && <span className="small muted">Логин: латиница, цифры, «.», «-», «_». Пароль — от 6 символов. Хранится только его хэш.</span>}
        {mode === 'register' && firstRun && <span className="small accent">Это первый аккаунт: он станет администратором (AI-ключи, токен бота) и получит переписку, которая была до появления аккаунтов. Если с персонажем уже есть такая переписка, она важнее гостевой.</span>}
        {error && <div className="error-box">{error}</div>}
        <button className="btn grad" disabled={busy}>{busy ? 'Секунду…' : mode === 'login' ? 'Войти' : 'Создать аккаунт'}</button>
        <button type="button" className="link small" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? 'Нет аккаунта? Зарегистрироваться' : 'Уже есть аккаунт? Войти'}
        </button>
        {onClose && <button type="button" className="link small muted-link" onClick={onClose}>Продолжить без аккаунта (переписка не сохранится)</button>}
      </form>
    </div>
  );
}
