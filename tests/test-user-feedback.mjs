// Headless regression for community feedback: ship clipboard flips, copied furniture
// orientation/parameters, tile clearance collision and foreground+background paste.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), rootDir = path.resolve(here, '..');
const fixture = path.join(rootDir, 'docs', 'live-oracle', 'gic-clean.shipworld');
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = 'C:\\osbtest_edge_maprange_\\feedbacktest_profile', port = 9325;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.rmSync(profile, { recursive: true, force: true });
const cp = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--user-data-dir=' + profile, '--remote-debugging-port=' + port, '--window-size=1600,1000', 'http://127.0.0.1:8765/index.html'], { detached: true, stdio: 'ignore' });
cp.unref();
const results = [];
let ws, exitCode = 0; const errs = [];
const check = (name, cond, details = '') => { results.push({ name, pass: !!cond, details: String(details).slice(0, 700) }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + String(details).slice(0, 700))); };
try {
  let tabs;
  for (let i = 0; i < 80; i++) { try { const r = await fetch('http://127.0.0.1:' + port + '/json'); if (r.ok) { tabs = await r.json(); break; } } catch {} await sleep(500); }
  if (!tabs) throw new Error('Edge CDP did not start');
  ws = new WebSocket(tabs.find((t) => t.type === 'page' && t.url.includes('8765')).webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pend = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } else if (m.method === 'Runtime.exceptionThrown') errs.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '').slice(0, 700)); };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('DOM.enable');
  async function ev(expression) { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, timeout: 180000 }); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails)).slice(0, 3500)); return r.result.value; }
  async function setFile(selector, files) { const r = await send('Runtime.evaluate', { expression: 'document.querySelector(' + JSON.stringify(selector) + ')' }); await send('DOM.setFileInputFiles', { files, objectId: r.result.objectId }); }
  for (let i = 0; i < 200; i++) { if (await ev('!!(window.ShipViewer && window.DungeonDebug && window.__dungeonBootDone === true)')) break; await sleep(500); }
  await ev('(() => { window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 30); window.cancelAnimationFrame = (id) => clearTimeout(id); return true; })()');
  await ev('document.getElementById("modeShipBtn").click()'); await sleep(250);
  await setFile('#shipInput', [fixture]);
  let loaded = false;
  for (let i = 0; i < 300; i++) { await sleep(400); if (await ev('!!(ShipViewer._debug.getShip() && ShipViewer._debug.getShip().entities && ShipViewer._debug.getShip().entities.length > 5000)')) { loaded = true; break; } }
  if (!loaded) throw new Error('fixture did not load');
  await sleep(500);

  const tileOps = await ev(`(async()=>{
    const D=ShipViewer._debug, sh=D.getShip(), W=sh.width, H=sh.height;
    const fgBtn=document.querySelector('.ship-layer-select[data-layer="fg"]'), bgBtn=document.querySelector('.ship-layer-select[data-layer="bg"]');
    const fgOnly=()=>fgBtn.click(), both=()=>{fgBtn.click();bgBtn.dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}));};
    const setSel=(x,y,w,h,layers)=>{D.setTileSelectionRectForTest(layers,x,y,w,h);};
    const copy=()=>document.getElementById('shipSelectionCopyBtn').click();
    const paste=async(tx,ty)=>{D.setHoverForTest(tx,ty);document.getElementById('shipSelectionPasteBtn').click();await new Promise(r=>setTimeout(r,30));};
    const undo=async()=>{D.undoEdit();await new Promise(r=>setTimeout(r,30));};
    const snap=(x,y)=>JSON.parse(JSON.stringify(D.getCellForTest(x,y)));
    const sameRow=(a,b)=>a.fg===b.fg&&a.fgHue===b.fgHue&&a.fgColorVariant===b.fgColorVariant&&a.bg===b.bg&&a.bgHue===b.bgHue&&a.bgColorVariant===b.bgColorVariant&&a.collision===b.collision&&a.liquid===b.liquid&&a.dungeonId===b.dungeonId;
    const flipH=document.getElementById('shipSelectionFlipH'), flipV=document.getElementById('shipSelectionFlipV');
    const out={buttonsPresent:!!flipH&&!!flipV,disabledInitially:!!flipH?.disabled&&!!flipV?.disabled};
    // 2x1 with distinct FG and BG material in both columns: paste both layers back with H flip.
    let srcH=null; outerH:for(let y=0;y<H;y++)for(let x=0;x<W-1;x++){const a=D.getCellForTest(x,y),b=D.getCellForTest(x+1,y);if(a.fg<65000&&b.fg<65000&&a.fg!==b.fg&&a.bg>=65000&&false)continue;if(a.fg<65000&&b.fg<65000&&a.fg!==b.fg&&a.bg<65000&&b.bg<65000&&a.bg!==b.bg&&a.bgHue===b.bgHue){srcH={x,y,a,b};break outerH;}}
    if(!srcH){out.error='no 2x1 distinct FG/BG source';return out;}
    const txH=1450,tyH=650;const dstH={x:txH,y:tyH};const beforeH=[snap(txH,tyH),snap(txH+1,tyH)];
    both();setSel(srcH.x,srcH.y,2,1,['fg','bg']);copy();
    out.enabledAfterCopy=!flipH.disabled&&!flipV.disabled;
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'x',bubbles:true}));out.xKeyFlips=flipH.getAttribute('aria-pressed')==='true';out.hActive=flipH.getAttribute('aria-pressed');await paste(txH,tyH);
    const gotH=[snap(txH,tyH),snap(txH+1,tyH)];
    out.multiFlipH=gotH[0].fg===srcH.b.fg&&gotH[0].bg===srcH.b.bg&&sameRow({...gotH[0],fg:srcH.b.fg,bg:srcH.b.bg},{...srcH.b})&&gotH[1].fg===srcH.a.fg&&gotH[1].bg===srcH.a.bg;
    out.multiFlipHDetail={src:[srcH.a,srcH.b].map(c=>({fg:c.fg,bg:c.bg})),got:gotH.map(c=>({fg:c.fg,bg:c.bg})),before:beforeH.map(c=>({fg:c.fg,bg:c.bg}))};
    await undo();const undoH=[snap(txH,tyH),snap(txH+1,tyH)];out.undoH=undoH.every((c,i)=>sameRow(c,beforeH[i]));
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'x',bubbles:true}));out.hInactive=flipH.getAttribute('aria-pressed');
    // 1x2 vertical flip for both layers.
    let srcV=null; outerV:for(let y=0;y<H-1;y++)for(let x=0;x<W;x++){const a=D.getCellForTest(x,y),b=D.getCellForTest(x,y+1);if(a.fg<65000&&b.fg<65000&&a.fg!==b.fg&&a.bg<65000&&b.bg<65000&&a.bg!==b.bg){srcV={x,y,a,b};break outerV;}}
    if(!srcV){out.errorV='no 1x2 distinct FG/BG source';return out;}
    const txV=1460,tyV=660;const beforeV=[snap(txV,tyV),snap(txV,tyV+1)];
    both();setSel(srcV.x,srcV.y,1,2,['fg','bg']);copy();window.dispatchEvent(new KeyboardEvent('keydown',{key:'y',bubbles:true}));out.yKeyFlips=flipV.getAttribute('aria-pressed')==='true';await paste(txV,tyV);
    const gotV=[snap(txV,tyV),snap(txV,tyV+1)];
    out.multiFlipV=gotV[0].fg===srcV.b.fg&&gotV[0].bg===srcV.b.bg&&gotV[1].fg===srcV.a.fg&&gotV[1].bg===srcV.a.bg;
    out.multiFlipVDetail={src:[srcV.a,srcV.b].map(c=>({fg:c.fg,bg:c.bg})),got:gotV.map(c=>({fg:c.fg,bg:c.bg})),before:beforeV.map(c=>({fg:c.fg,bg:c.bg}))};
    await undo();const undoV=[snap(txV,tyV),snap(txV,tyV+1)];out.undoV=undoV.every((c,i)=>sameRow(c,beforeV[i]));flipV.click();
    // Copy FG only, then paste while FG+BG are selected: the destination BG must stay untouched.
    const sx=srcH.x,sy=srcH.y,fgSrc=snap(sx,sy);const txF=1470,tyF=670,bgBefore=snap(txF,tyF).bg;
    fgOnly();setSel(sx,sy,1,1,['fg']);copy();bgBtn.dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}));
    await paste(txF,tyF);const afterFGOnly=snap(txF,tyF);out.singleLayerNoContamination=afterFGOnly.fg===fgSrc.fg&&afterFGOnly.bg===bgBefore&&D.getSelectedTileLayersForTest().join()==='fg,bg';
    out.singleLayerDetail={fgExpected:fgSrc.fg,fgGot:afterFGOnly.fg,bgBefore,bgGot:afterFGOnly.bg};await undo();
    return out;
  })()`);
  check('ship clipboard: horizontal/vertical flip controls are visible, enable after copy, and X/Y keys toggle them', tileOps.buttonsPresent && tileOps.disabledInitially && tileOps.enabledAfterCopy && tileOps.xKeyFlips && tileOps.yKeyFlips && tileOps.hActive === 'true' && tileOps.hInactive === 'false', JSON.stringify(tileOps));
  check('ship clipboard: multi-layer paste keeps FG+BG; horizontal flip mirrors both layers and undo restores', tileOps.multiFlipH && tileOps.undoH, JSON.stringify(tileOps.multiFlipHDetail || tileOps));
  check('ship clipboard: vertical flip mirrors FG+BG and undo restores', tileOps.multiFlipV && tileOps.undoV, JSON.stringify(tileOps.multiFlipVDetail || tileOps));
  check('ship clipboard: FG-only clipboard pasted with both layers selected leaves destination BG untouched', tileOps.singleLayerNoContamination, JSON.stringify(tileOps.singleLayerDetail || tileOps));

  const erase = await ev(`(async()=>{
    const D=ShipViewer._debug, sh=D.getShip(), fgBtn=document.querySelector('.ship-layer-select[data-layer="fg"]');fgBtn.click();
    let hit=null;for(let y=0;y<sh.height&&!hit;y++)for(let x=0;x<sh.width;x++){const c=D.getCellForTest(x,y);if(c.fg<65000&&c.collision>=3){hit={x,y,before:c};break;}}
    if(!hit)return {missing:true};
    D.setTileSelectionRectForTest('fg',hit.x,hit.y,1,1);document.getElementById('shipSelectionDeleteBtn').click();
    const after=D.getCellForTest(hit.x,hit.y);D.undoEdit();const restored=D.getCellForTest(hit.x,hit.y);
    return {x:hit.x,y:hit.y,beforeCollision:hit.before.collision,beforeFg:hit.before.fg,afterFg:after.fg,afterCollision:after.collision,restoredFg:restored.fg,restoredCollision:restored.collision};
  })()`);
  check('ship erase: deleting foreground leaves CollisionKind::None (1), not solid Null (0), and undo restores', !erase.missing && erase.afterFg === 65535 && erase.afterCollision === 1 && erase.restoredFg === erase.beforeFg && erase.restoredCollision === erase.beforeCollision, JSON.stringify(erase));

  const copyFurniture = await ev(`(async()=>{
    const D=ShipViewer._debug, sh=D.getShip(), pick=D.pickEntityByTypeForTest('ObjectEntity','bunkertv',2);if(!pick)return {missing:true};
    const source=sh.entities.find(e=>e.type==='ObjectEntity'&&e.name==='bunkertv'&&Number(e.orientationIndex)===2);
    const rawSource=await ShipWorldEdit.readEntitySlot(D.getSourceBytes(),source.sectorKey,source.slot);
    const tx=528,ty=928;
    const normal=D.validateObjectPlacement('bunkertv',tx,ty,'right');
    const preferred=D.validateObjectPlacement('bunkertv',tx,ty,'right',2);
    const copied=await D.copyPicked();const count0=sh.entities.length;const ok=await D.pasteObjectEntityAt({x:tx,y:ty});const countAfterPaste=sh.entities.length;const added=sh.entities[sh.entities.length-1];
    const rawAdded=await ShipWorldEdit.readEntitySlot(D.getSourceBytes(),added.sectorKey,added.slot);
    D.undoEdit();const countAfterUndo=sh.entities.length;
    return {copied,ok,normalOi:normal.orientationIndex,preferredOi:preferred.orientationIndex,preferredPreserved:!!preferred.preservedOrientation,sourceOi:source.orientationIndex,addedOi:added.orientationIndex,addedDir:added.direction,sourceDir:source.direction,parametersSame:JSON.stringify(rawSource.data.parameters)===JSON.stringify(rawAdded.data.parameters),sourceParamCount:Object.keys(rawSource.data.parameters||{}).length,count0,countAfter:countAfterPaste,countAfterUndo};
  })()`);
  check('ship copy: copied furniture keeps its original orientationIndex when legal, even when direction-first placement would choose another', !copyFurniture.missing && copyFurniture.copied && copyFurniture.ok && copyFurniture.normalOi === 1 && copyFurniture.preferredOi === 2 && copyFurniture.preferredPreserved && copyFurniture.sourceOi === 2 && copyFurniture.addedOi === 2 && copyFurniture.addedDir === copyFurniture.sourceDir, JSON.stringify(copyFurniture));
  check('ship copy: copied furniture keeps its raw parameters and undo removes the clone', copyFurniture.parametersSame && copyFurniture.sourceParamCount > 0 && copyFurniture.countAfter === copyFurniture.count0 + 1 && copyFurniture.countAfterUndo === copyFurniture.count0, JSON.stringify(copyFurniture));

  const layerAll = await ev(`(()=>{
    const D=ShipViewer._debug;
    const fgBtn=document.querySelector('.ship-layer-select[data-layer="fg"]');
    const bgBtn=document.querySelector('.ship-layer-select[data-layer="bg"]');
    const objBtn=document.querySelector('.ship-layer-select[data-layer="objects"]');
    const btn=document.getElementById('shipLayerSelectAll');
    if(!btn)return{missing:true};
    const state=()=>({layers:D.getSelectedTileLayersForTest(),active:D.getView().activeLayer,text:btn.textContent.trim(),pressed:btn.getAttribute('aria-pressed')});
    fgBtn.click();
    const fgOnly=state();
    btn.click();
    const both={...state(),fgSelected:fgBtn.classList.contains('selected'),bgSelected:bgBtn.classList.contains('selected')};
    btn.click();
    const single=state();
    objBtn.click();
    const objectOnly=state();
    btn.click();
    const fromObjects=state();
    fgBtn.click();
    return{fgOnly,both,single,objectOnly,fromObjects};
  })()`);
  check('ship layers: Select All selects both fg+bg, toggles back to the active layer, and keeps its state in sync', !layerAll.missing && layerAll.fgOnly.layers.join('+') === 'fg' && layerAll.fgOnly.text === '选择全部' && layerAll.fgOnly.pressed === 'false' && layerAll.both.layers.join('+') === 'fg+bg' && layerAll.both.active === 'fg' && layerAll.both.text === '取消全选' && layerAll.both.pressed === 'true' && layerAll.both.fgSelected && layerAll.both.bgSelected && layerAll.single.layers.join('+') === 'fg' && layerAll.single.active === 'fg' && layerAll.single.text === '选择全部' && layerAll.single.pressed === 'false', JSON.stringify(layerAll));
  check('ship layers: Select All from a non-tile layer switches back to a tile layer before selecting fg+bg', !layerAll.missing && layerAll.objectOnly.layers.length === 0 && layerAll.objectOnly.active === 'objects' && layerAll.fromObjects.layers.join('+') === 'fg+bg' && layerAll.fromObjects.active === 'fg', JSON.stringify(layerAll));
} catch (e) { console.error('TEST ERROR', e?.stack || e); exitCode = 1; }
finally {
  try { if (ws) ws.close(); } catch {}
  try { process.kill(cp.pid); } catch {}
  await sleep(700); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}
if (errs.length) { console.log('RUNTIME_EXCEPTIONS\n' + errs.join('\n')); exitCode = 1; }
const failed = results.filter((r) => !r.pass); console.log('SUMMARY ' + (results.length - failed.length) + '/' + results.length + ' passed; runtimeExceptions=' + errs.length); if (failed.length) exitCode = 1; process.exit(exitCode);
