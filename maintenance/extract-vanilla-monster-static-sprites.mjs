#!/usr/bin/env node
// Stage 2b: extract real static default sprites for vanilla monsters.
//  - classic-frames: <animation>.frames + <animation>.png beside the animation.
//  - monsterpart-static: one matched .monsterpart whose single image has a real frameGrid.
// Multi-part / multi-image / special renderers are intentionally skipped instead of faked.
import fs from 'node:fs'; import path from 'node:path'; import vm from 'node:vm'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), project = path.join(here, '..');
const root = process.argv[2] || process.env.VANILLA_UNPACK_DIR; if (!root || !fs.existsSync(root)) { console.error('Usage: node extract-vanilla-monster-static-sprites.mjs <vanilla-unpack-dir>'); process.exit(2); }
const ctx = { window: {} }; vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(project, 'src', 'vanilla-creature-catalog.js'), 'utf8'), ctx);
const monsters = ctx.window.STARBOUND_VANILLA_CREATURE_CATALOG.monsters;
function parseLoose(raw) { let s = raw.replace(/^\uFEFF/, '').replace(/\/\*[\s\S]*?\*\//g, ''); s = s.split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join('\n').replace(/,\s*([}\]])/g, '$1'); return JSON.parse(s); }
function pngSize(buf) { if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null; return [buf.readUInt32BE(16), buf.readUInt32BE(20)]; }
function walk(dir, ext, out = []) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, ext, out); else if (e.name.endsWith(ext)) out.push(p); } return out; }
function relRoot(p) { return path.relative(root, p).replaceAll('\\', '/'); }
function pickIdle(grid, fw, fh, cols, rows) {
  const flat = []; for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const name = grid.names?.[r]?.[c]; if (typeof name === 'string' && name) flat.push({ name, c, r }); }
  if (!flat.length) return null;
  return flat.find((f) => /(^|\.)idle\.1$/.test(f.name)) || flat.find((f) => /(^|\.)idle(\.|$)/.test(f.name)) || flat.find((f) => /idle/i.test(f.name)) || flat.find((f) => !/hurt|death|stun|glitch/i.test(f.name)) || flat[0];
}
function buildClips(grid, fw, fh, timing) {
  const clips = {};
  for (let r = 0; r < grid.dimensions[1]; r++) for (let c = 0; c < grid.dimensions[0]; c++) {
    const name = grid.names?.[r]?.[c]; if (typeof name !== 'string' || !name) continue;
    const base = name.replace(/\.\d+$/, '') || name;
    (clips[base] ||= { frameMs: Math.max(20, Number(timing[base]) || 120), frames: [] }).frames.push({ name, sx: c * fw, sy: r * fh });
  }
  return clips;
}
const outDir = path.join(project, 'creature-sprites', 'monsters'); fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true });
const entries = {}, skipped = {};
for (const m of monsters) {
  const safe = m.id.replace(/[^a-z0-9_-]/gi, '_'), frameRel = m.animationFile.replace(/\.animation$/i, '.frames'), pngRel = m.animationFile.replace(/\.animation$/i, '.png');
  const candidates = [];
  if (fs.existsSync(path.join(root, frameRel)) && fs.existsSync(path.join(root, pngRel))) candidates.push({ kind: 'classic-frames', pngPath: path.join(root, pngRel), framesPath: path.join(root, frameRel), animation: m.animationFile, frames: frameRel });
  // Modern single-part static fallback. Only one matched monsterpart with exactly one image is
  // accepted; multi-part monsters need composition/state evaluation and remain for a later stage.
  const dir = path.dirname(path.join(root, m.file)), matched = [];
  for (const part of walk(dir, '.monsterpart')) { try { const j = parseLoose(fs.readFileSync(part, 'utf8')); if (j.category === m.id || j.name === m.id) matched.push({ part, j }); } catch { /* ignore unrelated malformed source */ } }
  if (matched.length === 1) {
    const { part, j } = matched[0], keys = Object.keys(j.frames || {});
    // Safe partial extraction: only omit emissive/visual overlay layers when a complete primary
    // "body" sheet is present and every other layer is a fullbright/no-bright/eyes/aura overlay.
    const overlayOnly = keys.length > 1 && /^body$/i.test(keys[0]) && keys.slice(1).every((k) => /^(body)?(fullbright|nobright)$|^eyes$|^aura$/i.test(k));
    if (keys.length === 1 || overlayOnly) {
      const imgKey = keys[0], imgName = j.frames[imgKey], d = path.dirname(part), imgPath = path.join(d, imgName), stem = imgName.replace(/\.[^.]+$/, '');
      const frameCandidates = [path.join(d, 'default.frames'), path.join(d, stem + '.frames'), part.replace(/\.monsterpart$/i, '.frames')];
      const framesPath = frameCandidates.find((p) => fs.existsSync(p));
      if (fs.existsSync(imgPath) && framesPath) candidates.push({ kind: overlayOnly ? 'monsterpart-primary-body' : 'monsterpart-static', pngPath: imgPath, framesPath, animation: m.animationFile, frames: relRoot(framesPath), part: relRoot(part), partType: j.type || '', partial: overlayOnly, omittedLayers: overlayOnly ? keys.slice(1) : [] });
    }
  }
  let picked = null, reason = 'no-classic-frames';
  for (const c of candidates) {
    let grid; try { grid = parseLoose(fs.readFileSync(c.framesPath, 'utf8')).frameGrid; } catch { reason = 'frames-parse'; continue; }
    const [fw, fh] = grid?.size || [], buf = fs.readFileSync(c.pngPath), dims = pngSize(buf);
    // Actual PNG extent is authoritative: some vanilla frame files declare padded dimensions
    // (e.g. cellcritter says 8×2 while the real 96×22 sheet is 4×2 cells). Only accept exact
    // whole-cell sheets whose named rows fit.
    if (!(fw > 0 && fh > 0 && dims && dims[0] % fw === 0 && dims[1] % fh === 0)) { reason = 'invalid-frame-grid'; continue; }
    const cols = dims[0] / fw, rows = dims[1] / fh;
    if (!(cols > 0 && rows > 0 && Array.isArray(grid.names) && grid.names.slice(0, rows).every((r) => Array.isArray(r) && r.length <= cols))) { reason = 'invalid-frame-grid'; continue; }
    const idle = pickIdle(grid, fw, fh, cols, rows); if (!idle) { reason = 'empty-frames'; continue; }
    fs.copyFileSync(c.pngPath, path.join(outDir, safe + '.png'));
    let timing = {};
    try {
      const anim = parseLoose(fs.readFileSync(path.join(root, m.animationFile), 'utf8'));
      for (const st of Object.values(anim.animatedParts?.stateTypes || {})) for (const [name, state] of Object.entries(st.states || {})) if (Number(state?.cycle) > 0) timing[name] = Math.round(Number(state.cycle) * 1000);
    } catch { /* timing is optional; frame rectangles remain real */ }
    const clips = buildClips({ dimensions: [cols, rows], names: grid.names }, fw, fh, timing), defaultClip = idle.name.replace(/\.\d+$/, '') || idle.name;
    if (!clips[defaultClip]) clips[defaultClip] = { frameMs: Math.max(20, Number(timing[defaultClip]) || 120), frames: [{ name: idle.name, sx: idle.c * fw, sy: idle.r * fh }] };
    picked = { img: 'creature-sprites/monsters/' + safe + '.png', fw, fh, sx: idle.c * fw, sy: idle.r * fh, frame: idle.name, defaultClip, frameMs: 120, clips, sheet: { cols, rows, width: dims[0], height: dims[1] }, kind: c.kind, animation: m.animationFile, frames: c.frames, sourcePng: relRoot(c.pngPath) };
    if (c.part) picked.part = c.part;
    if (c.partial) { picked.partial = true; picked.omittedLayers = c.omittedLayers; }
    break;
  }
  if (picked) entries[m.id] = picked; else { if (candidates.some((c) => c.kind === 'classic-frames') && matched.length !== 1) reason = 'invalid-classic-or-modern'; skipped[m.id] = reason; }
}
const manifest = { schema: 'starbound-vanilla-monster-static-sprites/v1', totalMonsters: monsters.length, extracted: Object.keys(entries).length, source: 'real vanilla frames/PNG static default frame (classic + single-part monsterpart)', entries };
const code = '// Generated by maintenance/extract-vanilla-monster-static-sprites.mjs. Real vanilla static sprites; multi-part animation playback is a later stage.\nwindow.STARBOUND_VANILLA_MONSTER_STATIC_SPRITES = ' + JSON.stringify(manifest) + ';\n';
fs.writeFileSync(path.join(project, 'src', 'vanilla-monster-static-sprites.js'), code);
const byKind = Object.values(entries).reduce((a, e) => (a[e.kind] = (a[e.kind] || 0) + 1, a), {}); console.log(`extracted ${manifest.extracted}/${monsters.length} static monster sprites; by kind ${JSON.stringify(byKind)}; remaining ${monsters.length - manifest.extracted}`); console.log(entries.punchy, entries.apeboss);
