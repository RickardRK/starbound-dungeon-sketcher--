// Headless regression for narrow-screen dungeon/ship side drawers.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = 'C:\\osbtest_edge_maprange_\\mobilepanels_profile', port = 9332;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.rmSync(profile, { recursive: true, force: true });
const cp = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--user-data-dir=' + profile, '--remote-debugging-port=' + port, '--window-size=1600,1000', 'http://127.0.0.1:8765/index.html'], { detached: true, stdio: 'ignore' });
cp.unref();
const results = [];
let ws, exitCode = 0; const errs = [];
const check = (name, cond, details = '') => { results.push({ name, pass: !!cond, details: String(details).slice(0, 900) }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + String(details).slice(0, 900))); };
try {
  let tabs;
  for (let i = 0; i < 80; i++) { try { const r = await fetch('http://127.0.0.1:' + port + '/json'); if (r.ok) { tabs = await r.json(); break; } } catch {} await sleep(400); }
  if (!tabs) throw new Error('Edge CDP did not start');
  ws = new WebSocket(tabs.find((t) => t.type === 'page' && t.url.includes('8765')).webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pend = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } else if (m.method === 'Runtime.exceptionThrown') errs.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '').slice(0, 700)); };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('DOM.enable'); await send('Page.enable');
  async function ev(expression) { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, timeout: 180000 }); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails)).slice(0, 3500)); return r.result.value; }
  async function waitFor(expression, timeoutMs = 60000) { for (let i = 0; i < Math.ceil(timeoutMs / 250); i++) { if (await ev(expression)) return true; await sleep(250); } return false; }
  const setWidth = async (width, height) => { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(250); };
  await setWidth(700, 900);
  await send('Page.reload', { ignoreCache: true });
  if (!await waitFor('!!(window.DungeonDebug && window.ShipViewer && window.__dungeonBootDone === true)', 90000)) throw new Error('boot did not finish');

  const read = async () => await ev(`(()=>{
    const q=s=>document.querySelector(s), cs=s=>getComputedStyle(q(s)), rect=s=>{const b=q(s)?.getBoundingClientRect();return b?{x:b.x,y:b.y,w:b.width,h:b.height}:null};
    return{
      width:innerWidth,body:document.body.className,
      dungeon:{display:cs('#dungeonPanelToggleBtn').display,text:q('#dungeonPanelToggleBtn').textContent.trim(),expanded:q('#dungeonPanelToggleBtn').getAttribute('aria-expanded'),inert:q('#dungeonRightSidebar').hasAttribute('inert'),rect:rect('#dungeonRightSidebar')},
      ship:{open:!q('#shipOverlay').hidden,display:cs('#shipInspectorToggleBtn').display,text:q('#shipInspectorToggleBtn').textContent.trim(),expanded:q('#shipInspectorToggleBtn').getAttribute('aria-expanded'),inert:q('#shipSide').hasAttribute('inert'),grid:cs('.ship-main').gridTemplateColumns,stage:rect('#shipStage'),side:rect('#shipSide')},
      dungeonAria:q('body > .layout').getAttribute('aria-hidden'),dungeonInert:q('body > .layout').hasAttribute('inert')
    };
  })()`);
  const initial = await read();
  check('mobile panels: narrow layout starts with the dungeon right panel closed, inert, and reachable through the toolbar toggle', initial.width === 700 && initial.dungeon.display !== 'none' && initial.dungeon.inert && initial.dungeon.expanded === 'false' && initial.dungeon.rect.x >= 700 && !initial.body.includes('right-panel-open'), JSON.stringify(initial));

  await ev('document.getElementById("dungeonPanelToggleBtn").click(); true'); await sleep(250);
  const opened = await read();
  await ev('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true})); true'); await sleep(200);
  const closed = await ev(`(()=>({body:document.body.className,inert:document.getElementById('dungeonRightSidebar').hasAttribute('inert'),expanded:document.getElementById('dungeonPanelToggleBtn').getAttribute('aria-expanded'),text:document.getElementById('dungeonPanelToggleBtn').textContent.trim(),focused:document.activeElement?.id}))()`);
  check('mobile panels: dungeon toggle opens the drawer, and Esc closes it and returns focus to the toggle', opened.body.includes('right-panel-open') && !opened.dungeon.inert && opened.dungeon.expanded === 'true' && opened.dungeon.text === '隐藏面板' && opened.dungeon.rect.x < 700 && closed.body === '' && closed.inert && closed.expanded === 'false' && closed.text === '显示面板' && closed.focused === 'dungeonPanelToggleBtn', JSON.stringify({ opened, closed }));

  await ev('document.getElementById("dungeonPanelToggleBtn").click(); true'); await sleep(150);
  await ev('document.getElementById("modeShipBtn").click(); true'); await sleep(300);
  const shipInitial = await read();
  check('mobile panels: entering Ship resets the dungeon drawer and uses the freed width for the ship canvas', shipInitial.ship.open && !shipInitial.body.includes('right-panel-open') && shipInitial.dungeon.expanded === 'false' && shipInitial.dungeon.text === '显示面板' && shipInitial.dungeon.inert && shipInitial.dungeonAria === 'true' && shipInitial.dungeonInert && shipInitial.ship.inert && shipInitial.ship.expanded === 'false' && shipInitial.ship.stage.w >= 450 && shipInitial.ship.grid.split(' ').length === 2, JSON.stringify(shipInitial));

  await ev('document.getElementById("shipInspectorToggleBtn").click(); true'); await sleep(250);
  const shipOpened = await read();
  await ev('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true})); true'); await sleep(200);
  const shipClosed = await ev(`(()=>({body:document.body.className,inert:document.getElementById('shipSide').hasAttribute('inert'),expanded:document.getElementById('shipInspectorToggleBtn').getAttribute('aria-expanded'),text:document.getElementById('shipInspectorToggleBtn').textContent.trim(),focused:document.activeElement?.id}))()`);
  check('mobile panels: the ship inspector opens as a drawer and Esc closes it before any other Escape action', shipOpened.body.includes('ship-side-open') && !shipOpened.ship.inert && shipOpened.ship.expanded === 'true' && shipOpened.ship.text === '隐藏检查器' && shipOpened.ship.side.x < 700 && shipClosed.body === 'ship-view-open' && shipClosed.inert && shipClosed.expanded === 'false' && shipClosed.text === '显示检查器' && shipClosed.focused === 'shipInspectorToggleBtn', JSON.stringify({ shipOpened, shipClosed }));

  await ev('document.getElementById("modeDungeonBtn").click(); true'); await sleep(250);
  const afterShip = await read();
  check('mobile panels: closing Ship restores the dungeon UI without leaving the closed drawer interactive', !afterShip.ship.open && !afterShip.dungeonInert && afterShip.dungeonAria === null && afterShip.dungeon.inert && afterShip.dungeon.expanded === 'false' && afterShip.dungeon.text === '显示面板', JSON.stringify(afterShip));

  await setWidth(1600, 1000);
  const desktop = await read();
  await ev('document.getElementById("modeShipBtn").click(); true'); await sleep(300);
  const shipDesktop = await read();
  check('mobile panels: desktop keeps both right panels visible/usable and hides the mobile toggles', desktop.dungeon.display === 'none' && !desktop.dungeon.inert && shipDesktop.ship.display === 'none' && !shipDesktop.ship.inert && shipDesktop.ship.stage.w > 800 && shipDesktop.ship.grid.split(' ').length === 3, JSON.stringify({ desktop, shipDesktop }));
  await ev('document.getElementById("modeDungeonBtn").click(); true');
} catch (e) { console.error('TEST ERROR', e?.stack || e); exitCode = 1; }
finally {
  try { if (ws) ws.close(); } catch {}
  try { process.kill(cp.pid); } catch {}
  await sleep(700); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}
if (errs.length) { console.log('RUNTIME_EXCEPTIONS\n' + errs.join('\n')); exitCode = 1; }
const failed = results.filter((r) => !r.pass); console.log('SUMMARY ' + (results.length - failed.length) + '/' + results.length + ' passed; runtimeExceptions=' + errs.length); if (failed.length) exitCode = 1; process.exit(exitCode);
