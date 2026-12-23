// Sala Musical — servidor: salas, cola, reproducción sincronizada, charla y señalización de voz.
import './env.js';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import * as providers from './providers.js';
import * as auth from './auth.js';
import { lyrics } from './letras.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 3000);

const LIMITS = { queue: 10000, chat: 200, history: 100 };
const CODE_RE = /^[A-Z0-9]{4,10}$/;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const rid = (n = 6) => crypto.randomBytes(n).toString('base64url').replace(/[-_]/g, 'x').slice(0, n);
const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
// La clave privada de cada persona (key) nunca sale del servidor; a los demás se les manda un identificador derivado (pk).
const PUB_SALT = crypto.randomBytes(16).toString('hex');
const pubId = (key) => crypto.createHash('sha256').update(PUB_SALT + key).digest('base64url').slice(0, 10);
const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };

const SOURCE_NAMES = { youtube: 'YouTube', soundcloud: 'SoundCloud', spotify: 'Spotify' };
const KNOWN_SOURCES = new Set(['YouTube', 'YouTube Music', 'SoundCloud', 'Spotify']);

// Todo lo que llega de un cliente se valida: con esto se arman iframes en los navegadores de los demás.
function cleanItem(x) {
  if (!x || typeof x !== 'object') return null;
  const p = x.p;
  let r = String(x.r ?? '');
  if (p === 'youtube') {
    if (!/^[\w-]{11}$/.test(r)) return null;
  } else if (p === 'soundcloud') {
    try {
      const u = new URL(r);
      if (u.protocol !== 'https:' || !/(^|\.)soundcloud\.com$/.test(u.hostname)) return null;
      r = u.href;
    } catch { return null; }
  } else if (p === 'spotify') {
    if (!/^[A-Za-z0-9]{10,30}$/.test(r)) return null;
  } else return null;
  let th = String(x.th || '');
  if (th.length > 500 || !/^https:\/\/[^\s"'<>]+$/.test(th)) th = '';
  return {
    p, s: KNOWN_SOURCES.has(x.s) ? x.s : SOURCE_NAMES[p], r,
    t: clip(x.t, 200) || 'Sin título', a: clip(x.a, 200),
    d: Math.max(0, Math.min(86400, Math.round(Number(x.d) || 0))), th,
  };
}

// ---------------------------------------------------------------------------
// Salas
// ---------------------------------------------------------------------------
const rooms = new Map();

function newRoom(code) {
  const room = {
    code, hostKey: null, controls: 'all', repeat: 'off', radio: true, radioList: [], radioFor: null, swapping: 0,
    members: new Map(), queue: [], current: null, history: [],
    pb: { paused: true, pos: 0, startedAt: 0, v: 0, itemId: null },
    chat: [], seq: 0, itemSeq: 0,
    endTimer: null, idleTimer: null, hostTimer: null, qTimer: null, adding: 0,
  };
  rooms.set(code, room);
  return room;
}

function freshCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 6; i++) c += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (!rooms.has(c)) return c;
  }
}

const publicMember = (room, m) => ({
  id: m.id, name: m.name, color: m.color, guest: m.guest,
  host: m.key === room.hostKey, inCall: m.inCall, muted: m.muted,
});
const membersList = (room) => [...room.members.values()].map((m) => publicMember(room, m));

function bcast(room, obj, exceptId = null) {
  const data = JSON.stringify(obj);
  for (const m of room.members.values()) {
    if (m.id !== exceptId && m.ws.readyState === 1) m.ws.send(data);
  }
}

const posNow = (room) => {
  if (!room.current) return 0;
  return room.pb.paused ? room.pb.pos : (Date.now() - room.pb.startedAt) / 1000;
};

const pbMsg = (room) => ({ t: 'playback', pb: room.pb, current: room.current, serverNow: Date.now() });

function sys(room, text) {
  const msg = { id: rid(8), sys: true, text, ts: Date.now() };
  room.chat.push(msg);
  if (room.chat.length > LIMITS.chat) room.chat.shift();
  bcast(room, { t: 'chat', msg });
}

function pushQueue(room, immediate = false) {
  const flush = () => {
    room.qTimer = null;
    bcast(room, { t: 'queue', queue: room.queue });
  };
  if (immediate) { clearTimeout(room.qTimer); flush(); return; }
  if (!room.qTimer) room.qTimer = setTimeout(flush, 250);
}

function armEndTimer(room) {
  clearTimeout(room.endTimer);
  room.endTimer = null;
  const cur = room.current;
  if (!cur || room.pb.paused || !cur.d) return;
  // Respaldo: si nadie avisa que terminó, el servidor avanza solo unos segundos después.
  const ms = (cur.d - posNow(room)) * 1000 + 8000;
  const id = cur.id;
  room.endTimer = setTimeout(() => { if (room.current?.id === id) advance(room, { fromEnded: true }); }, Math.max(2000, ms));
}

function setPlayback(room, { paused, pos }) {
  room.pb = {
    paused, pos,
    startedAt: paused ? 0 : Date.now() - pos * 1000,
    v: room.pb.v + 1,
    itemId: room.current?.id ?? null,
  };
  armEndTimer(room);
  bcast(room, pbMsg(room));
}

async function startItem(room, item) {
  const ticket = ++room.seq;
  room.current = item;
  delete item.failed;
  // Spotify no se puede reproducir sincronizado desde un iframe: usamos su equivalente en YouTube
  if (item.p === 'spotify' && !item.alt) {
    room.pb = { paused: true, pos: 0, startedAt: 0, v: room.pb.v + 1, itemId: item.id };
    bcast(room, { ...pbMsg(room), preparing: true });
    let match = null;
    try { match = await providers.findOnYouTube(item.a, item.t, item.d); } catch { /* sin match */ }
    if (ticket !== room.seq) return; // cambiaron de canción mientras buscábamos
    if (!match) {
      sys(room, `No encontré «${item.t}» en YouTube; la salto.`);
      return advance(room, {});
    }
    item.alt = { p: 'youtube', r: match.id };
  }
  // Arranca 1.2 s después para que todos alcancen a cargar el reproductor
  setPlayback(room, { paused: false, pos: -1.2 });
  prefetchNext(room);
  if (!room.queue.length) fillRadio(room);
}

// ---- misma canción, otra plataforma ----
const SOURCES = { ytmusic: 'YouTube Music', youtube: 'YouTube', soundcloud: 'SoundCloud' };
const sourceOf = (x) => (x.p === 'soundcloud' ? 'soundcloud' : x.s === 'YouTube' ? 'youtube' : 'ytmusic');
const playingRef = (item) => (item.alt || item).r;

function useVersion(item, v) {
  if (item.d0 === undefined) item.d0 = item.d;
  if (!v || (v.p === item.p && v.r === item.r)) { delete item.alt; item.d = item.d0; }
  else { item.alt = { p: v.p, r: v.r, s: v.s }; item.d = v.d || item.d0; }
}

// Cambia de plataforma sin perder el segundo en el que va. Mientras se busca, sigue sonando la actual.
async function switchSource(room, source, by) {
  const item = room.current;
  if (!item) return false;
  const ticket = ++room.swapping;
  let v = null;
  if (item.p !== 'spotify' && sourceOf(item) === source && !item.failed?.includes(item.r)) v = item;
  else v = await providers.findOn(source, { ...item, d: item.d0 ?? item.d }, item.failed?.at(-1)).catch(() => null);
  if (ticket !== room.swapping || room.current !== item) return true; // alguien ya cambió otra cosa
  if (!v || item.failed?.includes(v.r)) return false;
  const { paused } = room.pb, pos = posNow(room);
  useVersion(item, v);
  setPlayback(room, { paused, pos: item.d ? Math.min(pos, Math.max(0, item.d - 2)) : pos });
  if (by) sys(room, `${by} pasó «${item.t}» a ${SOURCES[source]}`);
  return true;
}

// Si una plataforma falla, se intenta la misma canción en las otras antes de saltarla.
async function rescue(room, badRef) {
  const item = room.current;
  if (!item || playingRef(item) !== badRef || item.failed?.includes(badRef)) return; // ya se está atendiendo
  (item.failed ??= []).push(badRef);
  const ticket = room.seq;
  if (item.failed.length <= 3) {
    for (const source of ['ytmusic', 'soundcloud', 'youtube']) {
      const before = room.swapping;
      const ok = await switchSource(room, source, null);
      if (ticket !== room.seq || room.current !== item) return;
      if (ok) { if (room.swapping === before + 1) sys(room, `«${item.t}» falló en su plataforma; sigue en ${SOURCES[source]}.`); return; }
    }
  }
  sys(room, `«${item.t}» no se puede reproducir aquí; paso a la siguiente.`);
  advance(room, {});
}

// ---- música parecida cuando se acaba la cola ----
async function fillRadio(room) {
  const item = room.current;
  if (!room.radio || !item || room.radioList.length > 2 || room.radioFor === item.id) return;
  room.radioFor = item.id;
  try {
    const heard = new Set([...room.history, item].flatMap((x) => [x.r, x.alt?.r, x.t.toLowerCase()]));
    const list = (await providers.related(item)).filter((x) => !heard.has(x.r) && !heard.has(x.t.toLowerCase()));
    if (room.radioFor === item.id) room.radioList = list.slice(0, 15);
  } catch (e) { console.warn('No pude buscar música parecida:', e.message); }
}

function nextFromRadio(room) {
  const c = cleanItem(room.radioList.shift());
  if (!c) return null;
  return { ...c, id: `i${++room.itemSeq}`, by: 'la radio', byId: null };
}

function prefetchNext(room) {
  const next = room.queue[0];
  if (next && next.p === 'spotify' && !next.alt) {
    providers.findOnYouTube(next.a, next.t, next.d).then((m) => { if (m && !next.alt) next.alt = { p: 'youtube', r: m.id }; }).catch(() => {});
  }
}

function stopAll(room) {
  room.seq++;
  room.current = null;
  room.pb = { paused: true, pos: 0, startedAt: 0, v: room.pb.v + 1, itemId: null };
  clearTimeout(room.endTimer);
  bcast(room, pbMsg(room));
}

function advance(room, { fromEnded = false } = {}) {
  if (room.current && room.waitingRadio === room.current.id) return; // ya se está buscando la siguiente
  if (fromEnded && room.repeat === 'one' && room.current) return startItem(room, room.current);
  if (room.current) {
    room.history.push(room.current);
    if (room.history.length > LIMITS.history && room.repeat !== 'all') room.history.shift();
  }
  let next = room.queue.shift();
  if (!next && room.repeat === 'all' && room.history.length) {
    room.queue = room.history.splice(0);
    next = room.queue.shift();
  }
  if (!next && room.radio) {
    next = nextFromRadio(room);
    if (!next && room.current) {
      // Todavía no hay parecidas: se buscan ahora, sin tapar lo que alguien agregue mientras tanto.
      const last = room.current, ticket = ++room.seq;
      room.radioFor = null;
      room.waitingRadio = last.id;
      fillRadio(room).then(() => {
        room.waitingRadio = null;
        if (room.seq !== ticket || room.current !== last) return;
        const item = room.queue.shift() || nextFromRadio(room);
        pushQueue(room, true);
        if (item) startItem(room, item); else stopAll(room);
      });
      return pushQueue(room, true);
    }
  }
  pushQueue(room, true);
  if (!next) { room.current = null; return stopAll(room); }
  return startItem(room, next);
}

function previous(room) {
  if (room.history.length && posNow(room) < 4) {
    if (room.current) room.queue.unshift(room.current);
    const prev = room.history.pop();
    pushQueue(room, true);
    return startItem(room, prev);
  }
  if (room.current) setPlayback(room, { paused: false, pos: 0 });
}

function addItems(room, items, member, mode = 'end') {
  const room_left = LIMITS.queue - room.queue.length;
  if (room_left <= 0) return 0;
  const clean = [];
  for (const raw of items) {
    const c = cleanItem(raw);
    if (!c) continue;
    c.id = `i${++room.itemSeq}`;
    c.by = member.name;
    c.byId = member.pk;
    clean.push(c);
    if (clean.length >= room_left) break;
  }
  if (!clean.length) return 0;
  if (mode === 'now') {
    const first = clean.shift();
    if (room.current) room.history.push(room.current);
    room.queue.unshift(...clean);
    pushQueue(room, true);
    startItem(room, first);
    return clean.length + 1;
  }
  if (mode === 'next') room.queue.unshift(...clean); else room.queue.push(...clean);
  if (!room.current) {
    const first = room.queue.shift();
    pushQueue(room, true);
    startItem(room, first);
  } else {
    pushQueue(room, clean.length === 1);
  }
  return clean.length;
}

function canControl(room, m) { return room.controls === 'all' || m.key === room.hostKey; }
const isHost = (room, m) => m.key === room.hostKey;

function snapshot(room, me) {
  return {
    code: room.code, controls: room.controls, repeat: room.repeat, radio: room.radio,
    queue: room.queue, current: room.current, pb: room.pb,
    members: membersList(room), chat: room.chat.slice(-80),
    me: { id: me.id, pk: me.pk, name: me.name, color: me.color, guest: me.guest },
  };
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
const app = express();
// En la nube (Render, etc.) hay un proxy delante: así req.ip es la IP real de cada persona.
if (process.env.RENDER || process.env.TRUST_PROXY) app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));

const buckets = new Map();
function rateLimit(name, limit, windowMs) {
  return (req, res, next) => {
    const key = `${name}:${req.ip}`;
    const now = Date.now();
    const b = buckets.get(key) || { n: 0, reset: now + windowMs };
    if (now > b.reset) { b.n = 0; b.reset = now + windowMs; }
    b.n++;
    buckets.set(key, b);
    if (b.n > limit) return res.status(429).json({ error: 'Demasiados intentos, espera un momento.' });
    next();
  };
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now > b.reset) buckets.delete(k); }, 60000).unref();

function iceServers() {
  if (process.env.ICE_SERVERS) { try { return JSON.parse(process.env.ICE_SERVERS); } catch { /* usa el valor por defecto */ } }
  const list = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.TURN_URL) list.push({ urls: process.env.TURN_URL.split(','), username: process.env.TURN_USER, credential: process.env.TURN_PASS });
  return list;
}

app.get('/api/config', (req, res) => res.json({ sources: providers.availableSources(), iceServers: iceServers() }));
app.get('/api/health', (req, res) => res.json({ ok: true, rooms: rooms.size }));

app.post('/api/rooms', rateLimit('rooms', 20, 60000), (req, res) => {
  const code = freshCode();
  newRoom(code);
  scheduleIdle(rooms.get(code));
  res.json({ code });
});

app.post('/api/register', rateLimit('auth', 12, 10 * 60000), (req, res) => {
  try { res.json(auth.register(req.body?.username, req.body?.password)); }
  catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/login', rateLimit('auth', 12, 10 * 60000), (req, res) => {
  try { res.json(auth.login(req.body?.username, req.body?.password)); }
  catch (e) { res.status(400).json({ error: e.message }); }
});
app.get('/api/me', (req, res) => {
  const u = auth.verifyToken((req.headers.authorization || '').replace(/^Bearer /, ''));
  if (!u) return res.status(401).json({ error: 'Sesión no válida' });
  res.json({ user: u });
});

app.get('/api/search', rateLimit('search', 40, 60000), async (req, res) => {
  const source = String(req.query.source || 'ytmusic');
  const q = clip(req.query.q, 150);
  if (!q) return res.json({ items: [] });
  if (!providers.availableSources()[source]) return res.status(400).json({ error: 'Esa fuente no está disponible (¿faltan las llaves de Spotify?)' });
  try { res.json({ items: await providers.search(source, q) }); }
  catch (e) {
    const name = { ytmusic: 'YouTube Music', youtube: 'YouTube', soundcloud: 'SoundCloud', spotify: 'Spotify' }[source] || source;
    const why = /fetch failed|ENOTFOUND|ECONN/.test(e.message) ? 'no hay conexión con el servicio' : e.message;
    res.status(502).json({ error: `No pude buscar en ${name} ahora mismo (${why}). Intenta de nuevo o pega el link directo.` });
  }
});

app.get('/api/lyrics', rateLimit('lyrics', 60, 60000), async (req, res) => {
  const t = clip(req.query.t, 200), a = clip(req.query.a, 200), d = Math.round(Number(req.query.d) || 0);
  if (!t) return res.status(400).json({ error: 'Falta el título' });
  try { res.json(await lyrics(t, a, d, clip(req.query.y, 20))); }
  catch { res.status(502).json({ error: 'El servicio de letras no respondió.' }); }
});

app.use(express.static(PUBLIC, { index: false, maxAge: 0 }));
// Vista previa al compartir el link (WhatsApp, etc.): las etiquetas van ya escritas en el HTML
// porque esas apps no ejecutan JavaScript, y con direcciones completas.
const indexHtml = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function sendPage(req, res, { title, desc, url, image, alt }) {
  const base = (process.env.RENDER_EXTERNAL_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  const img = `${base}/${image}?v=1`; // subir el número al cambiar la imagen
  const tags = [
    ['name', 'description', desc],
    ['property', 'og:title', title], ['property', 'og:description', desc],
    ['property', 'og:url', base + url], ['property', 'og:type', 'website'],
    ['property', 'og:site_name', 'Sala Musical'], ['property', 'og:locale', 'es_LA'],
    ['property', 'og:image', img], ['property', 'og:image:type', 'image/jpeg'],
    ['property', 'og:image:width', 1200], ['property', 'og:image:height', 630], ['property', 'og:image:alt', alt],
    ['name', 'twitter:card', 'summary_large_image'], ['name', 'twitter:title', title],
    ['name', 'twitter:description', desc], ['name', 'twitter:image', img],
  ].map(([k, n, v]) => `<meta ${k}="${n}" content="${esc(v)}">`).join('\n  ');
  res.set('Cache-Control', 'public, max-age=0').type('html').send(indexHtml.replace(/<!--VISTA-PREVIA.*?-->/, () => tags));
}
app.get('/', (req, res) => sendPage(req, res, {
  title: 'Sala Musical: escuchen juntos la misma canción',
  desc: 'Crea una sala, manda el link y escuchen a la vez YouTube, SoundCloud y Spotify. Con charla, llamada y karaoke. Sin cuenta.',
  url: '/', image: 'vista-inicio.jpg', alt: 'Sala Musical. Pongan la misma canción.',
}));
app.get('/r/:code', (req, res) => {
  const code = /^[a-z0-9]{3,12}$/i.test(req.params.code) ? req.params.code.toUpperCase() : '';
  sendPage(req, res, {
    title: code ? `Te invitaron a la sala ${code} · Sala Musical` : 'Te invitaron a una sala · Sala Musical',
    desc: 'Toca el link para entrar y escuchar la misma música al mismo tiempo. No necesitas cuenta.',
    url: code ? `/r/${code}` : '/', image: 'vista-sala.jpg', alt: 'Sala Musical. Ven a escuchar conmigo.',
  });
});

const server = http.createServer(app);

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 128 * 1024 });

function scheduleIdle(room) {
  clearTimeout(room.idleTimer);
  room.idleTimer = setTimeout(() => {
    if (room.members.size === 0) {
      clearTimeout(room.endTimer); clearTimeout(room.qTimer); clearTimeout(room.hostTimer);
      rooms.delete(room.code);
    }
  }, 30 * 60000);
  room.idleTimer.unref?.();
}

function removeMember(room, m, silent = false) {
  if (!room.members.delete(m.id)) return;
  bcast(room, { t: 'members', members: membersList(room) });
  if (m.inCall) bcast(room, { t: 'peerLeft', id: m.id });
  if (!silent) sys(room, `${m.name} salió de la sala`);
  if (room.members.size === 0) {
    if (room.current && !room.pb.paused) setPlayback(room, { paused: true, pos: Math.max(0, posNow(room)) });
    scheduleIdle(room);
  } else if (m.key === room.hostKey && !silent) {
    clearTimeout(room.hostTimer);
    room.hostTimer = setTimeout(() => {
      if ([...room.members.values()].some((x) => x.key === room.hostKey)) return;
      const heir = [...room.members.values()].sort((a, b) => a.joinedAt - b.joinedAt)[0];
      if (heir) {
        room.hostKey = heir.key;
        bcast(room, { t: 'members', members: membersList(room) });
        sys(room, `${heir.name} es ahora el anfitrión`);
      }
    }, 20000);
  }
}

wss.on('connection', (ws, req) => {
  const origin = req.headers.origin;
  if (origin) {
    try { if (new URL(origin).host !== req.headers.host) return ws.close(1008, 'origin'); } catch { return ws.close(1008, 'origin'); }
  }

  let room = null;
  let me = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  let tokens = 60, lastRefill = Date.now();
  const allow = () => {
    const now = Date.now();
    tokens = Math.min(60, tokens + ((now - lastRefill) / 10000) * 60);
    lastRefill = now;
    if (tokens < 1) return false;
    tokens--;
    return true;
  };
  let chatTimes = [];

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;
    if (!allow()) return;

    if (msg.t === 'ping') return send(ws, { t: 'pong', c: msg.c, s: Date.now() });

    // ---- entrar a la sala ----
    if (msg.t === 'hello') {
      if (me) return;
      const code = String(msg.room || '').toUpperCase();
      if (!CODE_RE.test(code)) return send(ws, { t: 'error', fatal: true, text: 'Ese código de sala no es válido.' });
      const account = msg.token ? auth.verifyToken(msg.token) : null;
      let key, name, color, guest;
      if (account) { key = `u:${account.username.toLowerCase()}`; name = account.username; color = account.color; guest = false; }
      else {
        const gid = /^[\w-]{8,60}$/.test(msg.guestId || '') ? msg.guestId : rid(12);
        key = `g:${gid}`;
        name = clip(msg.name, 24) || `Invitado ${rid(3)}`;
        color = /^#[0-9a-f]{6}$/i.test(msg.color || '') ? msg.color : auth.randomColor();
        guest = true;
      }
      room = rooms.get(code) || newRoom(code);
      clearTimeout(room.idleTimer);
      // Misma persona en otra pestaña/recarga: se reemplaza la conexión anterior
      for (const old of [...room.members.values()]) {
        if (old.key === key) { removeMember(room, old, true); old.ws.close(4000, 'replaced'); }
      }
      me = { id: rid(8), key, pk: pubId(key), name, color, guest, ws, joinedAt: Date.now(), inCall: false, muted: false };
      // Anfitrión: el primero en llegar; si vuelve, lo recupera; si la sala estaba vacía, lo toma quien llegue
      if (!room.hostKey || room.members.size === 0) room.hostKey = key;
      if (room.hostKey === key) clearTimeout(room.hostTimer);
      room.members.set(me.id, me);
      send(ws, { t: 'welcome', serverNow: Date.now(), ...snapshot(room, me) });
      bcast(room, { t: 'members', members: membersList(room) }, me.id);
      sys(room, `${me.name} se unió a la sala`);
      return;
    }

    if (!me || !room) return;

    switch (msg.t) {
      case 'chat': {
        const text = clip(msg.text, 500);
        if (!text) return;
        const now = Date.now();
        chatTimes = chatTimes.filter((x) => now - x < 10000);
        if (chatTimes.length >= 8) return send(ws, { t: 'toast', text: 'Vas muy rápido, espera un momento.' });
        chatTimes.push(now);
        const m = { id: rid(8), from: { id: me.id, name: me.name, color: me.color }, text, ts: now };
        room.chat.push(m);
        if (room.chat.length > LIMITS.chat) room.chat.shift();
        bcast(room, { t: 'chat', msg: m });
        break;
      }

      case 'rename': {
        if (!me.guest) return;
        const name = clip(msg.name, 24);
        if (!name || name === me.name) return;
        const old = me.name;
        me.name = name;
        bcast(room, { t: 'members', members: membersList(room) });
        sys(room, `${old} ahora se llama ${name}`);
        break;
      }

      case 'addUrl': {
        const parsed = providers.parseInput(msg.text);
        if (!parsed) return send(ws, { t: 'toast', kind: 'error', text: 'No reconozco ese link. Acepto YouTube, YouTube Music, SoundCloud y Spotify.' });
        if (room.queue.length >= LIMITS.queue) return send(ws, { t: 'toast', kind: 'error', text: 'La cola está llena.' });
        const mode = ['end', 'next', 'now'].includes(msg.mode) ? msg.mode : 'end';
        const jobId = rid(6);
        room.adding++;
        send(ws, { t: 'adding', job: jobId, state: 'start', label: parsed.kind === 'track' ? 'Buscando la canción…' : 'Leyendo la lista…' });
        let added = 0, firstBatch = true;
        providers.resolveInput(parsed, async (items) => {
          const n = addItems(room, items, me, firstBatch ? mode : 'end');
          firstBatch = false;
          added += n;
          send(ws, { t: 'adding', job: jobId, state: 'progress', count: added });
        }).then((info) => {
          send(ws, { t: 'adding', job: jobId, state: 'done', count: added });
          if (added > 0) {
            sys(room, info.kind === 'playlist'
              ? `${me.name} agregó ${added} canciones de «${clip(info.title, 80)}»`
              : `${me.name} agregó «${clip(info.title, 80)}»`);
          } else send(ws, { t: 'toast', kind: 'error', text: 'No encontré canciones reproducibles en ese link.' });
        }).catch((e) => {
          send(ws, { t: 'adding', job: jobId, state: 'error' });
          if (added > 0) sys(room, `${me.name} agregó ${added} canciones (la lista se cortó: ${clip(e.message, 100)})`);
          else send(ws, { t: 'toast', kind: 'error', text: clip(e.message, 200) });
        }).finally(() => { room.adding--; pushQueue(room, true); });
        break;
      }

      case 'addItems': {
        if (!Array.isArray(msg.items)) return;
        const mode = ['end', 'next', 'now'].includes(msg.mode) ? msg.mode : 'end';
        if (mode === 'now' && !canControl(room, me)) return send(ws, { t: 'toast', kind: 'error', text: 'Solo el anfitrión puede cambiar la canción.' });
        const n = addItems(room, msg.items.slice(0, 50), me, mode);
        if (n === 1) {
          const it = cleanItem(msg.items[0]);
          sys(room, `${me.name} agregó «${it?.t ?? 'una canción'}»`);
        }
        break;
      }

      case 'play': case 'pause': {
        if (!room.current || !canControl(room, me)) return;
        setPlayback(room, { paused: msg.t === 'pause', pos: Math.max(0, posNow(room)) });
        break;
      }
      case 'seek': {
        if (!room.current || !canControl(room, me)) return;
        const pos = Math.max(0, Math.min(Number(msg.pos) || 0, room.current.d || 86400));
        setPlayback(room, { paused: room.pb.paused, pos });
        break;
      }
      case 'next': {
        if (!canControl(room, me)) return;
        if (room.current) sys(room, `${me.name} pasó a la siguiente`);
        advance(room, {});
        break;
      }
      case 'prev': {
        if (!canControl(room, me)) return;
        previous(room);
        break;
      }
      case 'playItem': {
        if (!canControl(room, me)) return;
        const i = room.queue.findIndex((x) => x.id === msg.itemId);
        if (i < 0) return;
        const [item] = room.queue.splice(i, 1);
        if (room.current) room.history.push(room.current);
        pushQueue(room, true);
        startItem(room, item);
        break;
      }

      case 'vote': {
        const item = room.queue.find((x) => x.id === msg.itemId);
        if (!item) return;
        item.voters = item.voters || [];
        const at = item.voters.indexOf(me.pk);
        if (at >= 0) item.voters.splice(at, 1); else item.voters.push(me.pk);
        if (!item.voters.length) delete item.voters;
        // Las más votadas suben (orden estable para empates)
        room.queue = room.queue.map((x, i) => [x, i]).sort((a, b) => (b[0].voters?.length || 0) - (a[0].voters?.length || 0) || a[1] - b[1]).map((p) => p[0]);
        pushQueue(room, true);
        break;
      }
      case 'remove': {
        const i = room.queue.findIndex((x) => x.id === msg.itemId);
        if (i < 0) return;
        if (!isHost(room, me) && room.queue[i].byId !== me.pk) return send(ws, { t: 'toast', kind: 'error', text: 'Solo puedes quitar lo que tú agregaste (o ser el anfitrión).' });
        room.queue.splice(i, 1);
        pushQueue(room, true);
        break;
      }
      case 'clear': {
        if (!canControl(room, me)) return;
        room.queue = [];
        pushQueue(room, true);
        sys(room, `${me.name} vació la cola`);
        break;
      }
      case 'shuffle': {
        if (!canControl(room, me)) return;
        for (let i = room.queue.length - 1; i > 0; i--) {
          const j = crypto.randomInt(i + 1);
          [room.queue[i], room.queue[j]] = [room.queue[j], room.queue[i]];
        }
        pushQueue(room, true);
        sys(room, `${me.name} mezcló la cola`);
        break;
      }
      case 'repeat': {
        if (!canControl(room, me)) return;
        if (!['off', 'all', 'one'].includes(msg.mode)) return;
        room.repeat = msg.mode;
        bcast(room, { t: 'settings', repeat: room.repeat, controls: room.controls, radio: room.radio });
        break;
      }
      case 'radio': {
        if (!canControl(room, me)) return;
        room.radio = !!msg.on;
        if (room.radio && !room.queue.length) { room.radioFor = null; fillRadio(room); }
        bcast(room, { t: 'settings', repeat: room.repeat, controls: room.controls, radio: room.radio });
        break;
      }
      case 'switchSource': {
        if (!room.current || !canControl(room, me)) return;
        if (!Object.hasOwn(SOURCES, msg.source)) return;
        const title = room.current.t;
        switchSource(room, msg.source, me.name).then((ok) => {
          send(ws, { t: 'switched', ok });
          if (!ok) send(ws, { t: 'toast', kind: 'error', text: `No encontré «${title}» en ${SOURCES[msg.source]}. Sigue sonando donde estaba.` });
        });
        break;
      }
      case 'settings': {
        if (!isHost(room, me)) return;
        if (['all', 'host'].includes(msg.controls)) room.controls = msg.controls;
        bcast(room, { t: 'settings', repeat: room.repeat, controls: room.controls, radio: room.radio });
        sys(room, room.controls === 'all' ? 'Todos pueden controlar la música' : 'Solo el anfitrión controla la música');
        break;
      }
      case 'makeHost': {
        if (!isHost(room, me)) return;
        const target = room.members.get(msg.to);
        if (!target) return;
        room.hostKey = target.key;
        bcast(room, { t: 'members', members: membersList(room) });
        sys(room, `${target.name} es ahora el anfitrión`);
        break;
      }
      case 'kick': {
        if (!isHost(room, me)) return;
        const target = room.members.get(msg.to);
        if (!target || target.id === me.id) return;
        send(target.ws, { t: 'error', fatal: true, text: 'El anfitrión te sacó de la sala.' });
        removeMember(room, target);
        target.ws.close(4001, 'kicked');
        break;
      }

      // ---- reproductor de cada cliente avisa ----
      case 'ended': {
        if (room.current?.id === msg.itemId) advance(room, { fromEnded: true });
        break;
      }
      case 'playerError': {
        if (room.current?.id !== msg.itemId) return;
        // Con la referencia se descartan avisos atrasados de la versión que ya cambiamos
        if (msg.ref && msg.ref !== playingRef(room.current)) return;
        const hard = [100, 101, 150, -2].includes(Number(msg.code));
        if (hard) {
          rescue(room, playingRef(room.current));
        } else {
          sys(room, `A ${me.name} le falla «${room.current.t}» (${clip(msg.text || 'error del reproductor', 80)}).`);
        }
        break;
      }

      // ---- llamada de voz (WebRTC, el servidor solo reenvía) ----
      case 'voice': {
        const was = me.inCall;
        me.inCall = !!msg.inCall;
        me.muted = !!msg.muted;
        bcast(room, { t: 'members', members: membersList(room) });
        if (was && !me.inCall) bcast(room, { t: 'peerLeft', id: me.id }, me.id);
        break;
      }
      case 'signal': {
        const target = room.members.get(msg.to);
        if (!target || !me.inCall || !target.inCall) return;
        if (JSON.stringify(msg.data ?? '').length > 30000) return;
        send(target.ws, { t: 'signal', from: me.id, data: msg.data });
        break;
      }
      default: break;
    }
  });

  ws.on('close', () => { if (room && me) removeMember(room, me); });
  ws.on('error', () => {});
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000).unref();

server.listen(PORT, () => {
  const src = providers.availableSources();
  console.log('');
  console.log('  🎧 Sala Musical lista');
  console.log(`  → Local:   http://localhost:${PORT}`);
  console.log(`  → Spotify: ${src.spotify ? 'buscador activo' : 'sin llaves (la búsqueda de Spotify está apagada; ver README)'}`);
  if (process.env.MOCK_PROVIDERS === '1') console.log('  → MODO DE PRUEBA: datos inventados, sin internet');
  console.log('');
});
