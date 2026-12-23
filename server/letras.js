// Letra sincronizada (LRCLIB, gratis y sin llave). Solo se envía título, artista y duración de la canción.
import { cleanTitle, splitTitle } from './providers.js';

const API = 'https://lrclib.net/api';
const cache = new Map(); // clave -> { at, data }
const MAX_CACHE = 500;

const get = async (path, params) => {
  const res = await fetch(`${API}${path}?${new URLSearchParams(params)}`, {
    headers: { 'user-agent': 'sala-musical/1.0' }, signal: AbortSignal.timeout(12000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

export function parseLrc(text) {
  const out = [];
  for (const row of String(text || '').split(/\r?\n/)) {
    const marks = [...row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!marks.length) continue;
    const line = row.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of marks) out.push([Math.round((m[1] * 60 + Number(m[2])) * 100) / 100, line]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

async function lookup(title, artist, d) {
  const { t, a } = splitTitle(title, artist);
  const pack = (r) => r && (r.syncedLyrics || r.plainLyrics)
    ? { synced: parseLrc(r.syncedLyrics), plain: r.syncedLyrics ? '' : r.plainLyrics } : null;
  if (d && a) {
    const exact = pack(await get('/get', { track_name: t, artist_name: a, duration: d }));
    if (exact?.synced.length) return exact;
  }
  const rows = await get('/search', { q: `${t} ${a}`.trim() }) || [];
  // Sin un título que coincida es otra canción: mejor no mostrar nada.
  const nt = norm(t);
  const ok = rows.filter((r) => { const x = norm(cleanTitle(r.trackName)); return x && nt && (x === nt || x.includes(nt) || nt.includes(x)); });
  const gap = (r) => (d ? Math.abs((r.duration || 0) - d) : 0);
  ok.sort((x, y) => gap(x) - gap(y));
  // Con una duración muy distinta la letra saldría desfasada
  const timed = ok.find((r) => r.syncedLyrics && gap(r) <= 8);
  if (timed) return pack(timed);
  const any = ok.find((r) => r.plainLyrics);
  return any ? { synced: [], plain: any.plainLyrics } : null;
}

export async function lyrics(title, artist, d) {
  if (process.env.MOCK_PROVIDERS === '1') return { synced: Array.from({ length: 60 }, (_, i) => [i * 3, `Línea de prueba número ${i + 1}`]), plain: '' };
  const key = `${norm(title)}|${norm(artist)}|${d}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 24 * 3600 * 1000) return hit.data;
  const data = (await lookup(title, artist, d)) || { synced: [], plain: '' };
  cache.set(key, { at: Date.now(), data });
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
  return data;
}
