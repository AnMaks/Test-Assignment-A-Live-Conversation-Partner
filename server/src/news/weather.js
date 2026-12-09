// Погода в городе персонажа — Open-Meteo (бесплатно, без ключа): https://open-meteo.com
// Живой человек замечает дождь или первый снег, и персонаж тоже может это упомянуть.
// Кэш на 1 час. Без сети или при NEWS_LIVE=0 / WEATHER_LIVE=0 погоды просто нет — это не ошибка.
const TTL = 60 * 60 * 1000;
const cache = new Map(); // город → { at, data }
const coords = new Map(); // город → { latitude, longitude } | null

const live = () => process.env.WEATHER_LIVE !== '0' && process.env.NEWS_LIVE !== '0';

// Коды погоды WMO → по-русски
const CODES = [
  [[0], 'ясно'], [[1], 'почти ясно'], [[2], 'переменная облачность'], [[3], 'пасмурно'],
  [[45, 48], 'туман'], [[51, 53, 55, 56, 57], 'морось'], [[61, 63, 80, 81], 'дождь'], [[65, 82], 'сильный дождь'],
  [[66, 67], 'ледяной дождь'], [[71, 73, 77, 85], 'снег'], [[75, 86], 'сильный снег'], [[95, 96, 99], 'гроза'],
];
const describe = (code) => CODES.find(([list]) => list.includes(code))?.[1] || 'без осадков';

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { 'User-Agent': 'live-companion-prototype' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

async function locate(city) {
  if (coords.has(city)) return coords.get(city);
  const d = await getJson(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=ru&name=${encodeURIComponent(city)}`);
  const hit = d.results?.[0] ? { latitude: d.results[0].latitude, longitude: d.results[0].longitude } : null;
  coords.set(city, hit);
  return hit;
}

/** @returns {Promise<{ temp: number, text: string, line: string } | null>} */
export async function getWeather(city) {
  if (!city || !live()) return null;
  const c = cache.get(city);
  if (c && Date.now() - c.at < TTL) return c.data;
  try {
    const loc = await locate(city);
    if (!loc) return null;
    const d = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,weather_code,wind_speed_10m&wind_speed_unit=ms&timezone=auto`);
    const cur = d.current;
    const temp = Math.round(cur.temperature_2m);
    const text = describe(cur.weather_code);
    const wind = cur.wind_speed_10m >= 8 ? ', сильный ветер' : '';
    const data = { temp, text, line: `${temp > 0 ? '+' : ''}${temp}°C, ${text}${wind}` };
    cache.set(city, { at: Date.now(), data });
    return data;
  } catch (e) {
    console.warn('[weather]', city, e.message);
    cache.set(city, { at: Date.now() - TTL + 10 * 60 * 1000, data: c?.data || null }); // повторим через 10 минут
    return c?.data || null;
  }
}
