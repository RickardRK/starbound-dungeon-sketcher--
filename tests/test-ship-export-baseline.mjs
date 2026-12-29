// Regression for aligning Ship with Dungeon: a successful export copy becomes
// the clean baseline, while later edits/undo/redo are compared against that baseline.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), rootDir = path.resolve(here, '..');
const fixture = path.join(rootDir, 'docs', 'live-oracle', 'gic-clean.shipworld');
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = 'C:\\osbtest_edge_maprange_\\shipexport_profile', port = 9331;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.rmSync(profile, { recursive: true, force: true });
const cp = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--user-data-dir=' + profile, '--remote-debugging-port=' + port, '--window-size=1600,1000', 'http://127.0.0.1:8765/index.html'], { detached: true, stdio: 'ignore' });
cp.unref();
const results = [];
let ws, exitCode = 0; const errs = [];
const check = (name, cond, details = '') => { results.push({ name, pass: !!cond, details: String(details).slice(0, 1000) }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + String(details).slice(0, 1000))); };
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
  await sleep(300);

  const edit = await ev(`(()=>{
    const D=ShipViewer._debug, sh=D.getShip();
    let hit=null; outer: for(let y=0;y<sh.height;y++)for(let x=0;x<sh.width;x++){const c=D.getCellForTest(x,y);if(c.fg<65000&&c.collision>=3){hit={x,y,before:c};break outer;}}
    if(!hit)return{missing:true};
    document.querySelector('.ship-layer-select[data-layer="fg"]').click();
    D.setTileSelectionRectForTest('fg',hit.x,hit.y,1,1);
    document.getElementById('shipSelectionDeleteBtn').click();
    return{x:hit.x,y:hit.y,beforeFg:hit.before.fg,afterFg:D.getCellForTest(hit.x,hit.y).fg,dirtyBeforeExport:D.hasUnsavedChanges(),pendingBeforeExport:D.getPendingEdits().length};
  })()`);
  check('ship baseline: a fresh container edit is dirty and has pending cells before export', !edit.missing && edit.afterFg === 65535 && edit.dirtyBeforeExport && edit.pendingBeforeExport === 1, JSON.stringify(edit));

  const exported = await ev(`(async()=>{
    const D=ShipViewer._debug, statusEl=document.getElementById('shipEditStatus');
    const orig=HTMLAnchorElement.prototype.click; let clicks=0;
    HTMLAnchorElement.prototype.click=function(){clicks++;};
    let status='';
    try {
      document.getElementById('shipEditSave').click();
      const started=performance.now();
      while(performance.now()-started<120000){
        status=statusEl.textContent||'';
        if(status.startsWith('已下载副本')||status.startsWith('导出失败'))break;
        await new Promise(r=>setTimeout(r,100));
      }
    } finally { HTMLAnchorElement.prototype.click=orig; }
    const event=new Event('beforeunload',{cancelable:true}); window.dispatchEvent(event);
    return{clicks,status,dirty:D.hasUnsavedChanges(),pending:D.getPendingEdits().length,history:D.getShipEditHistory(),unloadPrevented:event.defaultPrevented};
  })()`);
  check('ship baseline: a successful export copy clears dirty without discarding pending edits or undo history', exported.clicks === 1 && exported.status.startsWith('已下载副本') && !exported.dirty && exported.pending === 1 && exported.history.undo >= 1 && !exported.unloadPrevented, JSON.stringify(exported));

  const discard = await ev(`(()=>{
    const orig=window.confirm; let msg='';
    window.confirm=(value)=>{msg=String(value);return false;};
    try { document.getElementById('shipEditDiscard').click(); } finally { window.confirm=orig; }
    return{message:msg,open:ShipViewer.isOpen(),dirty:ShipViewer._debug.hasUnsavedChanges()};
  })()`);
  check('ship baseline: Discard/Reload still detects already-exported in-memory edits and asks before reloading the original', discard.open && !discard.dirty && discard.message.includes('已导出或未导出') && discard.message.includes('瓦片 1 格'), JSON.stringify(discard));

  const level = await ev(`(()=>{
    const D=ShipViewer._debug, el=document.getElementById('shipEditLevel'), old=el.value;
    const n=Number(old||0); el.value=String(n+1); const changed=D.hasUnsavedChanges();
    el.value=old; const restored=D.hasUnsavedChanges();
    return{changed,restored,old};
  })()`);
  check('ship baseline: ship.level is compared with the exported baseline and restoring it clears dirty again', level.changed && !level.restored, JSON.stringify(level));

  const undo = await ev(`(()=>{
    const D=ShipViewer._debug; D.undoEdit();
    const e=new Event('beforeunload',{cancelable:true}); window.dispatchEvent(e);
    return{dirty:D.hasUnsavedChanges(),pending:D.getPendingEdits().length,unloadPrevented:e.defaultPrevented,history:D.getShipEditHistory()};
  })()`);
  check('ship baseline: undo after export is dirty because the current ship no longer matches the exported copy', undo.dirty && undo.pending === 0 && undo.unloadPrevented && undo.history.redo >= 1, JSON.stringify(undo));

  const redo = await ev(`(()=>{
    const D=ShipViewer._debug; D.redoEdit();
    const e=new Event('beforeunload',{cancelable:true}); window.dispatchEvent(e);
    return{dirty:D.hasUnsavedChanges(),pending:D.getPendingEdits().length,unloadPrevented:e.defaultPrevented,history:D.getShipEditHistory()};
  })()`);
  check('ship baseline: redo back to the exported state is clean again', !redo.dirty && redo.pending === 1 && !redo.unloadPrevented, JSON.stringify(redo));

  const extra = await ev(`(()=>{
    const D=ShipViewer._debug, sh=D.getShip();
    let hit=null; outer: for(let y=0;y<sh.height;y++)for(let x=0;x<sh.width;x++){if(x===${edit.x}&&y===${edit.y})continue;const c=D.getCellForTest(x,y);if(c.fg<65000&&c.collision>=3){hit={x,y};break outer;}}
    if(!hit)return{missing:true};
    D.setTileSelectionRectForTest('fg',hit.x,hit.y,1,1);
    document.getElementById('shipSelectionDeleteBtn').click();
    const e=new Event('beforeunload',{cancelable:true}); window.dispatchEvent(e);
    return{dirty:D.hasUnsavedChanges(),pending:D.getPendingEdits().length,unloadPrevented:e.defaultPrevented};
  })()`);
  check('ship baseline: a further edit after export becomes dirty again and blocks page unload', !extra.missing && extra.dirty && extra.pending === 2 && extra.unloadPrevented, JSON.stringify(extra));

  await ev('ShipViewer.close(); true');
} catch (e) { console.error('TEST ERROR', e?.stack || e); exitCode = 1; }
finally {
  try { if (ws) ws.close(); } catch {}
  try { process.kill(cp.pid); } catch {}
  await sleep(700); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}
if (errs.length) { console.log('RUNTIME_EXCEPTIONS\n' + errs.join('\n')); exitCode = 1; }
const failed = results.filter((r) => !r.pass); console.log('SUMMARY ' + (results.length - failed.length) + '/' + results.length + ' passed; runtimeExceptions=' + errs.length); if (failed.length) exitCode = 1; process.exit(exitCode);
