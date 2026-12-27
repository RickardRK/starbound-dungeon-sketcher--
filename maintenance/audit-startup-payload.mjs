#!/usr/bin/env node
// Static audit of synchronous script payload declared by index.html (raw + gzip sizes).
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), dir = path.join(here, '..'), html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const srcs = [...html.matchAll(/<script\b[^>]*\bsrc="([^"?#]+)(?:\?[^"]*)?"/gi)].map((m) => m[1]);
const rows = []; let raw = 0, gz = 0;
for (const rel of srcs) { const p = path.join(dir, rel); if (!fs.existsSync(p)) { rows.push({ rel, raw: -1, gz: -1 }); continue; } const b = fs.readFileSync(p), g = zlib.gzipSync(b, { level: 6 }).length; raw += b.length; gz += g; rows.push({ rel, raw: b.length, gz: g }); }
rows.sort((a, b) => b.raw - a.raw); console.log('sync scripts:', rows.length); console.log('raw MiB:', (raw / 1048576).toFixed(2), 'gzip MiB:', (gz / 1048576).toFixed(2)); console.log('top synchronous payloads:'); for (const r of rows.slice(0, 14)) console.log(String((r.raw / 1048576).toFixed(2)).padStart(6) + ' MiB raw  ' + String((r.gz / 1048576).toFixed(2)).padStart(6) + ' MiB gzip  ' + r.rel);
if (process.argv.includes('--json')) console.log(JSON.stringify({ scripts: rows.length, raw, gzip: gz, rows }));
