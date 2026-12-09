// Загрузка .env из корня проекта. Импортируется первым в index.js, до остальных модулей.
// Не флагом --env-file: вместе с --watch Node следит тогда за всей папкой проекта
// (на Windows — рекурсивно) и перезапускает сервер от кэша Vite или файла базы.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.env');
// В тестах (node --test) окружение задают сами тесты — настоящие ключи из .env туда не попадают
if (!process.env.NODE_TEST_CONTEXT && fs.existsSync(file)) {
  for (const [k, v] of Object.entries(parseEnv(fs.readFileSync(file, 'utf8')))) {
    if (process.env[k] === undefined) process.env[k] = v; // переменные окружения важнее .env
  }
}

function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)?\s*$/);
    if (!m) continue;
    let v = (m[2] || '').trim();
    if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}
