// Regression for the ESC data-loss report and the conservative repair of
// collision=0 values written by older versions of the ship editor.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), rootDir = path.resolve(here, '..');
const fixture = path.join(rootDir, 'docs', 'live-oracle', 'gic-clean.shipworld');
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = 'C:\\osbtest_edge_maprange_\\shipguard_profile', port = 9329;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.rmSync(profile, { recursive: true, force: true });
const cp = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--user-data-dir=' + profile, '--remote-debugging-port=' + port, '--window-size=1600,1000', 'http://127.0.0.1:8765/index.html'], { detached: true, stdio: 'ignore' });
cp.unref();
const results = [];
let ws, exitCode = 0; const errs = [];
const check = (name, cond, details = '') => { results.push({ name, pass: !!cond, details: String(details).slice(0, 900) }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + String(details).slice(0, 900))); };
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
  const waitLoaded = async (previous = null) => {
    for (let i = 0; i < 300; i++) {
      await sleep(400);
      const ok = await ev(`(()=>{const s=ShipViewer._debug.getShip();return !!(s&&s.entities&&s.entities.length>5000${previous ? '&&s!==window.__previousShip' : ''});})()`);
      if (ok) return;
    }
    throw new Error('fixture did not load');
  };
  for (let i = 0; i < 200; i++) { if (await ev('!!(window.ShipViewer && window.DungeonDebug && window.__dungeonBootDone === true)')) break; await sleep(500); }
  await ev('(() => { window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 30); window.cancelAnimationFrame = (id) => clearTimeout(id); return true; })()');
  await ev('document.getElementById("modeShipBtn").click()'); await sleep(250);
  await setFile('#shipInput', [fixture]);
  await waitLoaded();

  const baseline = await ev(`(()=>{const D=ShipViewer._debug,scan=D.legacyCollisionScan(),b=document.getElementById('shipEditRepairLegacyCollision');return{open:ShipViewer.isOpen(),dirty:D.hasUnsavedChanges(),scan:scan.count,buttonPresent:!!b,disabled:b?.disabled,text:b?.textContent||''};})()`);
  check('ship load: clean fixture is not dirty and its border-connected original Null cells are not flagged', baseline.open && !baseline.dirty && baseline.scan === 0 && baseline.buttonPresent && baseline.disabled, JSON.stringify(baseline));

  const legacy = await ev(`(async()=>{
    const D=ShipViewer._debug, sh=D.getShip(), W=sh.width, H=sh.height;
    let hit=null;
    outer: for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){
      const c=D.getCellForTest(x,y); if(!(c.fg<65000&&c.bg<65000&&c.collision>=3))continue;
      const ns=[D.getCellForTest(x-1,y),D.getCellForTest(x+1,y),D.getCellForTest(x,y-1),D.getCellForTest(x,y+1)];
      if(ns.every(n=>n.fg<65000)){hit={x,y,c};break outer;}
    }
    if(!hit)return {missing:true};
    const old=hit.c;
    const result=await ShipWorldEdit.applyTileEdits(D.getSourceBytes(),[{x:hit.x,y:hit.y,fg:65535,collision:0}]);
    const applyStatus={editedCells:result.editedCells,sameKeys:new ShipWorldLib.BTreeDB5(result.bytes).getAllKeys().length===sh.keyTotal};
    window.__previousShip=sh;
    await ShipViewer.loadFile(new File([result.bytes],'legacy-collision.shipworld',{type:'application/octet-stream'}));
    const loaded=D.getShip(), cell=D.getCellForTest(hit.x,hit.y), btn=document.getElementById('shipEditRepairLegacyCollision');
    const scan=D.legacyCollisionScan();
    const loadState={dirty:D.hasUnsavedChanges(),fg:cell.fg,bg:cell.bg,collision:cell.collision,scanCount:scan.count,buttonDisabled:btn.disabled,buttonText:btn.textContent,status:document.getElementById('shipEditStatus').textContent};
    const origConfirm=window.confirm; window.confirm=()=>true;
    btn.click();
    const repaired=D.getCellForTest(hit.x,hit.y);
    const repairedState={fg:repaired.fg,bg:repaired.bg,collision:repaired.collision,dirty:D.hasUnsavedChanges(),buttonDisabled:btn.disabled,status:document.getElementById('shipEditStatus').textContent};
    D.undoEdit();
    const undone=D.getCellForTest(hit.x,hit.y);
    const undoState={fg:undone.fg,bg:undone.bg,collision:undone.collision,dirty:D.hasUnsavedChanges()};
    window.confirm=origConfirm;
    return {x:hit.x,y:hit.y,oldFg:old.fg,oldBg:old.bg,oldCollision:old.collision,applyStatus,loadState,repairedState,undoState};
  })()`);
  check('legacy collision: a real collision=0 erase in a generated shipworld is detected on load, and border Null is not counted', !legacy.missing && legacy.applyStatus.sameKeys && legacy.loadState.fg === 65535 && legacy.loadState.collision === 0 && legacy.loadState.bg === legacy.oldBg && legacy.loadState.scanCount === 1 && !legacy.loadState.buttonDisabled && !legacy.loadState.dirty, JSON.stringify(legacy));
  check('legacy collision: repair button writes None(1) only into the in-memory pending export and undo restores the old file state', !legacy.missing && legacy.repairedState.fg === 65535 && legacy.repairedState.collision === 1 && legacy.undoState.collision === 0 && legacy.undoState.fg === 65535 && legacy.repairedState.dirty && legacy.repairedState.buttonDisabled, JSON.stringify({repaired:legacy.repairedState,undo:legacy.undoState}));

  // Reload the untouched fixture before testing close/ESC guards.
  await ev('(()=>{window.__previousShip=ShipViewer._debug.getShip();return true;})()');
  await setFile('#shipInput', [fixture]);
  await waitLoaded(true);

  const guard = await ev(`(async()=>{
    const D=ShipViewer._debug, sh=D.getShip(), W=sh.width;
    let hit=null; outer: for(let y=1;y<sh.height;y++)for(let x=0;x<W;x++){const c=D.getCellForTest(x,y);if(c.fg<65000&&c.collision>=3){hit={x,y,c};break outer;}}
    if(!hit)return {missing:true};
    document.querySelector('.ship-layer-select[data-layer="fg"]').click();
    D.setTileSelectionRectForTest('fg',hit.x,hit.y,1,1);
    document.getElementById('shipSelectionDeleteBtn').click();
    const pendingFg=D.getCellForTest(hit.x,hit.y).fg;
    const origConfirm=window.confirm, confirms=[]; window.confirm=(msg)=>{confirms.push(String(msg));return false;};
    const fireEsc=()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    const snapshot=()=>({open:ShipViewer.isOpen(),dirty:D.hasUnsavedChanges(),selection:D.getTileSelectionForTest()!==null,fg:D.getCellForTest(hit.x,hit.y).fg,status:document.getElementById('shipStatus').textContent,editStatus:document.getElementById('shipEditStatus').textContent,confirmCount:confirms.length});
    const initial=snapshot();
    fireEsc(); await new Promise(r=>setTimeout(r,30)); const afterFirstEsc=snapshot();
    fireEsc(); await new Promise(r=>setTimeout(r,30)); const afterSecondEsc=snapshot();
    document.getElementById('shipCloseBtn').click(); const afterCloseCancel=snapshot();
    document.getElementById('modeDungeonBtn').click(); const afterModeCancel=snapshot();
    await ShipViewer.loadFile(new File([new Uint8Array([0])],'another.shipworld'));
    const afterLoadCancel=snapshot();
    const leaveEvent=new Event('beforeunload',{cancelable:true});
    const leaveResult=window.dispatchEvent(leaveEvent);
    const beforeUndoUnload={prevented:leaveEvent.defaultPrevented,returnValue:leaveEvent.returnValue};
    D.undoEdit();
    const afterUndo=snapshot();
    const leaveEvent2=new Event('beforeunload',{cancelable:true});
    window.dispatchEvent(leaveEvent2);
    const afterUndoUnload={prevented:leaveEvent2.defaultPrevented};
    document.getElementById('modeDungeonBtn').click();
    await new Promise(r=>setTimeout(r,60));
    const afterCleanMode={open:ShipViewer.isOpen(),confirmCount:confirms.length,modeDungeonActive:document.getElementById('modeDungeonBtn').classList.contains('active')};
    window.confirm=origConfirm;
    return {x:hit.x,y:hit.y,originalFg:hit.c.fg,pendingFg,confirms,initial,afterFirstEsc,afterSecondEsc,afterCloseCancel,afterModeCancel,afterLoadCancel,leaveResult,beforeUndoUnload,afterUndo,afterUndoUnload,afterCleanMode};
  })()`);
  check('dirty guard: ESC only cancels the selection first, then refuses to close; no pending edits are discarded', !guard.missing && guard.pendingFg === 65535 && guard.afterFirstEsc.open && guard.afterSecondEsc.open && guard.afterSecondEsc.dirty && guard.afterSecondEsc.fg === 65535 && guard.afterFirstEsc.fg === 65535 && guard.afterSecondEsc.selection === false, JSON.stringify(guard));
  check('dirty guard: close button, mode switch, and loading another file all ask before discarding; Cancel keeps edits', !guard.missing && guard.afterCloseCancel.open && guard.afterModeCancel.open && guard.afterLoadCancel.open && guard.afterLoadCancel.dirty && guard.afterLoadCancel.fg === 65535 && guard.afterLoadCancel.confirmCount === 3 && guard.confirms.some(x=>x.includes('关闭飞船编辑')) && guard.confirms.some(x=>x.includes('切回地牢模式')) && guard.confirms.some(x=>x.includes('载入另一个')), JSON.stringify({confirms:guard.confirms,close:guard.afterCloseCancel,mode:guard.afterModeCancel,load:guard.afterLoadCancel}));
  check('dirty guard: page unload is blocked while edits remain, and undo returns to a clean closeable state', !guard.missing && guard.beforeUndoUnload.prevented && !guard.afterUndo.dirty && !guard.afterUndoUnload.prevented && guard.afterUndo.fg === guard.originalFg && !guard.afterCleanMode.open && guard.afterCleanMode.modeDungeonActive && guard.afterCleanMode.confirmCount === 3, JSON.stringify({leave:guard.beforeUndoUnload,undo:guard.afterUndo,undoUnload:guard.afterUndoUnload,clean:guard.afterCleanMode}));
} catch (e) { console.error('TEST ERROR', e?.stack || e); exitCode = 1; }
finally {
  try { if (ws) ws.close(); } catch {}
  try { process.kill(cp.pid); } catch {}
  await sleep(700); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}
if (errs.length) { console.log('RUNTIME_EXCEPTIONS\n' + errs.join('\n')); exitCode = 1; }
const failed = results.filter((r) => !r.pass); console.log('SUMMARY ' + (results.length - failed.length) + '/' + results.length + ' passed; runtimeExceptions=' + errs.length); if (failed.length) exitCode = 1; process.exit(exitCode);
