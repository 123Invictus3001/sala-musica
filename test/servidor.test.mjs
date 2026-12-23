// Prueba del servidor con clientes simulados (usa MOCK_PROVIDERS=1, sin internet).
// Uso: MOCK_PROVIDERS=1 PORT=3111 node server/index.js &   luego   node test/servidor.test.mjs
import WebSocket from 'ws';
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://localhost:3111';
const WS = BASE.replace('http', 'ws') + '/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const ok = (name) => { passed++; console.log('  ✓', name); };

class Client {
  constructor(name) { this.name = name; this.events = []; this.waiters = []; this.state = {}; }
  async connect(room, extra = {}) {
    this.ws = new WebSocket(WS, { headers: { origin: BASE } });
    this.ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      this.events.push(m);
      if (m.t === 'welcome') Object.assign(this.state, { ...m });
      if (m.t === 'queue') this.state.queue = m.queue;
      if (m.t === 'playback') { this.state.pb = m.pb; this.state.current = m.current; }
      if (m.t === 'members') { this.state.members = m.members; this.state.hostKey = m.hostKey; }
      if (m.t === 'settings') Object.assign(this.state, m);
      this.waiters = this.waiters.filter((w) => !(w.pred(m) && (w.res(m), true)));
    });
    await new Promise((res, rej) => { this.ws.on('open', res); this.ws.on('error', rej); });
    this.ws.send(JSON.stringify({ t: 'hello', room, name: this.name, guestId: `guest-${this.name}-12345`, ...extra }));
    return this.wait((m) => m.t === 'welcome');
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  wait(pred, ms = 3000) {
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('timeout esperando evento')), ms);
      this.waiters.push({ pred, res: (m) => { clearTimeout(t); res(m); } });
    });
  }
  close() { this.ws.close(); }
}

const post = (p, body) => fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }).then(async (r) => ({ status: r.status, json: await r.json() }));

console.log('Servidor Sala Musical — pruebas');

// 1. Crear sala
const { json: { code } } = await post('/api/rooms');
assert.match(code, /^[A-Z0-9]{6}$/);
ok(`sala creada (${code})`);

// 2. Dos invitados entran
const ana = new Client('Ana');
const beto = new Client('Beto');
const w1 = await ana.connect(code);
assert.equal(w1.members.length, 1);
assert.equal(w1.members.find((m) => m.host).id, w1.me.id, 'el primero es anfitrión');
assert.equal(w1.me.key, undefined, 'la clave privada no sale del servidor');
assert.equal(w1.hostKey, undefined);
const w2 = await beto.connect(code);
assert.equal(w2.members.length, 2);
assert.equal(w2.members.find((m) => m.host).id, w1.me.id);
ok('invitados entran; el primero es anfitrión');

// 3. Agregar un link (canción) → arranca a sonar para ambos
let started = beto.wait((m) => m.t === 'playback' && m.current);
ana.send({ t: 'addUrl', text: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
const pb = await started;
assert.equal(pb.pb.paused, false);
assert.ok(pb.pb.pos < 0, 'arranque con margen para que todos carguen');
ok('un link de canción empieza a sonar en ambos clientes');

// 4. Playlist de 250 canciones, sin importar el tamaño
ana.send({ t: 'addUrl', text: 'https://www.youtube.com/playlist?list=PLabcdefghijklmnopqrstuvwxyz' });
await sleep(1200);
assert.equal(ana.state.queue.length, 250, `cola completa (hay ${ana.state.queue?.length})`);
assert.equal(beto.state.queue.length, 250);
ok('playlist de 250 canciones se agrega completa y le llega a todos');

// 5. Link que no es válido
const bad = ana.wait((m) => m.t === 'toast');
ana.send({ t: 'addUrl', text: 'https://ejemplo.com/cancion' });
assert.equal((await bad).kind, 'error');
ok('link no reconocido da aviso');

// 6. Cambiar canción afecta a todos
const before = beto.state.current.id;
const changed = beto.wait((m) => m.t === 'playback' && m.current && m.current.id !== before);
ana.send({ t: 'next' });
const after = await changed;
assert.notEqual(after.current.id, before);
ok('siguiente canción cambia para todos');

// 7. Pausa / reanudar / seek
let p = beto.wait((m) => m.t === 'playback' && m.pb.paused);
ana.send({ t: 'pause' });
assert.equal((await p).pb.paused, true);
p = beto.wait((m) => m.t === 'playback' && !m.pb.paused);
ana.send({ t: 'play' });
await p;
p = beto.wait((m) => m.t === 'playback' && m.pb.v > 0 && Math.abs((Date.now() - m.pb.startedAt) / 1000 - 60) < 1.5);
ana.send({ t: 'seek', pos: 60 });
await p;
ok('pausa, reanudar y adelantar se sincronizan');

// 8. Voto sube una canción
const target = ana.state.queue[40];
const reorder = beto.wait((m) => m.t === 'queue' && m.queue[0].id === target.id);
beto.send({ t: 'vote', itemId: target.id });
await reorder;
ok('un voto sube la canción al frente de la cola');

// 9. Charla
const chat = ana.wait((m) => m.t === 'chat' && m.msg.text === 'hola, ¿me escuchan?');
beto.send({ t: 'chat', text: 'hola, ¿me escuchan?' });
const c = await chat;
assert.equal(c.msg.from.name, 'Beto');
ok('mensajes de charla llegan');

// 10. Permisos: solo anfitrión puede quitar canciones ajenas
const mine = ana.state.queue.find((x) => x.by === 'Ana');
beto.send({ t: 'remove', itemId: mine.id });
const err = await beto.wait((m) => m.t === 'toast');
assert.equal(err.kind, 'error');
ok('un invitado no puede quitar canciones de otros');

// 11. Modo "solo anfitrión controla"
ana.send({ t: 'settings', controls: 'host' });
await beto.wait((m) => m.t === 'settings' && m.controls === 'host');
const cur = beto.state.current.id;
beto.send({ t: 'next' });
await sleep(300);
assert.equal(beto.state.current.id, cur, 'Beto ya no puede cambiar la canción');
ana.send({ t: 'settings', controls: 'all' });
await beto.wait((m) => m.t === 'settings' && m.controls === 'all');
ok('modo "solo anfitrión" bloquea los controles de los demás');

// 12. Llamada: señalización solo entre quienes están en la llamada
ana.send({ t: 'voice', inCall: true, muted: false });
await beto.wait((m) => m.t === 'members' && m.members.some((x) => x.inCall));
const aId = ana.state.me.id;
const bId = beto.state.me.id;
let got = null;
ana.wait((m) => m.t === 'signal').then((m) => { got = m; }).catch(() => {});
beto.send({ t: 'signal', to: aId, data: { sdp: 'x' } }); // Beto no está en llamada → se ignora
await sleep(300);
assert.equal(got, null);
beto.send({ t: 'voice', inCall: true, muted: true });
await ana.wait((m) => m.t === 'members' && m.members.filter((x) => x.inCall).length === 2);
const sig = ana.wait((m) => m.t === 'signal');
beto.send({ t: 'signal', to: aId, data: { sdp: 'oferta' } });
const s = await sig;
assert.equal(s.from, bId);
assert.equal(s.data.sdp, 'oferta');
ok('la señalización de voz solo funciona entre quienes están en la llamada');

// 13. Escritura maliciosa: items inválidos se descartan
const q0 = ana.state.queue.length;
ana.send({ t: 'addItems', items: [{ p: 'youtube', r: '"><script>', t: 'x' }, { p: 'soundcloud', r: 'https://evil.com/a', t: 'x' }, { p: 'otro', r: 'abc' }] });
await sleep(400);
assert.equal(ana.state.queue.length, q0);
ok('items con datos peligrosos se rechazan');

// 13b. Ninguna clave privada (guestId) viaja en la cola ni en los miembros
assert.ok(!JSON.stringify([ana.state.queue, beto.state.members]).includes('guest-'), 'no se filtran identificadores privados');
ok('los identificadores privados de invitados no se filtran a los demás');

// 14. Agregar desde el buscador
const found = await fetch(`${BASE}/api/search?source=soundcloud&q=hola`).then((r) => r.json());
assert.equal(found.items.length, 10);
ana.send({ t: 'addItems', items: [found.items[0]], mode: 'next' });
await ana.wait((m) => m.t === 'queue' && m.queue[0].p === 'soundcloud');
ok('resultado del buscador se agrega como "siguiente"');

// 15. Spotify: se reproduce con su equivalente en YouTube
const sp = await fetch(`${BASE}/api/search?source=spotify&q=algo`).then((r) => r.json());
const prep = ana.wait((m) => m.t === 'playback' && m.current?.p === 'spotify' && m.current.alt);
ana.send({ t: 'addItems', items: [sp.items[0]], mode: 'now' });
const sPb = await prep;
assert.equal(sPb.current.alt.p, 'youtube');
ok('canción de Spotify se resuelve a su versión en YouTube');

// 16. Anfitrión se va → hereda otro; tras 20s
ana.close();
await beto.wait((m) => m.t === 'members' && m.members.length === 1);
ok('salir de la sala actualiza a los demás');

// 17. Cuentas
const reg = await post('/api/register', { username: 'victor_test', password: 'secreto123' });
assert.equal(reg.status, 200);
const dup = await post('/api/register', { username: 'victor_test', password: 'secreto123' });
assert.equal(dup.status, 400);
const bad2 = await post('/api/login', { username: 'victor_test', password: 'mala' });
assert.equal(bad2.status, 400);
const good = await post('/api/login', { username: 'Victor_Test', password: 'secreto123' });
assert.equal(good.status, 200);
const me = await fetch(BASE + '/api/me', { headers: { authorization: 'Bearer ' + good.json.token } }).then((r) => r.json());
assert.equal(me.user.username, 'victor_test');
const forged = await fetch(BASE + '/api/me', { headers: { authorization: 'Bearer ' + good.json.token.slice(0, -3) + 'abc' } });
assert.equal(forged.status, 401);
ok('registro, inicio de sesión y token firmado (sin contraseñas en claro)');

// 18. Entrar con cuenta usa el nombre de la cuenta
const luis = new Client('ignorado');
const w3 = await luis.connect(code, { token: good.json.token });
assert.equal(w3.me.name, 'victor_test');
assert.equal(w3.me.guest, false);
ok('entrar con cuenta usa el nombre de usuario');

// 19. Cambiar de plataforma, rescate, radio y letra (en una sala aparte)
{
  const { json: { code: c2 } } = await post('/api/rooms');
  const eva = new Client('Eva');
  await eva.connect(c2);
  const add = (r, t) => eva.send({ t: 'addItems', items: [{ p: 'youtube', s: 'YouTube Music', r, t, a: 'Alguien', d: 200 }] });
  add('aaaaaaaaaaa', 'Uno');
  await eva.wait((m) => m.t === 'playback' && m.current?.t === 'Uno');
  eva.send({ t: 'seek', pos: 90 });
  await eva.wait((m) => m.t === 'playback' && m.pb.pos === 90);
  eva.send({ t: 'switchSource', source: 'soundcloud' });
  const sw = await eva.wait((m) => m.t === 'playback' && m.current?.alt?.p === 'soundcloud');
  assert.ok(sw.pb.pos >= 90 && sw.pb.pos < 95 && !sw.pb.paused);
  eva.send({ t: 'switchSource', source: 'ytmusic' });
  const back = await eva.wait((m) => m.t === 'playback' && m.pb.v > sw.pb.v);
  assert.equal(back.current.alt, undefined);
  assert.ok(back.pb.pos >= 90);
  ok('cambiar de plataforma conserva el segundo y se puede volver');

  eva.send({ t: 'playerError', itemId: back.current.id, code: 150, ref: 'aaaaaaaaaaa' });
  eva.send({ t: 'playerError', itemId: back.current.id, code: 150, ref: 'aaaaaaaaaaa' });
  const res = await eva.wait((m) => m.t === 'playback' && m.pb.v > back.pb.v);
  assert.equal(res.current.id, back.current.id);
  assert.ok(res.current.alt);
  ok('si una plataforma falla, la misma canción sigue en otra');

  for (let i = 0; i < 3; i++) eva.send({ t: 'ended', itemId: res.current.id });
  const rad = await eva.wait((m) => m.t === 'playback' && m.current && m.current.id !== res.current.id);
  assert.match(rad.current.t, /Parecida/);
  await sleep(300);
  assert.equal(eva.state.current.id, rad.current.id, 'varios avisos de fin solo avanzan una vez');
  ok('al acabarse la cola sigue con canciones parecidas');

  eva.send({ t: 'radio', on: false });
  await eva.wait((m) => m.t === 'settings' && m.radio === false);
  eva.send({ t: 'ended', itemId: rad.current.id });
  await eva.wait((m) => m.t === 'playback' && m.current === null);
  ok('con las parecidas apagadas la música termina');

  const ly = await fetch(BASE + '/api/lyrics?t=Uno&a=Alguien&d=200').then((r) => r.json());
  assert.ok(ly.synced.length > 10);
  ok('la letra llega con tiempos');
  eva.close();
}

{
  for (const [ruta, imagen] of [['/', 'vista-inicio.jpg'], ['/r/ABC234', 'vista-sala.jpg']]) {
    const html = await fetch(BASE + ruta).then((r) => r.text());
    const meta = (n) => html.match(new RegExp(`(?:property|name)="${n}" content="([^"]*)"`))?.[1];
    assert.ok(meta('og:title').length < 60 && meta('og:description').length < 150);
    assert.equal(meta('og:url'), BASE + ruta);
    assert.equal(meta('twitter:card'), 'summary_large_image');
    assert.ok(meta('og:image').startsWith(`${BASE}/${imagen}`));
    const img = await fetch(meta('og:image'));
    assert.equal(img.headers.get('content-type'), 'image/jpeg');
    assert.ok((await img.arrayBuffer()).byteLength < 300 * 1024);
  }
  const raro = await fetch(BASE + '/r/%22%3E%3Cscript%3Ex').then((r) => r.text());
  assert.ok(!raro.includes('"><script>x') && raro.includes('Te invitaron a una sala'));
  ok('el link compartido lleva título, descripción e imagen');
}

[beto, luis].forEach((c) => c.close());
console.log(`\n${passed} pruebas pasaron ✔`);
process.exit(0);
