// Cuentas sencillas: usuario + contraseña (scrypt) guardadas en data/users.json.
// Los invitados no pasan por aquí: solo eligen un nombre.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SECRET_FILE = path.join(DATA_DIR, 'secret.key');

let users = {};
try { users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')); } catch { users = {}; }

// En la nube conviene fijarla con AUTH_SECRET para que las sesiones sobrevivan a un reinicio.
let secret = process.env.AUTH_SECRET;
if (!secret || secret.length < 32) try { secret = fs.readFileSync(SECRET_FILE, 'utf8').trim(); } catch { /* se crea abajo */ }
if (!secret || secret.length < 32) {
  secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(SECRET_FILE, secret, { mode: 0o600 });
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = USERS_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(users, null, 2));
    fs.renameSync(tmp, USERS_FILE);
  }, 100);
}

const COLORS = ['#e5484d', '#d6336c', '#c2255c', '#ff6b6b', '#f08c00', '#e8590c', '#ae3ec9', '#9c36b5', '#d9480f', '#fa5252'];
export const randomColor = () => COLORS[Math.floor(Math.random() * COLORS.length)];

const hashPassword = (password, salt) => crypto.scryptSync(password, salt, 64).toString('hex');
const USERNAME = /^[A-Za-z0-9_.-]{3,20}$/;

function sign(payload) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

export function makeToken(username) {
  const exp = Date.now() + 60 * 24 * 3600 * 1000; // 60 días
  const payload = `${username}.${exp}`;
  return `${payload}.${sign(payload)}`;
}

export function verifyToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length < 3) return null;
  const sig = parts.pop();
  const payload = parts.join('.');
  const good = sign(payload);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  const exp = Number(parts.pop());
  const username = parts.join('.');
  if (!exp || exp < Date.now()) return null;
  const u = users[username.toLowerCase()];
  return u ? { username: u.username, color: u.color } : null;
}

export function register(username, password) {
  username = String(username || '').trim();
  password = String(password || '');
  if (!USERNAME.test(username)) throw new Error('El usuario debe tener de 3 a 20 caracteres (letras, números, _ . -)');
  if (password.length < 6 || password.length > 100) throw new Error('La contraseña debe tener al menos 6 caracteres');
  const k = username.toLowerCase();
  if (users[k]) throw new Error('Ese usuario ya existe');
  const salt = crypto.randomBytes(16).toString('hex');
  users[k] = { username, salt, hash: hashPassword(password, salt), color: randomColor(), createdAt: Date.now() };
  save();
  return { token: makeToken(username), user: { username, color: users[k].color } };
}

export function login(username, password) {
  const u = users[String(username || '').trim().toLowerCase()];
  const fail = new Error('Usuario o contraseña incorrectos');
  if (!u) throw fail;
  const given = Buffer.from(hashPassword(String(password || ''), u.salt), 'hex');
  const real = Buffer.from(u.hash, 'hex');
  if (given.length !== real.length || !crypto.timingSafeEqual(given, real)) throw fail;
  return { token: makeToken(u.username), user: { username: u.username, color: u.color } };
}
