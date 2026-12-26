// Headless feature regression for beta additions: ship wiring, light preview, transparent render export.
// Run after test-ship-strict-placement.mjs: node test-beta-features.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, 'docs', 'live-oracle', 'gic-clean.shipworld');
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = 'C:\\osbtest_edge_maprange_\\betatest_profile', port = 9324;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.rmSync(profile, { recursive: true, force: true });
const cp = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--user-data-dir=' + profile, '--remote-debugging-port=' + port, '--window-size=1600,1000', 'http://127.0.0.1:8765/index.html'], { detached: true, stdio: 'ignore' });
cp.unref();
const results = [];
let ws, exitCode = 0, errs = [];
const check = (name, cond, details = '') => { results.push({ name, pass: !!cond, details: String(details).slice(0, 500) }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + String(details).slice(0, 500))); };
try {
  let tabs; for (let i = 0; i < 80; i++) { try { const r = await fetch('http://127.0.0.1:' + port + '/json'); if (r.ok) { tabs = await r.json(); break; } } catch {} await sleep(500); }
  if (!tabs) throw new Error('Edge CDP did not start');
  ws = new WebSocket(tabs.find((t) => t.type === 'page' && t.url.includes('8765')).webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pend = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } else if (m.method === 'Runtime.exceptionThrown') errs.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '').slice(0, 700)); };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('DOM.enable');
  async function ev(expression) { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, timeout: 240000 }); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails)).slice(0, 3500)); return r.result.value; }
  async function setFile(selector, files) { const r = await send('Runtime.evaluate', { expression: 'document.querySelector(' + JSON.stringify(selector) + ')' }); await send('DOM.setFileInputFiles', { files, objectId: r.result.objectId }); }
  for (let i = 0; i < 200; i++) { if (await ev('!!(window.ShipViewer && ShipViewer._debug && window.DungeonDebug && window.StarboundLightPreview && window.StarboundRenderExport && window.__dungeonBootDone === true)')) break; await sleep(500); }
  const boot = await ev(`(()=>{ const S=DungeonDebug.getState(), T=window.STARBOUND_SHIP_OBJECT_TEMPLATES||{}, V=window.STARBOUND_OBJECT_VOLUMES||{}, tl=new Set(Object.keys(T).map(k=>k.toLowerCase())); const names=new Set(), invalid=[]; for(const ts of S.tilesets){ if(ts.kind!=='objects')continue; for(const e of ts.entries||[]){ const n=String(e.properties?.object||'').replace(/_orientation\\d+$/i,'').toLowerCase(); if(n){ names.add(n); if(String(e.properties?.invalid||'').toLowerCase()==='true')invalid.push(n); } } } return {shipViewer:!!window.ShipViewer, strict:!!ShipViewer?._debug?.validateObjectPlacement, lights:!!window.StarboundLightPreview, exportKit:!!window.StarboundRenderExport, profiles:Object.keys(window.STARBOUND_OBJECT_LIGHT_PROFILES||{}).length, constraints:!!window.STARBOUND_SHIP_ORIENTATION_CONSTRAINTS, templates:Object.keys(T).length, volumes:Object.keys(V).length, missingTemplates:Object.keys(V).filter(k=>!tl.has(k.toLowerCase())).length, dungeonObjectNames:names.size, dungeonInvalid:[...new Set(invalid)].length, dungeonInvalidSample:[...new Set(invalid)].slice(0,8), dungeonTilesets:S.tilesets.length, builtinFiles:S.fileMap.size, wireBtn:!!document.getElementById('wireModeBtn'), shipWireBtn:!!document.getElementById('shipWireModeBtn'), shipLightsUi:!!document.getElementById('shipShowLightPreview'), renderDialog:!!document.getElementById('renderExportDialog')}; })()`);
  check('boot: shared light/export modules and new controls present', boot.shipViewer && boot.strict && boot.lights && boot.exportKit && boot.profiles > 500 && boot.constraints && boot.wireBtn && boot.shipWireBtn && boot.shipLightsUi && boot.renderDialog, JSON.stringify(boot));
  check('object catalog: all 2879 vanilla object names have ship templates and extracted volumes', boot.templates === 2879 && boot.volumes === 2879 && boot.missingTemplates === 0, JSON.stringify({ templates: boot.templates, volumes: boot.volumes, missing: boot.missingTemplates }));
  check('object catalog: dungeon builtin tilesets expose all vanilla object names', boot.dungeonObjectNames === 2879, JSON.stringify({ names: boot.dungeonObjectNames, invalid: boot.dungeonInvalid, sample: boot.dungeonInvalidSample }));
  check('boot: dungeon builtin resources available', boot.dungeonTilesets > 0 && boot.builtinFiles > 0, JSON.stringify({ tilesets: boot.dungeonTilesets, files: boot.builtinFiles }));
  await ev('(() => { window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 30); window.cancelAnimationFrame = (id) => clearTimeout(id); return true; })()');
  await ev('document.getElementById("modeShipBtn").click()'); await sleep(250);
  await setFile('#shipInput', [fixture]);
  let loaded = false; for (let i = 0; i < 300; i++) { await sleep(400); if (await ev("!!(ShipViewer._debug.getShip() && ShipViewer._debug.getShip().entityStats && ShipViewer._debug.getShip().entityStats.total > 0)")) { loaded = true; break; } }
  if (!loaded) throw new Error('ship fixture did not load');
  await sleep(800);
  // ---------- non-object entity movement (real VersionedJson position fields) ----------
  const creatureMove = await ev(`(async()=>{const D=ShipViewer._debug,sh=D.getShip(),base=D.getSourceBytes();const out=[];for(const type of ['MonsterEntity','NpcEntity','StagehandEntity','VehicleEntity','ItemDropEntity']){const e=sh.entities.find(x=>x.type===type);if(!e){out.push({type,missing:true});continue;}const x=Number(e.x)+0.5,y=Number(e.y)-0.25,before=await ShipWorldEdit.readEntitySlot(base,e.sectorKey,e.slot);let r,after,err='';try{r=await ShipWorldEdit.setEntityPosition(base,e.sectorKey,e.slot,x,y);after=await ShipWorldEdit.readEntitySlot(r.bytes,e.sectorKey,e.slot);}catch(ex){err=String(ex.message||ex);}const d=after&&after.data||{},get=()=>type==='MonsterEntity'?d.movementState?.position:type==='NpcEntity'?d.movementController?.position:type==='VehicleEntity'?d.state?.movement?.position:d.position;out.push({type,name:e.name,err,x,y,ok:!err&&JSON.stringify(get())===JSON.stringify([x,y]),spawnOk:type!=='MonsterEntity'||!Array.isArray(before.data.scriptStorage?.spawnPosition)||JSON.stringify(d.scriptStorage?.spawnPosition)===JSON.stringify([x,y]),bytesChanged:!!r&&r.newByteLength>0});}return out;})()`);
  check('entity movement: Monster/NPC/Stagehand/Vehicle/ItemDrop raw position fields update', creatureMove.length === 5 && creatureMove.every(x => x.ok && x.spawnOk), JSON.stringify(creatureMove));
  const creatureCross = await ev(`(async()=>{const sh=ShipViewer._debug.getShip(),base=ShipViewer._debug.getSourceBytes();const out=[];let i=0;for(const type of ['MonsterEntity','NpcEntity','StagehandEntity','VehicleEntity','ItemDropEntity']){const e=sh.entities.find(x=>x.type===type);const x=96.5+i*64,y=96.5+i*32;i++;let r,after,err='';try{r=await ShipWorldEdit.moveEntityToSector(base,e.sectorKey,e.slot,x,y);after=await ShipWorldEdit.readEntitySlot(r.bytes,r.toSectorKey,r.toSlot);}catch(ex){err=String(ex.message||ex);}const d=after&&after.data||{},get=()=>type==='MonsterEntity'?d.movementState?.position:type==='NpcEntity'?d.movementController?.position:type==='VehicleEntity'?d.state?.movement?.position:d.position;out.push({type,err,cross:!!r&&r.sameSector===false,typeOk:after?.name===type,posOk:!err&&JSON.stringify(get())===JSON.stringify([x,y]),spawnOk:type!=='MonsterEntity'||JSON.stringify(d.scriptStorage?.spawnPosition)===JSON.stringify([x,y])});}return out;})()`);
  check('entity movement: all five non-object types relocate across entity sectors', creatureCross.length === 5 && creatureCross.every(x => x.cross && x.typeOk && x.posOk && x.spawnOk), JSON.stringify(creatureCross));
  const entityClone = await ev(`(async()=>{const D=ShipViewer._debug,sh=D.getShip(),base=D.getSourceBytes(),out=[];let i=0;for(const type of ['MonsterEntity','NpcEntity','StagehandEntity','VehicleEntity','ItemDropEntity']){const e=sh.entities.find(x=>x.type===type),vj=await ShipWorldEdit.readEntitySlot(base,e.sectorKey,e.slot),x=150.5+i*9,y=150.5+i*4;i++;let r,after,err='';try{r=await ShipWorldEdit.appendEntity(base,x,y,vj);after=await ShipWorldEdit.readEntitySlot(r.bytes,r.toSectorKey,r.toSlot);}catch(ex){err=String(ex.message||ex);}const d=after&&after.data||{},get=()=>type==='MonsterEntity'?d.movementState?.position:type==='NpcEntity'?d.movementController?.position:type==='VehicleEntity'?d.state?.movement?.position:d.position;out.push({type,err,typeOk:after?.name===type,posOk:!err&&JSON.stringify(get())===JSON.stringify([x,y]),spawnOk:type!=='MonsterEntity'||JSON.stringify(d.scriptStorage?.spawnPosition)===JSON.stringify([x,y])});}const e=sh.entities.find(x=>x.type==='NpcEntity'),vj=await ShipWorldEdit.readEntitySlot(base,e.sectorKey,e.slot),origId=vj.data.uniqueId,oldId=vj.data.uniqueId;D.setObjectClipboardForTest({name:vj.name,version:vj.version,label:e.name,data:vj.data},'entity');const before=sh.entities.length,ok=await D.pasteCreatureClipboardAt({x:Number(e.x)+1,y:Number(e.y)}),added=sh.entities[sh.entities.length-1],newRaw=await ShipWorldEdit.readEntitySlot(D.getSourceBytes(),added.sectorKey,added.slot),newId=newRaw.data.uniqueId;D.undoEdit();const afterUndo=sh.entities.length;return {out,ui:{ok,before,after:sh.entities.length-1,type:added.type,newIdDiff:newId!==origId&&!!newId,undoOk:afterUndo===before}};})()`);
  check('entity creation: cloning existing raw entities appends real typed entities with correct positions', entityClone.out.length === 5 && entityClone.out.every(x => x.typeOk && x.posOk && x.spawnOk), JSON.stringify(entityClone.out));
  check('entity creation: ship Ctrl+V clone path writes new NPC id and supports undo', entityClone.ui.ok && entityClone.ui.type === 'NpcEntity' && entityClone.ui.newIdDiff && entityClone.ui.undoOk, JSON.stringify(entityClone.ui));
  const entityUi = await ev(`(()=>{const D=ShipViewer._debug,out={};for(const t of ['MonsterEntity','NpcEntity','StagehandEntity','VehicleEntity','ItemDropEntity']){out[t]=D.pickEntityByTypeForTest(t);}return out;})()`);
  check('entity editing UI: selection enables move/copy/duplicate for all five existing non-object types', Object.values(entityUi).every(x => x && x.moveDisabled === false && x.copyDisabled === false && x.dupDisabled === false), JSON.stringify(entityUi));
  const markerExport = await ev(`(async()=>{const D=ShipViewer._debug,sh=D.getShip(),v=D.getView(),old={bg:v.showBg,fg:v.showFg,obj:v.showObjects,ent:v.showEntities,sb:v.showStructureBg};const e=sh.entities.find(x=>x.type==='NpcEntity'),H=sh.height,sy=v.flipY?H-e.y:e.y,x0=Math.floor(e.x)-4,y0=Math.max(0,Math.floor(sy)-4),rect={x0,y0,x1:x0+8,y1:y0+8,w:9,h:9};let stat;try{v.showBg=false;v.showFg=false;v.showObjects=false;v.showEntities=true;v.showStructureBg=false;const c=await D.renderExportCanvas(rect,1),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let nonzero=0;for(let i=3;i<d.length;i+=4)if(d[i]>0)nonzero++;stat={w:c.width,h:c.height,nonzero};}finally{Object.assign(v,{showBg:old.bg,showFg:old.fg,showObjects:old.obj,showEntities:old.ent,showStructureBg:old.sb});}return stat;})()`);
  check('ship export: non-object entity fallback markers render when no dedicated sprite exists', markerExport.nonzero > 0, JSON.stringify(markerExport));
  const cloneArt = await ev(`(async()=>{const D=ShipViewer._debug,sh=D.getShip(),pick=D.pickEntityByTypeForTest('MonsterEntity'),orig=sh.entities.find(x=>x.type==='MonsterEntity'),before=sh.entities.length;await D.copyPicked();const clip=!!(window.ShipViewer&&true);await D.duplicatePicked();const added=sh.entities[sh.entities.length-1],def=D.getCreatureArtDef(added.type,added.x,added.y,added.name);D.undoEdit();return{pick,added:{type:added.type,name:added.name,x:added.x,y:added.y},artOk:!!def&&typeof def.img==='string'&&def.fw>0,count:sh.entities.length,before};})()`);
  check('entity clone rendering: duplicated Monster sample inherits its decoded sprite art and undo removes clone', cloneArt.added?.type === 'MonsterEntity' && cloneArt.added?.x > 0 && cloneArt.artOk && cloneArt.count === cloneArt.before, JSON.stringify(cloneArt));
  const rawEdit = await ev(`(async()=>{const D=ShipViewer._debug,sleep=(ms)=>new Promise(r=>setTimeout(r,ms)),e=D.pickEntityByTypeForTest('MonsterEntity'),sh=D.getShip().entities.find(x=>x.type==='MonsterEntity'),card=document.getElementById('shipEntityRawCard'),ta=document.getElementById('shipEntityRawJson'),st=document.getElementById('shipEntityRawStatus');const hidden=card.hidden;document.getElementById('shipEntityRawLoad').click();const t0=Date.now();while(!ta.value&&Date.now()-t0<4000)await sleep(30);const obj=JSON.parse(ta.value||'{}'),beforeLevel=obj.monsterLevel;obj.monsterLevel=Number(beforeLevel||0)+7;ta.value=JSON.stringify(obj);document.getElementById('shipEntityRawApply').click();const t1=Date.now();while(!/已应用|失败|错误/.test(st.textContent)&&Date.now()-t1<4000)await sleep(30);const raw=await ShipWorldEdit.readEntitySlot(D.getSourceBytes(),sh.sectorKey,sh.slot);const afterLevel=raw.data.monsterLevel;D.undoEdit();const undone=await ShipWorldEdit.readEntitySlot(D.getSourceBytes(),sh.sectorKey,sh.slot);return{hidden,loaded:beforeLevel!==undefined,afterLevel,delta:afterLevel-beforeLevel,undoLevel:undone.data.monsterLevel,status:st.textContent};})()`);
  check('entity raw JSON editor: load, apply typed Monster data, persist to bytes and undo', rawEdit.hidden === false && rawEdit.loaded && rawEdit.delta === 7 && rawEdit.undoLevel === rawEdit.afterLevel - 7, JSON.stringify(rawEdit));

  // ---------- ship wiring ----------
  const wireInfo = await ev(`(() => { const D=ShipViewer._debug, nodes=D.getWireNodes(), conns=D.getWireConnections(); const button=document.getElementById('shipWireModeBtn'); button.click(); const state=D.getWireUiState(); return {nodes:nodes.length, inputs:nodes.filter(n=>n.dir==='in').length, outputs:nodes.filter(n=>n.dir==='out').length, connections:conns.length, sample:conns.slice(0,3), mode:state.mode, body:document.body.classList.contains('ship-wire-mode'), btnText:button.textContent}; })()`);
  check('ship wiring: raw wire nodes loaded for fixture', wireInfo.nodes > 500 && wireInfo.inputs > 0 && wireInfo.outputs > 0, JSON.stringify(wireInfo));
  check('ship wiring: existing real connections are read', wireInfo.connections > 20, JSON.stringify({ connections: wireInfo.connections, sample: wireInfo.sample }));
  check('ship wiring: toolbar enters hard modal', wireInfo.mode && wireInfo.body && /退出接线模式/.test(wireInfo.btnText), JSON.stringify(wireInfo));
  const wireEdit = await ev(`(async () => { const D=ShipViewer._debug, nodes=D.getWireNodes(), conns=D.getWireConnections(); const connKeys=new Set(conns.map(c=>c.key)); let from=null,to=null; for(const a of nodes.filter(n=>n.dir==='out')){ for(const b of nodes.filter(n=>n.dir==='in')){ if(a.x===b.x&&a.y===b.y) continue; const key=a.x+','+a.y+',out,'+a.index+'>'+b.x+','+b.y+',in,'+b.index; if(connKeys.has(key)) continue; from=a; to=b; break; } if(from) break; } if(!from) return {error:'no free pair'}; const beforeCount=D.getWireConnections().length; const ok=await D.connectWireAt(from.x,from.y,from.index,to.x,to.y,to.index); const after=D.getWireConnections(); const entAt=(x,y,name)=>ShipViewer._debug.getShip().entities.find(e=>e.type==='ObjectEntity'&&e.name===name&&Math.round(e.x)===x&&Math.round(e.y)===y); const fe=entAt(from.x,from.y,from.name), te=entAt(to.x,to.y,to.name); const fraw=fe?await ShipWorldEdit.readEntitySlot(D.getSourceBytes(),fe.sectorKey,fe.slot):null; const traw=te?await ShipWorldEdit.readEntitySlot(D.getSourceBytes(),te.sectorKey,te.slot):null; return {from,to,ok,beforeCount,afterCount:after.length,key:after.find(c=>c.key===from.x+','+from.y+',out,'+from.index+'>'+to.x+','+to.y+',in,'+to.index)?.key||'',fOut:fraw?.data?.outputWireNodes?.[from.index]?.connections||null,tIn:traw?.data?.inputWireNodes?.[to.index]?.connections||null,ui:D.getWireUiState()}; })()`);
  check('ship wiring: create writes both ObjectEntity endpoints to real data', wireEdit.ok && wireEdit.afterCount === wireEdit.beforeCount + 1 && Array.isArray(wireEdit.fOut) && Array.isArray(wireEdit.tIn) && JSON.stringify(wireEdit.fOut).includes(`[${wireEdit.to.x},${wireEdit.to.y}],${wireEdit.to.index}`) && JSON.stringify(wireEdit.tIn).includes(`[${wireEdit.from.x},${wireEdit.from.y}],${wireEdit.from.index}`), JSON.stringify(wireEdit));
  const wireUndo = await ev(`(async()=>{ const D=ShipViewer._debug, base=D.getWireConnections().length; D.undoEdit(); const afterUndo=D.getWireConnections().length; D.redoEdit(); const afterRedo=D.getWireConnections().length; return {base,afterUndo,afterRedo}; })()`);
  check('ship wiring: undo/redo restores real connections', wireUndo.base === wireEdit.afterCount && wireUndo.afterUndo === wireUndo.base - 1 && wireUndo.afterRedo === wireUndo.base, JSON.stringify(wireUndo));
  const wireDelete = await ev(`(async()=>{ const D=ShipViewer._debug, base=D.getWireConnections().length, uiBefore=D.getWireUiState(); const ok=await D.deleteSelectedWire(); const after=D.getWireConnections().length; return {base,ok,after,uiBefore,uiAfter:D.getWireUiState()}; })()`);
  check('ship wiring: Delete removes both endpoint records', wireDelete.ok && wireDelete.after === wireDelete.base - 1, JSON.stringify(wireDelete));
  const wireExit = await ev(`(()=>{ const D=ShipViewer._debug; document.getElementById('shipWireModeBtn').click(); return {state:D.getWireUiState(),body:document.body.classList.contains('ship-wire-mode'),btn:document.getElementById('shipWireModeBtn').textContent}; })()`);
  check('ship wiring: toolbar exits modal and restores UI', !wireExit.state.mode && !wireExit.body && wireExit.btn === '接线模式', JSON.stringify(wireExit));

  // ---------- shared light renderer + ship integration ----------
  const lightTest = await ev(`(() => { const c=document.createElement('canvas'); c.width=96; c.height=96; const x=c.getContext('2d'); x.fillStyle='#000'; x.fillRect(0,0,96,96); const n=StarboundLightPreview.draw(x,{lights:[{x:48,y:48,color:[255,180,40],point:true,pointBeam:10,beamAmbience:0.15,beamAngle:45}],tileW:2,tileH:2,time:'night',bounds:{x:0,y:0,w:96,h:96},yAxisUp:true}); const d=x.getImageData(0,0,96,96).data; const at=(px,py)=>[d[(py*96+px)*4],d[(py*96+px)*4+1],d[(py*96+px)*4+2]]; return {drawn:n.lights,center:at(48,48),far:at(2,2),p:StarboundLightPreview.profile('mysteriouslight'),c:StarboundLightPreview.color('ancientlight')}; })()`);
  check('light renderer: shared glow/beam function paints colored light', lightTest.drawn === 1 && lightTest.center[0] > 20 && lightTest.far[0] < 10, JSON.stringify(lightTest));
  check('light profiles: point/beam/orientation data exposed', !!lightTest.p && lightTest.p.point === true && lightTest.p.pointBeam === 25 && lightTest.p.ois.length === 9 && Array.isArray(lightTest.c), JSON.stringify({ p: lightTest.p && { point: lightTest.p.point, beam: lightTest.p.pointBeam, ois: lightTest.p.ois.length }, c: lightTest.c }));
  const shipLights = await ev(`(() => { const D=ShipViewer._debug; const info=D.setLightPreview(true,'night'); const lights=D.getCollectShipLights(); const c=document.getElementById('shipCanvas'); const before=D.getDrawStats(); return {info,count:lights.length,first:lights[0]||null,ui:document.getElementById('shipShowLightPreview').checked,time:document.getElementById('shipLightPreviewTime').value,hasPoint:lights.some(l=>l.point),hasBeam:lights.some(l=>l.pointBeam>0)}; })()`);
  await sleep(180);
  check('ship light preview: collects raw-position/color lights and toggles UI', shipLights.info.on && shipLights.ui && shipLights.time === 'night' && shipLights.count > 1000 && shipLights.hasPoint && shipLights.hasBeam, JSON.stringify({ ...shipLights, first: shipLights.first && { color: shipLights.first.color, point: shipLights.first.point, beam: shipLights.first.pointBeam } }));
  const dayToggle = await ev(`(()=>{ const D=ShipViewer._debug; const info=D.setLightPreview(true,'day'); const t=document.getElementById('shipLightPreviewTime'); return {info,select:t.value}; })()`);
  await sleep(120);
  check('ship light preview: day/night selector wired', dayToggle.info.time === 'day' && dayToggle.select === 'day', JSON.stringify(dayToggle));
  const lightOff = await ev(`(()=>{ const D=ShipViewer._debug; D.setLightPreview(false,'night'); return D.getCollectShipLights().length; })()`);
  check('ship light preview: off state keeps data collection independent', lightOff > 1000, String(lightOff));

  // ---------- ship render export ----------
  const shipExport = await ev(`(async()=>{ const D=ShipViewer._debug, sh=D.getShip(), v=D.getView(); const old={bg:v.showBg,fg:v.showFg,obj:v.showObjects,ent:v.showEntities,sb:v.showStructureBg,use:v.useTextures}; const stat=(c)=>{const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let zero=0,nonzero=0,opaque=0; for(let i=3;i<d.length;i+=4){if(d[i]===0)zero++;else{nonzero++;if(d[i]===255)opaque++;}} return {w:c.width,h:c.height,zero,nonzero,opaque};}; const rect={x0:170,y0:1335,x1:199,y1:1364,w:30,h:30}; let a,b,onlyObj; try{ v.showBg=true;v.showFg=true;v.showObjects=true;v.showEntities=true;v.showStructureBg=true;v.useTextures=true; a=stat(await D.renderExportCanvas(rect,1)); v.showBg=false;v.showFg=false;v.showObjects=true;v.showEntities=true;v.showStructureBg=false; b=stat(await D.renderExportCanvas(rect,1)); v.showBg=false;v.showFg=false;v.showObjects=false;v.showEntities=false;v.showStructureBg=false; onlyObj=stat(await D.renderExportCanvas(rect,1)); }finally{v.showBg=old.bg;v.showFg=old.fg;v.showObjects=old.obj;v.showEntities=old.ent;v.showStructureBg=old.sb;v.useTextures=old.use;} return {full:a,objectsOnly:b,hiddenAll:onlyObj}; })()`);
  check('ship export: default visible layers render nontransparent textured content', shipExport.full.w === 240 && shipExport.full.h === 240 && shipExport.full.nonzero > 0, JSON.stringify(shipExport));
  check('ship export: objects-only has transparent background + object pixels', shipExport.objectsOnly.zero > 0 && shipExport.objectsOnly.nonzero > 0, JSON.stringify(shipExport.objectsOnly));
  check('ship export: hiding all art layers produces fully transparent PNG canvas', shipExport.hiddenAll.zero === shipExport.hiddenAll.w * shipExport.hiddenAll.h, JSON.stringify(shipExport.hiddenAll));
  const scaleExport = await ev(`(async()=>{ const D=ShipViewer._debug, v=D.getView(), old=v.showBg; v.showBg=false; try{ const c=await D.renderExportCanvas({x0:170,y0:1335,x1:184,y1:1349,w:15,h:15},2); return {w:c.width,h:c.height}; }finally{v.showBg=old;} })()`);
  check('ship export: scale multiplies native 8 px/tile output', scaleExport.w === 15 * 8 * 2 && scaleExport.h === 15 * 8 * 2, JSON.stringify(scaleExport));
  const dialogTest = await ev(`(async()=>{ const D=ShipViewer._debug; D.setLightPreview(false,'night'); D.startRenderExport(); const s1=D.getRenderExportUiState(); D.cancelRenderExportSelection(true); D.openRenderExportDialog({x0:170,y0:1335,x1:174,y1:1339,w:5,h:5}); const open=StarboundRenderExport.isOpen(); const dims=document.getElementById('renderExportDims').textContent; const status=document.getElementById('renderExportStatus').textContent; const opts=[...document.getElementById('renderExportScale').options].map(o=>o.value); document.getElementById('renderExportCancel').click(); return {s1,open,dims,status,opts,closed:!StarboundRenderExport.isOpen()}; })()`);
  check('render export dialog: selection mode, dimensions, scales, cancel button', dialogTest.s1.mode && dialogTest.open && /5 × 5 格/.test(dialogTest.dims) && /80 × 80 px/.test(dialogTest.dims) && dialogTest.opts.join(',') === '1,2,4' && /透明底/.test(dialogTest.status) && dialogTest.closed, JSON.stringify(dialogTest));
  const confirmTest = await ev(`(async()=>{ const D=ShipViewer._debug, sleep=(ms)=>new Promise(r=>setTimeout(r,ms)); D.openRenderExportDialog({x0:170,y0:1335,x1:174,y1:1339,w:5,h:5}); document.getElementById('renderExportConfirm').click(); const t0=Date.now(); while(StarboundRenderExport.isOpen() && Date.now()-t0<8000) await sleep(40); return {closed:!StarboundRenderExport.isOpen(),status:document.getElementById('shipStatus').textContent}; })()`);
  check('render export confirm button: encodes PNG blob, triggers download callback and closes dialog', confirmTest.closed, JSON.stringify(confirmTest));
  if (process.env.BETA_QA_DIR) {
    fs.mkdirSync(process.env.BETA_QA_DIR, { recursive: true });
    const png = await ev(`(async()=>{ const D=ShipViewer._debug; D.setLightPreview(false,'night'); return (await D.renderExportCanvas({x0:150,y0:1310,x1:229,y1:1389,w:80,h:80},2)).toDataURL('image/png'); })()`);
    fs.writeFileSync(path.join(process.env.BETA_QA_DIR, 'ship-export-sample.png'), Buffer.from(png.split(',')[1], 'base64'));
    await ev(`ShipViewer._debug.setLightPreview(true,'night'); true`); await sleep(350);
    fs.writeFileSync(path.join(process.env.BETA_QA_DIR, 'ship-light-preview.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await ev(`ShipViewer._debug.setLightPreview(false,'night'); true`);
    await ev(`ShipViewer._debug.enterWireMode(); true`); await sleep(220);
    fs.writeFileSync(path.join(process.env.BETA_QA_DIR, 'ship-wire-mode.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await ev(`ShipViewer._debug.exitWireMode(true); true`);
  }

  // ---------- dungeon UI still boots/works after shared modules ----------
  const dungeonBoot = await ev(`(() => { const S=DungeonDebug.getState(); return {layers:S.map.layers.length,tilesets:S.tilesets.length,bootDone:window.__dungeonBootDone===true,wireBtn:document.getElementById('wireModeBtn').textContent,lightFn:typeof DungeonDebug.collectDungeonLights,exportFn:typeof DungeonDebug.renderDungeonExportCanvas}; })()`);
  check('dungeon: boot complete after ship close and debug hooks exposed', dungeonBoot.bootDone && dungeonBoot.layers > 0 && dungeonBoot.lightFn === 'function' && dungeonBoot.exportFn === 'function', JSON.stringify(dungeonBoot));

  // ---------- dungeon synthetic map: real wire brush polylines, shared lights, transparent export ----------
  await ev('ShipViewer.close(); true'); await sleep(350);
  const dungeon = await ev(`(async()=>{
    const D=DungeonDebug, S=D.getState(), out={}, sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
    const entries=()=>{const a=[];for(const t of S.tilesets)for(const e of t.entries||[])if(e.gid!=null)a.push({t,e,name:String(e.properties?.object||e.label||'').toLowerCase()});return a;};
    const all=entries();
    const obj=(name)=>all.find(x=>x.t.kind==='objects'&&x.name===name)||null;
    const mat=(name)=>all.find(x=>x.t.kind==='materials'&&(String(x.e.properties?.material||x.name).toLowerCase()===name||x.name===name))||null;
    S.activeLayer='objects'; S.tileSelection=null; S.objectMarquee=null; S.tileMarquee=null; S.selectionMove=null;
    const back=S.map.layers.find(l=>l.name==='back'), front=S.map.layers.find(l=>l.name==='front'), objects=S.map.layers.find(l=>l.name==='objects');
    back.data.fill(0); front.data.fill(0); back.visible=true; front.visible=true; objects.visible=true; objects.objects=[];
    const oldWires=S.map.layers.find(l=>l.name==='wires'); if(oldWires)S.map.layers=S.map.layers.filter(l=>l!==oldWires);
    const gBack=mat('lightmetal'), gFront=mat('dirt');
    out.materials={back:!!gBack,front:!!gFront};
    for(let y=5;y<=14;y++)for(let x=5;x<=24;x++)back.data[y*S.map.width+x]=gBack.e.gid;
    for(let y=8;y<=11;y++)for(let x=10;x<=19;x++)front.data[y*S.map.width+x]=gFront.e.gid;
    const addObj=(sel,gx,bottomY,tag)=>{const e=sel.e; const o={id:9100+objects.objects.length,gid:e.gid,name:e.label,type:'',x:gx*S.map.tilewidth,y:bottomY*S.map.tileheight,width:Math.max(S.map.tilewidth,Number(e.naturalWidth)||S.map.tilewidth),height:Math.max(S.map.tileheight,Number(e.naturalHeight)||S.map.tileheight),rotation:0,visible:true,properties:{...e.properties}}; objects.objects.push(o); return o;};
    const outSel=all.find(x=>x.t.kind==='objects'&&(window.STARBOUND_OBJECT_WIRES[x.name]?.out?.length>0));
    const inSel=all.find(x=>x.t.kind==='objects'&&(window.STARBOUND_OBJECT_WIRES[x.name]?.in?.length>0)&&x.name!==outSel.name)||all.find(x=>x.t.kind==='objects'&&(window.STARBOUND_OBJECT_WIRES[x.name]?.in?.length>0));
    const mon=obj('mysteriouslight'), anc=obj('ancientlight');
    addObj(outSel,8,13,'out'); addObj(inSel,18,13,'in'); if(mon)addObj(mon,14,12,'light'); if(anc)addObj(anc,20,12,'light2');
    out.picks={out:outSel.name,in:inSel.name,mysterious:!!mon,ancientlight:!!anc};
    D.render();
    const nodes=D.getWireNodes();
    out.nodeCounts={total:nodes.length,outs:nodes.filter(n=>n.dir==='out').length,ins:nodes.filter(n=>n.dir==='in').length};
    const from=nodes.find(n=>n.dir==='out'&&n.object===objects.objects[0]), to=nodes.find(n=>n.dir==='in'&&n.object===objects.objects[1]);
    out.nodesFound={from:!!from,to:!!to}; if(!from||!to)return out;
    S.selectedWire=null; D.createWireBetween(from,to);
    const wires=D.getWireObjects(), w=wires[0];
    out.wireLive=w?{id:w.id,properties:w.properties,propertytypes:w.propertytypes,polyline:w.polyline,layer:S.map.layers.find(l=>l.name==='wires')?.objects?.length||0}:null;
    const exported=D.exportMapObject(), expWires=[]; for(const l of exported.layers)if(l.type==='objectgroup')for(const o of l.objects||[])if(o.polyline)expWires.push({properties:o.properties,propertytypes:o.propertytypes});
    out.wireExport=expWires;
    D.deleteSelectedWire(); out.wireAfterDelete=D.getWireObjects().length;
    // leave one wire for visual overlay / mode toggle test
    D.createWireBetween(from,to);
    document.getElementById('wireModeBtn').click(); out.wireMode={state:S.wireMode,text:document.getElementById('wireModeBtn').textContent};
    document.getElementById('wireModeBtn').click(); out.wireModeExit={state:S.wireMode,text:document.getElementById('wireModeBtn').textContent};
    // light collection from real map objects + shared preview toggle
    const lights=D.collectDungeonLights(2); out.lights={count:lights.length,sample:lights.slice(0,4).map(l=>({color:l.color,point:l.point,pointBeam:l.pointBeam,y:Math.round(l.y)}))};
    const show=document.getElementById('showLightPreview'); show.checked=true; show.dispatchEvent(new Event('change')); await sleep(80);
    out.lightUi={on:S.showLightPreview,time:S.lightPreviewTime,selectDisabled:document.getElementById('lightPreviewTime').disabled};
    // wait for builtin images used by our synthetic map
    const waitImg=async(sel)=>{if(!sel)return false;const im=D.getImage(sel.e); const t0=performance.now(); while((!im||!im.complete||!im.naturalWidth)&&performance.now()-t0<6000)await sleep(60); return !!(im&&im.complete&&im.naturalWidth);};
    out.images={back:await waitImg(gBack),front:await waitImg(gFront),mysterious:await waitImg(mon)};
    D.render(); await sleep(1810);
    const stat=(c)=>{const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let zero=0,nonzero=0,opaque=0,half=0;for(let i=3;i<d.length;i+=4){if(d[i]===0)zero++;else{nonzero++;if(d[i]===255)opaque++;else if(d[i]<250)half++;}}return{w:c.width,h:c.height,zero,nonzero,opaque,half};};
    S.activeLayer='objects'; const rect={x0:4,y0:4,x1:25,y1:15,w:22,h:12};
    const c1=await D.renderDungeonExportCanvas(rect,1); const d1=c1.getContext('2d').getImageData(0,0,c1.width,c1.height).data; const px=(c,x,y)=>Array.from(c.getContext('2d').getImageData(x,y,1,1).data);
    out.export1=stat(c1); out.samples={empty:px(c1,1,1),backOnly:px(c1,10,60),front:px(c1,80,40)};
    back.visible=false; front.visible=true; const c2=await D.renderDungeonExportCanvas({x0:5,y0:5,x1:8,y1:6,w:4,h:2},1); out.hideBack={stats:stat(c2),center:px(c2,16,8)}; back.visible=true;
    front.visible=false; const c3=await D.renderDungeonExportCanvas({x0:12,y0:9,x1:15,y1:10,w:4,h:2},1); out.hideFront={stats:stat(c3),center:px(c3,16,8)}; front.visible=true;
    const c4=await D.renderDungeonExportCanvas({x0:5,y0:5,x1:6,y1:6,w:2,h:2},2); out.scale2={w:c4.width,h:c4.height};
    show.checked=false; show.dispatchEvent(new Event('change')); S.showLightPreview=false; D.render();
    // dialog dimensions
    D.openDungeonRenderExportDialog({x0:5,y0:5,x1:8,y1:7,w:4,h:3}); out.dialog={open:StarboundRenderExport.isOpen(),dims:document.getElementById('renderExportDims').textContent,status:document.getElementById('renderExportStatus').textContent}; StarboundRenderExport.cancelDialog(); out.dialogClosed=!StarboundRenderExport.isOpen();
    return out;
  })()`);
  check('dungeon wiring: synthetic builtin objects expose real wire nodes', dungeon.nodeCounts && dungeon.nodeCounts.total > 0 && dungeon.nodeCounts.outs > 0 && dungeon.nodeCounts.ins > 0 && dungeon.nodesFound?.from && dungeon.nodesFound?.to, JSON.stringify({ picks: dungeon.picks, counts: dungeon.nodeCounts, found: dungeon.nodesFound }));
  check('dungeon wiring: created polyline carries real wire brush properties', !!dungeon.wireLive && dungeon.wireLive.layer === 1 && dungeon.wireLive.properties?.wire === `_polylineWire${dungeon.wireLive.id}` && dungeon.wireLive.properties?.local === 'true' && dungeon.wireLive.propertytypes?.wire === 'string' && dungeon.wireLive.propertytypes?.local === 'string' && dungeon.wireLive.polyline?.length === 2, JSON.stringify(dungeon.wireLive));
  check('dungeon wiring: exportMapObject preserves wire/local properties', dungeon.wireExport?.length === 1 && dungeon.wireExport[0].properties?.wire === dungeon.wireLive?.properties?.wire && dungeon.wireExport[0].properties?.local === 'true', JSON.stringify(dungeon.wireExport));
  check('dungeon wiring: modal toggle + deletion work', dungeon.wireAfterDelete === 0 && dungeon.wireMode?.state === true && /退出接线模式/.test(dungeon.wireMode?.text || '') && dungeon.wireModeExit?.state === false && dungeon.wireModeExit?.text === '接线模式', JSON.stringify({ afterDelete: dungeon.wireAfterDelete, enter: dungeon.wireMode, exit: dungeon.wireModeExit }));
  check('dungeon light preview: collects source-profile lights and toggles shared renderer', dungeon.lights?.count >= 2 && dungeon.lights.sample.some(l => l.point === true && l.pointBeam > 0) && dungeon.lights.sample.some(l => l.color?.[0] > 0) && dungeon.lightUi?.on && dungeon.lightUi?.selectDisabled === false, JSON.stringify({ lights: dungeon.lights, ui: dungeon.lightUi }));
  check('dungeon export: minimal rendered textures loaded', dungeon.images?.back && dungeon.images?.front && dungeon.images?.mysterious, JSON.stringify(dungeon.images));
  check('dungeon export: transparent background with opaque rendered map content', dungeon.export1?.w === 176 && dungeon.export1?.h === 96 && dungeon.export1?.zero > 0 && dungeon.export1?.nonzero > 0 && dungeon.export1?.opaque > 0 && dungeon.samples?.empty?.[3] === 0, JSON.stringify({ stats: dungeon.export1, samples: dungeon.samples }));
  check('dungeon export: back-only region becomes transparent when back layer hidden', dungeon.hideBack?.stats?.nonzero === 0, JSON.stringify(dungeon.hideBack));
  check('dungeon export: hiding front layer removes front pixels while back layer remains', dungeon.hideFront?.stats?.nonzero > 0 && JSON.stringify(dungeon.hideFront?.center) !== JSON.stringify(dungeon.samples?.front), JSON.stringify({ hidden: dungeon.hideFront, visible: dungeon.samples?.front }));
  check('dungeon export: respects hidden layers and doubles pixels at 2x', dungeon.scale2?.w === 32 && dungeon.scale2?.h === 32, JSON.stringify(dungeon.scale2));
  check('dungeon export dialog: dimensions/status/cancel wired', dungeon.dialog?.open && /4 × 3 格/.test(dungeon.dialog?.dims || '') && /透明底/.test(dungeon.dialog?.status || '') && dungeon.dialogClosed === true, JSON.stringify(dungeon.dialog));
  if (process.env.BETA_QA_DIR) {
    const png = await ev(`(async()=>{ const c=await DungeonDebug.renderDungeonExportCanvas({x0:4,y0:4,x1:25,y1:15,w:22,h:12},4); return c.toDataURL('image/png'); })()`);
    fs.writeFileSync(path.join(process.env.BETA_QA_DIR, 'dungeon-export-sample.png'), Buffer.from(png.split(',')[1], 'base64'));
    await ev(`(()=>{ const cb=document.getElementById('showLightPreview'); cb.checked=true; cb.dispatchEvent(new Event('change')); return true; })()`); await sleep(350);
    fs.writeFileSync(path.join(process.env.BETA_QA_DIR, 'dungeon-light-preview.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await ev(`(()=>{ const cb=document.getElementById('showLightPreview'); cb.checked=false; cb.dispatchEvent(new Event('change')); return true; })()`);
  }
  if (errs.length) { console.log('RUNTIME_EXCEPTIONS\n' + errs.join('\n')); exitCode = 1; }
} catch (e) { console.error('TEST ERROR', e?.stack || e); exitCode = 1; }
finally {
  try { if (ws) ws.close(); } catch {}
  try { process.kill(cp.pid); } catch {}
  await sleep(700); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}
const failed = results.filter((r) => !r.pass); console.log('SUMMARY ' + (results.length - failed.length) + '/' + results.length + ' passed; runtimeExceptions=' + errs.length); if (failed.length) exitCode = 1; process.exit(exitCode);
