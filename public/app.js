// Sala Musical — interfaz
import { hydrateIcons, iconEl, h } from './icons.js';
import { PlayerHost } from './player.js';
import { initScene } from './escena.js';
import { Voice, MicMeter, listDevices, hasSinkId, explainMicError } from './voice.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } },
};

const COLORS = ['#e5484d', '#d6336c', '#c2255c', '#ff6b6b', '#f08c00', '#e8590c', '#ae3ec9', '#9c36b5', '#d9480f', '#fa5252'];
const HEX = /^#[0-9a-f]{6}$/i;

const S = {
  config: { sources: {}, iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] },
  token: null, user: null, lobbyMode: 'guest', identity: null,
  code: null, ws: null, retry: 0, leaving: false, fatal: false, welcomed: false, retryTimer: null,
  me: null, members: [], controls: 'all', repeat: 'off', radio: true, switching: null, queue: [], current: null, preparing: false,
  pb: { paused: true, pos: 0, startedAt: 0, v: 0, itemId: null },
  chat: [], unread: 0, tab: 'queue', queueShown: 100,
  offset: 0, samples: [], pinged: false,
  vol: 0.8, muted: false,
  inCall: false, micMuted: false, deafened: false, speaking: new Set(), peerVol: {},
  duckOn: true, duckLevel: 0.3, duckCur: 1,
  source: 'ytmusic', searchSeq: 0, results: [],
  loadedKey: null, loadDone: false, lastSeek: 0, appliedV: -1, notPlayingSince: 0, seeking: false, errSent: null,
};
window.__sala = S; // para depurar y probar
let scene = null; // luz, letra y modo ambiente

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const fmtTime = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
};
const fmtTotal = (sec) => {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
};
const paintRange = (el) => el.style.setProperty('--p', `${((el.value - el.min) / (el.max - el.min || 1)) * 100}%`);
const serverNow = () => Date.now() + S.offset;

function toast(text, kind = '') {
  const t = h('div', { class: `toast ${kind}`, role: 'status' }, text);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 6500 : 4000);
}
function banner(text) {
  let b = $('#banner');
  if (!text) return b?.remove();
  if (!b) { b = h('div', { class: 'toast error', id: 'banner' }); $('#toasts').append(b); }
  b.textContent = text;
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch {
    const ta = h('textarea', { style: 'position:fixed;opacity:0' });
    ta.value = t; document.body.append(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* nada */ }
    ta.remove();
    return ok;
  }
}
async function api(path, body) {
  let res;
  try { res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }); }
  catch { throw new Error('No pude conectar con el servidor.'); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || 'Algo salió mal, intenta de nuevo.');
  return j;
}
const send = (o) => { if (S.ws?.readyState === 1) S.ws.send(JSON.stringify(o)); };
const isHost = () => !!S.members.find((m) => m.id === S.me?.id)?.host;
const canControl = () => S.controls === 'all' || isHost();
const srcKey = (it) => (it.s === 'YouTube Music' ? 'ytmusic' : it.p);
const looksLikeLink = (t) => /^(https?:\/\/|www\.|spotify:)/i.test(t) || /(youtu\.be|youtube\.com|soundcloud\.com|spotify\.com)\//i.test(t);

function avatar(m) {
  const el = h('span', { class: 'avatar', title: m.name }, (m.name || '?').trim().charAt(0) || '?');
  el.style.background = HEX.test(m.color || '') ? m.color : COLORS[0];
  return el;
}
function thumb(it) {
  const fb = () => h('span', { class: 'thumb thumb-fallback' }, iconEl('music'));
  if (!it.th) return fb();
  const img = h('img', { class: 'thumb', src: it.th, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => img.replaceWith(fb()));
  return img;
}
function linkify(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"']+/g)) {
    out.push(text.slice(last, m.index));
    out.push(h('a', { href: m[0], target: '_blank', rel: 'noopener noreferrer' }, m[0]));
    last = m.index + m[0].length;
  }
  out.push(text.slice(last));
  return out;
}
function openUrl(it) {
  if (it.p === 'soundcloud') return it.r;
  if (it.p === 'spotify') return `https://open.spotify.com/track/${it.r}`;
  const id = it.alt?.r || it.r;
  return it.s === 'YouTube Music' ? `https://music.youtube.com/watch?v=${id}` : `https://www.youtube.com/watch?v=${id}`;
}

// ---------------------------------------------------------------------------
// Vistas y rutas
// ---------------------------------------------------------------------------
function show(name) { ['home', 'lobby', 'room'].forEach((v) => $(`#view-${v}`).classList.toggle('hidden', v !== name)); }

function navigate(path) { history.pushState({}, '', path); route(); }
window.addEventListener('popstate', route);
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-nav]');
  if (a && !e.metaKey && !e.ctrlKey && e.button === 0) { e.preventDefault(); if (S.code && S.welcomed) return leaveRoom(); navigate(a.getAttribute('href')); }
});

function route() {
  teardownRoom();
  const m = location.pathname.match(/^\/r\/([A-Za-z0-9]{4,10})\/?$/);
  if (m) openLobby(m[1].toUpperCase()); else openHome();
}

// ---------------------------------------------------------------------------
// Inicio
// ---------------------------------------------------------------------------
function openHome() {
  S.code = null;
  document.title = 'Sala Musical';
  show('home');
  const chip = $('#home-account');
  chip.replaceChildren();
  if (S.user) {
    chip.append(avatar(S.user), h('span', {}, S.user.username),
      h('button', { class: 'link', type: 'button', onclick: () => { S.token = null; S.user = null; store.set('sm_token', null); openHome(); } }, 'Cerrar sesión'));
  }
}

$('#btn-create').addEventListener('click', async (e) => {
  const btn = e.currentTarget; // currentTarget se vacía cuando termina el evento, así que lo guardamos antes del await
  btn.disabled = true;
  try { const { code } = await api('/api/rooms'); navigate(`/r/${code}`); }
  catch (err) { toast(err.message, 'error'); }
  finally { btn.disabled = false; }
});
$('#join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = $('#join-code').value.trim();
  let code = '';
  try { code = new URL(raw).pathname.split('/').filter(Boolean).pop() || ''; } catch { code = raw; }
  code = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 4 || code.length > 10) return toast('Ese código no parece válido. Pega el link completo o las 6 letras de la sala.', 'error');
  navigate(`/r/${code}`);
});

// ---------------------------------------------------------------------------
// Entrada (invitado / cuenta)
// ---------------------------------------------------------------------------
function guestInfo() {
  let g = store.get('sm_guest');
  if (!g || !g.id) { g = { id: (crypto.randomUUID?.() || String(Math.random()).slice(2) + Date.now()).replace(/[^\w-]/g, ''), color: COLORS[Math.floor(Math.random() * COLORS.length)], name: '' }; store.set('sm_guest', g); }
  return g;
}

function setLobbyMode(mode) {
  S.lobbyMode = mode;
  $('#lobby-logged').classList.toggle('hidden', mode !== 'user');
  $('#lobby-forms .seg').classList.toggle('hidden', mode === 'user');
  $$('.seg-btn[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  $$('#lobby-form .field').forEach((f) => f.classList.toggle('hidden', !f.dataset.for.split(' ').includes(mode)));
  $('#btn-enter').textContent = { user: 'Entrar a la sala', guest: 'Entrar como invitado', login: 'Iniciar sesión y entrar', register: 'Crear cuenta y entrar' }[mode];
  $('#f-pass').autocomplete = mode === 'register' ? 'new-password' : 'current-password';
  $('#lobby-error').textContent = '';
  $('#btn-enter').disabled = false;
}

function openLobby(code) {
  S.code = code;
  document.title = `Sala ${code} · Sala Musical`;
  show('lobby');
  $('#lobby-code').textContent = code;
  const g = guestInfo();
  $('#f-name').value = g.name || '';
  if (S.user) {
    $('#lobby-user').textContent = S.user.username;
    const av = $('#lobby-avatar');
    av.textContent = S.user.username.charAt(0);
    av.style.background = S.user.color;
  }
  setLobbyMode(S.user ? 'user' : 'guest');
}

$$('.seg-btn[data-mode]').forEach((b) => b.addEventListener('click', () => setLobbyMode(b.dataset.mode)));
$('#btn-switch-account').addEventListener('click', () => setLobbyMode('guest'));

$('#lobby-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#lobby-error');
  err.textContent = '';
  const btn = $('#btn-enter');
  btn.disabled = true;
  try {
    const mode = S.lobbyMode;
    if (mode === 'login' || mode === 'register') {
      const username = $('#f-user').value.trim(), password = $('#f-pass').value;
      if (!username || !password) throw new Error('Escribe tu usuario y tu contraseña.');
      const r = await api(`/api/${mode}`, { username, password });
      S.token = r.token; S.user = r.user; store.set('sm_token', r.token);
      enterRoom({ token: r.token });
    } else if (mode === 'user') {
      enterRoom({ token: S.token });
    } else {
      const g = guestInfo();
      g.name = $('#f-name').value.trim().slice(0, 24);
      store.set('sm_guest', g);
      enterRoom({ guest: g });
    }
  } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
});

// ---------------------------------------------------------------------------
// Conexión con el servidor
// ---------------------------------------------------------------------------
function enterRoom(identity) {
  S.identity = identity;
  S.leaving = false; S.fatal = false; S.welcomed = false; S.retry = 0;
  connectWs();
}

function connectWs() {
  clearTimeout(S.retryTimer);
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  S.ws = ws;
  ws.onopen = () => {
    const id = S.identity || {};
    send({ t: 'hello', room: S.code, token: id.token, name: id.guest?.name, guestId: id.guest?.id, color: id.guest?.color });
    S.samples = [];
    for (let i = 0; i < 5; i++) setTimeout(ping, i * 180);
  };
  ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } handle(m); };
  ws.onclose = (e) => {
    if (S.ws !== ws || S.leaving || S.fatal) return;
    if (e.code === 4000) { S.fatal = true; toast('Abriste esta sala en otra pestaña, así que esta se cerró.', 'error'); return leaveRoom(true); }
    if (e.code === 4001) return;
    if (!S.welcomed) { $('#lobby-error').textContent = 'No pude conectar con la sala. Revisa tu internet e intenta otra vez.'; $('#btn-enter').disabled = false; return; }
    banner('Se cortó la conexión. Reconectando…');
    S.retry++;
    S.retryTimer = setTimeout(connectWs, Math.min(1000 * 2 ** (S.retry - 1), 8000));
  };
}

function ping() { send({ t: 'ping', c: Date.now() }); }

// Los alojamientos gratis (Render) duermen el servidor si no reciben visitas web en 15 min,
// aunque la sala esté sonando. Mientras estás en una sala, un aviso cada 4 min lo mantiene despierto.
setInterval(() => { if (S.code && S.welcomed) fetch('/api/health', { cache: 'no-store' }).catch(() => {}); }, 4 * 60 * 1000);
setInterval(() => { if (S.welcomed) ping(); }, 15000);

function handle(m) {
  switch (m.t) {
    case 'pong': {
      const now = Date.now(), rtt = now - m.c;
      S.samples.push({ rtt, off: m.s + rtt / 2 - now });
      if (S.samples.length > 12) S.samples.shift();
      S.offset = S.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)).off;
      S.pinged = true;
      break;
    }
    case 'welcome': onWelcome(m); break;
    case 'members': S.members = m.members; renderMembers(); break;
    case 'peerLeft': voice?.drop(m.id); break;
    case 'queue': S.queue = m.queue; renderQueue(); scene.queue(); break;
    case 'switched': S.switching = null; renderNow(); break;
    case 'playback':
      S.pb = m.pb; S.current = m.current; S.preparing = !!m.preparing;
      if (!S.pinged) S.offset = m.serverNow - Date.now();
      renderNow(); renderTransport(); scene.update(); applyPlayback();
      break;
    case 'settings': S.repeat = m.repeat; S.controls = m.controls; S.radio = m.radio; renderTransport(); renderNow(); renderQueue(); renderPeople(); break;
    case 'chat': addChat(m.msg); break;
    case 'toast': toast(m.text, m.kind); break;
    case 'adding': onAdding(m); break;
    case 'signal': voice?.onSignal(m.from, m.data); break;
    case 'error':
      if (m.fatal) {
        S.fatal = true;
        if (!S.welcomed) { $('#lobby-error').textContent = m.text; $('#btn-enter').disabled = false; } else { toast(m.text, 'error'); leaveRoom(true); }
      } else toast(m.text, 'error');
      break;
    default: break;
  }
}

function onWelcome(m) {
  const reconnect = S.welcomed;
  S.welcomed = true; S.retry = 0;
  banner(null);
  if (!S.pinged) S.offset = m.serverNow - Date.now();
  S.me = m.me; S.members = m.members; S.controls = m.controls; S.repeat = m.repeat; S.radio = m.radio; S.switching = null;
  S.queue = m.queue; S.current = m.current; S.pb = m.pb; S.preparing = false;
  S.chat = m.chat;
  show('room');
  $('#room-code').textContent = m.code;
  document.title = `Sala ${m.code} · Sala Musical`;
  $('#chat-log').replaceChildren();
  m.chat.forEach((c) => renderChat(c, true));
  scrollChat(true);
  renderMembers(); renderQueue(); renderNow(); renderTransport(); scene.update();
  if (reconnect && S.inCall && voice) {
    // El servidor nos sacó de la llamada al caerse la conexión: la rehacemos
    voice.resetPeers();
    send({ t: 'voice', inCall: true, muted: S.micMuted });
    voice.syncMembers(S.members, { initiate: true });
  }
  applyPlayback();
}

function teardownRoom() {
  clearTimeout(S.retryTimer);
  S.leaving = true;
  if (S.ws) { try { S.ws.close(); } catch { /* nada */ } S.ws = null; }
  if (voice?.joined) leaveCall(true);
  player.stop();
  S.welcomed = false; S.current = null; S.queue = []; S.members = []; S.loadedKey = null; S.speaking.clear();
  S.chat = []; S.unread = 0; S.results = []; S.queueShown = 100;
  scene.leave();
  banner(null);
}

function leaveRoom(silent) {
  teardownRoom();
  history.pushState({}, '', '/');
  openHome();
  if (!silent) toast('Saliste de la sala.');
}

// ---------------------------------------------------------------------------
// Reproducción sincronizada
// ---------------------------------------------------------------------------
const player = new PlayerHost($('#player-mount'), {
  onEnded: () => { if (S.current) send({ t: 'ended', itemId: S.current.id }); },
  onError: (code) => {
    if (!S.current || S.errSent === S.current.id) return;
    S.errSent = S.current.id;
    send({ t: 'playerError', itemId: S.current.id, code, ref: (S.current.alt || S.current).r });
  },
  onSwapFail: () => {
    const name = { soundcloud: 'SoundCloud', youtube: 'YouTube' }[(S.current?.alt || S.current)?.p] || 'La otra plataforma';
    toast(`${name} no arrancó en tu navegador. La canción sigue sonando donde estaba.`, 'error');
    // Quien pidió el cambio lo deshace para toda la sala
    if (S.swapFrom && S.swapFrom.id === S.current?.id) send({ t: 'switchSource', source: S.swapFrom.source });
    S.swapFrom = null;
  },
  onPlaying: () => { if (S.pb.paused) player.pause(); showLoading(false); showGate(false); },
});

const expectedPos = () => {
  if (!S.current) return 0;
  return S.pb.paused ? S.pb.pos : (serverNow() - S.pb.startedAt) / 1000;
};

function showLoading(text) {
  $('#stage-loading').classList.toggle('hidden', !text);
  if (text) $('#stage-loading-text').textContent = text;
}
function showGate(on) { $('#audio-gate').classList.toggle('hidden', !on); }

function applyVolume() { player.setVolume(S.muted ? 0 : S.vol * S.duckCur); }

async function applyPlayback() {
  const cur = S.current;
  $('#stage-empty').classList.toggle('hidden', !!cur);
  if (!cur) { player.stop(); S.loadedKey = null; showLoading(false); showGate(false); setAmbient(null); return; }
  setAmbient(cur.th);
  if (cur.p === 'spotify' && !cur.alt) { showLoading('Buscando esta canción en YouTube…'); return; }
  const key = `${cur.id}|${cur.alt?.r || ''}`;
  if (S.loadedKey === key) return;
  const swap = !!S.loadedKey && !S.pb.paused && S.loadedKey.split('|')[0] === cur.id && player.isPlaying(); // misma canción, otra plataforma
  S.loadedKey = key; S.loadDone = false; S.appliedV = S.pb.v; S.lastSeek = 0; S.errSent = null;
  showLoading(swap ? false : 'Cargando…'); showGate(false);
  try {
    await player.load(cur, Math.max(0, expectedPos()), swap);
    if (S.loadedKey === key) { S.loadDone = true; S.notPlayingSince = performance.now(); applyVolume(); }
  } catch (e) {
    if (S.loadedKey === key) { showLoading(false); toast(`No pude cargar el reproductor: ${e.message}`, 'error'); }
  }
}

function setAmbient(url) {
  const el = $('#stage-ambient');
  if (url && !/[\\()]/.test(url)) { el.style.backgroundImage = `url("${url}")`; el.classList.add('on'); } else el.classList.remove('on');
}

const DRIFT = 1.2;
setInterval(() => {
  // volumen con "bajar la música cuando alguien habla"
  const talking = S.duckOn && [...S.speaking].some((id) => id !== 'me');
  const target = talking ? S.duckLevel : 1;
  if (Math.abs(S.duckCur - target) > 0.01) { S.duckCur += (target - S.duckCur) * 0.5; applyVolume(); }
  else if (S.duckCur !== target) { S.duckCur = target; applyVolume(); }

  if (!S.welcomed) return;
  const cur = S.current;
  const exp = expectedPos();
  const dur = cur?.d || 0;

  // barra de avance
  if (!S.seeking) {
    const shown = Math.max(0, dur ? Math.min(exp, dur) : exp);
    $('#t-cur').textContent = fmtTime(shown);
    const sk = $('#seek');
    sk.value = dur ? Math.round((shown / dur) * 1000) : 0;
    paintRange(sk);
  }
  scene.tick(exp);

  if (!cur || S.loadedKey !== `${cur.id}|${cur.alt?.r || ''}` || !S.loadDone) return;

  // sincronía con el servidor
  const now = performance.now();
  const pb = S.pb;
  const fresh = S.appliedV !== pb.v;
  S.appliedV = pb.v;

  if (pb.paused) {
    if (player.isPlaying()) player.pause();
    if (Math.abs(player.getTime() - pb.pos) > 0.7 && (fresh || now - S.lastSeek > 3000)) { player.seek(pb.pos); S.lastSeek = now; }
    S.notPlayingSince = 0; showGate(false); showLoading(false);
    return;
  }
  if (exp < 0) { if (player.isPlaying()) player.pause(); return; } // cuenta regresiva de arranque
  if (!player.isPlaying()) {
    if (now - (S.lastPlay || 0) > 900) { S.lastPlay = now; player.play(); }
    if (!S.notPlayingSince || player.leaving) S.notPlayingSince = now;
    else if (now - S.notPlayingSince > 3500) { showLoading(false); showGate(true); }
    return;
  }
  S.notPlayingSince = 0;
  const drift = player.getTime() - exp;
  if ((Math.abs(drift) > DRIFT && now - S.lastSeek > 3000) || (fresh && Math.abs(drift) > 0.4)) { player.seek(exp); S.lastSeek = now; }
}, 200);

scene = initScene({ S, store, send, toast, expectedPos, canControl, fmtTime });

$('#btn-audio-gate').addEventListener('click', () => { showGate(false); player.play(); S.notPlayingSince = performance.now(); });

// ---------------------------------------------------------------------------
// Pantalla: ahora suena y controles
// ---------------------------------------------------------------------------
function renderNow() {
  const cur = S.current;
  $('#now-title').textContent = cur ? cur.t : 'Nada sonando';
  $('#now-sub').textContent = cur ? [cur.a, cur.by ? `agregada por ${cur.by}` : ''].filter(Boolean).join(' · ') : 'Cuando alguien agregue música aparecerá aquí.';
  const open = $('#now-open');
  open.classList.toggle('hidden', !cur);
  const at = cur && (cur.alt ? { ...cur, ...cur.alt } : cur); // la versión que suena de verdad
  if (cur) { open.href = openUrl(at); $('#now-open-src').textContent = at.s || 'YouTube'; }
  const on = !cur || (cur.p === 'spotify' && !cur.alt) ? null : at.p === 'soundcloud' ? 'soundcloud' : at.s === 'YouTube' ? 'youtube' : 'ytmusic';
  $('#fuentes').classList.toggle('hidden', !cur);
  $$('#fuentes .seg-btn').forEach((b) => {
    b.classList.toggle('on', b.dataset.to === on);
    b.classList.toggle('va', b.dataset.to === S.switching);
    b.setAttribute('aria-pressed', String(b.dataset.to === on));
    b.disabled = !canControl() || !on || !!S.switching;
  });
  $('#t-dur').textContent = fmtTime(cur?.d || 0);
  document.title = cur ? `${cur.t} · Sala Musical` : `Sala ${S.code} · Sala Musical`;
}

function renderTransport() {
  const cc = canControl(), has = !!S.current;
  const play = $('#btn-play');
  play.replaceChildren(iconEl(S.pb.paused || !has ? 'play' : 'pause'));
  play.disabled = !has || !cc;
  $('#btn-next').disabled = !cc || (!has && !S.queue.length);
  $('#btn-prev').disabled = !cc || !has;
  $('#btn-shuffle').disabled = !cc;
  const rep = $('#btn-repeat');
  rep.disabled = !cc;
  rep.classList.toggle('on', S.repeat !== 'off');
  rep.replaceChildren(iconEl(S.repeat === 'one' ? 'repeat1' : 'repeat'));
  rep.title = { off: 'Repetir: apagado', all: 'Repetir toda la cola', one: 'Repetir esta canción' }[S.repeat];
  $('#seek').disabled = !has || !cc;
  $('#btn-clear').classList.toggle('hidden', !cc);
  $('#btn-mute').replaceChildren(iconEl(S.muted || S.vol === 0 ? 'volumeOff' : 'volume'));
  $('#btn-mute').classList.toggle('on', S.muted);
  $('#opt-radio').checked = S.radio; $('#opt-radio').disabled = !cc;
  scene.transport();
}

$$('#fuentes .seg-btn').forEach((b) => b.addEventListener('click', () => {
  if (b.classList.contains('on')) return;
  S.swapFrom = { id: S.current.id, source: $('#fuentes .seg-btn.on')?.dataset.to };
  S.switching = b.dataset.to; renderNow();
  send({ t: 'switchSource', source: b.dataset.to });
  const asked = S.switching;
  setTimeout(() => { if (S.switching === asked) { S.switching = null; renderNow(); } }, 20000);
}));
$('#opt-radio').addEventListener('change', (e) => send({ t: 'radio', on: e.target.checked }));
$('#btn-play').addEventListener('click', () => send({ t: S.pb.paused ? 'play' : 'pause' }));
$('#btn-next').addEventListener('click', () => send({ t: 'next' }));
$('#btn-prev').addEventListener('click', () => send({ t: 'prev' }));
$('#btn-shuffle').addEventListener('click', () => send({ t: 'shuffle' }));
$('#btn-repeat').addEventListener('click', () => send({ t: 'repeat', mode: { off: 'all', all: 'one', one: 'off' }[S.repeat] }));
$('#seek').addEventListener('input', (e) => { S.seeking = true; paintRange(e.target); $('#t-cur').textContent = fmtTime((e.target.value / 1000) * (S.current?.d || 0)); });
$('#seek').addEventListener('change', (e) => { S.seeking = false; if (S.current?.d) send({ t: 'seek', pos: (e.target.value / 1000) * S.current.d }); });

const vol = $('#vol');
vol.value = Math.round((store.get('sm_vol', 0.8)) * 100);
S.vol = vol.value / 100;
paintRange(vol);
vol.addEventListener('input', () => { S.vol = vol.value / 100; if (S.muted && S.vol > 0) S.muted = false; store.set('sm_vol', S.vol); paintRange(vol); applyVolume(); renderTransport(); });
$('#btn-mute').addEventListener('click', () => { S.muted = !S.muted; applyVolume(); renderTransport(); });

// ---------------------------------------------------------------------------
// Pestañas
// ---------------------------------------------------------------------------
function switchTab(name) {
  S.tab = name;
  $$('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === name));
  $$('.panel').forEach((p) => p.classList.toggle('on', p.id === `panel-${name}`));
  if (name === 'chat') { S.unread = 0; renderUnread(); scrollChat(true); $('#chat-input').focus(); }
  if (name === 'search') $('#search-input').focus();
}
$$('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));
$('#btn-empty-add').addEventListener('click', () => { switchTab('queue'); $('#add-input').focus(); });

// ---------------------------------------------------------------------------
// Cola
// ---------------------------------------------------------------------------
function renderQueue() {
  const list = $('#queue');
  const prev = list.scrollTop;
  list.replaceChildren();
  const total = S.queue.length;
  $('#count-queue').textContent = total;
  $('#queue-empty').classList.toggle('hidden', total > 0);
  list.classList.toggle('hidden', total === 0);
  const sum = S.queue.reduce((a, b) => a + (b.d || 0), 0);
  $('#queue-hint').textContent = total ? `${total} canciones${sum ? ` · ${fmtTotal(sum)}` : ''}` : '';
  const cc = canControl(), host = isHost();
  S.queue.slice(0, S.queueShown).forEach((it) => {
    const voted = !!it.voters?.includes(S.me?.pk);
    list.append(h('li', { class: 'q-item', dataset: { id: it.id } },
      thumb(it),
      h('div', { class: 'q-main' },
        h('div', { class: 'q-title', title: it.t }, it.t),
        h('div', { class: 'q-sub' },
          h('span', { class: `src src-${srcKey(it)}` }, it.s),
          it.a ? h('span', { class: 'artist' }, it.a) : null,
          it.d ? h('span', {}, fmtTime(it.d)) : null)),
      h('div', { class: 'q-actions' },
        h('button', { class: `vote ${voted ? 'on' : ''}`, title: voted ? 'Quitar mi voto' : 'Votar para que suene antes', onclick: () => send({ t: 'vote', itemId: it.id }) },
          iconEl('up'), it.voters?.length ? String(it.voters.length) : ''),
        cc ? h('button', { class: 'ib hov', title: 'Reproducir ahora', onclick: () => send({ t: 'playItem', itemId: it.id }) }, iconEl('play')) : null,
        host || it.byId === S.me?.pk ? h('button', { class: 'ib hov', title: 'Quitar de la cola', onclick: () => send({ t: 'remove', itemId: it.id }) }, iconEl('x')) : null)));
  });
  if (total > S.queueShown) {
    list.append(h('li', { class: 'more-row' }, h('button', { class: 'btn btn-small', onclick: () => { S.queueShown += 200; renderQueue(); } }, `Mostrar más (${total - S.queueShown})`)));
  }
  list.scrollTop = prev;
}

$('#add-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#add-input').value.trim();
  if (!v) return;
  if (!looksLikeLink(v)) { switchTab('search'); $('#search-input').value = v; return doSearch(v); }
  addUrl(v);
  $('#add-input').value = '';
});
function addUrl(text, mode = 'end') { send({ t: 'addUrl', text, mode }); }
$('#btn-clear').addEventListener('click', () => { if (S.queue.length && confirm(`¿Vaciar la cola (${S.queue.length} canciones)?`)) send({ t: 'clear' }); });

let addingTimer;
function onAdding(m) {
  const box = $('#adding');
  clearTimeout(addingTimer);
  box.classList.remove('hidden');
  if (m.state === 'start') box.replaceChildren(h('span', { class: 'spinner' }), h('span', {}, m.label));
  else if (m.state === 'progress') box.replaceChildren(h('span', { class: 'spinner' }), h('span', {}, `Agregando… ${m.count} canciones`));
  else if (m.state === 'done') {
    box.replaceChildren(iconEl('check'), h('span', {}, m.count ? `Listo: ${m.count} ${m.count === 1 ? 'canción agregada' : 'canciones agregadas'}` : 'No se agregó nada'));
    addingTimer = setTimeout(() => box.classList.add('hidden'), 2800);
  } else box.classList.add('hidden');
}

// ---------------------------------------------------------------------------
// Buscador
// ---------------------------------------------------------------------------
$$('#source-chips .chip').forEach((c) => c.addEventListener('click', () => {
  S.source = c.dataset.src;
  $$('#source-chips .chip').forEach((x) => x.classList.toggle('on', x === c));
  const note = $('#spotify-note');
  const missing = S.source === 'spotify' && !S.config.sources.spotify;
  note.classList.toggle('hidden', !missing);
  if (missing) note.textContent = 'Para buscar en Spotify faltan tus llaves gratuitas (README, paso 3). Mientras tanto puedes pegar links de canciones de Spotify.';
  const q = $('#search-input').value.trim();
  if (q && !looksLikeLink(q)) doSearch(q);
}));

$('#search-form').addEventListener('submit', (e) => { e.preventDefault(); doSearch($('#search-input').value); });

async function doSearch(q) {
  q = q.trim();
  if (!q) return;
  if (looksLikeLink(q)) { addUrl(q); $('#search-input').value = ''; return; }
  const empty = $('#results-empty'), list = $('#results');
  if (S.source === 'spotify' && !S.config.sources.spotify) { $('#spotify-note').classList.remove('hidden'); return; }
  const seq = ++S.searchSeq;
  list.replaceChildren();
  empty.classList.remove('hidden');
  empty.textContent = 'Buscando…';
  try {
    const res = await fetch(`/api/search?source=${S.source}&q=${encodeURIComponent(q)}`);
    const j = await res.json().catch(() => ({}));
    if (seq !== S.searchSeq) return;
    if (!res.ok) throw new Error(j.error || 'La búsqueda falló');
    S.results = j.items;
    renderResults();
    if (!j.items.length) empty.textContent = 'No encontré nada con esa búsqueda. Prueba con otras palabras o con otra plataforma.';
  } catch (ex) {
    if (seq !== S.searchSeq) return;
    empty.textContent = ex.message;
  }
}

function renderResults() {
  const list = $('#results');
  list.replaceChildren();
  $('#results-empty').classList.toggle('hidden', S.results.length > 0);
  const cc = canControl();
  const add = (it, mode, msg) => { send({ t: 'addItems', items: [it], mode }); toast(`${msg}: «${it.t}»`); };
  S.results.forEach((it) => {
    list.append(h('li', { class: 'q-item' },
      thumb(it),
      h('div', { class: 'q-main' },
        h('div', { class: 'q-title', title: it.t }, it.t),
        h('div', { class: 'q-sub' }, h('span', { class: `src src-${srcKey(it)}` }, it.s), it.a ? h('span', { class: 'artist' }, it.a) : null, it.d ? h('span', {}, fmtTime(it.d)) : null)),
      h('div', { class: 'q-actions' },
        cc ? h('button', { class: 'ib hov', title: 'Reproducir ahora', onclick: () => add(it, 'now', 'Sonando ahora') }, iconEl('play')) : null,
        h('button', { class: 'ib hov', title: 'Poner de siguiente', onclick: () => add(it, 'next', 'Va de siguiente') }, iconEl('after')),
        h('button', { class: 'ib hov', title: 'Agregar al final de la cola', onclick: () => add(it, 'end', 'Agregada al final') }, iconEl('plus')))));
  });
}

// ---------------------------------------------------------------------------
// Charla
// ---------------------------------------------------------------------------
function renderChat(m, quiet) {
  const log = $('#chat-log');
  if (m.sys) { log.append(h('div', { class: 'msg-sys' }, m.text)); return; }
  const mine = m.from.id === S.me?.id;
  const time = new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const nameEl = h('span', { class: 'msg-name' }, mine ? 'Tú' : m.from.name);
  if (HEX.test(m.from.color || '')) nameEl.style.color = m.from.color;
  log.append(h('div', { class: `msg ${mine ? 'me' : ''}` },
    h('div', { class: 'msg-head' }, nameEl, h('span', { class: 'msg-time' }, time)),
    h('div', { class: 'msg-text' }, linkify(m.text))));
  if (!quiet && !mine && S.tab !== 'chat') { S.unread++; renderUnread(); }
}
function addChat(m) {
  const log = $('#chat-log');
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  renderChat(m);
  while (log.children.length > 300) log.firstChild.remove();
  if (nearBottom || m.from?.id === S.me?.id) scrollChat(true);
}
function scrollChat(force) { const log = $('#chat-log'); if (force) log.scrollTop = log.scrollHeight; }
function renderUnread() { const c = $('#count-chat'); c.textContent = S.unread > 99 ? '99+' : S.unread; c.classList.toggle('hidden', !S.unread); }
$('#chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const i = $('#chat-input'), v = i.value.trim();
  if (!v) return;
  send({ t: 'chat', text: v });
  i.value = '';
});

// ---------------------------------------------------------------------------
// Gente
// ---------------------------------------------------------------------------
function renderMembers() {
  $('#viewers-n').textContent = S.members.length;
  $('#count-people').textContent = S.members.length;
  renderPeople(); renderCall(); renderTransport(); renderQueue();
  voice?.syncMembers(S.members, { initiate: true });
}

function renderPeople() {
  const ul = $('#people');
  ul.replaceChildren();
  const iAmHost = isHost();
  for (const m of S.members) {
    const mine = m.id === S.me?.id;
    const av = avatar(m);
    av.dataset.mid = m.id;
    if (S.speaking.has(mine ? 'me' : m.id)) av.classList.add('speaking');
    const sub = h('div', { class: 'person-sub' });
    if (m.inCall) {
      sub.append(m.muted ? 'En la llamada, micrófono apagado' : 'En la llamada');
      if (S.inCall && !mine) {
        const r = h('input', { type: 'range', min: '0', max: '100', value: String(S.peerVol[m.id] ?? 100), 'aria-label': `Volumen de la voz de ${m.name}` });
        paintRange(r);
        r.addEventListener('input', () => { S.peerVol[m.id] = Number(r.value); paintRange(r); voice?.setPeerVolume(m.id, r.value / 100); });
        sub.append(' ', r);
      }
    } else sub.append('Solo escucha');
    ul.append(h('li', { class: 'person' },
      av,
      h('div', { style: 'min-width:0' },
        h('div', { class: 'person-name' }, h('span', { class: 'n' }, m.name),
          mine ? h('span', { class: 'tag' }, 'Tú') : null,
          m.host ? h('span', { class: 'tag tag-host' }, 'Anfitrión') : null,
          m.guest ? h('span', { class: 'tag' }, 'Invitado') : null),
        sub),
      h('div', { class: 'person-ctl' },
        m.inCall ? iconEl(m.muted ? 'micOff' : 'mic') : null,
        iAmHost && !mine ? h('button', { class: 'ib', title: 'Hacer anfitrión', onclick: () => send({ t: 'makeHost', to: m.id }) }, iconEl('crown')) : null,
        iAmHost && !mine ? h('button', { class: 'ib', title: 'Sacar de la sala', onclick: () => { if (confirm(`¿Sacar a ${m.name} de la sala?`)) send({ t: 'kick', to: m.id }); } }, iconEl('x')) : null)));
  }
  $('#host-settings').classList.toggle('hidden', !iAmHost);
  $$('#host-settings .seg-btn').forEach((b) => b.classList.toggle('on', b.dataset.controls === S.controls));
}
$$('#host-settings .seg-btn').forEach((b) => b.addEventListener('click', () => send({ t: 'settings', controls: b.dataset.controls })));

const roomLink = () => `${location.origin}/r/${S.code}`;
async function shareLink() { toast((await copyText(roomLink())) ? 'Link copiado. Mándaselo a tus amigos.' : `Copia este link: ${roomLink()}`); }
$('#btn-share').addEventListener('click', shareLink);
$('#btn-invite').addEventListener('click', shareLink);
$('#btn-copy-code').addEventListener('click', async () => toast((await copyText(S.code)) ? 'Código copiado.' : `El código es ${S.code}`));
$('#btn-leave').addEventListener('click', () => leaveRoom());

// ---------------------------------------------------------------------------
// Llamada de voz
// ---------------------------------------------------------------------------
let voice = null;
const warned = new Set();

function ensureVoice() {
  if (voice) return voice;
  voice = new Voice({
    iceServers: S.config.iceServers,
    mount: $('#audio-sink'),
    signal: (to, data) => send({ t: 'signal', to, data }),
    onSpeaking: (id, on) => {
      on ? S.speaking.add(id) : S.speaking.delete(id);
      const mid = id === 'me' ? S.me?.id : id;
      $$(`.avatar[data-mid="${mid}"]`).forEach((a) => a.classList.toggle('speaking', on));
      renderCallStatus();
    },
    onPeerState: (id, st) => {
      if (st === 'failed' && !warned.has(id)) {
        warned.add(id);
        const who = S.members.find((m) => m.id === id)?.name || 'alguien';
        toast(`No logro conectar la voz con ${who}. Si siguen sin oírse, puede hacer falta un servidor TURN (mira el README).`, 'error');
      }
    },
  });
  window.__voice = voice; // para depurar y probar
  return voice;
}

function renderCallStatus() {
  const bar = $('#callbar');
  const inCall = S.members.filter((m) => m.inCall);
  const talkers = [...S.speaking].map((id) => (id === 'me' ? S.me?.name : S.members.find((m) => m.id === id)?.name)).filter(Boolean);
  let text;
  if (talkers.length) text = `${talkers.slice(0, 2).join(' y ')} ${talkers.length > 1 ? 'están hablando' : 'está hablando'}`;
  else if (S.inCall) text = inCall.length > 1 ? `En la llamada con ${inCall.length - 1} ${inCall.length - 1 === 1 ? 'persona' : 'personas'}` : 'En la llamada. Esperando a los demás';
  else text = inCall.length ? `${inCall.length} en la llamada: ${inCall.map((m) => m.name).slice(0, 3).join(', ')}` : 'Nadie en la llamada';
  $('#call-status-text').textContent = text;
  bar.classList.toggle('live', S.inCall || inCall.length > 0);
  bar.classList.toggle('talking', talkers.length > 0);
}

function renderCall() {
  renderCallStatus();
  const box = $('#call-actions');
  box.replaceChildren();
  if (!S.inCall) {
    box.append(h('button', { class: 'btn btn-primary', id: 'btn-join-call', onclick: () => openAudioDialog('join') }, iconEl('phone'), 'Unirme a la llamada'));
    return;
  }
  box.append(
    h('button', { class: `ib ${S.micMuted ? 'off' : ''}`, title: S.micMuted ? 'Activar micrófono' : 'Silenciar micrófono', onclick: toggleMic }, iconEl(S.micMuted ? 'micOff' : 'mic')),
    h('button', { class: `ib ${S.deafened ? 'off' : ''}`, title: S.deafened ? 'Volver a oír a los demás' : 'Dejar de oír a los demás', onclick: toggleDeafen }, iconEl(S.deafened ? 'headphonesOff' : 'headphones')),
    h('button', { class: 'ib', title: 'Ajustes de audio', onclick: () => openAudioDialog('settings') }, iconEl('settings')),
    h('button', { class: 'btn btn-danger', onclick: () => leaveCall() }, iconEl('phoneOff'), 'Salir'));
}

function toggleMic() {
  if (voice?.opts?.listenOnly) { toast('Entraste sin micrófono. Elige uno en Ajustes de audio.'); return openAudioDialog('settings'); }
  S.micMuted = !S.micMuted;
  voice.setMuted(S.micMuted);
  send({ t: 'voice', inCall: true, muted: S.micMuted });
  renderCall();
}
function toggleDeafen() { S.deafened = !S.deafened; voice.setDeafened(S.deafened); renderCall(); }

async function joinCall(prefs) {
  const v = ensureVoice();
  const listenOnly = prefs.micId === 'none';
  await v.join({ micId: prefs.micId, outId: prefs.outId, listenOnly, echo: prefs.echo, noise: prefs.noise, agc: prefs.agc }, S.me.id);
  S.inCall = true; S.micMuted = false; S.deafened = false; v.setDeafened(false); v.setMuted(false);
  S.duckOn = prefs.duckOn; S.duckLevel = prefs.duckLevel / 100;
  send({ t: 'voice', inCall: true, muted: listenOnly });
  v.syncMembers(S.members, { initiate: true });
  renderCall(); renderPeople();
  toast(listenOnly ? 'Estás en la llamada sin micrófono.' : 'Estás en la llamada.');
}

function leaveCall(silent) {
  voice?.leave();
  S.inCall = false; S.micMuted = false; S.deafened = false; S.speaking.clear();
  warned.clear();
  if (!silent) { send({ t: 'voice', inCall: false, muted: false }); renderCall(); renderPeople(); }
}

// ---- diálogo de audio ----
const dlg = $('#audio-dialog');
let dlgMode = 'join';
const meter = new MicMeter((l) => { $('#meter-bar').style.width = `${Math.round(l * 100)}%`; });
const defaults = { micId: 'default', outId: 'default', echo: true, noise: true, agc: true, duckOn: true, duckLevel: 30 };
const prefs = () => ({ ...defaults, ...store.get('sm_audio', {}) });
const dlgOpts = () => ({ echo: $('#opt-echo').checked, noise: $('#opt-noise').checked, agc: $('#opt-agc').checked });
let lastDeviceCount = null;

function fillSelect(sel, items, wanted) {
  sel.replaceChildren(...items.map((i) => h('option', { value: i.id }, i.label)));
  const ok = items.some((i) => i.id === wanted);
  sel.value = ok ? wanted : (items.find((i) => i.id === 'default') || items[0])?.id;
}

async function startMeter() {
  const micId = $('#sel-mic').value;
  if (micId === 'none') { meter.stop(); $('#mic-hint').textContent = 'Sin micrófono: solo vas a escuchar a los demás.'; return true; }
  try {
    await meter.start(micId, dlgOpts());
    $('#mic-hint').textContent = 'Habla para ver si te escucha. Con audífonos no se mete la música en tu micrófono.';
    $('#audio-error').textContent = '';
    return true;
  } catch (e) {
    $('#mic-hint').textContent = '';
    $('#audio-error').textContent = explainMicError(e);
    return false;
  }
}

async function refreshDevices(initial) {
  const p = prefs();
  const wantMic = initial ? p.micId : $('#sel-mic').value;
  const wantOut = initial ? p.outId : $('#sel-out').value;
  if (initial) {
    // Pedimos el permiso primero: sin él el navegador no entrega los nombres de los dispositivos
    const ok = await startMeter();
    if (!ok) $('#sel-mic').replaceChildren(h('option', { value: 'none' }, 'Solo escuchar (sin micrófono)'));
  }
  let d;
  try { d = await listDevices(); } catch { d = { inputs: [], outputs: [] }; }
  lastDeviceCount = d.inputs.length + d.outputs.length;
  const mics = [{ id: 'none', label: 'Solo escuchar (sin micrófono)' }, ...d.inputs];
  fillSelect($('#sel-mic'), mics, wantMic);
  const outSel = $('#sel-out');
  if (hasSinkId && d.outputs.length) {
    outSel.disabled = false;
    fillSelect(outSel, d.outputs, wantOut);
    $('#out-hint').textContent = 'Aquí salen las voces de tus amigos. La música sale por la salida predeterminada de tu sistema (así lo permiten los navegadores).';
  } else {
    outSel.disabled = true;
    outSel.replaceChildren(h('option', { value: 'default' }, 'Predeterminada del sistema'));
    $('#out-hint').textContent = hasSinkId ? 'No encontré salidas de audio.' : 'Tu navegador no deja elegir la salida: usa la predeterminada del sistema. Chrome y Edge sí lo permiten.';
  }
  if (initial && $('#sel-mic').value !== 'none' && !meter.stream) await startMeter();
}

async function openAudioDialog(mode) {
  dlgMode = mode;
  const p = prefs();
  $('#audio-title').textContent = mode === 'join' ? 'Unirte a la llamada' : 'Ajustes de audio';
  $('#audio-confirm').textContent = mode === 'join' ? 'Unirme a la llamada' : 'Guardar';
  $('#audio-error').textContent = '';
  $('#opt-echo').checked = p.echo; $('#opt-noise').checked = p.noise; $('#opt-agc').checked = p.agc;
  $('#opt-duck').checked = mode === 'settings' ? S.duckOn : p.duckOn;
  const dl = $('#duck-level');
  dl.value = mode === 'settings' ? Math.round(S.duckLevel * 100) : p.duckLevel;
  paintRange(dl); updateDuckLabel();
  $('#sel-mic').replaceChildren(h('option', { value: 'default' }, 'Buscando micrófonos…'));
  $('#sel-out').replaceChildren(h('option', { value: 'default' }, 'Buscando salidas…'));
  dlg.showModal();
  await refreshDevices(true);
  if (mode === 'settings' && voice?.joined) {
    const o = voice.opts || {};
    if (o.listenOnly) $('#sel-mic').value = 'none';
    else if (o.micId && [...$('#sel-mic').options].some((x) => x.value === o.micId)) $('#sel-mic').value = o.micId;
    if (voice.outId && [...$('#sel-out').options].some((x) => x.value === voice.outId)) $('#sel-out').value = voice.outId;
    await startMeter();
  }
}

function updateDuckLabel() {
  const on = $('#opt-duck').checked;
  $('#duck-row').classList.toggle('off', !on);
  $('#duck-label').textContent = `Baja al ${$('#duck-level').value}%`;
}
$('#opt-duck').addEventListener('change', updateDuckLabel);
$('#duck-level').addEventListener('input', (e) => { paintRange(e.target); updateDuckLabel(); });
$('#sel-mic').addEventListener('change', startMeter);
['#opt-echo', '#opt-noise', '#opt-agc'].forEach((s) => $(s).addEventListener('change', startMeter));

function closeDialog() { meter.stop(); if (dlg.open) dlg.close(); }
$('#audio-close').addEventListener('click', closeDialog);
$('#audio-cancel').addEventListener('click', closeDialog);
dlg.addEventListener('close', () => meter.stop());
dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDialog(); });

$('#audio-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#audio-confirm');
  const next = { ...dlgOpts(), micId: $('#sel-mic').value, outId: $('#sel-out').value, duckOn: $('#opt-duck').checked, duckLevel: Number($('#duck-level').value) };
  btn.disabled = true;
  meter.stop();
  try {
    store.set('sm_audio', next);
    if (dlgMode === 'join') {
      await joinCall(next);
    } else if (voice?.joined) {
      S.duckOn = next.duckOn; S.duckLevel = next.duckLevel / 100;
      await voice.setOutput(next.outId);
      const old = voice.opts || {};
      const changed = next.micId !== (old.listenOnly ? 'none' : old.micId) || next.echo !== old.echo || next.noise !== old.noise || next.agc !== old.agc;
      if (changed) {
        if (next.micId === 'none' || old.listenOnly) { // pasar de/para "sin micrófono" pide reconectar
          const muted = S.micMuted;
          voice.leave();
          await voice.join({ micId: next.micId, outId: next.outId, listenOnly: next.micId === 'none', echo: next.echo, noise: next.noise, agc: next.agc }, S.me.id);
          voice.setMuted(muted);
          send({ t: 'voice', inCall: true, muted: next.micId === 'none' || muted });
          voice.syncMembers(S.members, { initiate: true });
        } else await voice.setMic(next.micId, { echo: next.echo, noise: next.noise, agc: next.agc });
      }
      renderCall();
      toast('Ajustes de audio guardados.');
    }
    closeDialog();
  } catch (ex) {
    $('#audio-error').textContent = ex.name ? explainMicError(ex) : ex.message;
    if (dlgMode === 'join') leaveCall(true);
    startMeter();
  } finally { btn.disabled = false; }
});

navigator.mediaDevices?.addEventListener?.('devicechange', async () => {
  if (dlg.open) return refreshDevices(false);
  if (!S.inCall) return;
  try {
    const d = await listDevices();
    const n = d.inputs.length + d.outputs.length;
    if (lastDeviceCount != null && n > lastDeviceCount) toast('Se conectó un dispositivo de audio. Si lo quieres usar, elígelo en Ajustes de audio.');
    lastDeviceCount = n;
  } catch { /* nada */ }
});

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------
async function boot() {
  hydrateIcons();
  try { Object.assign(S.config, await (await fetch('/api/config')).json()); } catch { /* usamos los valores por defecto */ }
  S.token = store.get('sm_token');
  if (S.token) {
    try {
      const r = await fetch('/api/me', { headers: { authorization: `Bearer ${S.token}` } });
      if (r.ok) S.user = (await r.json()).user; else { S.token = null; store.set('sm_token', null); }
    } catch { /* sin red: seguimos como invitado */ }
  }
  const spot = $('#source-chips [data-src="spotify"]');
  if (!S.config.sources.spotify) spot.title = 'Faltan las llaves de Spotify (README)';
  renderTransport(); renderCall();
  route();
}
boot();
