// Фото персонажей лежат в JPEG 512 px, рядом — WebP 160/320/512 (server/data/avatars/*-<ширина>.webp).
// Браузер по srcset и sizes сам берёт подходящий размер: карточке в 230 px не нужен файл на 512 px.
const RE = /^(\/api\/avatars\/(?:gallery\/)?[\w-]+)\.jpg$/;

/** Атрибуты <img> для фото: src (JPEG — запасной вариант) + srcSet WebP, если он есть. */
export function photoProps(url, sizes) {
  const m = typeof url === 'string' ? url.match(RE) : null;
  if (!m) return { src: url };
  return { src: url, srcSet: [160, 320, 512].map((w) => `${m[1]}-${w}.webp ${w}w`).join(', '), sizes };
}
