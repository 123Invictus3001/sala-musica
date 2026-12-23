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
    reloj: true, letra: true, portadas: true, letraTam: 100,
  };
  const keyOf = () => (S.user ? `sm_config:${S.user.username.toLowerCase()}` : 'sm_config');
  let prefs = { ...DEFAULTS };
  function loadPrefs() { prefs = { ...DEFAULTS, ...store.get('sm_luz', {}), ...store.get(keyOf(), {}) }; }
  loadPrefs();
  const moves = () => prefs.move ?? !calm.matches; // sin elegir, se respeta «reducir movimiento» del sistema
  let cover = paletteOf(null), coverImg = null;
  const palette = () => colorsOf(prefs) || cover;
  const seedOf = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  let seed = 0, frames = null, tock = 0;
  const dlg = $('#luz-dialog'), amb = $('#amb');
  const light = new EdgeLight($('#luz'), () => ({ playing: dlg.open || (S.welcomed && !!S.current && !S.pb.paused), pos: S.current && !S.pb.paused ? expectedPos() : performance.now() / 1000, seed }));
  window.__luz = light;

  const real = $('#luz-real');
  const paint = (el) => el.style.setProperty('--p', `${((el.value - el.min) / (el.max - el.min)) * 100}%`);
  const wheel = new Rueda($('#rueda'), () => prefs, (d) => change({ ...d, mode: prefs.mode === 'portada' ? 'tono' : prefs.mode }));
  const RANGES = { thick: '', glow: ' %', react: ' %', sat: ' %', lum: ' %', letraTam: ' %' };
  const CHECKS = ['on', 'sparks', 'move', 'reloj', 'letra', 'portadas'];
  function change(d) { Object.assign(prefs, d); applyPrefs(true); }
  function applyPrefs(save) {
    light.set({ on: prefs.on, thick: prefs.thick, glow: prefs.glow / 100, react: prefs.react / 100, sparks: prefs.sparks, move: moves() });
    for (const k of CHECKS) $(`#cfg-${k}`).checked = k === 'move' ? moves() : prefs[k];
    for (const [k, unit] of Object.entries(RANGES)) { const el = $(`#cfg-${k}`); el.value = prefs[k]; paint(el); $(`#cfg-${k}-v`).textContent = prefs[k] + unit; }
    for (const b of document.querySelectorAll('#cfg-modo .seg-btn')) { b.classList.toggle('on', b.dataset.modo === prefs.mode); b.setAttribute('aria-pressed', String(b.dataset.modo === prefs.mode)); }
    $('#btn-luz').classList.toggle('on', prefs.on);
    document.body.classList.toggle('con-movimiento', prefs.move === true);
    amb.classList.toggle('sin-reloj', !prefs.reloj); amb.classList.toggle('sin-letra', !prefs.letra); amb.classList.toggle('sin-portadas', !prefs.portadas);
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
  const panel = $('#letra'), note = $('#letra-nota'), big = $('#amb-letra');
  async function loadLyrics(cur) {
    const key = cur ? `${cur.t}|${cur.a}|${cur.d}` : null;
    if (key === lyrKey) return;
    lyrKey = key; lyr = { synced: [], plain: '' }; shift = 0; line = -2;
    paintLyrics(cur ? 'Buscando la letra…' : 'Cuando suene algo, aquí verás la letra.');
    if (!cur) return;
    let msg = 'No encontré la letra de esta canción.';
    try {
      const r = await fetch(`/api/lyrics?${new URLSearchParams({ t: cur.t, a: cur.a || '', d: cur.d || 0 })}`);
      if (!r.ok) throw new Error();
      const j = await r.json();
      if (key !== lyrKey) return;
      lyr = j;
    } catch { msg = 'El servicio de letras no respondió.'; lyrKey = key === lyrKey ? null : lyrKey; }
    if (lyrKey === key || lyrKey === null) paintLyrics(msg);
  }
  function paintLyrics(msg) {
    line = -2;
    big.replaceChildren();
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
    $('#letra-desfase').textContent = shift ? `${shift > 0 ? '+' : ''}${shift} s` : 'A tiempo';
  }
  $('#letra-antes').addEventListener('click', () => moveShift(0.5));
  $('#letra-despues').addEventListener('click', () => moveShift(-0.5));

  function tickLyrics(pos) {
    const L = lyr.synced;
    if (!L.length) return;
    const t = pos + shift + 0.2;
    let i = -1;
    while (i + 1 < L.length && L[i + 1][0] <= t) i++;
    if (i === line) return;
    const jump = Math.abs(i - line) > 1;
    line = i;
    [...panel.children].forEach((el, k) => { el.classList.toggle('ya', k < i); el.classList.toggle('es', k === i); });
    const el = panel.children[Math.max(0, i)];
    if (el && !panel.matches(':hover')) panel.scrollTo({ top: el.offsetTop - panel.clientHeight * 0.38, behavior: jump ? 'auto' : 'smooth' });
    big.replaceChildren(...[i - 1, i, i + 1].map((k) => h('p', { class: k === i ? 'es' : k < i ? 'ya' : '' }, L[k] ? L[k][1] || '♪' : '\u00a0')));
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
  let ambient = false, idle = 0;
  const wakeUp = () => { amb.classList.remove('quieto'); clearTimeout(idle); idle = setTimeout(() => { if (!amb.querySelector(':focus-visible')) amb.classList.add('quieto'); }, 4000); };
  function setAmbient(on) {
    if (on === ambient) return;
    ambient = on;
    document.body.classList.toggle('ambiente', on);
    amb.classList.toggle('hidden', !on);
    for (const el of [$('.room-top'), $('.side'), $('#now'), $('.transport')]) el.inert = on;
    if (on) {
      document.documentElement.requestFullscreen?.().catch(() => {});
      renderFan(); renderBar(); wakeUp(); tick(expectedPos());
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
