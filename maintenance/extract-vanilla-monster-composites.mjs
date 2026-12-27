#!/usr/bin/env node
// Stage 2e: compose static default-state PNGs for multi-part monsters from real animation parts.
// Conservative: every visible default part must resolve to a real monsterpart image+frameGrid and
// use simple offset-only placement. Complex transforms/unknown placeholders cause that monster to
// be skipped, never guessed. Run after extract-vanilla-monster-static-sprites.mjs.
import fs from 'node:fs'; import path from 'node:path'; import vm from 'node:vm'; import os from 'node:os'; import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), project = path.join(here, '..'), python = process.env.VANILLA_PYTHON || 'python';
const root = process.argv[2] || process.env.VANILLA_UNPACK_DIR; if (!root || !fs.existsSync(root)) { console.error('Usage: VANILLA_PYTHON=<python-with-Pillow> node extract-vanilla-monster-composites.mjs <vanilla-unpack-dir>'); process.exit(2); }
function parseLoose(raw) { let s = raw.replace(/^\uFEFF/, '').replace(/\/\*[\s\S]*?\*\//g, ''); s = s.split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join('\n').replace(/,\s*([}\]])/g, '$1'); return JSON.parse(s); }
function walk(dir, ext, out = []) { if (!fs.existsSync(dir)) return out; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, ext, out); else if (e.name.endsWith(ext)) out.push(p); } return out; }
function pngSize(p) { const b = fs.readFileSync(p); return b.length > 24 && b.readUInt32BE(0) === 0x89504e47 ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; }
function rel(p) { return path.relative(root, p).replaceAll('\\', '/'); }
const ctx = { window: {} }; vm.createContext(ctx); for (const f of ['vanilla-creature-catalog.js', 'vanilla-monster-static-sprites.js']) vm.runInContext(fs.readFileSync(path.join(project, 'src', f), 'utf8'), ctx);
const C = ctx.window.STARBOUND_VANILLA_CREATURE_CATALOG, S = ctx.window.STARBOUND_VANILLA_MONSTER_STATIC_SPRITES;
const jobs = [], skipped = {};
for (const m of C.monsters) {
  if (S.entries[m.id]) continue;
  try {
    const dir = path.dirname(path.join(root, m.file)), anim = parseLoose(fs.readFileSync(path.join(root, m.animationFile), 'utf8')), stypes = anim.animatedParts?.stateTypes || {}, parts = anim.animatedParts?.parts || {};
    const states = Object.entries(stypes).sort((a, b) => (a[1].priority || 0) - (b[1].priority || 0)).map(([name, st]) => [name, st.default || Object.keys(st.states || {})[0]]);
    const mparts = []; for (const p of walk(dir, '.monsterpart')) { try { const j = parseLoose(fs.readFileSync(p, 'utf8')); if (j.category === m.id || j.name === m.id) mparts.push({ p, j }); } catch { /* ignore */ } }
    const layers = []; let order = 0, fail = '';
    for (const [partName, part] of Object.entries(parts)) {
      const props = part.properties || {};
      if (['rotation', 'rotationCenter', 'scale', 'xScale', 'yScale', 'skew', 'angle'].some((k) => props[k] !== undefined && Number(props[k]) !== 0 && Number(props[k]) !== 1)) { fail = 'complex-transform:' + partName; break; }
      let tpl = null; for (const [stName, stateName] of states) { const hit = part.partStates?.[stName]?.[stateName]?.properties?.image; if (hit) { tpl = hit; break; } }
      if (!tpl) continue; // inactive secondary state type / hidden default layer
      if (!tpl.includes('<partImage>') || /<(?!partImage>|frame>|directives>)/.test(tpl) || tpl.includes('?')) { fail = 'complex-template:' + partName + ':' + tpl; break; }
      let frameExpr = tpl.includes(':') ? tpl.slice(tpl.indexOf(':') + 1) : ''; frameExpr = frameExpr.replaceAll('<directives>', '').replaceAll('<frame>', '1');
      if (!frameExpr) frameExpr = 'idle.1';
      const mp = mparts.find((x) => x.j.type === partName) || mparts.find((x) => x.j.frames && Object.hasOwn(x.j.frames, partName));
      if (!mp) { fail = 'no-monsterpart:' + partName; break; }
      const keys = Object.keys(mp.j.frames || {}), imgKey = keys.includes(partName) ? partName : keys[0]; if (!imgKey) { fail = 'no-image:' + partName; break; }
      const d = path.dirname(mp.p), imgPath = path.join(d, mp.j.frames[imgKey]), stem = mp.j.frames[imgKey].replace(/\.[^.]+$/, '');
      const fp = [path.join(d, 'default.frames'), path.join(d, stem + '.frames')].find((p) => fs.existsSync(p)); if (!fp || !fs.existsSync(imgPath)) { fail = 'no-frames:' + partName; break; }
      const grid = parseLoose(fs.readFileSync(fp, 'utf8')).frameGrid, [fw, fh] = grid?.size || [], dims = pngSize(imgPath); if (!(fw > 0 && fh > 0 && dims && colsRowsFit(dims, fw, fh, grid))) { fail = 'bad-grid:' + partName; break; }
      let picked = null; for (let r = 0; r < grid.names.length && !picked; r++) for (let c = 0; c < grid.names[r].length; c++) if (grid.names[r][c] === frameExpr) { picked = { sx: c * fw, sy: r * fh }; break; }
      if (!picked) { // no exact named default frame: accept single-frame image only
        const names = grid.names.flat().filter(Boolean); if (names.length !== 1) { fail = 'missing-frame:' + partName + ':' + frameExpr; break; } picked = { sx: 0, sy: 0 };
      }
      const off = Array.isArray(props.offset) ? props.offset : [0, 0]; layers.push({ part: partName, png: imgPath, sx: picked.sx, sy: picked.sy, fw, fh, offset: [Number(off[0]) || 0, Number(off[1]) || 0], zLevel: Number(props.zLevel) || 0, order: order++, sourcePart: rel(mp.p), sourceFrames: rel(fp) });
    }
    if (fail) { skipped[m.id] = fail; continue; }
    if (!layers.length) { skipped[m.id] = 'no-visible-default-parts'; continue; }
    jobs.push({ id: m.id, layers });
  } catch (e) { skipped[m.id] = 'parse:' + String(e.message || e).slice(0, 60); }
}
function colsRowsFit(dims, fw, fh, grid) { return dims[0] % fw === 0 && dims[1] % fh === 0 && Array.isArray(grid.names) && grid.names.every((r) => Array.isArray(r)); }
const tmp = path.join(os.tmpdir(), 'sb-monster-composite-jobs.json'); fs.writeFileSync(tmp, JSON.stringify(jobs));
const py = path.join(here, 'compose-monsterparts.py'), r = spawnSync(python, [py, tmp, path.join(project, 'creature-sprites', 'monsters')], { encoding: 'utf8' }); try { fs.unlinkSync(tmp); } catch {}
if (r.status !== 0) { console.error(r.stderr || r.stdout); process.exit(1); }
let results; try { results = JSON.parse(r.stdout); } catch { console.error('bad python output', r.stdout, r.stderr); process.exit(1); }
let added = 0; for (const x of results) { if (!x.ok) { skipped[x.id] = 'compose:' + x.error; continue; } const job = jobs.find((j) => j.id === x.id); const def = { img: 'creature-sprites/monsters/' + x.id + '.png', fw: x.fw, fh: x.fh, sx: 0, sy: 0, frame: 'static-default', defaultClip: 'static', frameMs: 120, clips: { static: { frameMs: 120, frames: [{ name: 'static-default', sx: 0, sy: 0 }] } }, sheet: { cols: 1, rows: 1, width: x.fw, height: x.fh }, kind: 'monsterpart-composite-static', experimentalComposite: true, animation: C.monsters.find((m) => m.id === x.id).animationFile, parts: job.layers.map((l) => ({ part: l.part, png: rel(l.png), sx: l.sx, sy: l.sy, fw: l.fw, fh: l.fh, offset: l.offset, zLevel: l.zLevel, sourcePart: l.sourcePart, sourceFrames: l.sourceFrames })), composite: { originalBounds: x.original, croppedBounds: x.bbox } }; S.entries[x.id] = def; added++; }
S.extracted = Object.keys(S.entries).length; S.source = 'real vanilla frames/PNG static default frame (classic + single-part + conservative multi-part composition)';
fs.writeFileSync(path.join(project, 'src', 'vanilla-monster-static-sprites.js'), '// Generated by maintenance/extract-vanilla-monster-static-sprites.mjs then extract-vanilla-monster-composites.mjs. Real vanilla static sprites/composites; animated state machines are a later stage.\nwindow.STARBOUND_VANILLA_MONSTER_STATIC_SPRITES = ' + JSON.stringify(S) + ';\n');
const reasons = Object.values(skipped).reduce((a, k) => (a[k.split(':')[0]] = (a[k.split(':')[0]] || 0) + 1, a), {}); console.log(`composite candidates ${jobs.length}; added ${added}; total ${S.extracted}/${C.monsters.length}; skipped ${JSON.stringify(reasons)}`); console.log('composited:', results.filter((x) => x.ok).map((x) => x.id).slice(0, 40).join(', '));
