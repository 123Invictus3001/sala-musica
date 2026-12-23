// Letra sincronizada (LRCLIB, gratis y sin llave) y, si no está ahí, la de YouTube Music. Solo se envía título, artista y duración de la canción.
import { parse } from 'yaml';
import { cleanTitle, splitTitle, youtubeLyrics } from './providers.js';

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

// Tiempos palabra por palabra (karaoke): [inicio, texto, fin, [[inicio, palabra], …]]
export function parseWords(file) {
  let doc;
  try { doc = parse(String(file || '')); } catch { return []; }
  const sec = (ms) => Math.round(ms / 10) / 100;
  return (Array.isArray(doc?.lines) ? doc.lines : []).filter((l) => Number.isFinite(l?.start_ms)).map((l) => {
    const w = (Array.isArray(l.words) ? l.words : []).filter((x) => Number.isFinite(x?.start_ms)).map((x) => [sec(x.start_ms), String(x.text ?? '')]);
    const row = [sec(l.start_ms), String(l.text ?? '').trim(), Number.isFinite(l.end_ms) ? sec(l.end_ms) : 0];
    return w.length ? [...row, w] : row;
  }).sort((a, b) => a[0] - b[0]);
}

function pack(r) {
  const words = r.hasWordSync ? parseWords(r.lyricsfile) : [];
  if (words.some((l) => l[3])) return { synced: words, plain: '', src: 'LRCLIB', words: true };
  const synced = parseLrc(r.syncedLyrics);
  return { synced, plain: synced.length ? '' : r.plainLyrics || '', src: 'LRCLIB' };
}

async function lookup(title, artist, d) {
  const { t, a } = splitTitle(title, artist);
  const [exact, found] = await Promise.allSettled([
    d && a ? get('/get', { track_name: t, artist_name: a, duration: d }) : null,
    get('/search', { q: `${t} ${a}`.trim() }),
  ]);
  if (found.status === 'rejected' && !exact.value) throw found.reason;
  // Sin un título que coincida es otra canción: mejor no mostrar nada.
  const nt = norm(t), na = norm(a);
  const ok = (found.value || []).filter((r) => { const x = norm(cleanTitle(r.trackName)); return x && nt && (x === nt || x.includes(nt) || nt.includes(x)); });
  if (exact.value) ok.unshift(exact.value);
  const gap = (r) => (d ? Math.abs((r.duration || 0) - d) : 0);
  const same = (r) => { const x = norm(r.artistName); return !na || x.includes(na) || na.includes(x); };
  ok.sort((x, y) => same(y) - same(x) || gap(x) - gap(y));
  // Con una duración muy distinta la letra saldría desfasada
  const best = ok.find((r) => r.hasWordSync && r.lyricsfile && same(r) && gap(r) <= 3)
    || ok.find((r) => r.syncedLyrics && gap(r) <= 8) || ok.find((r) => r.plainLyrics);
  if (!best) return null;
  const out = pack(best);
  return gap(best) <= 8 || !out.synced.length ? out : { synced: [], plain: best.plainLyrics, src: 'LRCLIB' };
}

export async function ovh(title, artist) {
  const { t, a } = splitTitle(title, artist);
  if (!t || !a) return null;
  const res = await fetch(`https://api.lyrics.ovh/v1/${encodeURIComponent(a)}/${encodeURIComponent(t)}`, { headers: { 'user-agent': 'sala-musical/1.0' }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) return null;
  const plain = String((await res.json()).lyrics || '').replace(/^Paroles de la chanson.*\r?\n/i, '').replace(/\r/g, '').replace(/\n{2,}/g, '\n').trim();
  return plain ? { synced: [], plain, src: 'lyrics.ovh' } : null;
}

export async function lyrics(title, artist, d, ref = '') {
  if (process.env.MOCK_PROVIDERS === '1') return { synced: Array.from({ length: 60 }, (_, i) => [i * 3, `Línea de prueba número ${i + 1}`]), plain: '' };
  const key = `${norm(title)}|${norm(artist)}|${d}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.data;
  let failed = null;
  let data = await lookup(title, artist, d).catch((e) => { failed = e; return null; });
  // Segundo lugar: la letra que da YouTube Music (sin tiempos). Desde la nube suele negarla; por eso hay un tercero.
  if (!data) data = await youtubeLyrics({ t: title, a: artist, d }, ref).catch(() => null);
  if (!data) data = await ovh(title, artist).catch(() => null);
  if (!data && failed) throw failed;
  data ||= { synced: [], plain: '' };
  // Si no hubo tiempos se vuelve a intentar pronto: puede que alguien la agregue
  cache.set(key, { at: Date.now(), ttl: (data.synced.length && !failed ? 24 : 1) * 3600 * 1000, data });
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
  return data;
}
