// La luz del contorno: un resplandor alrededor de la pantalla con los colores de la portada, que late con la música.
// El navegador no deja oír el audio de YouTube o SoundCloud desde otra página, así que hay dos ritmos:
//   - calculado: un pulso fijo por canción, igual para toda la sala (siempre disponible)
//   - real: si la persona comparte el audio de esta pestaña (Chrome/Edge en PC), se analiza lo que suena de verdad

const VERT = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';
const FRAG = `
precision highp float;
uniform vec2 res; uniform float t, flow, bass, high, amount, thick, glow, sparks, px;
uniform vec3 c0, c1, c2, c3;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
vec3 ramp(float x){ x = fract(x) * 4.;
  if (x < 1.) return mix(c0, c1, smoothstep(0.,1.,x));
  if (x < 2.) return mix(c1, c2, smoothstep(0.,1.,x-1.));
  if (x < 3.) return mix(c2, c3, smoothstep(0.,1.,x-2.));
  return mix(c3, c0, smoothstep(0.,1.,x-3.)); }
void main(){
  vec2 uv = gl_FragCoord.xy, q = uv - res * .5;
  float rad = 18. * px;
  vec2 b = abs(q) - res * .5 + rad;
  float d = -(length(max(b, 0.)) + min(max(b.x, b.y), 0.) - rad);   // distancia al borde, hacia adentro
  float reach = thick * px * (1. + bass * .9);
  if (d > reach * 5.5 + 60. * px) { gl_FragColor = vec4(0.); return; }
  vec2 dir = normalize(q / res + 1e-5);
  float ang = atan(dir.y, dir.x) / 6.28318 + .5;
  vec2 ring = vec2(cos(ang * 6.28318), sin(ang * 6.28318));
  float n = noise(ring * 2.4 + flow * .55) * .65 + noise(ring * 6. - flow * .8) * .35;
  float w = reach * (.35 + n * 1.25);
  float halo = exp(-max(d, 0.) / (w * 1.15)) * (.55 + bass * .55);
  float core = exp(-pow(max(d, 0.) / (2.2 * px + w * .16), 2.)) * (.75 + bass * .5);
  vec3 col = ramp(ang + flow * .06 + n * .22);
  vec3 light = col * halo * glow + mix(col, vec3(1.), .28) * core * glow;
  // chispas que se sueltan del borde
  if (sparks > 0.) {
    float cell = 30. * px;
    vec2 g = uv / cell, id = floor(g), f = fract(g) - .5;
    float r = hash(id), life = fract(r * 7. + t * (.12 + r * .22));
    vec2 off = vec2(hash(id + 3.1), hash(id + 9.7)) - .5;
    float on = step(.8 - high * .18, hash(id + floor(r * 7. + t * (.12 + r * .22))));
    float s = smoothstep(.055, 0., length(f - off * .7)) * sin(life * 3.14159) * on;
    light += mix(col, vec3(1.), .55) * s * exp(-d / (thick * px * 2.6)) * 1.6 * sparks;
  }
  light *= amount;
  light = 1. - exp(-light * 1.5);
  float a = max(light.r, max(light.g, light.b));
  gl_FragColor = vec4(light, a);
}`;

const FALLBACK = [[229, 37, 61], [138, 26, 56], [255, 120, 90], [214, 51, 108]];
export const calm = matchMedia('(prefers-reduced-motion: reduce)');

// ---- colores de la portada ----
function hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, k = mx - mn;
  if (!k) return [0, 0, l];
  const hue = mx === r ? ((g - b) / k + 6) % 6 : mx === g ? (b - r) / k + 2 : (r - g) / k + 4;
  return [hue / 6, k / (1 - Math.abs(2 * l - 1)), l];
}
function rgb(hh, s, l) {
  const f = (n) => { const k = (n + hh * 12) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
}

export function loadCover(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function paletteOf(img) {
  if (!img) return FALLBACK;
  try {
    const c = document.createElement('canvas'); c.width = 48; c.height = 27;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, 48, 27);
    const px = g.getImageData(0, 0, 48, 27).data;
    const bins = Array.from({ length: 18 }, () => ({ w: 0, x: 0, y: 0, s: 0, l: 0 }));
    let grey = 0, total = 0;
    for (let i = 0; i < px.length; i += 4) {
      const [hh, s, l] = hsl(px[i], px[i + 1], px[i + 2]);
      total++;
      if (s < 0.18 || l < 0.08 || l > 0.95) { grey++; continue; }
      const w = s * (1 - Math.abs(l - 0.5) * 1.2), b = bins[Math.floor(hh * 18) % 18];
      b.w += w; b.x += Math.cos(hh * 2 * Math.PI) * w; b.y += Math.sin(hh * 2 * Math.PI) * w; b.s += s * w; b.l += l * w;
    }
    if (grey / total > 0.97) return [[235, 235, 245], [160, 165, 185], [255, 255, 255], [120, 125, 145]]; // portada en blanco y negro
    const top = bins.filter((b) => b.w > 0).sort((a, b) => b.w - a.w);
    const picks = top.filter((b) => b.w > top[0].w * 0.12).slice(0, 4).map((b) => {
      const hh = (Math.atan2(b.y, b.x) / (2 * Math.PI) + 1) % 1;
      return [hh, Math.min(1, Math.max(0.6, (b.s / b.w) * 1.2)), Math.min(0.66, Math.max(0.5, b.l / b.w))];
    });
    // Con un solo color dominante se completa con vecinos cercanos, sin inventar colores ajenos
    for (let i = 0; picks.length < 4; i++) { const [hh, s, l] = picks[i]; picks.push([(hh + (i % 2 ? -0.045 : 0.045) + 1) % 1, s, i % 2 ? Math.min(0.72, l + 0.1) : Math.max(0.42, l - 0.1)]); }
    return picks.map((p) => rgb(...p));
  } catch { return FALLBACK; }
}

// ---- ritmo real ----
export const canListen = () => !!navigator.mediaDevices?.getDisplayMedia && !matchMedia('(pointer: coarse)').matches;

class Listener {
  async start(onStop) {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 1 }, audio: { suppressLocalAudioPlayback: false, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      preferCurrentTab: true, selfBrowserSurface: 'include', systemAudio: 'include',
    });
    this.stream = stream;
    const track = stream.getAudioTracks()[0];
    if (!track) { this.stop(); throw new Error('sin-audio'); }
    this.ctx = new AudioContext();
    this.an = this.ctx.createAnalyser();
    this.an.fftSize = 1024; this.an.smoothingTimeConstant = 0.35;
    this.src = this.ctx.createMediaStreamSource(new MediaStream([track])); // guardada: si no, el navegador puede desecharla
    this.src.connect(this.an);
    this.ctx.resume();
    this.buf = new Uint8Array(this.an.frequencyBinCount);
    this.floor = 0.2; this.peak = 0.5;
    stream.getTracks().forEach((x) => x.addEventListener('ended', () => { if (this.stream) { this.stop(); onStop(); } }));
  }
  read() {
    this.an.getByteFrequencyData(this.buf);
    const hz = this.ctx.sampleRate / 1024;
    const avg = (a, b) => { let s = 0, n = 0; for (let i = Math.max(1, Math.round(a / hz)); i <= b / hz; i++, n++) s += this.buf[i]; return n ? s / n / 255 : 0; };
    const low = avg(35, 150), hi = avg(2500, 9000);
    // Se ajusta solo al volumen: lo que cuenta es cuánto sobresale el golpe
    this.floor += (low - this.floor) * (low < this.floor ? 0.12 : 0.006);
    this.peak = Math.max(this.peak * 0.9985, low, this.floor + 0.08);
    return { bass: low < 0.03 ? 0 : Math.max(0, (low - this.floor) / (this.peak - this.floor)), high: Math.min(1, hi * 2) };
  }
  stop() { const s = this.stream; this.stream = null; s?.getTracks().forEach((x) => x.stop()); this.ctx?.close().catch(() => {}); }
}

export class EdgeLight {
  // state(): { playing, pos, seed } de lo que suena ahora
  constructor(canvas, state) {
    this.canvas = canvas; this.state = state;
    this.opts = { on: true, thick: 17, glow: 1, sparks: true, move: !calm.matches, react: 1 };
    this.cur = FALLBACK.map((c) => [...c]); this.target = FALLBACK;
    this.amount = 0; this.bass = 0; this.high = 0; this.flow = 0; this.raf = 0; this.listener = null;
    this.onlisten = () => {};
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
    if (gl && this.setup(gl)) this.gl = gl;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(this.raf); this.raf = 0; this.gl = null; });
    canvas.addEventListener('webglcontextrestored', () => { if (this.setup(gl)) { this.gl = gl; this.wake(); } });
    addEventListener('resize', () => this.wake());
    document.addEventListener('visibilitychange', () => this.wake());
  }
  setup(gl) {
    const pr = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(pr, s);
    }
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { console.warn('Luz:', gl.getProgramInfoLog(pr)); return false; }
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(pr, 'p');
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    this.u = {};
    for (const n of ['res', 't', 'flow', 'bass', 'high', 'amount', 'thick', 'glow', 'sparks', 'px', 'c0', 'c1', 'c2', 'c3']) this.u[n] = gl.getUniformLocation(pr, n);
    return true;
  }
  set(opts) { Object.assign(this.opts, opts); this.wake(); }
  colors(list, fast = false) { this.target = list; this.rate = fast ? 14 : 1.6; this.wake(); }
  wake() { if (!this.raf && this.gl && !document.hidden) { this.last = performance.now(); this.raf = requestAnimationFrame((n) => this.frame(n)); } }

  // Pulso calculado: el tempo sale de la canción y sigue su posición, así toda la sala late igual
  fakeBeat({ pos, seed }) {
    const beat = Math.max(0, pos) * ((92 + (seed % 36)) / 60);
    const k = Math.exp(-(beat % 1) * 4.2), strong = Math.floor(beat) % 4 === 0 ? 1 : 0.68;
    const phrase = 0.72 + 0.28 * Math.sin(beat / 16 + seed);
    return { bass: k * strong * phrase, high: 0.3 + 0.3 * Math.exp(-((beat * 2) % 1) * 5) };
  }
  frame(now) {
    this.raf = 0;
    const { gl, u, opts } = this;
    if (!gl || document.hidden) return;
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000)); this.last = now;
    const st = this.state();
    const show = opts.on && st.playing;
    this.amount += ((show ? 1 : 0) - this.amount) * (1 - Math.exp(-dt * (show ? 2.5 : 1.8)));
    const beat = !show || !opts.move ? { bass: 0.25, high: 0.2 } : this.listener ? this.listener.read() : this.fakeBeat(st);
    this.bass += (beat.bass - this.bass) * (1 - Math.exp(-dt * (beat.bass > this.bass ? 38 : 9)));
    this.high += (beat.high - this.high) * (1 - Math.exp(-dt * 12));
    if (opts.move) this.flow += dt * (0.35 + this.bass * 1.7) * this.amount;
    const mix = 1 - Math.exp(-dt * (this.rate || 1.6));
    this.cur.forEach((c, i) => c.forEach((v, j) => { c[j] = v + (this.target[i][j] - v) * mix; }));

    // Media resolución: es un resplandor difuso, no se nota y gasta la cuarta parte
    const px = Math.min(devicePixelRatio || 1, 2) * 0.5;
    const w = Math.max(1, Math.round(innerWidth * px)), hh = Math.max(1, Math.round(innerHeight * px));
    if (this.canvas.width !== w || this.canvas.height !== hh) { this.canvas.width = w; this.canvas.height = hh; gl.viewport(0, 0, w, hh); }
    gl.uniform2f(u.res, w, hh);
    gl.uniform1f(u.t, !opts.move ? 0 : (now / 1000) % 1000); gl.uniform1f(u.flow, this.flow); gl.uniform1f(u.px, px);
    gl.uniform1f(u.bass, this.bass * opts.react); gl.uniform1f(u.high, this.high); gl.uniform1f(u.amount, this.amount);
    gl.uniform1f(u.thick, opts.thick * Math.min(1, Math.max(0.45, innerWidth / 1100))); gl.uniform1f(u.glow, opts.glow); gl.uniform1f(u.sparks, opts.sparks && opts.move ? 1 : 0);
    this.cur.forEach((c, i) => gl.uniform3f(u[`c${i}`], (c[0] / 255) ** 1.3, (c[1] / 255) ** 1.3, (c[2] / 255) ** 1.3));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // En pausa se apaga y deja de dibujar del todo
    if (show || this.amount > 0.004) this.raf = requestAnimationFrame((n) => this.frame(n));
    else { this.amount = 0; gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
  }
  async listen(on) {
    if (!on) { this.listener?.stop(); this.listener = null; this.onlisten(false); return; }
    const l = new Listener();
    await l.start(() => { this.listener = null; this.onlisten(false); });
    this.listener = l; this.onlisten(true); this.wake();
  }
}
