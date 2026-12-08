// Настройки AI, заданные через интерфейс. Хранятся на сервере в data/settings.json
// (файл в .gitignore) и имеют приоритет над .env. Ключи никогда не отдаются клиенту целиком.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILE = () => process.env.SETTINGS_FILE || path.resolve(__dirname, '../../data/settings.json');

let cache = null;

export function loadSettings() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(FILE(), 'utf8')); } catch { cache = {}; }
  cache.providers ||= {};
  return cache;
}

export function saveSettings(next) {
  cache = next;
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  const tmp = FILE() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, FILE());
}

/** Сбросить кэш (для тестов). */
export function _resetSettingsCache() { cache = null; }

export const mask = (key) => (key ? (key.length > 10 ? `${key.slice(0, 4)}…${key.slice(-4)}` : '••••') : null);
