// Загрузка фото персонажей: только настоящие картинки, с лимитом по частоте и общему объёму,
// а файлы, на которые никто не ссылается, удаляются.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MB = 1024 * 1024;
const num = (name, def) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : def;
};
export const UPLOAD_LIMITS = {
  fileBytes: () => 2 * MB,
  perHour: () => num('RATE_UPLOADS_PER_HOUR', 20), // загрузок одного аккаунта за час
  totalBytes: () => num('UPLOADS_MAX_MB', 500) * MB, // все загрузки вместе
};

/** Тип картинки по первым байтам файла (а не по тому, что прислал клиент). */
export function sniffImage(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

const dirSize = (dir) => {
  try { return fs.readdirSync(dir).reduce((n, f) => n + (fs.statSync(path.join(dir, f)).size || 0), 0); } catch { return 0; }
};

/**
 * Сохранить картинку из data URL. Бросает ошибку со статусом, если это не картинка,
 * файл слишком большой или место под загрузки кончилось.
 */
export function saveUpload(dir, dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw Object.assign(new Error('Нужна картинка JPEG, PNG или WebP'), { status: 400 });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > UPLOAD_LIMITS.fileBytes()) throw Object.assign(new Error('Файл больше 2 МБ'), { status: 400 });
  const ext = sniffImage(buf);
  if (!ext) throw Object.assign(new Error('Файл не похож на картинку JPEG, PNG или WebP'), { status: 400 });
  if (dirSize(dir) + buf.length > UPLOAD_LIMITS.totalBytes()) {
    throw Object.assign(new Error('Место для фото на сервере закончилось. Попробуйте позже'), { status: 507 });
  }
  fs.mkdirSync(dir, { recursive: true });
  const name = crypto.randomBytes(8).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(dir, name), buf);
  return '/api/uploads/' + name;
}

/** Все файлы, которые где-то упомянуты как /api/uploads/<имя>. */
function referenced(files) {
  const names = new Set();
  const scan = (f) => {
    try {
      const st = fs.statSync(f);
      if (st.isDirectory()) return fs.readdirSync(f).forEach((x) => scan(path.join(f, x)));
      if (!/\.json|\.bak$/.test(path.basename(f))) return; // и отложенные копии: state.<время>.bak, state.json.imported
      for (const m of fs.readFileSync(f, 'utf8').matchAll(/\/api\/uploads\/([a-f0-9]{16}\.(?:png|jpg|webp))/g)) names.add(m[1]);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e; // файл есть, но не читается — решать, что его фото не нужны, нельзя
    }
  };
  files.forEach(scan);
  return names;
}

/**
 * Удалить загрузки, на которые не ссылается ни одно хранилище (переписки, настройки).
 * Свежие файлы (моложе minAgeMs) не трогаем: их могли загрузить, но ещё не сохранить в персонажа.
 * @param {string} dir папка загрузок
 * @param {string[]} sources файлы и папки с JSON, где ищутся ссылки
 */
export function cleanupUploads(dir, sources, { minAgeMs = 24 * 3600_000 } = {}) {
  let removed = 0;
  let files;
  try { files = fs.readdirSync(dir); } catch { return 0; }
  let keep;
  try { keep = referenced(sources); } catch (e) {
    console.warn('[uploads] очистка отложена, не удалось прочитать данные:', e.message);
    return 0;
  }
  for (const f of files) {
    if (keep.has(f)) continue;
    const p = path.join(dir, f);
    try {
      if (Date.now() - fs.statSync(p).mtimeMs < minAgeMs) continue;
      fs.unlinkSync(p);
      removed++;
    } catch { /* уже удалён */ }
  }
  return removed;
}
