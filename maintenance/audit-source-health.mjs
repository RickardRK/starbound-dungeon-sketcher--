#!/usr/bin/env node
// Lightweight, dependency-free source-health audit for handwritten runtime modules.
// Reports size, declared local functions and zero-reference function candidates. Generated tables
// and browser/DOM event callbacks are intentionally outside this static approximation.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), dir = path.join(here, '..');
const files = process.argv.slice(2).length ? process.argv.slice(2) : ['app.js', 'shipviewer.js', 'shipworld-edit.js', 'shipworld-writer.js', 'shipworld.js', 'render-lighting.js', 'render-export.js', 'starbound-json.js', 'ship-entity-model.js', 'ship-lighting-projector.js', 'dungeon-gpu-tiles.js', 'creature-animation.js', 'creature-structured-fields.js', 'creature-catalog-query.js', 'creature-template-builder.js', 'creature-catalog-ui.js'];
let totalLines = 0, totalDead = 0; console.log('file\tlines\tbytes\tfunctions\tzero-ref');
for (const f of files) {
  const p = path.join(dir, 'src', f), buf = fs.readFileSync(p), s = buf.toString('utf8'), lines = s.split('\n').length; totalLines += lines;
  const names = [...s.matchAll(/^\s*(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/gm)].map((m) => m[1]);
  const dead = names.filter((n) => (s.match(new RegExp('\\b' + n.replace(/[$]/g, '\\$') + '\\b', 'g')) || []).length <= 1); totalDead += dead.length;
  console.log(`${f}\t${lines}\t${buf.length}\t${names.length}\t${dead.length}${dead.length ? ' [' + dead.join(',') + ']' : ''}`);
}
const counts = {}; for (const f of ['shipviewer.js', 'app.js']) { const s = fs.readFileSync(path.join(dir, 'src', f), 'utf8'); for (const [label, re] of [['new Image', /new Image\(\)/g], ['getElementById', /getElementById\(/g], ['querySelector', /querySelector\(/g]]) counts[f + ':' + label] = (s.match(re) || []).length; }
console.log(`TOTAL\t${totalLines}\t\t\t${totalDead}`); console.log('DOM/allocation hotspots:', JSON.stringify(counts));
if (totalDead > 0) { console.error(`Found ${totalDead} zero-reference local function candidate(s); review before removal.`); process.exitCode = 2; }
