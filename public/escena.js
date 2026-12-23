// Todo lo que "viste" la música: luz del contorno, letra que sube, modo ambiente, portadas en abanico e icono de la pestaña.
import { h, iconEl } from './icons.js';
import { Rueda, colorsOf, hexToWheel, toHex } from './rueda.js';
import { EdgeLight, loadCover, paletteOf, canListen, calm } from './luz.js';

const $ = (s) => document.querySelector(s);

export function initScene({ S, store, send, toast, expectedPos, canControl, fmtTime }) {
  // ---------------------------------------------------------------- luz
  // Cada persona tiene su propia configuración (por cuenta, o la de invitado en este navegador). No cambia nada a los demás.
  const DEFAULTS = {
    on: true, thick: 17, glow: 100, react: 100, sparks: true, move: null,
    mode: 'portada', hue: 26, angle: 73, sat: 100, lum: 50,
    reloj: true, vista: 'ambas', letraTam: 100, // vista: portada | letra | ambas
  };
  const keyOf = () => (S.user ? `sm_config:${S.user.username.toLowerCase()}` : 'sm_config');
  let prefs = { ...DEFAULTS };
  function loadPrefs() {
    const old = store.get(keyOf(), {});
    if (!old.vista && old.letra !== old.portadas) old.vista = old.letra ? 'letra' : 'portada'; // interruptores de la versión anterior
    prefs = { ...DEFAULTS, ...store.get('sm_luz', {}), ...old };
    delete prefs.letra; delete prefs.portadas;
  }
  loadPrefs();
  const moves = () => prefs.move ?? !calm.matches; // sin elegir, se respeta «reducir movimiento» del sistema
  let cover = paletteOf(null), coverImg = null;
  const palette = () => colorsOf(prefs) || cover;
  const seedOf = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  let seed = 0, frames = null, tock = 0, ambient = false;
  const dlg = $('#luz-dialog'), amb = $('#amb');
  const light = new EdgeLight($('#luz'), () => ({ playing: dlg.open || (S.welcomed && !!S.current && !S.pb.paused), pos: S.current && !S.pb.paused ? expectedPos() : performance.now() / 1000, seed }));
  window.__luz = light;

  const real = $('#luz-real');
  const paint = (el) => el.style.setProperty('--p', `${((el.value - el.min) / (el.max - el.min)) * 100}%`);
  const wheel = new Rueda($('#rueda'), () => prefs, (d) => change({ ...d, mode: prefs.mode === 'portada' ? 'tono' : prefs.mode }));
  const RANGES = { thick: '', glow: ' %', react: ' %', sat: ' %', lum: ' %', letraTam: ' %' };
  const CHECKS = ['on', 'sparks', 'move', 'reloj'];
  function change(d) { Object.assign(prefs, d); applyPrefs(true); }
  function applyPrefs(save) {
    light.set({ on: prefs.on, thick: prefs.thick, glow: prefs.glow / 100, react: prefs.react / 100, sparks: prefs.sparks, move: moves() });
    for (const k of CHECKS) $(`#cfg-${k}`).checked = k === 'move' ? moves() : prefs[k];
    for (const [k, unit] of Object.entries(RANGES)) { const el = $(`#cfg-${k}`); el.value = prefs[k]; paint(el); $(`#cfg-${k}-v`).textContent = prefs[k] + unit; }
    for (const b of document.querySelectorAll('#cfg-modo .seg-btn')) { b.classList.toggle('on', b.dataset.modo === prefs.mode); b.setAttribute('aria-pressed', String(b.dataset.modo === prefs.mode)); }
    $('#btn-luz').classList.toggle('on', prefs.on);
    document.body.classList.toggle('con-movimiento', prefs.move === true);
    amb.classList.toggle('sin-reloj', !prefs.reloj);
    for (const v of ['portada', 'letra', 'ambas']) amb.classList.toggle(`ver-${v}`, prefs.vista === v);
    for (const b of document.querySelectorAll('[data-vista]')) { const on = b.dataset.vista === prefs.vista; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    $('#cfg-vista-ayuda').textContent = {
      portada: 'Las portadas en grande, sin letra.',
      letra: 'Karaoke: la letra se busca sola en internet y se va pintando mientras suena.',
      ambas: 'La letra a un lado y las portadas al otro.',
    }[prefs.vista];
    placeKar(true);
    document.body.style.setProperty('--letra', prefs.letraTam / 100);
    paintColors(true);
    if (save) store.set(keyOf(), prefs);
  }
  function paintColors(fast) {
    const list = palette();
    light.colors(list, fast);
    document.body.style.setProperty('--luz-1', `rgb(${list[0]})`);
    frames = coverImg ? makeIcons(coverImg, list) : null;
    if (!dlg.open) return;
    wheel.draw(list);
    const own = prefs.mode !== 'portada';
    if (document.activeElement !== $('#cfg-hex')) $('#cfg-hex').value = toHex(list[0]);
    $('#cfg-datos').textContent = own ? `Tono ${Math.round(prefs.hue)}°${prefs.mode === 'paleta' ? ` · Ángulo ${prefs.angle}°` : ''}` : 'Colores de la portada';
    $('#cfg-ayuda').textContent = {
      portada: 'La luz toma los colores de la imagen que está sonando. Toca la rueda para elegir los tuyos.',
      tono: 'Un solo tono. Arrastra el punto por la rueda o escribe el código del color.',
      paleta: 'Cuatro colores que combinan. El punto grande gira la paleta; los de los lados abren o cierran el ángulo.',
      arcoiris: 'Todos los colores a la vez. Gira el punto para mover el arcoíris.',
    }[prefs.mode];
  }
  for (const k of CHECKS) $(`#cfg-${k}`).addEventListener('change', (e) => change({ [k]: e.target.checked }));
  for (const k of Object.keys(RANGES)) $(`#cfg-${k}`).addEventListener('input', (e) => change({ [k]: Number(e.target.value), ...((k === 'sat' || k === 'lum') && prefs.mode === 'portada' ? { mode: 'tono' } : {}) }));
  for (const b of document.querySelectorAll('#cfg-modo .seg-btn')) b.addEventListener('click', () => change({ mode: b.dataset.modo }));
  for (const b of document.querySelectorAll('[data-vista]')) b.addEventListener('click', () => change({ vista: b.dataset.vista }));
  $('#cfg-hex').addEventListener('input', (e) => { const w = hexToWheel(e.target.value); if (w) change({ ...w, mode: prefs.mode === 'portada' || prefs.mode === 'arcoiris' ? 'tono' : prefs.mode }); });
  $('#cfg-hex').addEventListener('blur', () => paintColors(true));
  $('#cfg-reset').addEventListener('click', () => { const { move } = prefs; prefs = { ...DEFAULTS, move }; applyPrefs(true); });
  $('#btn-luz').addEventListener('click', () => { dlg.showModal(); applyPrefs(false); });
  $('#luz-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => light.wake());
  light.onlisten = (on) => {
    real.textContent = on ? 'Dejar de escuchar' : 'Usar el ritmo real';
    $('#luz-real-hint').textContent = on
      ? 'La luz está oyendo la canción de verdad.'
      : 'Ahora late con un pulso calculado. Para que siga los golpes de la canción, elige esta pestaña y deja marcado «Compartir también el audio». Nada se graba ni se envía.';
  };
  light.onlisten(false);
  if (!canListen()) { real.classList.add('hidden'); $('#luz-real-hint').textContent = 'La luz late con un pulso calculado. El ritmo real funciona en Chrome o Edge en una computadora.'; }
  real.addEventListener('click', async () => {
    if (light.listener) return light.listen(false);
    try { await light.listen(true); dlg.close(); toast('Listo: la luz sigue la canción de verdad.'); }
    catch (e) {
      if (e.message === 'sin-audio') toast('Falta el audio: elige esta pestaña y marca «Compartir también el audio».', 'error');
      else if (e.name !== 'NotAllowedError') toast('Tu navegador no permite escuchar la pestaña.', 'error');
    }
  });
  // Windows o el celular pueden pedir «menos movimiento»: se pregunta una sola vez en vez de dejar la luz quieta sin explicación
  function offerMotion() {
    if (prefs.move !== null || !calm.matches || !prefs.on || store.get('sm_luz_aviso')) return;
    store.set('sm_luz_aviso', true);
    const box = h('div', { class: 'toast toast-accion', role: 'status' }, 'Tu dispositivo pide menos animaciones, por eso la luz está quieta.',
      h('button', { class: 'btn btn-small btn-primary', type: 'button', onclick: () => { change({ move: true }); box.remove(); } }, 'Que se mueva'),
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => { change({ move: false }); box.remove(); } }, 'Dejarla quieta'));
    $('#toasts').append(box);
  }

  // ---------------------------------------------------------------- icono de la pestaña
  const icon = $('link[rel=icon]');
  const plainIcon = icon.href;
  function makeIcons(img, colors) {
    const draw = (ring) => {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d');
      const side = Math.min(img.naturalWidth, img.naturalHeight) || 1;
      g.save(); g.beginPath(); g.arc(32, 32, 24, 0, 7); g.clip();
      g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 8, 8, 48, 48);
      g.restore();
      g.lineWidth = ring; g.strokeStyle = `rgb(${colors[0]})`;
      g.beginPath(); g.arc(32, 32, 31 - ring / 2, 0, 7); g.stroke();
      return c.toDataURL('image/png');
    };
    try { return [draw(3), draw(7)]; } catch { return null; }
  }
  setInterval(() => {
    const want = !S.current || !frames ? plainIcon : S.pb.paused ? frames[0] : frames[tock ^= 1];
    if (icon.href !== want) icon.href = want;
  }, 1000);

  // ---------------------------------------------------------------- letra
  let lyr = { synced: [], plain: '' }, lyrKey = null, line = -2, shift = 0;
  const panel = $('#letra'), note = $('#letra-nota'), kar = $('#kar');
  async function loadLyrics(cur) {
    const key = cur ? `${cur.t}|${cur.a}|${cur.d}` : null;
    if (key === lyrKey) return;
    lyrKey = key; lyr = { synced: [], plain: '' }; shift = 0; line = -2;
    paintLyrics(cur ? 'Buscando la letra…' : 'Cuando suene algo, aquí verás la letra.');
    if (!cur) return;
    let msg = 'No encontré la letra de esta canción.';
    try {
      const r = await fetch(`/api/lyrics?${new URLSearchParams({ t: cur.t, a: cur.a || '', d: cur.d || 0, ...(cur.p === 'youtube' ? { y: cur.r } : {}) })}`);
      if (!r.ok) throw new Error();
      const j = await r.json();
      if (key !== lyrKey) return;
      lyr = { ...j, synced: withBreaks(j.synced) };
    } catch { msg = 'El servicio de letras no respondió.'; lyrKey = key === lyrKey ? null : lyrKey; }
    if (lyrKey === key || lyrKey === null) paintLyrics(msg);
  }
  // Las partes sin voz largas se marcan con ♪ para saber cuándo entrar
  function withBreaks(L) {
    const out = [];
    const singEnd = (l) => l[2] || l[0] + Math.max(1.2, l[1].length * 0.09);
    if (L.length && L[0][0] > 4) out.push([0, '']);
    L.forEach((l, i) => {
      out.push(l);
      if (l[1] && L[i + 1]?.[1] && L[i + 1][0] - singEnd(l) > 6) out.push([singEnd(l) + 0.3, '']);
    });
    return out;
  }
  function paintLyrics(msg) {
    line = -2;
    paintKar(msg);
    panel.scrollTop = 0;
    const has = lyr.synced.length > 0;
    $('#letra-ajuste').classList.toggle('hidden', !has);
    note.classList.toggle('hidden', has || !!lyr.plain);
    note.textContent = msg;
    panel.classList.toggle('fija', !has);
    if (has) {
      panel.replaceChildren(...lyr.synced.map(([at, text]) => h('button', {
        type: 'button', class: 'verso', title: 'Ir a esta parte',
        onclick: () => { if (canControl()) send({ t: 'seek', pos: Math.max(0, at - shift) }); },
      }, text || '♪')));
    } else panel.replaceChildren(...(lyr.plain ? lyr.plain.split('\n').map((x) => h('p', { class: 'verso' }, x || '\u00a0')) : []));
  }
  function moveShift(d) {
    shift = d ? Math.round((shift + d) * 10) / 10 : 0;
    $('#letra-desfase').textContent = $('#amb-desfase').textContent = shift ? `${shift > 0 ? '+' : ''}${shift} s` : 'A tiempo';
  }
  $('#letra-antes').addEventListener('click', () => moveShift(0.5));
  $('#letra-despues').addEventListener('click', () => moveShift(-0.5));
  $('#amb-antes').addEventListener('click', () => moveShift(0.5));
  $('#amb-despues').addEventListener('click', () => moveShift(-0.5));

  // ---------------------------------------------------------------- karaoke (modo ambiente)
  // Cada palabra lleva su copia clara encima, que se destapa de izquierda a derecha.
  let karWords = [], karRow = -2, raf = 0;
  function paintKar(msg) {
    karWords = []; karRow = -2;
    kar.style.transform = '';
    const L = lyr.synced, plain = L.length ? [] : lyr.plain.split('\n').filter((x) => x.trim());
    amb.classList.toggle('hay-letra', !!(L.length || plain.length)); amb.classList.toggle('a-tiempo', !!L.length);
    $('#amb-nota').textContent = L.length ? '' : plain.length ? 'Esta letra no trae tiempos: avanza de forma aproximada.' : msg;
    if (plain.length) { kar.replaceChildren(...plain.map((x) => h('p', {}, x))); return; }
    kar.replaceChildren(...L.map((l, i) => {
      const [at, text] = l, next = L[i + 1]?.[0] ?? (S.current?.d || at + 5);
      let w = l[3];
      if (!w) {
        // Sin tiempos por palabra se reparten según lo largo de cada una
        const bits = text ? text.split(/(?<=\s)/) : ['● ', '● ', '●'];
        const size = bits.reduce((n, x) => n + x.length, 0);
        const span = text ? Math.min(Math.max(0.3, next - at - 0.1), Math.max(1, size * 0.085)) : next - at;
        let sum = 0;
        w = bits.map((x) => { const r = [at + span * sum / size, x]; sum += x.length; return r; });
        w.end = at + span;
      }
      const end = Math.min(w.end || l[2] || next, Math.max(next, at + 0.3));
      const spans = [];
      karWords.push(w.map(([t0, x], k) => {
        const el = h('span', { class: 'pal', dataset: { x: x.trim() } }, x.trim());
        spans.push(el, /\s$/.test(x) ? ' ' : '');
        return { el, t0, t1: Math.max(t0 + 0.06, w[k + 1]?.[0] ?? end), p: -1 };
      }));
      return h('p', { class: text ? '' : 'pausa' }, ...spans);
    }));
  }
  const fillWord = (w, p) => { if (w.p !== p) { w.p = p; w.el.style.setProperty('--f', `${(100 - p * 100).toFixed(1)}%`); } };
  function placeKar(force) {
    const row = kar.children[Math.max(0, karRow)];
    if (!ambient || !row) return;
    if (force) kar.classList.add('ya-mismo');
    kar.style.transform = `translateY(${-(row.offsetTop + row.offsetHeight / 2)}px)`;
    if (force) { void kar.offsetHeight; kar.classList.remove('ya-mismo'); }
  }
  function goKar(i) {
    if (i === karRow) return;
    const jump = Math.abs(i - karRow) > 2;
    karRow = i;
    [...kar.children].forEach((el, k) => { el.classList.toggle('es', k === i); el.classList.toggle('ya', k < i); el.classList.toggle('lejos', Math.abs(k - i) > 3); });
    karWords.forEach((ws, k) => { if (k !== i) for (const w of ws) fillWord(w, k < i ? 1 : 0); });
    placeKar(jump);
  }
  function karFrame() {
    raf = 0;
    if (!ambient) return;
    raf = requestAnimationFrame(karFrame);
    if (prefs.vista === 'portada' || !S.current) return;
    const pos = expectedPos();
    if (!lyr.synced.length) {
      const n = kar.children.length, d = S.current.d;
      if (n && d) goKar(Math.min(n - 1, Math.floor(Math.max(0, pos / d - 0.05) / 0.9 * n)));
      return;
    }
    goKar(Math.max(0, lineAt(pos)));
    for (const w of karWords[karRow] || []) fillWord(w, Math.min(1, Math.max(0, (pos + shift - w.t0) / (w.t1 - w.t0))));
  }
  function lineAt(pos) {
    const L = lyr.synced, t = pos + shift + 0.12;
    let i = -1;
    while (i + 1 < L.length && L[i + 1][0] <= t) i++;
    return i;
  }
  addEventListener('resize', () => placeKar(true));

  function tickLyrics(pos) {
    const L = lyr.synced;
    if (!L.length) return;
    const i = lineAt(pos);
    if (i === line) return;
    const jump = Math.abs(i - line) > 1;
    line = i;
    [...panel.children].forEach((el, k) => { el.classList.toggle('ya', k < i); el.classList.toggle('es', k === i); });
    const el = panel.children[Math.max(0, i)];
    if (el && !panel.matches(':hover')) panel.scrollTo({ top: el.offsetTop - panel.clientHeight * 0.38, behavior: jump ? 'auto' : 'smooth' });
  }

  // ---------------------------------------------------------------- portadas en abanico
  const fan = $('#amb-abanico');
  const past = [];
  let lastItem = null;
  function trackPast(cur) {
    if (lastItem && lastItem.id !== cur?.id) {
      const at = past.findIndex((x) => x.id === lastItem.id);
      if (at >= 0) past.splice(at, 1);
      past.push(lastItem);
      if (past.length > 12) past.shift();
    }
    const again = past.findIndex((x) => x.id === cur?.id);
    if (again >= 0) past.splice(again, 1);
    lastItem = cur;
  }
  function renderFan() {
    if (!ambient) return;
    const queued = new Set(S.queue.map((x) => x.id));
    const before = past.filter((x) => !queued.has(x.id)).slice(-3);
    const all = [...before, ...(S.current ? [S.current] : []), ...S.queue.slice(0, 3)];
    const keep = new Set(all.map((x) => x.id));
    for (const el of [...fan.children]) if (!keep.has(el.dataset.id)) el.remove();
    all.forEach((it, k) => {
      const off = k - before.length;
      let el = [...fan.children].find((x) => x.dataset.id === it.id);
      if (!el) {
        el = h('button', { type: 'button', class: 'carta', dataset: { id: it.id }, 'aria-label': `${it.t}${it.a ? `, ${it.a}` : ''}` },
          it.th ? h('img', { src: it.th, alt: '', crossorigin: 'anonymous', draggable: 'false' }) : h('span', { class: 'carta-sin' }, iconEl('music')),
          h('span', { class: 'carta-t' }, it.t), h('span', { class: 'carta-a' }, it.a || it.s));
        el.addEventListener('click', () => {
          const o = Number(el.dataset.off);
          if (!o || !canControl()) return;
          if (o > 0) send({ t: 'playItem', itemId: it.id });
          else send({ t: 'addItems', items: [it], mode: 'now' });
        });
        fan.append(el);
      }
      el.dataset.off = off;
      el.style.setProperty('--o', off);
      el.style.setProperty('--n', Math.abs(off));
      el.style.zIndex = 10 - Math.abs(off);
    });
  }

  // ---------------------------------------------------------------- modo ambiente
  let idle = 0;
  const wakeUp = () => { amb.classList.remove('quieto'); clearTimeout(idle); idle = setTimeout(() => { if (!amb.querySelector(':focus-visible')) amb.classList.add('quieto'); }, 4000); };
  function setAmbient(on) {
    if (on === ambient) return;
    ambient = on;
    document.body.classList.toggle('ambiente', on);
    amb.classList.toggle('hidden', !on);
    for (const el of [$('.room-top'), $('.side'), $('#now'), $('.transport')]) el.inert = on;
    if (on) {
      document.documentElement.requestFullscreen?.().catch(() => {});
      renderFan(); renderBar(); wakeUp(); tick(expectedPos()); placeKar(true); if (!raf) raf = requestAnimationFrame(karFrame);
    } else {
      clearTimeout(idle);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      $('#btn-ambiente').focus({ preventScroll: true });
    }
  }
  $('#btn-ambiente').addEventListener('click', () => setAmbient(true));
  $('#amb-salir').addEventListener('click', () => setAmbient(false));
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) setAmbient(false); });
  document.addEventListener('keydown', (e) => {
    if (!ambient) return;
    wakeUp();
    if (e.key === 'Escape') setAmbient(false);
    if (e.key === ' ' && !e.target.closest('button')) { e.preventDefault(); $('#btn-play').click(); }
  });
  document.addEventListener('pointermove', () => { if (ambient) wakeUp(); });
  document.addEventListener('pointerdown', () => { if (ambient) wakeUp(); });
  // Los botones de la barra usan los mismos controles de la sala
  for (const [mine, orig] of [['#amb-prev', '#btn-prev'], ['#amb-play', '#btn-play'], ['#amb-next', '#btn-next']]) $(mine).addEventListener('click', () => $(orig).click());

  function renderBar() {
    const cur = S.current;
    $('#amb-play').replaceChildren(iconEl(S.pb.paused || !cur ? 'play' : 'pause'));
    for (const [mine, orig] of [['#amb-prev', '#btn-prev'], ['#amb-play', '#btn-play'], ['#amb-next', '#btn-next']]) $(mine).disabled = $(orig).disabled;
    $('#amb-t').textContent = cur ? cur.t : 'Nada sonando';
    $('#amb-a').textContent = cur ? [cur.a, cur.alt?.s || cur.s].filter(Boolean).join(' · ') : '';
  }

  // ---------------------------------------------------------------- entradas desde la sala
  let coverUrl = null;
  async function onCover(url) {
    if (url === coverUrl) return;
    coverUrl = url;
    const img = await loadCover(url);
    if (url !== coverUrl) return;
    coverImg = img; cover = paletteOf(img);
    paintColors(false);
  }
  function update() {
    whoami();
    const cur = S.current;
    seed = seedOf(cur ? cur.r : '');
    if (cur) offerMotion();
    trackPast(cur);
    onCover(cur?.th || null);
    loadLyrics(cur);
    renderBar(); renderFan(); light.wake();
  }
  function tick(pos) {
    tickLyrics(pos);
    if (!ambient) return;
    const d = S.current?.d || 0;
    $('#amb-avance').style.transform = `scaleX(${d ? Math.min(1, Math.max(0, pos / d)) : 0})`;
    const now = new Date();
    const clock = `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`;
    if ($('#amb-hora').textContent !== clock) {
      $('#amb-hora').textContent = clock;
      $('#amb-dia').textContent = now.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
    }
    $('#amb-tiempo').textContent = S.current ? fmtTime(Math.max(0, d ? Math.min(pos, d) : pos)) : '';
  }
  applyPrefs(false);
  let owner = keyOf();
  function whoami() { if (keyOf() !== owner) { owner = keyOf(); loadPrefs(); applyPrefs(false); } }
  function leave() { setAmbient(false); if (light.listener) light.listen(false); past.length = 0; lastItem = null; update(); }
  return { update, tick, queue: renderFan, transport: renderBar, leave };
}
