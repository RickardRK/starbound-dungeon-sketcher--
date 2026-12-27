// Headless regression for ship strict placement (OpenStarbound ObjectOrientation rules).
// Usage: node test-ship-strict-placement.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..');
const fixture = path.join(root, 'docs', 'live-oracle', 'gic-clean.shipworld');
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = 'C:\\osbtest_edge_maprange_\\stricttest_profile';
const port = 9322;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
const cp = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--user-data-dir=' + profile, '--remote-debugging-port=' + port, '--window-size=1600,1000', 'http://127.0.0.1:8765/index.html'], { detached: true, stdio: 'ignore' });
cp.unref();
let ws;
let exitCode = 0;
try {
  let tabs;
  for (let i = 0; i < 80; i++) { try { const r = await fetch('http://127.0.0.1:' + port + '/json'); if (r.ok) { tabs = await r.json(); break; } } catch {} await sleep(500); }
  if (!tabs) throw new Error('Edge CDP did not start');
  const tab = tabs.find((t) => t.type === 'page' && t.url.includes('8765'));
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pend = new Map(); const errs = [];
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } else if (m.method === 'Runtime.exceptionThrown') errs.push((m.params.exceptionDetails.exception?.description || '').slice(0, 600)); };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('DOM.enable');
  async function ev(expression) { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, timeout: 180000 }); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails)).slice(0, 3000)); return r.result.value; }
  async function setFile(selector, files) { const r = await send('Runtime.evaluate', { expression: 'document.querySelector(' + JSON.stringify(selector) + ')' }); await send('DOM.setFileInputFiles', { files, objectId: r.result.objectId }); }
  for (let i = 0; i < 200; i++) { if (await ev('!!window.ShipViewer && !!window.DungeonDebug && !!window.STARBOUND_SHIP_ORIENTATION_CONSTRAINTS')) break; await sleep(500); }
  const hasDebug = await ev('!!(window.ShipViewer && ShipViewer._debug && ShipViewer._debug.validateObjectPlacement)');
  if (!hasDebug) throw new Error('strict placement debug API missing (ShipViewer init failed?)');
  await ev('(() => { window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 50); window.cancelAnimationFrame = (id) => clearTimeout(id); return true; })()');
  await setFile('#shipInput', [fixture]);
  let loaded = false;
  for (let i = 0; i < 300; i++) { await sleep(500); if (await ev("!!(ShipViewer._debug.getShip() && ShipViewer._debug.getShip().entityStats && ShipViewer._debug.getShip().entityStats.total > 0)")) { loaded = true; break; } }
  if (!loaded) throw new Error('fixture did not load');
  await sleep(500);

  const page = await ev(`(async () => {
    const results = [];
    const check = (name, cond, details) => results.push({ name, pass: !!cond, details: details === undefined ? '' : details });
    const D = ShipViewer._debug, sh = D.getShip(), W = sh.width, H = sh.height;
    const arrays = ['fg', 'bg', 'collision', 'fgMod', 'bgMod', 'dungeonId'];
    const snap = (x0, y0, x1, y1) => { const s = { x0, y0, x1, y1, a: {} }; for (const n of arrays) { const a = sh[n], copy = new Array((x1 - x0 + 1) * (y1 - y0 + 1)); for (let y = y0, j = 0; y <= y1; y++) for (let x = x0; x <= x1; x++, j++) copy[j] = a[y * W + x]; s.a[n] = copy; } return s; };
    const restore = (s) => { for (const n of arrays) { const a = sh[n], copy = s.a[n]; for (let y = s.y0, j = 0; y <= s.y1; y++) for (let x = s.x0; x <= s.x1; x++, j++) a[y * W + x] = copy[j]; } };
    const clearRect = (x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = y * W + x; sh.fg[i] = 65535; sh.bg[i] = 65535; sh.collision[i] = 1; sh.fgMod[i] = 65535; sh.bgMod[i] = 65535; sh.dungeonId[i] = 65535; } };
    const cell = (x, y, o) => { const i = y * W + x; for (const k of Object.keys(o)) sh[k][i] = o[k]; };
    const withPatch = (x0, y0, x1, y1, fn) => { const s = snap(x0, y0, x1, y1); try { clearRect(x0, y0, x1, y1); return fn(); } finally { restore(s); } };
    const why = (r) => r && r.ok + '|' + (r.reason || '') + '|oi=' + (r.orientationIndex === undefined ? '-' : r.orientationIndex) + '|dir=' + (r.direction || '-');
    const ctx0 = D.getStrictPlacementContext();
    check('fixture: all existing objects use extracted orientations', ctx0.approximateOldObjects === 0 && ctx0.missingOldVolume === 0 && ctx0.oldSpaces > 0, JSON.stringify(ctx0));
    check('fixture: protected dungeon ids decoded', ctx0.protectedIds.includes(65524), JSON.stringify(ctx0.protectedIds));

    // 1. WorldImpl::tileIsOccupied(Foreground, checkCollision=true): only collision >= Dynamic blocks.
    {
      const x = 100, y = 100, out = [];
      withPatch(x - 2, y - 2, x + 2, y + 2, () => {
        for (const cv of [0, 1, 2, 3, 4, 5]) { cell(x, y, { fg: 65535, collision: cv }); const r = D.validateObjectPlacement('protectoratelight', x, y, 'right'); out.push([cv, r.ok]); }
        cell(x, y, { fg: 1, collision: 1 }); out.push(['fg1_collNone', D.validateObjectPlacement('protectoratelight', x, y, 'right').ok]);
        cell(x, y, { fg: 1, collision: 2 }); out.push(['fg1_collPlatform', D.validateObjectPlacement('protectoratelight', x, y, 'right').ok]);
        cell(x, y, { fg: 1, collision: 3 }); out.push(['fg1_collDynamic', D.validateObjectPlacement('protectoratelight', x, y, 'right').ok]);
      });
      const expected = JSON.stringify([[0, true], [1, true], [2, true], [3, false], [4, false], [5, false], ['fg1_collNone', true], ['fg1_collPlatform', true], ['fg1_collDynamic', false]]);
      check('collision threshold: Dynamic/Slippery/Block block, None/Platform do not; stored collision is used', JSON.stringify(out) === expected, JSON.stringify(out));
    }

    // 2. Raw spaces/anchors are tilePosition-relative (NOT shifted by imagePosition like dungeon helpers).
    {
      const x = 130, y = 100;
      const out = withPatch(x - 5, y - 5, x + 5, y + 5, () => {
        const r = {};
        cell(x - 1, y + 1, { fg: 1, collision: 1 }); cell(x, y + 1, { fg: 1, collision: 1 });
        r.base = D.validateObjectPlacement('woodenchest', x, y, 'left');
        cell(x - 1, y, { collision: 5 });
        r.correctCellBlocks = D.validateObjectPlacement('woodenchest', x, y, 'left');
        cell(x - 1, y, { collision: 1 }); cell(x + 1, y, { collision: 5 });
        r.imageShiftedCellIgnored = D.validateObjectPlacement('woodenchest', x, y, 'left');
        cell(x + 1, y, { collision: 1 });
        cell(x - 1, y + 1, { fg: 65533, collision: 1 }); cell(x, y + 1, { fg: 65533, collision: 1 });
        r.structureIsConnectable = D.validateObjectPlacement('woodenchest', x, y, 'left');
        cell(x - 1, y + 1, { fg: 65526, collision: 1 }); cell(x, y + 1, { fg: 65526, collision: 1 });
        r.boundaryNotConnectable = D.validateObjectPlacement('woodenchest', x, y, 'left');
        cell(x - 1, y + 1, { fg: 65526, collision: 5 }); cell(x, y + 1, { fg: 65526, collision: 5 });
        r.blockCollisionIsConnectable = D.validateObjectPlacement('woodenchest', x, y, 'left');
        cell(x - 1, y + 1, { fg: 1, collision: 1 }); cell(x, y + 1, { fg: 65535, collision: 1 });
        r.oneMissingBottomAnchor = D.validateObjectPlacement('woodenchest', x, y, 'left');
        cell(x, y + 1, { fg: 1, collision: 1 });
        r.restored = D.validateObjectPlacement('woodenchest', x, y, 'left');
        return r;
      });
      check('chest: valid at raw orientation/anchors', out.base.ok && out.base.orientationIndex === 0 && out.base.direction === 'left', why(out.base));
      check('chest: blocking tile at raw space (x-1,y) rejects', !out.correctCellBlocks.ok, why(out.correctCellBlocks));
      check('chest: tile at image-shifted cell (x+1,y) does not affect placement', out.imageShiftedCellIgnored.ok, why(out.imageShiftedCellIgnored));
      check('anchors: Structure 65533 is connectable material', out.structureIsConnectable.ok, why(out.structureIsConnectable));
      check('anchors: Boundary 65526 is not connectable when collision None', !out.boundaryNotConnectable.ok, why(out.boundaryNotConnectable));
      check('anchors: Block collision counts as connectable despite Boundary material', out.blockCollisionIsConnectable.ok, why(out.blockCollisionIsConnectable));
      check('anchors: missing one required bottom anchor rejects', !out.oneMissingBottomAnchor.ok, why(out.oneMissingBottomAnchor));
      check('anchors: both bottom anchors restored accepts', out.restored.ok, why(out.restored));
    }

    // 3. ObjectConfig::findValidOrientation: directionAffinity first, then fallback to any valid orientation.
    {
      const x = 150, y = 100;
      const out = withPatch(x - 6, y - 6, x + 6, y + 6, () => {
        const r = {};
        for (const [sx, sy] of [[0, 0], [0, 1], [1, 1]]) cell(x + sx, y - sy, { bg: 131 });
        r.leftRequestedButOnlyRightValid = D.validateObjectPlacement('ancientstriplight7', x, y, 'left');
        cell(x - 1, y - 1, { bg: 131 });
        r.bothValidLeft = D.validateObjectPlacement('ancientstriplight7', x, y, 'left');
        r.bothValidRight = D.validateObjectPlacement('ancientstriplight7', x, y, 'right');
        r.bothValidUnknown = D.validateObjectPlacement('ancientstriplight7', x, y, '');
        return r;
      });
      const a = out.leftRequestedButOnlyRightValid, b = out.bothValidLeft, c = out.bothValidRight, d = out.bothValidUnknown;
      check('orientation: requested left falls back to valid right orientation (idx 1, direction right)', a.ok && a.orientationIndex === 1 && a.direction === 'right' && JSON.stringify(a.checkedOrientations) === JSON.stringify([0, 1]), why(a));
      check('orientation: requested left picks matching valid idx 0', b.ok && b.orientationIndex === 0 && b.direction === 'left', why(b));
      check('orientation: requested right picks matching valid idx 1', c.ok && c.orientationIndex === 1 && c.direction === 'right', why(c));
      check('orientation: no direction request picks first valid raw idx 0', d.ok && d.orientationIndex === 0 && d.direction === 'left', why(d));
    }

    // 4. Existing ObjectEntity occupancy uses its stored raw orientationIndex (not first/right volume).
    {
      const ex = 165, ey = 120;
      withPatch(ex - 8, ey - 6, ex + 8, ey + 6, () => {
        const e = { type: 'ObjectEntity', name: 'ancientstriplight7', x: ex, y: ey, direction: 'left', orientationIndex: 0 };
        sh.entities.push(e);
        try {
          const leftOnly = D.validateObjectPlacement('protectoratelight', ex - 1, ey - 1, 'right');
          const rightOnly = D.validateObjectPlacement('protectoratelight', ex + 1, ey - 1, 'right');
          const shared = D.validateObjectPlacement('protectoratelight', ex, ey - 1, 'right');
          check('existing object: stored idx0 occupies left-only cell', !leftOnly.ok && /已有对象/.test(leftOnly.reason), why(leftOnly));
          check('existing object: stored idx0 does NOT occupy right-only cell', rightOnly.ok, why(rightOnly));
          check('existing object: shared cell occupied', !shared.ok && /已有对象/.test(shared.reason), why(shared));
        } finally { sh.entities.pop(); }
      });
    }

    // 5. Existing object materialSpaces become foreground material that anchorsValid observes.
    {
      const x = 100, y = 110, ex = x, ey = y + 1;
      withPatch(x - 8, y - 8, x + 8, y + 8, () => {
        const e = { type: 'ObjectEntity', name: 'librarybookcase', x: ex, y: ey, direction: 'left', orientationIndex: 0 };
        const before = D.validateObjectPlacement('woodenchest', x, y, 'left');
        sh.entities.push(e);
        let ctxMid, after;
        let platformMaterialOnlyCell;
        try {
          ctxMid = D.getStrictPlacementContext(); after = D.validateObjectPlacement('woodenchest', x, y, 'left');
          // librarybookcase spaces = [[0,0]], but its collisionSpaces extend x-3..x+3. ServerTile::getCollision
          // includes this objectCollision as Platform, which is still below Dynamic and must NOT block.
          platformMaterialOnlyCell = D.validateObjectPlacement('protectoratelight', x + 3, y + 1, 'right');
        } finally { sh.entities.pop(); }
        check('object materialSpaces: without supporting object anchors fail', !before.ok, why(before));
        check('object materialSpaces: existing librarybookcase material cells supply anchors for chest', after.ok && ctxMid.objectMaterialCells > 0 && ctxMid.objectCollisionCells > 0, why(after) + ' ctx=' + JSON.stringify(ctxMid));
        check('object materialSpaces: existing Platform objectCollision does not block cell outside spaces', platformMaterialOnlyCell.ok, why(platformMaterialOnlyCell));
      });
      const e2x = 120, e2y = 112;
      withPatch(e2x - 8, e2y - 8, e2x + 8, e2y + 8, () => {
        const e = { type: 'ObjectEntity', name: 'ancientconsole', x: e2x, y: e2y, direction: 'left', orientationIndex: 0 };
        sh.entities.push(e);
        let solidOnlyCell;
        try { solidOnlyCell = D.validateObjectPlacement('protectoratelight', e2x - 3, e2y, 'right'); } finally { sh.entities.pop(); }
        check('object materialSpaces: existing solid ancientconsole collision blocks cell outside its spaces', !solidOnlyCell.ok && /前景碰撞/.test(solidOnlyCell.reason), why(solidOnlyCell));
      });
    }

    // 6. requireTilledAnchors / requireSoilAnchors / anchorMaterial / anchorAny.
    {
      const out = {};
      const seedX = 112, seedY = 128;
      withPatch(seedX - 4, seedY - 8, seedX + 6, seedY + 4, () => {
        cell(seedX, seedY + 1, { fg: 8, collision: 1, fgMod: 31 }); cell(seedX + 1, seedY + 1, { fg: 8, collision: 1, fgMod: 31 });
        out.seedTilled = D.validateObjectPlacement('automatoseed', seedX, seedY, 'left');
        cell(seedX, seedY + 1, { fgMod: 65535 });
        out.seedNotTilled = D.validateObjectPlacement('automatoseed', seedX, seedY, 'left');
        cell(seedX, seedY + 1, { fgMod: 32 });
        out.seedTilledDry = D.validateObjectPlacement('automatoseed', seedX, seedY, 'left');
      });
      check('requireTilledAnchors: dirt with tilled mod id 31 accepts', out.seedTilled.ok, why(out.seedTilled));
      check('requireTilledAnchors: no tilled mod rejects even on dirt', !out.seedNotTilled.ok, why(out.seedNotTilled));
      check('requireTilledAnchors: tilleddry id 32 accepts', out.seedTilledDry.ok, why(out.seedTilledDry));

      const sapX = 135, sapY = 128;
      withPatch(sapX - 4, sapY - 8, sapX + 6, sapY + 4, () => {
        cell(sapX, sapY + 1, { fg: 8, collision: 1 }); cell(sapX + 1, sapY + 1, { fg: 8, collision: 1 });
        out.sapSoil = D.validateObjectPlacement('sapling', sapX, sapY, 'left');
        cell(sapX, sapY + 1, { fg: 1 });
        out.sapNonSoil = D.validateObjectPlacement('sapling', sapX, sapY, 'left');
      });
      check('requireSoilAnchors: dirt is soil', out.sapSoil.ok, why(out.sapSoil));
      check('requireSoilAnchors: aztec(1) is not soil', !out.sapNonSoil.ok, why(out.sapNonSoil));

      const addX = 150, addY = 128;
      withPatch(addX - 6, addY - 8, addX + 6, addY + 4, () => {
        cell(addX - 1, addY + 1, { fg: 65050, collision: 1 }); cell(addX, addY + 1, { fg: 65050, collision: 1 });
        out.addon = D.validateObjectPlacement('acceleratoraddon', addX, addY, 'left');
        cell(addX, addY + 1, { fg: 65030 });
        out.addonWrongMaterial = D.validateObjectPlacement('acceleratoraddon', addX, addY, 'left');
      });
      check('anchorMaterial: metamaterial anviladdonbase(65050) satisfies both anchors', out.addon.ok, why(out.addon));
      check('anchorMaterial: different metamaterial rejects', !out.addonWrongMaterial.ok, why(out.addonWrongMaterial));

      const railX = 172, railY = 128;
      withPatch(railX - 4, railY - 4, railX + 4, railY + 4, () => {
        out.railNone = D.validateObjectPlacement('railtramstop', railX, railY, 'right');
        cell(railX + 1, railY, { fg: 1, collision: 1 });
        out.railFgAny = D.validateObjectPlacement('railtramstop', railX, railY, 'right');
        cell(railX + 1, railY, { fg: 65535, collision: 1 }); cell(railX, railY, { bg: 131 });
        out.railBgAny = D.validateObjectPlacement('railtramstop', railX, railY, 'right');
      });
      check('anchorAny: no valid anchor rejects', !out.railNone.ok, why(out.railNone));
      check('anchorAny: one valid foreground anchor accepts', out.railFgAny.ok, why(out.railFgAny));
      check('anchorAny: one valid background anchor accepts', out.railBgAny.ok, why(out.railBgAny));
    }

    // 7. protectedDungeonIds from ship metadata + tile.dungeonId (WorldServer::isTileProtected).
    {
      const x = 100, y = 140;
      const out = withPatch(x - 2, y - 2, x + 2, y + 2, () => {
        cell(x, y, { dungeonId: 65524 });
        const blocked = D.validateObjectPlacement('protectoratelight', x, y, 'right');
        cell(x, y, { dungeonId: 65535 });
        const free = D.validateObjectPlacement('protectoratelight', x, y, 'right');
        return { blocked, free };
      });
      check('isTileProtected: protected dungeonId rejects', !out.blocked.ok && /isTileProtected/.test(out.blocked.reason), why(out.blocked));
      check('isTileProtected: unprotected dungeonId allows', out.free.ok, why(out.free));
    }

    // 8. Zero spaces + zero anchors: placementValid/anchorsValid both accept even on blocking tile; no art-size bounds check.
    {
      const x = 2, y = 2;
      const r = withPatch(0, 0, 12, 12, () => { cell(x, y, { fg: 1, collision: 5 }); return D.validateObjectPlacement('stationbackgroundcore', x, y, 'right'); });
      check('empty spaces: stationbackgroundcore accepts regardless of blocking foreground; art outside bounds is not an extra rule', r.ok && r.orientationIndex === 0, why(r));
    }

    // 9. Horizontal wrap: ship worlds wrap x like WorldGeometry / TileSectorArray.
    {
      const y = 110;
      const out = withPatch(0, y - 4, 5, y + 4, () => {
        const right = snap(W - 5, y - 4, W - 1, y + 4);
        try {
          for (let yy = y - 4; yy <= y + 4; yy++) for (let xx = W - 5; xx <= W - 1; xx++) { const i = yy * W + xx; sh.fg[i] = 65535; sh.bg[i] = 65535; sh.collision[i] = 1; sh.fgMod[i] = 65535; sh.bgMod[i] = 65535; sh.dungeonId[i] = 65535; }
          cell(W - 1, y + 1, { fg: 1, collision: 1 }); cell(0, y + 1, { fg: 1, collision: 1 });
          const base = D.validateObjectPlacement('woodenchest', 0, y, 'left');
          cell(W - 1, y, { collision: 5 });
          const wrappedBlock = D.validateObjectPlacement('woodenchest', 0, y, 'left');
          return { base, wrappedBlock };
        } finally { restore(right); }
      });
      check('x wrap: left-overflow anchor at x=-1 resolves to W-1', out.base.ok, why(out.base));
      check('x wrap: blocking tile at W-1 rejects chest space at x=-1', !out.wrappedBlock.ok && /前景/.test(out.wrappedBlock.reason), why(out.wrappedBlock));
    }

    return { results, errs: [] };
  })()`);
  for (const r of page.results) console.log((r.pass ? 'PASS ' : 'FAIL ') + r.name + (r.pass ? '' : ' :: ' + r.details));
  const failed = page.results.filter((r) => !r.pass);
  console.log('SUMMARY ' + (page.results.length - failed.length) + '/' + page.results.length + ' passed; runtimeExceptions=' + errs.length);
  if (failed.length) exitCode = 1;
  if (errs.length) { console.log('RUNTIME_EXCEPTIONS\n' + errs.join('\n')); exitCode = 1; }

  // 10. End-to-end Ctrl+V path: validated placement must write chosen orientationIndex/direction into the entity.
  const e2e = await ev(`(async () => {
    const D = ShipViewer._debug, sh = D.getShip(), W = sh.width;
    const x = 190, y = 110, x0 = 181, y0 = 104, x1 = 199, y1 = 116;
    const names = ['fg', 'bg', 'collision', 'fgMod', 'bgMod', 'dungeonId'];
    const snap = {}; for (const n of names) { const a = []; for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) a.push(sh[n][yy * W + xx]); snap[n] = a; }
    const restore = () => { for (let yy = y0, j = 0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++, j++) for (const n of names) sh[n][yy * W + xx] = snap[n][j]; };
    const setCell = (cx, cy, o) => { const i = cy * W + cx; for (const k of Object.keys(o)) sh[k][i] = o[k]; };
    let result = {};
    try {
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) { const i = yy * W + xx; sh.fg[i] = 65535; sh.bg[i] = 65535; sh.collision[i] = 1; sh.fgMod[i] = 65535; sh.bgMod[i] = 65535; sh.dungeonId[i] = 65535; }
      for (const [sx, sy] of [[0, 0], [0, 1], [1, 1]]) setCell(x + sx, y - sy, { bg: 131 });
      const params = JSON.parse(JSON.stringify(window.STARBOUND_SHIP_OBJECT_TEMPLATES['ancientstriplight7']));
      const v = { name: 'ObjectEntity', version: 9, data: { orientationIndex: 0, tilePosition: [0, 0], inputWireNodes: [], direction: 'left', name: 'ancientstriplight7', scriptStorage: {}, parameters: params, uniqueId: null, outputWireNodes: [], interactive: false } };
      const beforeCount = sh.entities.length;
      D.setObjectClipboardForTest(v);
      const ok = await D.pasteObjectEntityAt({ x, y });
      const added = sh.entities[sh.entities.length - 1];
      const reparsed = await window.ShipWorldLib.loadShipWorld(D.getSourceBytes());
      const pe = (reparsed.entities || []).find((e) => e.type === 'ObjectEntity' && e.name === 'ancientstriplight7' && Math.round(e.x) === x && Math.round(e.y) === y);
      const persisted = pe ? { type: pe.type, name: pe.name, x: pe.x, y: pe.y, orientationIndex: pe.orientationIndex, direction: pe.direction } : null;
      result = { ok, beforeCount, afterCount: sh.entities.length, added, persisted, status: (document.querySelector('#shipStatus') || {}).textContent || '' };
    } finally { restore(); }
    return result;
  })()`);
  const e2eOk = e2e.ok && e2e.afterCount === e2e.beforeCount + 1 && e2e.added && e2e.added.name === 'ancientstriplight7' && e2e.added.orientationIndex === 1 && e2e.added.direction === 'right' && e2e.added.x === 190 && e2e.added.y === 110 && e2e.persisted && e2e.persisted.orientationIndex === 1 && e2e.persisted.direction === 'right';
  console.log((e2eOk ? 'PASS ' : 'FAIL ') + 'end-to-end paste writes fallback orientationIndex=1 + direction=right and reparsed shipworld persists it :: ' + JSON.stringify(e2e));
  if (!e2eOk) exitCode = 1;
  if (errs.length) exitCode = 1;
} catch (err) {
  console.error('TEST ERROR', err && err.stack || err);
  exitCode = 1;
} finally {
  try { if (ws) ws.close(); } catch {}
  try { process.kill(cp.pid); } catch {}
  await sleep(700);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}
process.exit(exitCode);
