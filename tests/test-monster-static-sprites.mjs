import fs from 'node:fs'; import vm from 'node:vm';
const ctx = { window: {} }; vm.createContext(ctx); vm.runInContext(fs.readFileSync(new URL('../src/vanilla-monster-static-sprites.js', import.meta.url), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(new URL('../src/creature-animation.js', import.meta.url), 'utf8'), ctx);
const S = ctx.window.STARBOUND_VANILLA_MONSTER_STATIC_SPRITES; let passed = 0, failed = 0;
function check(name, ok, detail = '') { if (ok) { passed++; console.log('PASS ' + name); } else { failed++; console.log('FAIL ' + name + ' :: ' + detail); } }
check('manifest schema and extracted count', S?.schema === 'starbound-vanilla-monster-static-sprites/v1' && S.totalMonsters === 464 && S.extracted === 352, JSON.stringify({ total: S?.totalMonsters, extracted: S?.extracted }));
const rows = Object.entries(S.entries || {}); let bad = [];
for (const [id, r] of rows) {
  const p = new URL('../' + r.img, import.meta.url); if (!fs.existsSync(p)) { bad.push(id + ':missing'); continue; }
  const b = fs.readFileSync(p); if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47) { bad.push(id + ':png'); continue; }
  if (r.fw <= 0 || r.fh <= 0 || r.sx < 0 || r.sy < 0 || r.sx + r.fw > b.readUInt32BE(16) || r.sy + r.fh > b.readUInt32BE(20)) bad.push(id + ':rect');
}
check('every extracted sprite sheet exists, is PNG, frame rect inside image', bad.length === 0, bad.slice(0, 8).join(','));
check('punchy real static frame is idle.1 at 24x32', rows.find(([id]) => id === 'punchy')?.[1]?.frame === 'idle.1' && rows.find(([id]) => id === 'punchy')[1].fw === 24 && rows.find(([id]) => id === 'punchy')[1].fh === 32);
const kinds = rows.reduce((a, [, r]) => (a[r.kind] = (a[r.kind] || 0) + 1, a), {});
check('all extraction kinds come only from real frame definitions', kinds['classic-frames'] === 67 && kinds['monsterpart-static'] === 187 && kinds['monsterpart-primary-body'] === 33 && kinds['monsterpart-composite-static'] === 65 && rows.filter(([, r]) => r.kind !== 'monsterpart-composite-static').every(([, r]) => r.animation.endsWith('.animation') && r.frames.endsWith('.frames') && !!r.sourcePng), JSON.stringify(kinds));
check('modern single-part defs resolve real monsterpart frameGrids', rows.find(([id]) => id === 'apexscabcritter')?.[1]?.kind === 'monsterpart-static' && rows.find(([id]) => id === 'apexscabcritter')[1].frames === 'monsters/critter/apexscabcritter/body.frames' && rows.find(([id]) => id === 'apeboss')?.[1]?.frame === 'stage1.idle.1');
const partial = rows.filter(([, r]) => r.partial);
check('33 overlay-only monsters expose honest partial primary-body sprites with omitted layers recorded', partial.length === 33 && partial.every(([, r]) => r.kind === 'monsterpart-primary-body' && r.omittedLayers.length > 0) && partial.some(([id, r]) => id === 'collidingminion' && r.omittedLayers.includes('bodyfullbright')));
let clipCount = 0, multi = 0, badClip = [];
for (const [id, r] of rows) {
  const cs = Object.entries(r.clips || {}); clipCount += cs.length; if (cs.some(([, c]) => c.frames.length > 1)) multi++;
  for (const [name, c] of cs) { if (!Array.isArray(c.frames) || !c.frames.length) { badClip.push(id + ':' + name); continue; } for (const f of c.frames) if (f.sx < 0 || f.sy < 0 || f.sx + r.fw > r.sheet.width || f.sy + r.fh > r.sheet.height) { badClip.push(id + ':' + name + ':' + f.name); break; } }
}
check('real frameGrids plus static composites yield 954 clips and 240 multi-frame entries with valid rectangles', clipCount === 954 && multi === 240 && badClip.length === 0, JSON.stringify({ clipCount, multi, bad: badClip.slice(0, 5) }));
check('actual PNG-cell recovery handles padded declared grid dimensions', S.entries.cellcritter?.sheet.cols === 4 && S.entries.cellcritter?.sheet.rows === 2 && S.entries.astrofae?.sheet.cols === 6 && S.entries.astrofae?.sheet.rows === 4);
const anim = ctx.window.ShipCreatureAnimation, sprite = S.entries.parasprite, f0 = anim.frameAt(sprite, 0), f1 = anim.frameAt(sprite, sprite.clips.idle.frameMs + 1), f2 = anim.frameAt(sprite, 99999);
check('pure clip sampler advances real idle frames and wraps deterministically', sprite.clips.idle.frames.length >= 2 && f0.frame !== f1.frame && [f0.sx, f0.sy].join() !== [f1.sx, f1.sy].join() && typeof f2.index === 'number' && anim.clipsOf(sprite).includes('charge'));
const charge = anim.frameAt(sprite, 0, 'charge');
check('pure clip sampler can preview an explicit real clip', charge.frame === sprite.clips.charge.frames[0].name && [charge.sx, charge.sy].join() !== [f0.sx, f0.sy].join() && anim.frameAt(sprite, 0, 'not-a-clip').frame === f0.frame);
let realTiming = 0, totalClips = 0; for (const r of rows.map(([, r]) => r)) for (const c of Object.values(r.clips || {})) { totalClips++; if (c.frameMs !== 120) realTiming++; }
check('animation cycle timing extracted from real animation definitions where available', sprite.clips.idle.frameMs === 500 && realTiming === 558 && totalClips === 954, JSON.stringify({ realTiming, totalClips, parasprite: sprite.clips.idle.frameMs }));
const composites = rows.filter(([, r]) => r.kind === 'monsterpart-composite-static');
check('65 multi-part static composites carry provenance and experimental flag', composites.length === 65 && composites.every(([, r]) => r.experimentalComposite === true && r.parts.length >= 1 && r.parts.every((p) => p.png && p.sourcePart && p.sourceFrames)) && S.entries.triplod?.parts.length === 2 && S.entries.triplod.fw === 18 && S.entries.triplod.fh === 19, S.entries.triplod && JSON.stringify({ fw: S.entries.triplod.fw, fh: S.entries.triplod.fh, parts: S.entries.triplod.parts.length }));
console.log(`SUMMARY ${passed}/${passed + failed} passed; runtimeExceptions=0`); process.exit(failed ? 1 : 0);
