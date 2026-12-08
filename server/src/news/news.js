// Реальные новости Санкт-Петербурга из публичных RSS (ключи не нужны).
// Кэш 30 минут. Если все источники недоступны — отдаём последний успешный кэш,
// а если его нет — сохранённые примеры (data/news-sample.json) с пометкой offline.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Parser from 'rss-parser';
import { DATA_DIR } from '../store/store.js';

export const FEEDS = [
  { id: 'fontanka', name: 'Фонтанка.ру', url: 'https://www.fontanka.ru/rss-feeds/rss.xml' },
  {
    id: 'gnews',
    name: 'Google Новости',
    url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('Санкт-Петербург') + '&hl=ru&gl=RU&ceid=RU:ru',
  },
];

const TTL_MS = 30 * 60 * 1000;
const SAMPLE_FILE = path.join(DATA_DIR, 'news-sample.json');
const parser = new Parser({ timeout: 10000, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ZhivoySobesednik/1.0)' } });

let cache = { items: [], fetchedAt: 0, errors: [], offline: false };

const strip = (s = '') => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
export const newsId = (link) => crypto.createHash('sha1').update(link).digest('hex').slice(0, 8);

export function normalizeItem(item, feed) {
  let title = strip(item.title);
  let source = feed.name;
  // В Google News заголовок вида «Заголовок - Издание»
  if (feed.id === 'gnews') {
    const m = title.match(/^(.*)\s+-\s+([^-]+)$/);
    if (m) { title = m[1]; source = m[2].trim(); }
  }
  const summary = feed.id === 'gnews' ? '' : strip(item.contentSnippet || item.content || item.summary || '').slice(0, 400);
  return {
    id: newsId(item.link || title),
    title,
    summary,
    link: item.link,
    source,
    via: feed.name,
    publishedAt: item.isoDate || item.pubDate || null,
    category: item.categories?.[0] ? strip(String(item.categories[0]._ || item.categories[0])) : null,
    verifiable: true,
  };
}

async function fetchFeed(feed) {
  const f = await parser.parseURL(feed.url);
  return (f.items || []).slice(0, 15).map((i) => normalizeItem(i, feed));
}

function loadSample() {
  try { return JSON.parse(fs.readFileSync(SAMPLE_FILE, 'utf8')).items || []; } catch { return []; }
}

export async function getNews({ force = false } = {}) {
  if (!force && cache.items.length && Date.now() - cache.fetchedAt < TTL_MS) return cache;
  if (process.env.NEWS_LIVE === '0') {
    cache = { items: loadSample(), fetchedAt: Date.now(), errors: [{ feed: 'all', error: 'NEWS_LIVE=0' }], offline: true };
    return cache;
  }
  const results = await Promise.allSettled(FEEDS.map(fetchFeed));
  const errors = [];
  const items = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') items.push(...r.value);
    else errors.push({ feed: FEEDS[i].name, error: r.reason?.message || String(r.reason) });
  });
  if (items.length) {
    // Дедуп по ссылке, свежие сверху
    const seen = new Set();
    const uniq = items.filter((n) => (seen.has(n.id) ? false : seen.add(n.id)));
    uniq.sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0));
    cache = { items: uniq.slice(0, 30), fetchedAt: Date.now(), errors, offline: false };
  } else if (cache.items.length && !cache.offline) {
    cache = { ...cache, errors, stale: true };
  } else {
    cache = { items: loadSample(), fetchedAt: Date.now(), errors, offline: true };
  }
  return cache;
}

export function findNews(id) {
  return cache.items.find((n) => n.id === id) || loadSample().find((n) => n.id === id) || null;
}
