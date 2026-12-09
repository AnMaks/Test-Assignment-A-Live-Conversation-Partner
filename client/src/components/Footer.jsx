import { Compass, MessageCircle, Plus, HelpCircle, Sparkles, ShieldCheck, Send, UserRound, LogIn, ArrowUp } from 'lucide-react';

// Футер главной страницы: разделы, помощь, о проекте и честные пометки (AI, вымысел, источники).
// Все ссылки внутри приложения — кнопки: сайт одностраничный.

const scrollTo = (sel) => document.querySelector(sel)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

export default function Footer({ onChats, onCreate, onHelp, onAccount, onTelegram, guest, onRegister, characters = 0 }) {
  const year = new Date().getFullYear();
  const col = (title, items) => (
    <nav className="footer-col" aria-label={title}>
      <b>{title}</b>
      {items.filter(Boolean).map(([Ico, label, act]) => (
        <button key={label} onClick={act}><Ico size={16} /> {label}</button>
      ))}
    </nav>
  );
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="footer-brand">
          <div className="footer-logo"><span className="rail-logo">ЖС</span><b>Живой собеседник</b></div>
          <p className="small">Собеседники с характером, настроением и памятью. Между разговорами у них идёт своя жизнь, а новости города — настоящие, со ссылками.</p>
          {guest
            ? <button className="btn grad" onClick={onRegister}><UserRound size={16} /> Создать аккаунт</button>
            : <span className="small footer-count">Персонажей у вас: {characters}</span>}
        </div>
        {col('Разделы', [
          [Compass, 'Обзор', () => scrollTo('.discover-head')],
          [MessageCircle, 'Чаты', onChats],
          [Plus, 'Создать персонажа', onCreate],
        ])}
        {col('Помощь', [
          [Sparkles, 'Как это устроено', () => scrollTo('.how')],
          [HelpCircle, 'Частые вопросы', () => scrollTo('.faq-section')],
          [ShieldCheck, 'Ваши данные', () => scrollTo('.trust')],
          [HelpCircle, 'Вся помощь', onHelp],
        ])}
        {col('Аккаунт', [
          guest ? [LogIn, 'Войти или создать аккаунт', onAccount] : [UserRound, 'Мой аккаунт', onAccount],
          [Send, guest ? 'Писать из Telegram' : 'Привязать Telegram', onTelegram],
        ])}
      </div>
      <div className="footer-bottom">
        <span className="small">© {year} Живой собеседник · прототип. Персонажи — AI и могут ошибаться; истории из их жизни — вымысел, новости — из открытых источников со ссылкой.</span>
        <span className="small footer-credits">Иконки — Lucide (ISC) · лица — StyleGAN, несуществующие люди · кот — Wikimedia Commons (CC0)</span>
        <button className="footer-top" onClick={() => scrollTo('.discover-head')} aria-label="Наверх" title="Наверх"><ArrowUp size={18} /></button>
      </div>
    </footer>
  );
}
