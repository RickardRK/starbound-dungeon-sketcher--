// Regression for Dungeon unsaved-change protection when replacing the map and leaving the page.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = 'C:\\osbtest_edge_maprange_\\dungeonguard_profile', port = 9330;
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'osb-dungeon-guard-'));
const mapFixture = path.join(tmpRoot, 'small-map.json');
const projectFixture = path.join(tmpRoot, 'small-project.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const makeMap = (width, height) => ({
  width, height, tilewidth: 8, tileheight: 8, orientation: 'orthogonal', renderorder: 'right-down', tilesets: [],
  layers: [
    { id: 1, name: 'back', type: 'tilelayer', x: 0, y: 0, width, height, opacity: 1, visible: true, data: Array(width * height).fill(0) },
    { id: 2, name: 'front', type: 'tilelayer', x: 0, y: 0, width, height, opacity: 1, visible: true, data: Array(width * height).fill(0) },
    { id: 3, name: 'objects', type: 'objectgroup', opacity: 1, visible: true, objects: [] },
    { id: 4, name: 'anchors etc', type: 'objectgroup', opacity: 1, visible: true, objects: [] },
    { id: 5, name: 'air', type: 'tilelayer', x: 0, y: 0, width, height, opacity: 1, visible: true, data: Array(width * height).fill(0) }
  ]
});
fs.writeFileSync(mapFixture, JSON.stringify(makeMap(3, 2)), 'utf8');
fs.writeFileSync(projectFixture, JSON.stringify({
  format: 'starbound-dungeon-sketcher', version: 1, map: makeMap(2, 3), tilesets: [], settings: {
    mapName: 'Project Loaded Dungeon', dungeonName: 'project-test', anchor: 'entrance', gravity: 80, maxRadius: 100,
    protected: false, embedTilesets: false, showMarkers: false, showGrid: true, showCoords: true, showObjectBounds: false,
    showSymmetryAxes: true, showLightPreview: false, lightPreviewTime: 'night', forceFullRender: false
  }
}), 'utf8');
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
  async function waitFor(expression, timeoutMs = 60000) { for (let i = 0; i < Math.ceil(timeoutMs / 250); i++) { if (await ev(expression)) return true; await sleep(250); } return false; }
  for (let i = 0; i < 200; i++) { if (await ev('!!(window.DungeonDebug && typeof DungeonDebug.isDirty === "function" && window.__dungeonBootDone === true)')) break; await sleep(500); }
  await ev('(() => { window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 30); window.cancelAnimationFrame = (id) => clearTimeout(id); return true; })()');
  await ev('document.getElementById("modeDungeonBtn").click(); true');
  await sleep(200);

  const baseline = await ev(`(()=>{const D=DungeonDebug,S=D.getState();return{isDirty:D.isDirty(),history:S.historyIndex,width:S.map.width,shipOpen:!!window.__shipViewerOpen};})()`);
  check('dungeon guard: fresh map starts clean', baseline.isDirty === false && baseline.history === 0 && baseline.shipOpen === false, JSON.stringify(baseline));

  const meta = await ev(`(()=>{const D=DungeonDebug,els=D.getEls(),name=els.mapName.value,prot=els.protectedMap.checked;els.mapName.value=name+' [dirty]';const nameDirty=D.isDirty();els.mapName.value=name;const nameRestored=D.isDirty();els.protectedMap.checked=!prot;const protDirty=D.isDirty();els.protectedMap.checked=prot;const protRestored=D.isDirty();return{nameDirty,nameRestored,protDirty,protRestored};})()`);
  check('dungeon guard: document settings count as unsaved changes and restoring them restores clean state', meta.nameDirty && !meta.nameRestored && meta.protDirty && !meta.protRestored, JSON.stringify(meta));

  const mapEdit = await ev(`(()=>{const D=DungeonDebug,S=D.getState(),els=D.getEls(),oldW=S.map.width;els.width.value=String(oldW+1);document.getElementById('applyMapBtn').click();const edited={dirty:D.isDirty(),width:S.map.width,history:S.historyIndex};document.getElementById('undoBtn').click();const undone={dirty:D.isDirty(),width:S.map.width,history:S.historyIndex};els.width.value=String(S.map.width);return{oldW,edited,undone};})()`);
  check('dungeon guard: a map edit marks dirty, and undo back to the clean snapshot clears it', mapEdit.edited.dirty && mapEdit.edited.width === mapEdit.oldW + 1 && mapEdit.edited.history > 0 && !mapEdit.undone.dirty && mapEdit.undone.width === mapEdit.oldW && mapEdit.undone.history === 0, JSON.stringify(mapEdit));

  await ev(`(()=>{const D=DungeonDebug,els=D.getEls();els.mapName.value='Unsaved guard test';window.__confirmCalls=[];window.__origConfirm=window.confirm;window.confirm=(msg)=>{window.__confirmCalls.push(String(msg));return false;};return D.isDirty();})()`);
  const newMapCancel = await ev(`(()=>{const D=DungeonDebug,S=D.getState();const before={width:S.map.width,height:S.map.height,history:S.historyIndex};document.getElementById('newMapBtn').click();return{before,after:{width:S.map.width,height:S.map.height,history:S.historyIndex,dirty:D.isDirty()},calls:window.__confirmCalls.slice(),status:document.getElementById('status').textContent};})()`);
  check('dungeon guard: New Map asks before discarding, and Cancel keeps the dirty map', newMapCancel.after.width === newMapCancel.before.width && newMapCancel.after.height === newMapCancel.before.height && newMapCancel.after.dirty && newMapCancel.calls.length === 1 && newMapCancel.calls[0].includes('新建地图') && newMapCancel.status.includes('仍然保留'), JSON.stringify(newMapCancel));

  const unloadDirty = await ev(`(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return{prevented:e.defaultPrevented};})()`);
  check('dungeon guard: leaving or refreshing a dirty page triggers beforeunload protection', unloadDirty.prevented, JSON.stringify(unloadDirty));

  await setFile('#mapInput', [mapFixture]);
  await sleep(500);
  const mapCancel = await ev(`(()=>{const D=DungeonDebug,S=D.getState();return{width:S.map.width,height:S.map.height,dirty:D.isDirty(),inputCleared:document.getElementById('mapInput').value==='',calls:window.__confirmCalls.slice()};})()`);
  check('dungeon guard: opening a Tiled map asks first; Cancel keeps the map and resets the picker', mapCancel.width === newMapCancel.before.width && mapCancel.height === newMapCancel.before.height && mapCancel.dirty && mapCancel.inputCleared && mapCancel.calls.length === 2 && mapCancel.calls[1].includes('打开地图'), JSON.stringify(mapCancel));

  await setFile('#projectInput', [projectFixture]);
  await sleep(500);
  const projectCancel = await ev(`(()=>{const D=DungeonDebug,S=D.getState();return{width:S.map.width,height:S.map.height,dirty:D.isDirty(),inputCleared:document.getElementById('projectInput').value==='',calls:window.__confirmCalls.slice()};})()`);
  check('dungeon guard: opening a project asks first; Cancel keeps the map and resets the picker', projectCancel.width === newMapCancel.before.width && projectCancel.height === newMapCancel.before.height && projectCancel.dirty && projectCancel.inputCleared && projectCancel.calls.length === 3 && projectCancel.calls[2].includes('打开工程'), JSON.stringify(projectCancel));

  await ev(`window.confirm=(msg)=>{window.__confirmCalls.push(String(msg));return true;}; true`);
  await setFile('#mapInput', [mapFixture]);
  const mapLoaded = await waitFor(`DungeonDebug.getState().map.width===3 && DungeonDebug.getState().map.height===2`);
  const afterMap = await ev(`(()=>{const D=DungeonDebug,S=D.getState();return{dirty:D.isDirty(),width:S.map.width,height:S.map.height,history:S.historyIndex,calls:window.__confirmCalls.slice()};})()`);
  check('dungeon guard: confirming a map replacement loads the new map and marks it clean', mapLoaded && !afterMap.dirty && afterMap.width === 3 && afterMap.height === 2 && afterMap.history === 0 && afterMap.calls.length === 4 && afterMap.calls[3].includes('打开地图'), JSON.stringify(afterMap));

  await ev(`(()=>{const els=DungeonDebug.getEls();els.mapName.value='Unsaved before project';return true;})()`);
  await setFile('#projectInput', [projectFixture]);
  const projectLoaded = await waitFor(`DungeonDebug.getState().map.width===2 && DungeonDebug.getState().map.height===3`);
  const afterProject = await ev(`(()=>{const D=DungeonDebug,S=D.getState(),els=D.getEls();return{dirty:D.isDirty(),width:S.map.width,height:S.map.height,mapName:els.mapName.value,tilesets:S.tilesets.length,calls:window.__confirmCalls.slice()};})()`);
  check('dungeon guard: confirming a project replacement loads it and marks it clean', projectLoaded && !afterProject.dirty && afterProject.width === 2 && afterProject.height === 3 && afterProject.mapName === 'Project Loaded Dungeon' && afterProject.calls.length === 5 && afterProject.calls[4].includes('打开工程'), JSON.stringify(afterProject));

  const saved = await ev(`(()=>{const D=DungeonDebug,els=D.getEls();els.mapName.value='Saved Dungeon Guard';const orig=HTMLAnchorElement.prototype.click;let clicks=0;HTMLAnchorElement.prototype.click=function(){clicks++;};try{document.getElementById('saveProjectBtn').click();}finally{HTMLAnchorElement.prototype.click=orig;}const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return{clicks,dirty:D.isDirty(),unloadPrevented:e.defaultPrevented,mapName:els.mapName.value};})()`);
  check('dungeon guard: Save Project creates the download and marks the document clean; unload is no longer blocked', saved.clicks === 1 && !saved.dirty && !saved.unloadPrevented && saved.mapName === 'Saved Dungeon Guard', JSON.stringify(saved));

  const newClean = await ev(`(()=>{const D=DungeonDebug,els=D.getEls(),beforeCalls=window.__confirmCalls.length;els.width.value='4';els.height.value='5';els.tileWidth.value='8';els.tileHeight.value='8';document.getElementById('newMapBtn').click();const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return{width:D.getState().map.width,height:D.getState().map.height,dirty:D.isDirty(),newCalls:window.__confirmCalls.length-beforeCalls,unloadPrevented:e.defaultPrevented};})()`);
  check('dungeon guard: a clean map can be replaced without a prompt, and stays clean after loading', newClean.width === 4 && newClean.height === 5 && !newClean.dirty && newClean.newCalls === 0 && !newClean.unloadPrevented, JSON.stringify(newClean));

  await ev(`window.confirm=window.__origConfirm||window.confirm; true`);
} catch (e) { console.error('TEST ERROR', e?.stack || e); exitCode = 1; }
finally {
  try { if (ws) ws.close(); } catch {}
  try { process.kill(cp.pid); } catch {}
  await sleep(700);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
}
if (errs.length) { console.log('RUNTIME_EXCEPTIONS\n' + errs.join('\n')); exitCode = 1; }
const failed = results.filter((r) => !r.pass); console.log('SUMMARY ' + (results.length - failed.length) + '/' + results.length + ' passed; runtimeExceptions=' + errs.length); if (failed.length) exitCode = 1; process.exit(exitCode);
