/* P0 read-only shipworld viewer UI. It never writes the opened file. */
(function () {
  'use strict';
  const overlay = document.getElementById('shipOverlay'), stage = document.getElementById('shipStage'), canvas = document.getElementById('shipCanvas');
  if (!overlay || !stage || !canvas || !window.ShipWorldLib) return;
  const lib = window.ShipWorldLib;
  const SHIP_COLORS = window.SHIP_MATERIAL_COLORS || {};
  const ctx = canvas.getContext('2d');
  const view = { scale: 0.5, ox: 0, oy: 0, flipY: true, showBg: true, showFg: true };
  const colorCache = new Map();
  const BASE = [13, 20, 29];
  let ship = null, bitmap = null, hover = null, drag = null, loadSeq = 0, drawQueued = false;
  const byId = (id) => document.getElementById(id);

  function fmt(n) { return Number(n).toLocaleString('en-US'); }
  function hexToRgb(hex) { const v = parseInt(hex.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; }
  function hashString(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h; }
  function hslToRgb(h, s, l) { const a = s * Math.min(l, 1 - l); const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }; return [f(0), f(8), f(4)]; }
  function fallbackColor(id) { const h = hashString(lib.materialName(id)) % 360; return { r: hslToRgb(h, 0.42, 0.5)[0], g: hslToRgb(h, 0.42, 0.5)[1], b: hslToRgb(h, 0.42, 0.5)[2], a: 255 }; }
  function colorForId(id) {
    if (colorCache.has(id)) return colorCache.get(id);
    let c = null;
    if (id === 65535 || id === 65534) c = null;
    else if (id === 65533) c = { r: 160, g: 105, b: 130, a: 150 };
    else if (id === 65526) c = { r: 218, g: 76, b: 88, a: 190 };
    else if (id >= 65527 && id <= 65532) c = { r: 93, g: 129, b: 145, a: 110 };
    else if (id === 65500) c = { r: 80, g: 195, b: 135, a: 90 };
    else if (id === 65501) c = { r: 230, g: 190, b: 80, a: 95 };
    else if (id >= 65500) c = null;
    else if (SHIP_COLORS[id]) { const [r, g, b] = hexToRgb(SHIP_COLORS[id]); c = { r, g, b, a: id >= 65000 ? 190 : 255 }; }
    else c = fallbackColor(id);
    colorCache.set(id, c); return c;
  }
  function cssColor(id) { const c = colorForId(id); return c ? `rgb(${c.r},${c.g},${c.b})` : 'transparent'; }

  function isOpen() { return !overlay.hidden; }
  function setShipStatus(text) { byId('shipStatus').textContent = text; }
  function setEmpty(title, text, showChoose) {
    byId('shipEmpty').hidden = false; byId('shipEmptyTitle').textContent = title; byId('shipEmptyText').textContent = text;
    byId('shipChooseBtn').hidden = !showChoose;
  }
  function hideEmpty() { byId('shipEmpty').hidden = true; }
  function setBusy(busy) {
    byId('shipFitBtn').disabled = busy; byId('shipZoomInBtn').disabled = busy; byId('shipZoomOutBtn').disabled = busy;
    byId('shipFlipY').disabled = busy; byId('shipShowBg').disabled = busy; byId('shipShowFg').disabled = busy;
  }

  function summarize(doc) {
    const md = doc.metadata || {}, cs = md.centralStructure, w = doc.width, h = doc.height;
    byId('shipSummary').textContent =
      `尺寸 ${w} × ${h} · WorldMetadata v${doc.metadataVersion}\n` +
      `BTree keys ${fmt(doc.keyTotal)} · ${doc.header.blockSize}B blocks · root #${doc.header.rootBlock}\n` +
      `layer 0: ${fmt(doc.keyCounts[0] || 0)} (metadata) · 1: ${fmt(doc.keyCounts[1] || 0)} tiles\n` +
      `layer 2: ${fmt(doc.keyCounts[2] || 0)} entities · 3: ${fmt(doc.keyCounts[3] || 0)} · 4: ${fmt(doc.keyCounts[4] || 0)}\n` +
      `文件 ${fmt(doc.byteLength)} B (${(doc.byteLength / 1048576).toFixed(2)} MiB) · 解析 ${Math.round(doc.elapsedMs)} ms\n` +
      `metadata keys ${md.keys} · worldProperties ${fmt(md.worldPropertiesKeys || 0)} keys\n` +
      (md.playerStart ? `playerStart (${md.playerStart[0].toFixed(2)}, ${md.playerStart[1].toFixed(2)})\n` : '') +
      (cs ? `centralStructure: ${cs.region.join(', ')} · fg ${cs.foregroundBlocks} / bg ${cs.backgroundBlocks} / obj ${cs.objects}\n` : '') +
      (cs && cs.shipUpgrades ? `shipUpgrades: crew ${cs.shipUpgrades.crewSize ?? '?'} · maxFuel ${cs.shipUpgrades.maxFuel ?? '?'}\n` : '') +
      `worldTemplate.size ${(md.worldTemplateSize || []).join('×') || '—'}`;

    const s = doc.stats;
    const coll = s.collCounts.map((n, i) => n ? `${i}:${fmt(n)}` : '').filter(Boolean).join('  ');
    const tileVers = Object.keys(doc.tileVersionCounts || {}).sort().join(' / ') || '?';
    const tileGens = Object.entries(doc.tileGenerationCounts || {}).sort((a, b) => Number(a[0]) - Number(b[0])).map(([g, n]) => `g${g}×${fmt(n)}`).join(' ');
    byId('shipTileInfo').textContent =
      `tile regions ${fmt(doc.tileRegionCount)} · 解析格 ${fmt(doc.tileCellsDecoded)} · 坏区 ${fmt(s.badRegions)}\n` +
      `serialization v${tileVers} · rootSource tile ${fmt(doc.rootSourceCount || 0)} · generation ${tileGens}\n` +
      `前景非空 ${fmt(s.fgNonEmpty)} · 真实材质 ${fmt(s.fgReal)}\n` +
      `背景非空 ${fmt(s.bgNonEmpty)} · 真实材质 ${fmt(s.bgReal)}\n` +
      `有材质格 ${fmt(s.visibleCells)} · 液体 ${fmt(s.liquidCells)}\n` +
      `bounds x${doc.bounds.minX}..${doc.bounds.maxX} · y${doc.bounds.minY}..${doc.bounds.maxY} (${doc.bounds.maxX - doc.bounds.minX + 1}×${doc.bounds.maxY - doc.bounds.minY + 1})\n` +
      `碰撞值 ${coll || '—'}`;

    const es = doc.entityStats;
    byId('shipEntityInfo').textContent =
      `实体 ${fmt(es.total)} · 区域 ${fmt(es.regionCount)} · 读取失败 ${fmt(es.errors)} · 无名 ${fmt(es.missingName)}\n` +
      es.types.map((t) => `${t.name}: ${fmt(t.count)}`).join(' · ') + '\n' +
      'Top object name:\n' + es.topNames.slice(0, 14).map((t) => `${t.name}: ${fmt(t.count)}`).join('\n');

    renderLegend(doc);
  }

  function renderLegend(doc) {
    const el = byId('shipLegend'); el.replaceChildren();
    const entries = doc.fgTop.filter((e) => e.id !== 65535 && e.id !== 65534).slice(0, 12);
    for (const e of entries) {
      const row = document.createElement('div'); row.className = 'ship-legend-row';
      const sw = document.createElement('span'); sw.className = 'ship-swatch'; sw.style.background = cssColor(e.id);
      const nm = document.createElement('span'); nm.className = 'ship-legend-name'; nm.textContent = e.name; nm.title = `materialId ${e.id}`;
      const id = document.createElement('code'); id.textContent = `#${e.id}`;
      const ct = document.createElement('span'); ct.className = 'ship-legend-count'; ct.textContent = fmt(e.count);
      row.append(sw, nm, id, ct); el.append(row);
    }
  }

  function updateCellInfo() {
    const el = byId('shipCellInfo');
    if (!ship || !hover) { el.textContent = ship ? '把鼠标移到画布上查看格子。' : '尚未载入飞船。'; return; }
    const { x, y } = hover, i = y * ship.width + x;
    const f = ship.fg[i], b = ship.bg[i];
    el.textContent =
      `世界格 x ${x}, y ${y}\n` +
      `前景 #${f} ${lib.materialName(f)}\n` +
      `背景 #${b} ${lib.materialName(b)}\n` +
      `碰撞 ${ship.collision[i]} · 液体 ${ship.liquid[i]} · dungeon ${ship.dungeonId[i] === 65535 ? '—' : ship.dungeonId[i]}`;
  }

  function buildBitmap() {
    if (!ship) { bitmap = null; return; }
    const W = ship.width, H = ship.height;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const cc = c.getContext('2d'); const img = cc.createImageData(W, H), d = img.data;
    for (let y = 0; y < H; y++) {
      const sy = view.flipY ? H - 1 - y : y;
      for (let x = 0; x < W; x++) {
        const i = y * W + x, p = (sy * W + x) * 4;
        let r = BASE[0], g = BASE[1], b = BASE[2];
        const bc = view.showBg ? colorForId(ship.bg[i]) : null;
        if (bc) { const f = 0.62; r = Math.round(bc.r * f); g = Math.round(bc.g * f); b = Math.round(bc.b * f); }
        const fc = view.showFg ? colorForId(ship.fg[i]) : null;
        if (fc) { const a = fc.a / 255; r = Math.round(fc.r * a + r * (1 - a)); g = Math.round(fc.g * a + g * (1 - a)); b = Math.round(fc.b * a + b * (1 - a)); }
        d[p] = r; d[p + 1] = g; d[p + 2] = b; d[p + 3] = 255;
      }
    }
    cc.putImageData(img, 0, 0); bitmap = c;
  }

  function syncCanvas() {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(stage.clientWidth * dpr)), h = Math.max(1, Math.round(stage.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return dpr;
  }
  function scheduleDraw() { if (drawQueued) return; drawQueued = true; requestAnimationFrame(() => { drawQueued = false; drawShip(); }); }
  function drawShip() {
    const dpr = syncCanvas(), cw = canvas.width / dpr, ch = canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, cw, ch);
    ctx.fillStyle = '#0e1520'; ctx.fillRect(0, 0, cw, ch);
    if (!bitmap || !ship) return;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bitmap, view.ox, view.oy, ship.width * view.scale, ship.height * view.scale);
    if (hover) {
      const sx = hover.x, sy = view.flipY ? ship.height - 1 - hover.y : hover.y;
      const rx = view.ox + sx * view.scale, ry = view.oy + sy * view.scale, sz = Math.max(1, view.scale);
      ctx.strokeStyle = '#ffe18a'; ctx.lineWidth = 1.5; ctx.strokeRect(Math.round(rx) + .5, Math.round(ry) + .5, Math.max(1, sz - 1), Math.max(1, sz - 1));
    }
    byId('shipZoomLabel').textContent = `${view.scale.toFixed(2)}×`;
  }
  function screenBox() {
    const b = ship.bounds;
    const sy0 = view.flipY ? ship.height - 1 - b.maxY : b.minY;
    const sy1 = view.flipY ? ship.height - 1 - b.minY : b.maxY;
    return { x0: b.minX, y0: sy0, x1: b.maxX + 1, y1: sy1 + 1 };
  }
  function fitShipView() {
    if (!ship) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1); const cw = stage.clientWidth, ch = stage.clientHeight; if (!cw || !ch) return;
    const box = screenBox(), bw = box.x1 - box.x0, bh = box.y1 - box.y0;
    view.scale = Math.max(0.02, Math.min((cw - 24) / bw, (ch - 24) / bh));
    view.ox = (cw - bw * view.scale) / 2 - box.x0 * view.scale;
    view.oy = (ch - bh * view.scale) / 2 - box.y0 * view.scale;
    scheduleDraw();
  }
  function zoomAt(px, py, factor) {
    const next = Math.max(0.04, Math.min(32, view.scale * factor)); if (next === view.scale) return;
    const ix = (px - view.ox) / view.scale, iy = (py - view.oy) / view.scale;
    view.scale = next; view.ox = px - ix * next; view.oy = py - iy * next; scheduleDraw();
  }
  function centerZoom(factor) { zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, factor); }

  function pointInCanvas(e) { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  function updateHoverFromEvent(e) {
    if (!ship) return;
    const p = pointInCanvas(e); const sx = Math.floor((p.x - view.ox) / view.scale), sy = Math.floor((p.y - view.oy) / view.scale);
    if (sx < 0 || sy < 0 || sx >= ship.width || sy >= ship.height) { hover = null; }
    else { const y = view.flipY ? ship.height - 1 - sy : sy; hover = (hover && hover.x === sx && hover.y === y) ? hover : { x: sx, y }; }
    updateCellInfo(); scheduleDraw();
  }

  function resetInfo() {
    for (const id of ['shipSummary', 'shipTileInfo', 'shipEntityInfo', 'shipCellInfo', 'shipLegend']) { const el = byId(id); if (el) el.replaceChildren(); }
    byId('shipZoomLabel').textContent = '—'; byId('shipFlipY').checked = view.flipY; byId('shipShowBg').checked = view.showBg; byId('shipShowFg').checked = view.showFg;
  }

  async function loadShipFile(file) {
    if (!file) return;
    if (!/\.shipworld$/i.test(file.name)) { setShipStatus(`请选择 .shipworld 文件（你选的是 ${file.name}）。`); return; }
    const seq = ++loadSeq; overlay.hidden = false; document.body.classList.add('ship-view-open');
    byId('shipFileLabel').textContent = file.name; setBusy(true);
    ship = null; bitmap = null; hover = null; drag = null; resetInfo();
    setEmpty('正在读取 shipworld…', '准备读取本地文件…', false); setShipStatus('P0 只读：正在解析本地 .shipworld，不会修改原文件。');
    scheduleDraw();
    try {
      const buffer = await file.arrayBuffer();
      if (seq !== loadSeq) return;
      const doc = await lib.loadShipWorld(buffer, { fileName: file.name, onProgress: (p) => {
        if (seq !== loadSeq) return;
        const pct = p.total ? Math.min(100, Math.round(p.value / p.total * 100)) : 0;
        setShipStatus(`${p.text} · ${pct}%`); byId('shipEmptyText').textContent = `${p.text} · ${pct}%`;
      } });
      if (seq !== loadSeq) return;
      ship = doc; view.flipY = true; view.showBg = true; view.showFg = true;
      byId('shipFlipY').checked = view.flipY; byId('shipShowBg').checked = view.showBg; byId('shipShowFg').checked = view.showFg;
      setBusy(false); hideEmpty(); summarize(doc); updateCellInfo(); buildBitmap();
      await new Promise((r) => requestAnimationFrame(r)); if (seq !== loadSeq) return;
      fitShipView(); drawShip();
      setShipStatus(`已只读载入 ${file.name} · ${doc.width}×${doc.height} · ${fmt(doc.tileRegionCount)} tile regions · ${fmt(doc.entityStats.total)} entities · 滚轮缩放 / 拖动平移 / Esc 关闭。`);
    } catch (err) {
      if (seq !== loadSeq) return;
      ship = null; bitmap = null; setBusy(false); setEmpty('shipworld 读取失败', String(err && err.message || err), true);
      setShipStatus('读取失败：未修改原文件，也不会写回。请确认这是 Starbound 的 BTreeDB5 / World4 .shipworld 存档。'); scheduleDraw();
    }
  }

  function openPicker() { byId('shipInput').click(); }
  function closeShipViewer() {
    if (!isOpen()) return; loadSeq++; overlay.hidden = true; document.body.classList.remove('ship-view-open');
    ship = null; bitmap = null; hover = null; drag = null; setBusy(false);
    setShipStatus('P0 只读：不会修改或写回 .shipworld。');
  }

  byId('shipInput').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) loadShipFile(f); });
  const openShipBtn = document.getElementById('openShipBtn'); if (openShipBtn) openShipBtn.addEventListener('click', openPicker);
  byId('shipChooseBtn').onclick = openPicker;
  byId('shipCloseBtn').onclick = closeShipViewer;
  byId('shipFitBtn').onclick = () => { fitShipView(); drawShip(); };
  byId('shipZoomInBtn').onclick = () => centerZoom(1.25);
  byId('shipZoomOutBtn').onclick = () => centerZoom(0.8);
  byId('shipFlipY').onchange = (e) => { view.flipY = e.target.checked; if (ship) { buildBitmap(); fitShipView(); } };
  byId('shipShowBg').onchange = (e) => { view.showBg = e.target.checked; if (ship) { buildBitmap(); scheduleDraw(); } };
  byId('shipShowFg').onchange = (e) => { view.showFg = e.target.checked; if (ship) { buildBitmap(); scheduleDraw(); } };

  canvas.addEventListener('wheel', (e) => { if (!ship) return; e.preventDefault(); e.stopPropagation(); zoomAt(pointInCanvas(e).x, pointInCanvas(e).y, e.deltaY < 0 ? 1.16 : 1 / 1.16); }, { passive: false });
  canvas.addEventListener('pointerdown', (e) => { if (!ship || e.button !== 0) return; drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy }; try { canvas.setPointerCapture(e.pointerId); } catch (_) {} canvas.classList.add('ship-dragging'); e.preventDefault(); });
  canvas.addEventListener('pointermove', (e) => { if (drag && drag.pointerId === e.pointerId) { view.ox = drag.ox + e.clientX - drag.x; view.oy = drag.oy + e.clientY - drag.y; scheduleDraw(); return; } updateHoverFromEvent(e); });
  function endDrag(e) { if (!drag || (e && drag.pointerId !== e.pointerId)) return; try { canvas.releasePointerCapture(drag.pointerId); } catch (_) {} drag = null; canvas.classList.remove('ship-dragging'); if (e) updateHoverFromEvent(e); }
  canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', () => { if (drag) return; hover = null; updateCellInfo(); scheduleDraw(); });
  window.addEventListener('keydown', (e) => { if (!isOpen()) return; if (e.key === 'Escape') { e.preventDefault(); closeShipViewer(); } e.stopImmediatePropagation(); }, true);
  new ResizeObserver(() => { if (isOpen()) scheduleDraw(); }).observe(stage);
  overlay.addEventListener('dragover', (e) => { e.preventDefault(); });
  overlay.addEventListener('drop', (e) => { e.preventDefault(); const f = [...(e.dataTransfer?.files || [])].find((x) => /\.shipworld$/i.test(x.name)); if (f) loadShipFile(f); else setShipStatus('请拖入 .shipworld 存档。'); });
  window.ShipViewer = { isOpen, close: closeShipViewer, loadFile: loadShipFile, openPicker, version: 'P0', _debug: { getShip: () => ship, getView: () => view, fit: fitShipView } };
})();
