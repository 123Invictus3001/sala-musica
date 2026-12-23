// Rueda de colores como la de los pintores (rojo, naranja, amarillo, verde, azul, violeta) y las paletas que salen de ella.

// grado en la rueda -> matiz de pantalla
const MAP = [[0, 0], [30, 28], [60, 40], [90, 52], [120, 60], [150, 80], [180, 120], [210, 180], [240, 218], [270, 250], [300, 280], [330, 320], [360, 360]];
const wrap = (d) => ((d % 360) + 360) % 360;
function walk(x, from, to) {
  for (let i = 1; i < MAP.length; i++) {
    const a = MAP[i - 1], b = MAP[i];
    if (x <= b[from]) return a[to] + ((x - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
  }
  return 0;
}
export const wheelToHue = (d) => walk(wrap(d), 0, 1);
export const hueToWheel = (hh) => walk(wrap(hh), 1, 0);

export function hslToRgb(hh, s, l) {
  s /= 100; l /= 100;
  const f = (n) => { const k = (n + hh / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
}
export const toHex = (c) => c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
export function hexToWheel(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, k = mx - mn;
  const hh = !k ? 0 : mx === r ? ((g - b) / k + 6) % 6 : mx === g ? (b - r) / k + 2 : (r - g) / k + 4;
  return { hue: hueToWheel(hh * 60), sat: k ? Math.round((k / (1 - Math.abs(2 * l - 1))) * 100) : 0, lum: Math.round(l * 100) };
}

// p: { mode: 'portada'|'tono'|'paleta'|'arcoiris', hue, angle, sat, lum } -> 4 colores, o null si manda la portada
export function colorsOf(p) {
  const c = (deg, dl = 0) => hslToRgb(wheelToHue(deg), p.sat, Math.min(92, Math.max(12, p.lum + dl)));
  if (p.mode === 'tono') return [c(p.hue), c(p.hue, -12), c(p.hue), c(p.hue, 12)];
  if (p.mode === 'paleta') return [c(p.hue), c(p.hue + p.angle), c(p.hue + 180), c(p.hue - p.angle)];
  if (p.mode === 'arcoiris') return [0, 105, 205, 285].map((d) => c(d + p.hue));
  return null;
}

const clampAngle = (a) => Math.min(120, Math.max(10, Math.round(a)));

export class Rueda {
  // get() devuelve las preferencias; change({hue, angle}) avisa lo que se movió
  constructor(canvas, get, change) {
    this.c = canvas; this.get = get; this.change = change; this.grab = null;
    canvas.addEventListener('pointerdown', (e) => {
      const at = this.at(e);
      if (at.r > 1.1 || at.r < 0.38) return;
      const p = get();
      let best = null, near = 0.2;
      for (const k of this.handles()) { const d = Math.hypot(at.x - k.x, at.y - k.y); if (d < near) { near = d; best = k; } }
      this.grab = best ? best.id : 'base';
      this.last = at.deg; this.start = wrap(at.deg - p.hue) > 180 ? -1 : 1;
      canvas.setPointerCapture(e.pointerId);
      if (!best) this.move(at);
    });
    canvas.addEventListener('pointermove', (e) => { if (this.grab) this.move(this.at(e)); });
    for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, () => { this.grab = null; });
    canvas.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const p = get();
      if (e.shiftKey) change({ angle: clampAngle(p.angle + step * 3) }); else change({ hue: wrap(Math.round(p.hue) + step * 3) });
    });
  }
  at(e) {
    const b = this.c.getBoundingClientRect(), R = b.width / 2 * 0.94;
    const x = (e.clientX - b.left - b.width / 2) / R, y = (e.clientY - b.top - b.height / 2) / R;
    return { x, y, r: Math.hypot(x, y), deg: wrap(Math.atan2(x, -y) * 180 / Math.PI) };
  }
  move({ deg }) {
    const p = this.get();
    if (this.grab === 'base') this.change({ hue: Math.round(deg) % 360 });
    else if (this.grab === 'opuesto') this.change({ hue: wrap(Math.round(deg) + 180) });
    else {
      const away = wrap((this.grab === 'mas' ? 1 : -1) * (deg - p.hue));
      if (away <= 180) this.change({ angle: clampAngle(away) });
    }
  }
  handles() {
    const p = this.get(), at = (id, deg) => ({ id, deg, x: Math.sin(deg * Math.PI / 180) * 0.7, y: -Math.cos(deg * Math.PI / 180) * 0.7 });
    const base = at('base', p.hue);
    return p.mode === 'paleta' ? [at('opuesto', p.hue + 180), at('mas', p.hue + p.angle), at('menos', p.hue - p.angle), base] : [base];
  }
  draw(colors) {
    const dpr = Math.min(devicePixelRatio || 1, 2), size = Math.round((this.c.clientWidth || 240) * dpr);
    if (this.c.width !== size) this.c.width = this.c.height = size;
    const g = this.c.getContext('2d'), m = size / 2, R = m * 0.94, p = this.get(), off = p.mode === 'portada';
    g.clearRect(0, 0, size, size);
    g.save();
    g.translate(m, m);
    g.globalAlpha = off ? 0.3 : 1;
    const cone = g.createConicGradient(-Math.PI / 2, 0, 0);
    for (let d = 0; d <= 360; d += 6) cone.addColorStop(d / 360, `rgb(${hslToRgb(d === 360 ? 0 : wheelToHue(d), p.sat, p.lum)})`);
    g.beginPath(); g.arc(0, 0, R, 0, 7); g.arc(0, 0, R * 0.42, 7, 0, true); g.fillStyle = cone; g.fill('evenodd');
    // aro guía con marcas
    g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = dpr;
    g.beginPath(); g.arc(0, 0, R * 0.7, 0, 7); g.stroke();
    for (let d = 0; d < 360; d += 15) { const a = d * Math.PI / 180, q = d % 45 ? 0.66 : 0.63; g.beginPath(); g.moveTo(Math.sin(a) * R * q, -Math.cos(a) * R * q); g.lineTo(Math.sin(a) * R * 0.7, -Math.cos(a) * R * 0.7); g.stroke(); }
    g.globalAlpha = 1;
    // centro: los colores que se están usando
    const list = p.mode === 'tono' ? [colors[0]] : colors;
    list.forEach((c, i) => { const w = Math.PI * 2 / list.length; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, R * 0.36, -Math.PI / 2 - w / 2 + i * w, -Math.PI / 2 + w / 2 + i * w + 0.01); g.fillStyle = `rgb(${c})`; g.fill(); });
    if (!off) for (const k of this.handles()) {
      const main = k.id === 'base';
      g.beginPath(); g.arc(k.x * R, k.y * R, (main ? 10 : 7) * dpr, 0, 7);
      g.fillStyle = `rgb(${hslToRgb(wheelToHue(k.deg), p.sat, p.lum)})`; g.fill();
      g.lineWidth = (main ? 3.5 : 2.5) * dpr; g.strokeStyle = '#fff'; g.stroke();
      g.lineWidth = dpr; g.strokeStyle = 'rgba(0,0,0,.55)'; g.beginPath(); g.arc(k.x * R, k.y * R, ((main ? 10 : 7) + (main ? 2.2 : 1.7)) * dpr, 0, 7); g.stroke();
    }
    g.restore();
    this.c.setAttribute('aria-valuenow', String(Math.round(p.hue)));
    this.c.setAttribute('aria-valuetext', `${Math.round(p.hue)} grados, color ${toHex(colors[0])}`);
  }
}
