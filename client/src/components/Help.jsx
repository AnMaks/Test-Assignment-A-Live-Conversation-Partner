import { useEffect } from 'react';
import { X, HelpCircle, Sparkles, MessageCircle, Send, ShieldCheck, RotateCcw, Menu, FastForward, ThumbsUp, Info } from 'lucide-react';

// Помощь и частые вопросы. Идея — кнопка «Help & feedback» у pi.ai и FAQ у сервисов-компаньонов:
// ответы на то, что обычно мешает начать, в одном месте.

export const FAQ_ITEMS = [
  { q: 'С чего начать?', a: 'Выберите персонажа в «Обзоре» и нажмите «Написать», или ответьте на вопрос «Какое у вас настроение?» — приложение подберёт собеседника и подготовит первую фразу. Над полем ввода всегда есть подсказки, о чём спросить.' },
  { q: 'Нужна ли регистрация?', a: 'Нет. Как гость вы общаетесь сразу, но переписка хранится не дольше 6 часов без активности и до закрытия браузера. Аккаунт сохраняет переписку, память и истории; всё, что вы успели обсудить гостем, перенесётся в него.' },
  { q: 'Что персонаж запоминает обо мне?', a: 'Только то, что вы сами рассказали: имя, работу, питомцев, увлечения. Всё запомненное видно в профиле персонажа, во вкладке «Память», и его можно стереть одной кнопкой.' },
  { q: 'Это настоящий человек?', a: 'Нет, это AI-персонаж. Его биография и истории из жизни — вымысел (они помечены в чате). Новости — настоящие, всегда со ссылкой на источник. AI может ошибаться, поэтому важное лучше перепроверять.' },
  { q: 'Как сделать ответы короче или серьёзнее?', a: 'Нажмите «Меню» в поле ввода и выберите команду, оцените ответ кнопками «нравится / не нравится» или просто напишите: «отвечай покороче». Меняется только стиль, характер персонажа остаётся прежним. Что и почему изменилось — во вкладке «Стиль общения».' },
  { q: 'Можно ли писать из Telegram?', a: 'Да, если у вас есть аккаунт и администратор подключил бота: «Аккаунт» → «Привязать Telegram». Переписка в Telegram и на сайте общая.' },
  { q: 'Как удалить свои данные?', a: 'В профиле персонажа можно очистить историю чата или отдельно память, настроение и истории. В «Аккаунте» — удалить все свои данные сразу. Гостевые данные исчезают сами, когда вы закрываете браузер.' },
];

/** Частые вопросы раскрывающимся списком. */
export function Faq({ items = FAQ_ITEMS }) {
  return (
    <div className="faq">
      {items.map((it) => (
        <details key={it.q}>
          <summary>{it.q}</summary>
          <p>{it.a}</p>
        </details>
      ))}
    </div>
  );
}

const TIPS = [
  [Sparkles, 'Подсказки над полем ввода', 'подскажут, о чём спросить, если не знаете, с чего начать.'],
  [Menu, '«Меню» в поле ввода', 'команды стиля: короче, подробнее, больше юмора, меньше вопросов.'],
  [ThumbsUp, 'Оценки ответов', 'наведите на ответ (на телефоне — нажмите) и отметьте, что понравилось.'],
  [Info, '«Почему так?»', 'показывает, что повлияло на ответ: настроение, память, новость.'],
  [FastForward, '«Прошёл день»', 'в жизни персонажа произойдёт следующее событие — он сам о нём расскажет.'],
];

export default function HelpModal({ onClose, onRestartTour, guest, onRegister }) {
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal help" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Помощь">
        <div className="modal-head">
          <HelpCircle size={22} className="accent" />
          <b>Помощь</b>
          <span className="grow" />
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть"><X size={22} /></button>
        </div>
        <div className="modal-body">
          <section>
            <h4>Как общаться</h4>
            <ul className="tips">
              {TIPS.map(([Ico, t, d]) => <li key={t}><span className="tip-ico"><Ico size={18} /></span><span><b>{t}</b> — {d}</span></li>)}
            </ul>
          </section>
          <section>
            <h4>Частые вопросы</h4>
            <Faq />
          </section>
          <div className="row-btns">
            <button className="btn" onClick={onRestartTour}><RotateCcw size={16} /> Пройти знакомство заново</button>
            {guest && <button className="btn grad" onClick={onRegister}><ShieldCheck size={16} /> Сохранить переписку — создать аккаунт</button>}
          </div>
          <p className="small muted"><MessageCircle size={13} className="inline-ico" /> Не нашли ответ? Спросите самого персонажа — он честно скажет, если чего-то не знает. <Send size={13} className="inline-ico" /> В Telegram работают те же команды: /help, /chars, /day.</p>
        </div>
      </div>
    </div>
  );
}
