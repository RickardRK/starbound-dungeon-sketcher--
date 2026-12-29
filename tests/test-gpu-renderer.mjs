// Headless regression for the optional WebGL2 large-map material-template renderer.
// Verifies the GPU path is selected in viewport mode, falls back cleanly to Canvas2D, and
// produces visually equivalent pixels (editor preview only; exported PNG still uses Canvas2D).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), rootDir = path.resolve(here, '..');
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = 'C:\\osbtest_edge_maprange_\\gputest_profile', port = 9326;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.rmSync(profile, { recursive: true, force: true });
const dprArg = process.env.EDGE_DPR ? ['--force-device-scale-factor=' + process.env.EDGE_DPR] : [];
const cp = spawn(edge, ['--headless=new', '--disable-gpu', ...dprArg, '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--user-data-dir=' + profile, '--remote-debugging-port=' + port, '--window-size=1600,1000', 'http://127.0.0.1:8765/index.html'], { detached: true, stdio: 'ignore' });
cp.unref();
let ws, exitCode = 0; const errs = [];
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
  const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, timeout: 180000 }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails)); return r.result.value; };
  for (let i = 0; i < 240; i++) { if (await ev('!!(window.DungeonDebug && window.StarboundGpuTiles && window.__dungeonBootDone === true)')) break; await sleep(500); }
  const result = await ev(`(async()=>{
    const D=DungeonDebug,S=D.getState(),els=D.getEls(),vc=document.getElementById('mapViewport'),vctx=vc.getContext('2d');
    const all=[];for(const t of S.tilesets)for(const e of t.entries||[])if(e.gid!=null)all.push({t,e});
    const mats=all.filter(x=>x.t.kind==='materials'&&D.materialTemplateFor(x.e));
    if(mats.length<2)return{missingMaterials:true};
    const a=mats[0],b=mats[1],back=S.map.layers.find(l=>l.name==='back'),front=S.map.layers.find(l=>l.name==='front');
    if(!back||!front)return{missingLayers:true};
    back.visible=true;front.visible=true;back.data.fill(0);front.data.fill(0);
    const W=back.width,H=back.height;
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){back.data[y*W+x]=(x+y)%5===0?a.e.gid:b.e.gid;if(x>=4&&x<W-4&&y>=4&&y<H-4&&(x*7+y*3)%11<4)front.data[y*W+x]=a.e.gid;}
    S.activeLayer='back';S.showMarkers=false;S.forceFullRender=false;S.selected=null;S.tileSelection=null;S.objectMarquee=null;
    els.zoom.value='8';els.wrap.scrollLeft=320;els.wrap.scrollTop=180;
    const gpuInfo=StarboundGpuTiles.isAvailable();
    const before=D.getGpuRenderStats();
    window.__DUNGEON_DISABLE_GPU_RENDER=false;D.clearTemplateRenderCaches();D.invalidateBaseCache();D.render();
    const gpu=D.getGpuRenderStats();
    const gpuImg=vctx.getImageData(0,0,vc.width,vc.height).data;
    window.__DUNGEON_DISABLE_GPU_RENDER=true;D.clearTemplateRenderCaches();D.invalidateBaseCache();D.render();
    const canvasImg=vctx.getImageData(0,0,vc.width,vc.height).data;
    let diffPixels=0,maxDiff=0,alphaDiff=0,ge5=0,nonZero=0;
    for(let i=0;i<gpuImg.length;i+=4){if(gpuImg[i+3]||gpuImg[i]||gpuImg[i+1]||gpuImg[i+2])nonZero++;let mc=0;for(let c=0;c<4;c++){const d=Math.abs(gpuImg[i+c]-canvasImg[i+c]);if(d){if(c===3)alphaDiff++;if(d>mc)mc=d;if(d>maxDiff)maxDiff=d;}}if(mc){diffPixels++;if(mc>=5)ge5++;}}
    window.__DUNGEON_DISABLE_GPU_RENDER=false;D.clearTemplateRenderCaches();
    const rect={x0:2,y0:2,x1:9,y1:9,w:8,h:8};
    const expGpu=await D.renderDungeonExportCanvas(rect,1),expGpuPixels=expGpu.getContext('2d').getImageData(0,0,expGpu.width,expGpu.height).data;
    window.__DUNGEON_DISABLE_GPU_RENDER=true;D.clearTemplateRenderCaches();
    const expCanvas=await D.renderDungeonExportCanvas(rect,1),expCanvasPixels=expCanvas.getContext('2d').getImageData(0,0,expCanvas.width,expCanvas.height).data;
    let exportDiff=0,exportAlphaDiff=0;for(let i=0;i<expGpuPixels.length;i+=4){if(expGpuPixels[i+3]!==expCanvasPixels[i+3])exportAlphaDiff++;for(let c=0;c<4;c++)if(expGpuPixels[i+c]!==expCanvasPixels[i+c])exportDiff++;}
    window.__DUNGEON_DISABLE_GPU_RENDER=false;D.clearTemplateRenderCaches();
    return{gpuAvailable:!!gpuInfo,viewportActive:vc.classList.contains('active'),dpr:window.devicePixelRatio,width:vc.width,height:vc.height,nonZero,before,after:gpu,diffPixels,maxDiff,alphaDiff,ge5,totalPixels:vc.width*vc.height,templateName:D.materialTemplateFor(a.e),materials:[a.e.label,b.e.label],exportDiff,exportAlphaDiff,exportSize:[expGpu.width,expGpu.height]};
  })()`);
  const checks = [];
  const check = (name, cond, details) => { checks.push({ name, pass: !!cond, details }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + JSON.stringify(details))); };
  check('GPU path: WebGL2 available and large-map viewport renderer selected', result.gpuAvailable && result.viewportActive && result.after?.draws > result.before?.draws && result.after?.atlasReady && result.after?.atlasEntries > 0, result);
  check('GPU path: frame contains rendered tile artwork', result.nonZero > 0 && result.width > 0 && result.height > 0, result);
  check('GPU fallback: Canvas2D produces opaque-compatible output with no alpha mask differences', result.alphaDiff === 0 && result.maxDiff <= 4 && result.diffPixels < result.totalPixels * 0.05, result);
  check('GPU export boundary: transparent render export stays on Canvas2D and matches with GPU toggle on/off', result.exportDiff === 0 && result.exportAlphaDiff === 0 && result.exportSize?.join('x') === '64x64', result);
  if (errs.length) { console.log('RUNTIME_EXCEPTIONS\n' + errs.join('\n')); exitCode = 1; }
  if (checks.some((c) => !c.pass)) exitCode = 1;
  const passed = checks.filter((c) => c.pass).length;
  console.log('SUMMARY ' + passed + '/' + checks.length + ' passed; runtimeExceptions=' + errs.length);
} catch (e) { console.error('TEST ERROR', e?.stack || e); exitCode = 1; }
finally {
  try { if (ws) ws.close(); } catch {}
  try { process.kill(cp.pid); } catch {}
  await sleep(700); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}
process.exit(exitCode);
