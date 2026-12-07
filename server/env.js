// Lee el archivo .env (si existe) y lo mete en process.env sin pisar lo que ya esté definido.
// Se importa primero en index.js para que lo demás ya encuentre las llaves.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');
try {
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    const value = m[2].replace(/^(["'])(.*)\1$/, '$2').trim();
    if (value && !(m[1] in process.env)) process.env[m[1]] = value;
  }
} catch { /* no hay .env: no pasa nada */ }
