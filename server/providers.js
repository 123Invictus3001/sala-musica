// Proveedores de música: detectar links, expandir playlists y buscar.
// YouTube / YouTube Music -> youtubei.js (sin llave)
// SoundCloud              -> API pública v2 (el client_id se obtiene solo, o se pone en SOUNDCLOUD_CLIENT_ID)
// Spotify                 -> API oficial (requiere SPOTIFY_CLIENT_ID y SPOTIFY_CLIENT_SECRET); se reproduce vía su equivalente en YouTube

import { Innertube } from 'youtubei.js';

const MOCK = process.env.MOCK_PROVIDERS === '1';
export const MAX_PLAYLIST = Number(process.env.MAX_PLAYLIST || 5000);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const withTimeout = (p, ms, msg = 'Tardó demasiado en responder') =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

const str = (x) => (x == null ? '' : String(x.toString?.() ?? x));
const ytThumb = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const VID = /^[\w-]{11}$/;

export function spotifyConfigured() {
  return !!(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET);
}

// ---------------------------------------------------------------------------
// 1) Detectar qué es lo que pegaron
// ---------------------------------------------------------------------------
export function parseInput(raw) {
  const text = String(raw || '').trim();
  if (!text || text.length > 600) return null;

  const uri = text.match(/^spotify:(track|album|playlist):([A-Za-z0-9]{10,30})$/);
  if (uri) return { provider: 'spotify', kind: uri[1] === 'track' ? 'track' : 'playlist', type: uri[1], id: uri[2], url: text };

  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : 'https://' + text); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');

  // YouTube y YouTube Music
  if (host === 'youtu.be' || host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
    const music = host === 'music.youtube.com';
    let videoId = null;
    if (host === 'youtu.be') videoId = u.pathname.slice(1).split('/')[0];
    else {
      videoId = u.searchParams.get('v');
      const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/);
      if (!videoId && m) videoId = m[1];
    }
    const list = u.searchParams.get('list');
    // Listas reales (no mixes/radios automáticos "RD...", ni "Me gusta"/"Ver más tarde" que piden cuenta)
    const realList = list && /^(PL|OLAK5uy|UU|FL|VL|PU|RDCLAK)/.test(list) ? list.replace(/^VL/, '') : null;
    if (realList) return { provider: 'youtube', kind: 'playlist', id: realList, music, url: text };
    if (videoId && VID.test(videoId)) return { provider: 'youtube', kind: 'track', id: videoId, music, url: text };
    return null;
  }

  // SoundCloud (el tipo se descubre al resolver)
  if (host === 'soundcloud.com' || host === 'on.soundcloud.com') {
    return { provider: 'soundcloud', kind: 'auto', url: u.href };
  }

  // Spotify
  if (host === 'open.spotify.com' || host === 'spotify.link') {
    const m = u.pathname.match(/\/(track|album|playlist)\/([A-Za-z0-9]{10,30})/);
    if (m) return { provider: 'spotify', kind: m[1] === 'track' ? 'track' : 'playlist', type: m[1], id: m[2], url: u.href };
    if (/\/artist\//.test(u.pathname)) return { provider: 'spotify', kind: 'unsupported', reason: 'Los links de artista no se pueden agregar; usa una canción, álbum o playlist.' };
    return null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 2) YouTube / YouTube Music
// ---------------------------------------------------------------------------
let ytPromise = null;
function yt() {
  if (!ytPromise) {
    ytPromise = Innertube.create({ lang: 'en', location: 'MX', retrieve_player: false }).catch((e) => {
      ytPromise = null;
      throw e;
    });
  }
  return ytPromise;
}

function itemFromVideoNode(n) {
  const id = n.video_id || n.id;
  if (!id || !VID.test(id)) return null;
  if (n.is_live) return null;
  return {
    p: 'youtube', s: 'YouTube', r: id,
    t: str(n.title), a: n.author?.name || '', d: n.duration?.seconds || 0, th: ytThumb(id),
  };
}

function itemFromPlaylistNode(n) {
  if (n.type === 'PlaylistVideo') {
    if (n.is_playable === false) return null;
    const id = n.id;
    if (!id || !VID.test(id)) return null;
    return { p: 'youtube', s: 'YouTube', r: id, t: str(n.title), a: n.author?.name || '', d: n.duration?.seconds || 0, th: ytThumb(id) };
  }
  if (n.type === 'LockupView' && n.content_type === 'VIDEO' && VID.test(n.content_id || '')) {
    return { p: 'youtube', s: 'YouTube', r: n.content_id, t: str(n.metadata?.title), a: '', d: n.duration?.seconds || 0, th: ytThumb(n.content_id) };
  }
  return null;
}

function itemFromMusicNode(n) {
  const id = n.id;
  if (!id || !VID.test(id)) return null;
  if (n.item_type && n.item_type !== 'song' && n.item_type !== 'video') return null;
  const artists = (n.artists?.length ? n.artists : n.authors || []).map((a) => a.name).filter(Boolean).join(', ');
  return { p: 'youtube', s: 'YouTube Music', r: id, t: n.title || '', a: artists, d: n.duration?.seconds || 0, th: ytThumb(id) };
}

async function youtubeSearch(q) {
  const client = await yt();
  let items = [];
  try {
    const res = await withTimeout(client.search(q, { type: 'video' }), 15000);
    // Desde servidores en la nube YouTube a veces responde con otro formato (LockupView) en vez de Video.
    items = [...(res.results || [])]
      .map((n) => (n.type === 'Video' ? itemFromVideoNode(n) : n.type === 'LockupView' ? itemFromPlaylistNode(n) : null))
      .filter(Boolean);
  } catch (e) { console.warn('Búsqueda de YouTube falló:', e.message); }
  // Respaldo: si YouTube no dio nada, se usa el buscador de YouTube Music (mismos videos, otra puerta).
  if (!items.length) {
    const music = await withTimeout(client.music.search(q, { type: 'video' }), 15000);
    for (const section of music.contents || []) {
      if (section.type !== 'MusicShelf') continue;
      for (const n of section.contents || []) {
        const it = itemFromMusicNode(n);
        if (it) items.push({ ...it, s: 'YouTube' });
      }
    }
    if (!items.length) items = (await ytmusicSearch(q)).map((it) => ({ ...it, s: 'YouTube' }));
  }
  return items.slice(0, 20);
}

async function ytmusicSearch(q) {
  const client = await yt();
  const res = await withTimeout(client.music.search(q, { type: 'song' }), 15000);
  let list = [];
  for (const section of res.contents || []) {
    if (section.type === 'MusicShelf') { list = [...section.contents]; break; }
  }
  if (!list.length && res.songs) list = [...res.songs.contents];
  return list.map(itemFromMusicNode).filter(Boolean).slice(0, 20);
}

async function youtubePlaylist(id, music, onBatch) {
  const client = await yt();
  const openers = [
    async () => ({ page: await client.getPlaylist(id), kind: 'yt' }),
    async () => ({ page: await client.music.getPlaylist(id), kind: 'music' }),
  ];
  if (music) openers.reverse();

  let first = null, lastErr = null;
  for (const open of openers) {
    try {
      const r = await withTimeout(open(), 20000);
      if ([...r.page.items].length) { first = r; break; }
    } catch (e) { lastErr = e; }
  }
  if (!first) throw new Error('No pude abrir esa playlist de YouTube (¿es privada?)' + (lastErr ? ` — ${lastErr.message}` : ''));

  let { page } = first;
  const mapNode = first.kind === 'music' ? itemFromMusicNode : itemFromPlaylistNode;
  const title = str(page.info?.title) || (page.header?.title ? str(page.header.title) : '') || 'Playlist de YouTube';
  let total = 0;
  const seen = new Set();
  for (let guard = 0; guard < 400; guard++) {
    const items = [...page.items].map(mapNode).filter((x) => x && !seen.has(x.r));
    items.forEach((x) => seen.add(x.r));
    if (items.length) {
      const room = MAX_PLAYLIST - total;
      const slice = items.slice(0, room);
      total += slice.length;
      await onBatch(slice);
    }
    if (total >= MAX_PLAYLIST || !page.has_continuation) break;
    page = await withTimeout(page.getContinuation(), 20000);
  }
  return { title, count: total };
}

// Buscar el equivalente en YouTube de una canción (para Spotify)
export async function findOnYouTube(artist, title, durationSec = 0) {
  if (MOCK) return { id: 'dQw4w9WgXcQ', title };
  const q = `${artist} ${title}`.trim();
  const client = await yt();
  const pick = (items) => {
    if (!items.length) return null;
    if (durationSec) {
      const near = items.find((i) => i.d && Math.abs(i.d - durationSec) <= 12);
      if (near) return near;
    }
    return items[0];
  };
  try {
    const res = await withTimeout(client.music.search(q, { type: 'song' }), 15000);
    let list = [];
    for (const s of res.contents || []) if (s.type === 'MusicShelf') { list = [...s.contents]; break; }
    const hit = pick(list.map(itemFromMusicNode).filter(Boolean));
    if (hit) return { id: hit.r, title: hit.t };
  } catch { /* probamos con búsqueda normal */ }
  const vids = await youtubeSearch(q);
  const hit = pick(vids);
  return hit ? { id: hit.r, title: hit.t } : null;
}

// ---------------------------------------------------------------------------
// 2b) La misma canción en otra plataforma, y canciones parecidas
// ---------------------------------------------------------------------------
// Quita lo que no es parte del nombre: «(Official Video)», «[4K]», «ft. X»…
export function cleanTitle(t) {
  const out = String(t || '')
    .replace(/[([][^)\]]*\b(official|oficial|video|videoclip|audio|lyrics?|letra|visuali[sz]er|hd|4k|hq|mv|remaster(ed|izado)?|explicit)\b[^)\]]*[)\]]/gi, ' ')
    .replace(/[([]\s*(feat|ft|featuring|con|with)\b\.?[^)\]]*[)\]]/gi, ' ')
    .replace(/\s(feat|ft|featuring)\.?\s.*$/i, ' ')
    .replace(/\s\|.*$/, ' ')
    .replace(/\s+/g, ' ').trim();
  return out || String(t || '').trim();
}

// Los videos suelen llamarse «Artista - Canción»: se separa para buscar mejor.
export function splitTitle(title, artist) {
  const t = cleanTitle(title);
  const m = t.match(/^(.{1,80}?)\s+[-–—]\s+(.+)$/);
  const a = String(artist || '').replace(/ - Topic$|VEVO$/i, '').split(/,| & | x /i)[0].trim();
  return m ? { a: m[1].split(/,| & | x | ft\.? /i)[0].trim(), t: cleanTitle(m[2]) } : { a, t };
}

const words = (s) => new Set(String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{N}]+/gu) || []);
const VARIANT = ['remix', 'live', 'vivo', 'cover', 'karaoke', 'instrumental', 'slowed', 'sped', 'reverb', 'nightcore', '8d', 'acoustic', 'acustico', 'mashup'];

// Elige la versión más parecida; null si ninguna es de verdad la misma canción.
export function bestMatch(item, list, exclude = '') {
  const want = splitTitle(item.t, item.a);
  const wt = words(want.t), wa = words(want.a), all = words(`${item.t} ${item.a}`);
  let best = null, top = 0;
  for (const c of list) {
    if (!c || c.r === exclude) continue;
    const have = words(`${c.t} ${c.a}`);
    const share = (set) => (set.size ? [...set].filter((w) => have.has(w)).length / set.size : 0);
    const title = share(wt);
    if (title < 0.6) continue;
    const by = words(c.a);
    let score = title * 2 + share(wa);
    if ([...wa].some((w) => w.length > 2 && by.has(w))) score += 1.2; // la sube el propio artista
    if (item.d && c.d) {
      const gap = Math.abs(item.d - c.d);
      if (c.d < item.d * 0.6) continue; // adelanto de 30 s u otra cosa
      score += gap <= 3 ? 1 : gap <= 12 ? 0.6 : gap <= 40 ? 0 : -1;
    }
    for (const v of VARIANT) if (have.has(v) !== all.has(v)) score -= 1;
    if (score > top) { top = score; best = c; }
  }
  return top >= 1.6 ? best : null;
}

// source: ytmusic | youtube | soundcloud
export async function findOn(source, item, exclude = '') {
  const { a, t } = splitTitle(item.t, item.a);
  if (MOCK) return { ...mockItems(source, item.t, 1)[0], r: source === 'soundcloud' ? 'https://soundcloud.com/mock-artist/igual' : `mock${source.slice(0, 7).padEnd(7, '0')}`, d: item.d || 0 };
  return bestMatch(item, await search(source, `${a} ${t}`.trim()), exclude);
}

// Canciones parecidas (la «radio» de YouTube Music) para que la música no se acabe con la cola.
export async function related(item) {
  if (MOCK) return mockItems('ytmusic', 'Parecida', 5).map((x, i) => ({ ...x, r: `radio${String(i).padStart(6, '0')}` }));
  const src = item.alt || item;
  let id = src.p === 'youtube' ? src.r : null;
  if (!id) id = (await findOnYouTube(item.a, item.t, item.d).catch(() => null))?.id;
  if (!id) return [];
  const list = await upNext(id).catch((e) => { console.warn('Radio de YouTube Music falló:', e.message); return []; });
  if (list.length > 2) return list;
  // Desde la nube YouTube a veces no da la radio: se sigue con otras canciones del mismo artista.
  const { a, t } = splitTitle(item.t, item.a);
  const own = words(t);
  const more = (await ytmusicSearch(a || t)).filter((x) => x.r !== id && x.d < 900 && ![...own].every((w) => words(x.t).has(w)));
  for (let i = more.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [more[i], more[j]] = [more[j], more[i]]; }
  return [...list, ...more];
}

// Letra que muestra YouTube Music (texto sin tiempos)
export async function youtubeLyrics(item, ref = '') {
  const id = VID.test(ref) ? ref : (await findOn('ytmusic', item))?.r;
  if (!id) return null;
  const client = await yt();
  const shelf = await withTimeout(client.music.getLyrics(id), 12000);
  const plain = str(shelf?.description).trim();
  return plain ? { synced: [], plain, src: str(shelf.footer).replace(/^Source:\s*/i, '') || 'YouTube Music' } : null;
}

async function upNext(id) {
  const client = await yt();
  const panel = await withTimeout(client.music.getUpNext(id), 15000);
  return [...(panel.contents || [])].map((n) => {
    const v = n.type === 'PlaylistPanelVideoWrapper' ? n.primary : n;
    if (v?.type !== 'PlaylistPanelVideo' || !VID.test(v.video_id || '') || v.video_id === id) return null;
    return { p: 'youtube', s: 'YouTube Music', r: v.video_id, t: str(v.title), a: (v.artists || []).map((x) => x.name).join(', ') || v.author || '', d: v.duration?.seconds || 0, th: ytThumb(v.video_id) };
  }).filter((x) => x && x.d < 900);
}

// ---------------------------------------------------------------------------
// 3) SoundCloud
// ---------------------------------------------------------------------------
let scId = { value: process.env.SOUNDCLOUD_CLIENT_ID || null, at: 0 };

async function getText(url, opts = {}) {
  const res = await withTimeout(fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'es-MX,es;q=0.9' }, ...opts }), 15000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

async function soundcloudClientId(force = false) {
  if (process.env.SOUNDCLOUD_CLIENT_ID) return process.env.SOUNDCLOUD_CLIENT_ID;
  if (!force && scId.value && Date.now() - scId.at < 6 * 3600 * 1000) return scId.value;
  const html = await (await getText('https://soundcloud.com/')).text();
  const scripts = [...html.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map((m) => m[1]);
  for (const src of scripts.reverse()) {
    try {
      const js = await (await getText(src)).text();
      const m = js.match(/client_id\s*[:=]\s*"([a-zA-Z0-9]{32})"/);
      if (m) { scId = { value: m[1], at: Date.now() }; return m[1]; }
    } catch { /* siguiente script */ }
  }
  throw new Error('No pude conseguir acceso a SoundCloud (puedes poner SOUNDCLOUD_CLIENT_ID)');
}

async function scApi(path, params = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const id = await soundcloudClientId(attempt > 0);
    const qs = new URLSearchParams({ ...params, client_id: id });
    try {
      const res = await getText(`https://api-v2.soundcloud.com${path}?${qs}`);
      return await res.json();
    } catch (e) {
      if (attempt === 1 || !/HTTP (401|403)/.test(e.message)) throw e;
    }
  }
}

function itemFromScTrack(t) {
  if (!t || !t.permalink_url || !t.title) return null;
  const art = (t.artwork_url || t.user?.avatar_url || '').replace('-large', '-t300x300');
  return { p: 'soundcloud', s: 'SoundCloud', r: t.permalink_url, t: t.title, a: t.user?.username || '', d: Math.round((t.duration || 0) / 1000), th: art };
}

async function soundcloudSearch(q) {
  const data = await scApi('/search/tracks', { q, limit: 20 });
  return (data.collection || []).map(itemFromScTrack).filter(Boolean);
}

async function soundcloudResolve(url, onBatch) {
  let finalUrl = url;
  if (/on\.soundcloud\.com/.test(url)) {
    const res = await withTimeout(fetch(url, { headers: { 'user-agent': UA }, redirect: 'follow' }), 15000);
    finalUrl = res.url || url;
  }
  let data;
  try {
    data = await scApi('/resolve', { url: finalUrl });
  } catch (e) {
    // Respaldo para canciones sueltas: oEmbed de SoundCloud (sin duración y sin listas)
    if (/\/sets\//.test(finalUrl)) throw new Error(`No pude leer esa playlist de SoundCloud (${e.message})`);
    const res = await withTimeout(fetch(`https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(finalUrl)}`, { headers: { 'user-agent': UA } }), 12000).catch(() => null);
    if (!res || !res.ok) throw new Error('No pude leer ese link de SoundCloud');
    const j = await res.json();
    const thumb = /^https:\/\//.test(j.thumbnail_url || '') ? j.thumbnail_url : '';
    const it = { p: 'soundcloud', s: 'SoundCloud', r: finalUrl.split('?')[0], t: j.title || 'Canción de SoundCloud', a: j.author_name || '', d: 0, th: thumb };
    await onBatch([it]);
    return { title: it.t, count: 1, kind: 'track' };
  }
  if (data.kind === 'track') {
    const it = itemFromScTrack(data);
    if (!it) throw new Error('Esa canción de SoundCloud no está disponible');
    await onBatch([it]);
    return { title: it.t, count: 1, kind: 'track' };
  }
  if (data.kind === 'playlist') {
    const stubs = data.tracks || [];
    const full = new Map();
    for (const t of stubs) if (t.title) full.set(t.id, t);
    const missing = stubs.filter((t) => !t.title).map((t) => t.id);
    for (let i = 0; i < missing.length; i += 30) {
      const chunk = missing.slice(i, i + 30);
      try {
        const rows = await scApi('/tracks', { ids: chunk.join(',') });
        for (const t of rows) full.set(t.id, t);
      } catch { /* esas pistas se omiten */ }
    }
    const ordered = stubs.map((t) => itemFromScTrack(full.get(t.id))).filter(Boolean).slice(0, MAX_PLAYLIST);
    for (let i = 0; i < ordered.length; i += 100) await onBatch(ordered.slice(i, i + 100));
    return { title: data.title || 'Playlist de SoundCloud', count: ordered.length, kind: 'playlist' };
  }
  throw new Error('Ese link de SoundCloud es de un perfil u otra cosa; pega una canción o playlist.');
}

// ---------------------------------------------------------------------------
// 4) Spotify
// ---------------------------------------------------------------------------
let spToken = { value: null, exp: 0 };

async function spotifyAuth() {
  if (!spotifyConfigured()) throw new Error('SPOTIFY_NOT_CONFIGURED');
  if (spToken.value && Date.now() < spToken.exp - 30000) return spToken.value;
  const basic = Buffer.from(`${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`).toString('base64');
  const res = await withTimeout(fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  }), 15000);
  if (!res.ok) throw new Error('Spotify rechazó las llaves (revisa SPOTIFY_CLIENT_ID / SECRET)');
  const j = await res.json();
  spToken = { value: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return spToken.value;
}

async function spGet(pathOrUrl, params) {
  const token = await spotifyAuth();
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `https://api.spotify.com/v1${pathOrUrl}${params ? '?' + new URLSearchParams(params) : ''}`;
  const res = await withTimeout(fetch(url, { headers: { authorization: `Bearer ${token}` } }), 15000);
  if (res.status === 404) throw new Error('Spotify no encontró eso (¿playlist privada?)');
  if (res.status === 403) throw new Error('Spotify no deja leer esa lista con acceso público');
  if (!res.ok) throw new Error(`Spotify respondió ${res.status}`);
  return res.json();
}

function itemFromSpTrack(t, fallbackArt) {
  if (!t || !t.id) return null;
  const img = t.album?.images || [];
  return {
    p: 'spotify', s: 'Spotify', r: t.id,
    t: t.name, a: (t.artists || []).map((a) => a.name).join(', '),
    d: Math.round((t.duration_ms || 0) / 1000),
    th: (img[1] || img[0])?.url || fallbackArt || '',
  };
}

async function spotifySearch(q) {
  const data = await spGet('/search', { q, type: 'track', limit: 20 });
  return (data.tracks?.items || []).map((t) => itemFromSpTrack(t)).filter(Boolean);
}

async function spotifyResolve(parsed, onBatch) {
  const { type, id } = parsed;
  if (!spotifyConfigured()) {
    if (type === 'track') {
      // Sin llaves aún se puede leer el título por oEmbed
      const res = await getText(`https://open.spotify.com/oembed?url=${encodeURIComponent('https://open.spotify.com/track/' + id)}`);
      const j = await res.json();
      const it = { p: 'spotify', s: 'Spotify', r: id, t: j.title || 'Canción de Spotify', a: '', d: 0, th: j.thumbnail_url || '' };
      await onBatch([it]);
      return { title: it.t, count: 1, kind: 'track' };
    }
    throw new Error('Para playlists y álbumes de Spotify hace falta configurar SPOTIFY_CLIENT_ID y SPOTIFY_CLIENT_SECRET (ver README).');
  }
  if (type === 'track') {
    const it = itemFromSpTrack(await spGet(`/tracks/${id}`));
    if (!it) throw new Error('No encontré esa canción en Spotify');
    await onBatch([it]);
    return { title: it.t, count: 1, kind: 'track' };
  }
  let total = 0, title = '';
  if (type === 'album') {
    const album = await spGet(`/albums/${id}`);
    title = album.name;
    const art = album.images?.[1]?.url || album.images?.[0]?.url || '';
    let page = album.tracks;
    while (page && total < MAX_PLAYLIST) {
      const items = (page.items || []).map((t) => itemFromSpTrack({ ...t, album: { images: album.images } }, art)).filter(Boolean);
      total += items.length;
      await onBatch(items);
      page = page.next ? await spGet(page.next) : null;
    }
  } else {
    const info = await spGet(`/playlists/${id}`, { fields: 'name' });
    title = info.name;
    let page = await spGet(`/playlists/${id}/tracks`, { limit: 100, fields: 'items(track(id,name,duration_ms,artists(name),album(images))),next' });
    while (page && total < MAX_PLAYLIST) {
      const items = (page.items || []).map((x) => itemFromSpTrack(x.track)).filter(Boolean);
      total += items.length;
      await onBatch(items);
      page = page.next ? await spGet(page.next) : null;
    }
  }
  return { title: title || 'Lista de Spotify', count: total, kind: 'playlist' };
}

// ---------------------------------------------------------------------------
// 5) Modo de pruebas (sin internet): datos inventados
// ---------------------------------------------------------------------------
function mockItems(source, q, n = 10) {
  const meta = {
    youtube: ['youtube', 'YouTube'], ytmusic: ['youtube', 'YouTube Music'],
    soundcloud: ['soundcloud', 'SoundCloud'], spotify: ['spotify', 'Spotify'],
  }[source];
  return Array.from({ length: n }, (_, i) => ({
    p: meta[0], s: meta[1],
    r: meta[0] === 'youtube' ? `mock${String(i).padStart(7, '0')}`
      : meta[0] === 'soundcloud' ? `https://soundcloud.com/mock-artist/track-${i}`
      : `mockSpot${String(i).padStart(4, '0')}`,
    t: `${q} (resultado ${i + 1})`, a: `Artista ${i + 1}`, d: 150 + i * 7,
    th: '',
  }));
}

// ---------------------------------------------------------------------------
// API pública del módulo
// ---------------------------------------------------------------------------
export async function search(source, q) {
  q = String(q || '').trim();
  if (!q) return [];
  if (MOCK) return mockItems(source, q);
  switch (source) {
    case 'youtube': return youtubeSearch(q);
    case 'ytmusic': return ytmusicSearch(q);
    case 'soundcloud': return soundcloudSearch(q);
    case 'spotify': return spotifySearch(q);
    default: throw new Error('Fuente desconocida');
  }
}

// Expande lo que pegaron (canción o playlist) y entrega las canciones por tandas con onBatch(items)
export async function resolveInput(parsed, onBatch) {
  if (parsed.kind === 'unsupported') throw new Error(parsed.reason);
  if (MOCK) {
    const isList = /list|playlist|album/i.test(parsed.url || '') || parsed.kind === 'playlist';
    const n = isList ? 250 : 1;
    const all = mockItems(parsed.provider === 'youtube' && parsed.music ? 'ytmusic' : parsed.provider, isList ? 'Playlist de prueba' : 'Canción de prueba', n);
    for (let i = 0; i < all.length; i += 100) await onBatch(all.slice(i, i + 100));
    return { title: isList ? 'Playlist de prueba' : 'Canción de prueba', count: n, kind: isList ? 'playlist' : 'track' };
  }
  if (parsed.provider === 'youtube') {
    if (parsed.kind === 'playlist') return { ...(await youtubePlaylist(parsed.id, parsed.music, onBatch)), kind: 'playlist' };
    let it;
    try {
      const client = await yt();
      const info = await withTimeout(client.getBasicInfo(parsed.id), 20000);
      const b = info.basic_info;
      if (!b || info.playability_status?.status === 'ERROR') throw new Error('Ese video no está disponible');
      // Desde la nube YouTube a veces pide «confirmar que no eres un bot» y no da el título: usar el respaldo.
      if (!b.title) throw new Error('sin datos');
      it = {
        p: 'youtube', s: parsed.music ? 'YouTube Music' : 'YouTube', r: parsed.id,
        t: b.title || 'Video de YouTube', a: (b.author || '').replace(/ - Topic$/, ''), d: b.duration || 0, th: ytThumb(parsed.id),
      };
    } catch (e) {
      // Respaldo: el servicio oficial "oEmbed" da título y autor aunque la librería falle (sin duración)
      const res = await withTimeout(fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + parsed.id)}`, { headers: { 'user-agent': UA } }), 12000).catch(() => null);
      if (!res || !res.ok) throw new Error('No pude leer ese video (puede ser privado o estar bloqueado en tu país)');
      const j = await res.json();
      it = { p: 'youtube', s: parsed.music ? 'YouTube Music' : 'YouTube', r: parsed.id, t: j.title || 'Video de YouTube', a: j.author_name || '', d: 0, th: ytThumb(parsed.id) };
      // oEmbed no da la duración: se busca el mismo video para obtenerla (si falla, queda en 0).
      try { const hit = (await youtubeSearch(parsed.id)).find((x) => x.r === parsed.id); if (hit?.d) it.d = hit.d; } catch { /* sin duración */ }
    }
    await onBatch([it]);
    return { title: it.t, count: 1, kind: 'track' };
  }
  if (parsed.provider === 'soundcloud') return soundcloudResolve(parsed.url, onBatch);
  if (parsed.provider === 'spotify') return spotifyResolve(parsed, onBatch);
  throw new Error('No reconozco ese link');
}

export function availableSources() {
  return {
    youtube: true,
    ytmusic: true,
    soundcloud: true,
    spotify: MOCK ? true : spotifyConfigured(),
  };
}
