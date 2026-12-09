import { useEffect, useState } from 'react';
import { X, ChevronUp, ChevronDown, ExternalLink } from 'lucide-react';
import { api } from '../api.js';

const HELP = {
  groq: 'Бесплатно, быстро. Ключ: console.groq.com → API Keys.',
  openrouter: 'Есть бесплатные модели с суффиксом :free.',
  gemini: 'Бесплатный ключ в Google AI Studio.',
  custom: 'Любой OpenAI-совместимый API: Ollama (http://localhost:11434/v1), LM Studio, DeepSeek, Mistral и др.',
  mock: 'Шаблонные ответы без сети и ключей — страховка, если все остальные недоступны.',
};

/** Настройки AI: ключи, модели, порядок провайдеров. Ключ хранится на сервере, сюда приходит только маска. */
export default function SettingsModal({ onClose, onSaved, system, onToggleFailure, onResetAll, toast }) {
  const [data, setData] = useState(null);
  const [order, setOrder] = useState([]);
  const [draft, setDraft] = useState({}); // id → { apiKey?, model, analysisModel, baseUrl, removeKey? }
  const [checks, setChecks] = useState({}); // id → { busy, ok, text }
  const [models, setModels] = useState({}); // id → [..]
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.settings().then((s) => {
      setData(s);
      setOrder(s.order);
      setDraft(Object.fromEntries(s.providers.map((p) => [p.id, { model: p.model, analysisModel: p.analysisModel, baseUrl: p.baseUrl, apiKey: '' }])));
    }).catch((e) => setError(e.message));
  }, []);

  if (!data) return <div className="modal-backdrop"><div className="modal settings"><div className="modal-body">{error ? <div className="error-box">{error}</div> : <div className="typing big"><span /><span /><span /></div>}</div></div></div>;

  const byId = Object.fromEntries(data.providers.map((p) => [p.id, p]));
  const all = [...order, ...data.providers.map((p) => p.id).filter((id) => !order.includes(id))];
  const set = (id, k, v) => setDraft((d) => ({ ...d, [id]: { ...d[id], [k]: v } }));
  const toggle = (id) => setOrder((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o.filter((x) => x !== 'mock'), id, ...(o.includes('mock') ? ['mock'] : [])]));
  const move = (id, dir) => setOrder((o) => {
    const i = o.indexOf(id); const j = i + dir;
    if (i < 0 || j < 0 || j >= o.length) return o;
    const n = [...o]; [n[i], n[j]] = [n[j], n[i]]; return n;
  });
  const draftFor = (id) => { const d = draft[id] || {}; return { apiKey: d.apiKey || undefined, model: d.model || undefined, baseUrl: d.baseUrl || undefined }; };

  const check = async (id) => {
    setChecks((c) => ({ ...c, [id]: { busy: true } }));
    const r = await api.testProvider(id, draftFor(id)).catch((e) => ({ ok: false, error: e.message }));
    setChecks((c) => ({ ...c, [id]: r.ok ? { ok: true, text: `Работает: ${r.model}, ${r.ms} мс — «${r.reply}»` } : { ok: false, text: r.error } }));
  };
  const loadModels = async (id) => {
    setChecks((c) => ({ ...c, [id]: { busy: true } }));
    const r = await api.listModels(id, draftFor(id)).catch((e) => ({ ok: false, error: e.message }));
    if (r.ok) { setModels((m) => ({ ...m, [id]: r.models })); setChecks((c) => ({ ...c, [id]: { ok: true, text: `Моделей: ${r.models.length}. Выберите в поле «Модель».` } })); }
    else setChecks((c) => ({ ...c, [id]: { ok: false, text: r.error } }));
  };

  const save = async () => {
    setSaving(true); setError(null);
    const providers = {};
    for (const p of data.providers) {
      if (p.offline) continue;
      const d = draft[p.id] || {};
      providers[p.id] = { model: d.model || '', analysisModel: d.analysisModel || '', baseUrl: d.baseUrl || '' };
      if (d.removeKey) providers[p.id].apiKey = '';
      else if (d.apiKey?.trim()) providers[p.id].apiKey = d.apiKey.trim();
    }
    try {
      const s = await api.saveSettings({ order, providers });
      toast?.('Настройки AI сохранены');
      onSaved?.(s);
      onClose();
    } catch (e) { setError(e.message); setSaving(false); }
  };

  return (
    <div className="modal-backdrop" onClick={saving ? undefined : onClose}>
      <div className="modal settings" role="dialog" aria-modal="true" aria-label="Настройки AI" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть"><X size={22} /></button>
          <b>Настройки AI</b>
          <span className="grow" />
          <button className="btn primary" onClick={save} disabled={saving || !order.length}>{saving ? 'Сохраняю…' : 'Сохранить'}</button>
        </header>
        <div className="modal-body">
          <p className="small muted">Провайдеры опрашиваются по порядку: если первый не ответил — второй и т. д. Ключи хранятся на вашем сервере в <code>server/data/settings.json</code> (не попадает в git) и имеют приоритет над <code>.env</code>. В браузер ключ целиком не возвращается.</p>
          {!order.includes('mock') && <div className="warn-box small">Офлайн-шаблоны выключены: если все провайдеры не ответят, сообщение получит статус «не доставлено» (его можно повторить).</div>}
          <ul className="prov-list">
            {all.map((id) => {
              const p = byId[id];
              const d = draft[id] || {};
              const on = order.includes(id);
              const ch = checks[id];
              return (
                <li key={id} className={`prov ${on ? '' : 'off'}`}>
                  <div className="prov-head">
                    <label className="switch"><input type="checkbox" checked={on} onChange={() => toggle(id)} /><span /></label>
                    <b>{on ? `${order.indexOf(id) + 1}. ` : ''}{p.label}</b>
                    <span className={`pill ${p.configured ? 'ok' : 'bad'}`}>{p.offline ? 'всегда готов' : p.configured ? 'настроен' : p.keyOptional ? 'нужен адрес и модель' : 'нет ключа'}</span>
                    <span className="grow" />
                    {on && <><button className="icon-btn" onClick={() => move(id, -1)} title="Выше" aria-label="Выше"><ChevronUp size={18} /></button><button className="icon-btn" onClick={() => move(id, 1)} title="Ниже" aria-label="Ниже"><ChevronDown size={18} /></button></>}
                  </div>
                  <div className="small muted">{HELP[id]} {p.keyUrl && <a href={p.keyUrl} target="_blank" rel="noreferrer">Получить ключ <ExternalLink size={12} className="inline-ico" /></a>}</div>
                  {!p.offline && (
                    <div className="prov-fields">
                      {id === 'custom' && (
                        <label className="field"><span>Адрес API (base URL)</span><input value={d.baseUrl} onChange={(e) => set(id, 'baseUrl', e.target.value)} placeholder="http://localhost:11434/v1" /></label>
                      )}
                      <label className="field">
                        <span>API-ключ {p.keyOptional ? '(если нужен)' : ''}</span>
                        <input type="password" autoComplete="off" value={d.apiKey} onChange={(e) => { set(id, 'apiKey', e.target.value); set(id, 'removeKey', false); }}
                          placeholder={d.removeKey ? 'будет удалён' : p.keyMasked ? `сохранён: ${p.keyMasked}${p.keySource === 'env' ? ' (из .env)' : ''}` : 'вставьте ключ'} />
                        {p.keySource === 'ui' && !d.removeKey && <button type="button" className="link small" onClick={() => { set(id, 'removeKey', true); set(id, 'apiKey', ''); }}>удалить сохранённый ключ</button>}
                      </label>
                      <label className="field">
                        <span>Модель <span className="muted">(можно несколько через запятую — запасные)</span></span>
                        <input list={`models-${id}`} value={d.model} onChange={(e) => set(id, 'model', e.target.value)} placeholder={p.defaultModel || 'название модели'} />
                        <datalist id={`models-${id}`}>{(models[id] || []).map((m) => <option key={m} value={m} />)}</datalist>
                      </label>
                      <details>
                        <summary className="small">Модель для анализа реплик</summary>
                        <input list={`models-${id}`} value={d.analysisModel} onChange={(e) => set(id, 'analysisModel', e.target.value)} placeholder={p.defaultAnalysisModel || 'как основная'} />
                      </details>
                      <div className="row-btns">
                        <button className="btn" onClick={() => check(id)} disabled={ch?.busy}>{ch?.busy ? 'Проверяю…' : 'Проверить'}</button>
                        <button className="btn" onClick={() => loadModels(id)} disabled={ch?.busy}>Загрузить модели</button>
                        <span className="small muted">сейчас: {p.effectiveModel || '—'}</span>
                      </div>
                      {ch?.text && <div className={`small ${ch.ok ? 'pos' : 'neg'}`}>{ch.text}</div>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="small muted">«Проверить» использует введённые, но ещё не сохранённые значения. Не забудьте «Сохранить».</p>

          <div className="section-title">Диагностика</div>
          <label className="toggle">
            <label className="switch"><input type="checkbox" checked={system.simulateFailure} onChange={(e) => onToggleFailure(e.target.checked)} /><span /></label>
            Имитировать сбой AI-сервиса
          </label>
          <p className="small muted">Все запросы к AI падают, сообщения при этом сохраняются со статусом «не доставлено» и кнопкой «Повторить».</p>
          <button className="btn danger" onClick={onResetAll}>Сбросить всё приложение</button>
          <p className="small muted">Удалит ваших персонажей и всю переписку. Настройки AI сохранятся.</p>
          {error && <div className="error-box">{error}</div>}
        </div>
      </div>
    </div>
  );
}
