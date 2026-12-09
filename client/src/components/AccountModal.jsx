import { useEffect, useRef, useState } from 'react';
import { X, Send, KeyRound, LogOut } from 'lucide-react';
import { api } from '../api.js';
import Avatar from './Avatar.jsx';
import { ask } from './Confirm.jsx';

/** Аккаунт: имя, пароль, привязка Telegram, (для администратора) токен бота, выход. */
export default function AccountModal({ me, setMe, onClose, onLogout, onResetAll, onSettings, toast, focus }) {
  const tgRef = useRef(null);
  // Открыли из ссылки «Telegram-бот» — сразу показываем раздел Telegram
  useEffect(() => { if (focus === 'telegram') tgRef.current?.scrollIntoView({ block: 'center' }); }, [focus]);
  const { user, telegram: tg } = me;
  const [name, setName] = useState(user.name);
  const [link, setLink] = useState(null); // { code, url, username, expiresAt }
  const [busy, setBusy] = useState(null);
  const [token, setToken] = useState('');
  const [pw, setPw] = useState({ old: '', next: '' });
  const [code, setCode] = useState('');

  // Пока открыт код привязки — проверяем, не привязался ли уже Telegram
  useEffect(() => {
    if (!link || user.telegram) return;
    const t = setInterval(() => api.telegram().then((r) => { if (r.user.telegram) { setMe(r); setLink(null); toast('Telegram привязан'); } }).catch(() => {}), 3000);
    return () => clearInterval(t);
  }, [link, user.telegram, setMe, toast]);

  const run = async (key, fn) => {
    setBusy(key);
    try { return await fn(); } catch (e) { toast(e.message, 'error'); } finally { setBusy(null); }
  };
  const saveName = () => run('name', async () => { setMe(await api.updateMe({ name })); toast('Имя сохранено'); });
  const getLink = () => run('link', async () => setLink(await api.telegramLink()));
  const unlink = () => run('unlink', async () => { if (await ask({ title: 'Отвязать Telegram?', text: 'Бот перестанет отвечать вам в Telegram. Переписка останется на сайте.', ok: 'Отвязать' })) setMe(await api.telegramUnlink()); });
  const saveToken = (value) => run('token', async () => {
    const r = await api.telegramToken(value);
    setMe(r); setToken('');
    toast(r.telegram.running ? `Бот @${r.telegram.username} запущен` : r.telegram.error || 'Токен убран', r.telegram.running || !value ? 'info' : 'error');
  });
  const changePw = (e) => {
    e.preventDefault();
    run('pw', async () => { await api.changePassword(pw.old, pw.next); setPw({ old: '', next: '' }); toast('Пароль изменён. Другие сессии завершены.'); });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal account" role="dialog" aria-modal="true" aria-label="Аккаунт" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <b>Аккаунт</b><span className="grow" />
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть"><X size={22} /></button>
        </header>
        <div className="modal-body">
          <div className="account-hero">
            <Avatar name={user.name} size={64} />
            <div className="grow">
              <b>{user.name}</b>
              <div className="small muted">@{user.login}{user.admin ? ' · администратор' : ''} · с {new Date(user.createdAt).toLocaleDateString('ru-RU')}</div>
            </div>
            <button className="btn" onClick={onLogout}><LogOut size={16} /> Выйти</button>
          </div>

          <label className="field"><span>Как к вам обращаться</span>
            <div className="row-btns" style={{ marginTop: 0 }}>
              <input className="grow" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
              <button className="btn" onClick={saveName} disabled={busy === 'name' || name.trim() === user.name}>Сохранить</button>
            </div>
          </label>

          <section className={`tg-box ${focus === 'telegram' ? 'focus' : ''}`} ref={tgRef}>
            <div className="tg-head">
              <span className="tg-logo"><Send size={20} /></span>
              <div className="grow"><b>Telegram</b><div className="small muted">Пишите персонажам из Telegram — переписка общая с сайтом</div></div>
              {user.telegram && <span className="pill ok">привязан</span>}
            </div>
            {user.telegram ? (
              <>
                <div>Аккаунт Telegram: <b>{user.telegram.username ? '@' + user.telegram.username : user.telegram.firstName}</b>{tg.username && <> · бот <a href={`https://t.me/${tg.username}`} target="_blank" rel="noreferrer">@{tg.username}</a></>}</div>
                <div className="small muted">Команды бота: /chars — выбрать собеседника, /who, /day, /news, /retry, /help.</div>
                <button className="btn danger-outline" onClick={unlink} disabled={busy === 'unlink'}>Отвязать Telegram</button>
              </>
            ) : !tg.running ? (
              <div className="warn-box">{tg.configured ? `Бот не работает: ${tg.error || 'нет связи с Telegram'}.` : 'Бот ещё не настроен.'} {user.admin ? 'Укажите токен ниже.' : 'Попросите администратора указать токен бота.'}</div>
            ) : link ? (
              <div className="tg-link">
                <ol className="small">
                  <li>Откройте бота: <a href={link.url} target="_blank" rel="noreferrer"><b>{link.url.replace('https://', '')}</b></a> и нажмите «Запустить».</li>
                  <li>Или найдите <b>@{link.username}</b> и отправьте: <code>/start {link.code}</code></li>
                </ol>
                <div className="small muted">Код одноразовый, действует 15 минут. Ждём подтверждения из Telegram…</div>
                <a className="btn grad" href={link.url} target="_blank" rel="noreferrer">Открыть Telegram</a>
              </div>
            ) : (
              <button className="btn grad" onClick={getLink} disabled={busy === 'link'}>Подключить Telegram</button>
            )}
            {user.admin && (
              <details className="tg-admin" open={!tg.configured}>
                <summary>Токен бота (только администратор)</summary>
                <p className="small muted">Создайте бота у <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a> (команда /newbot) и вставьте выданный токен. Он хранится на сервере, сюда возвращается только маска. Можно задать и в <code>.env</code>: <code>TELEGRAM_BOT_TOKEN</code>.</p>
                <div className="small">Сейчас: {tg.tokenMasked ? <><code>{tg.tokenMasked}</code> ({tg.tokenSource === 'env' ? 'из .env' : 'из интерфейса'})</> : 'не задан'}{tg.running && <> · работает как <b>@{tg.username}</b></>}{tg.error && <span className="neg"> · {tg.error}</span>}</div>
                <div className="row-btns">
                  <input className="grow" type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="123456789:AA…" autoComplete="off" />
                  <button className="btn primary" onClick={() => saveToken(token)} disabled={!token.trim() || busy === 'token'}>{busy === 'token' ? 'Проверяю…' : 'Сохранить и запустить'}</button>
                  {tg.tokenSource === 'ui' && <button className="btn danger-outline" onClick={() => saveToken('')} disabled={busy === 'token'}>Убрать</button>}
                </div>
              </details>
            )}
          </section>

          <details>
            <summary className="link">Сменить пароль</summary>
            <form className="row-btns" onSubmit={changePw}>
              <input type="password" placeholder="Текущий пароль" value={pw.old} onChange={(e) => setPw({ ...pw, old: e.target.value })} autoComplete="current-password" required />
              <input type="password" placeholder="Новый (от 8 символов)" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" minLength={8} required />
              <button className="btn" disabled={busy === 'pw'}>Сменить</button>
            </form>
          </details>

          {me.needsAdmin && !user.admin && (
            <details>
              <summary className="link">Стать администратором сайта</summary>
              <form className="row-btns" onSubmit={(e) => { e.preventDefault(); run('admin', async () => { setMe(await api.claimAdmin(code)); setCode(''); toast('Теперь вы администратор: можно подключить AI и бота'); }); }}>
                <input className="grow" placeholder="Код из консоли сервера" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" spellCheck={false} required />
                <button className="btn" disabled={busy === 'admin'}>Подтвердить</button>
              </form>
            </details>
          )}

          <div className="row-btns">
            {user.admin && <button className="btn" onClick={onSettings}><KeyRound size={16} /> Настройки AI</button>}
            <button className="btn danger-outline" onClick={onResetAll}>Удалить моих персонажей и всю переписку</button>
          </div>
        </div>
      </div>
    </div>
  );
}
