/* P1 shipworld viewer/editor. Original file is read-only; edits live in memory and are exported as a new copy. */
(function () {
  'use strict';
  const overlay = document.getElementById('shipOverlay'), stage = document.getElementById('shipStage'), canvas = document.getElementById('shipCanvas');
  if (!overlay || !stage || !canvas || !window.ShipWorldLib) return;
  const lib = window.ShipWorldLib;
  function shipMaterialName(id) { const cat = window.ShipMaterialCatalog; const n = cat && cat.name(id); return n || lib.materialName(id); }
  const SHIP_COLORS = window.SHIP_MATERIAL_COLORS || {};
  const ctx = canvas.getContext('2d');
  const view = { scale: 0.5, ox: 0, oy: 0, flipY: true, showBg: true, showFg: true, showEntities: true, showObjects: true, useTextures: true, showOverrides: false, showStructure: false, showStructureBg: true, activeLayer: 'fg' };
  const colorCache = new Map();
  const BASE = [13, 20, 29];
  let ship = null, bitmap = null, underlayBitmap = null, hover = null, drag = null, loadSeq = 0, drawQueued = false;
  let shipPlayerState = null;
  let selectedCell = null, pendingEdits = new Map(), shipSourceBytes = null, currentShipFile = null, editBusy = false, materialNameToId = null, spaceDown = false;
  let pickedEntity = null, pickCandidates = [];
  let shipActiveTool = 'paint', shipBrushSize = 1, shipFillMode = 'connected', shipFillErase = false, shipSymmetryX = false, shipSymmetryY = false, shipShowSymmetryAxes = true, shipSelectionMode = 'create', shipLayerSelection = ['fg'];
  let shipShowGrid = false;
  let shipShowLightPreview = false, shipLightPreviewTime = 'night';
  let shipWireMode = false, shipWirePending = null, shipWireHover = null, shipWireSelected = null, shipWireBusy = false, shipWireHistoryBase = 0;
  let shipWireDisabled = null;
  let shipRenderExportMode = false, shipRenderExportStart = null, shipRenderExportRect = null, shipRenderExportPointer = null;
  let shipBitmapDirty = false;
  let shipPaletteFilter = 'all', shipPaletteQuery = '', shipPaletteSelectedId = 0, shipPaletteKind = 'materials', shipPaletteSelectedObject = '', shipPalettePlacement = false;
  let shipPaintColorVariant = 0;
  let shipPaletteColorGroup = 'all';
  let shipPaletteLimit = 200;
  let shipPaletteObjectGroup = 'all';
  let shipRecentMaterials = []; try { const _sr = JSON.parse(localStorage.getItem('shipRecentMaterials.v1') || '[]'); if (Array.isArray(_sr)) shipRecentMaterials = _sr.filter(Number.isFinite).slice(0, 10); } catch (_) {}
  let shipPalettePreviewCache = new Map(), shipPalettePreviewGeneration = 0, shipPalettePreviewRetryTimer = 0;
  let shipLastPaintPoint = null, shipShiftHeld = false, shipShiftSnap = false;
  let shipTileSelection = null, shipMarquee = null, shipSelectionMove = null, shipShape = null, shipStroke = null, shipClipboard = null;
  let shipObjectClipboard = null, shipClipboardKind = null;
  let shipSelectedEntities = [], shipObjectPending = null, shipObjectMarquee = null;
  let shipEditUndo = [], shipEditRedo = [], shipEditOriginal = new Map();
  let shipGesturePointer = null;
  let shipSelectPending = null;
  let objectArtImages = new Map(), objectArtPending = new Set();
  let autoArtBindings = null, autoArtStats = null, staticArtAllowed = true, shipSha = '', lastRawEntitySource = null, shipMonsterAnimRaf = 0, shipMonsterAnimSlot = -1, shipMonsterPreviewClip = '';
  const shipExternalScripts = new Map();
  function loadShipExternalScript(src) {
    if (shipExternalScripts.has(src)) return shipExternalScripts.get(src);
    const pr = new Promise((resolve, reject) => {
      const el = document.createElement('script'); el.src = src; el.async = true;
      el.onload = () => resolve(true); el.onerror = () => { shipExternalScripts.delete(src); reject(new Error('脚本加载失败：' + src)); };
      document.head.appendChild(el);
    });
    shipExternalScripts.set(src, pr); return pr;
  }
  async function ensureShipRuntimeData() {
    const jobs = [];
    if (!window.SHIP_VANILLA_SHIP_IMAGES) jobs.push(loadShipExternalScript('src/ship-vanilla-ship-images.js?v=mod285'));
    if (!window.STARBOUND_VANILLA_ASSET_PATHS) jobs.push(loadShipExternalScript('src/ship-vanilla-assets.js?v=mod285'));
    if (!window.STARBOUND_SHIP_OBJECT_ART) jobs.push(loadShipExternalScript('src/ship-object-art.js?v=mod285'));
    if (!window.STARBOUND_SHIP_OBJECT_TEMPLATES) jobs.push(loadShipExternalScript('src/ship-object-templates.js?v=mod285'));
    await Promise.all(jobs);
    // Supplement merges into the base template table, so it must run after that table exists.
    if (!window.STARBOUND_SHIP_OBJECT_TEMPLATES?.apexsecuritycamera) await loadShipExternalScript('src/ship-object-template-supplement.js?v=mod285');
  }
  let sceneCanvas = null, sceneCtx = null, sceneKey = '', textureQueryKey = '', textureEpoch = 0, settleTimer = 0, lastDrawStats = null;
  let sceneFgCanvas = null, sceneFgCtx = null, sceneLayered = false;
  const SETTLE_MS = 140;
  let sceneJob = null, sceneJobRaf = 0, sceneJobToken = 0, lastTemplateSkip = false;
  const TEMPLATE_MAX_VISIBLE_CELLS = 100000, SCENE_FRAME_BUDGET_MS = 12;
  const ENTITY_COLORS = { ObjectEntity: '#ffd166', ItemDropEntity: '#6ef3c2', NpcEntity: '#62d8ff', StagehandEntity: '#ffae65', VehicleEntity: '#d2a8ff', MonsterEntity: '#ff6c7a' };
  const COLLISION_NAMES = ['Null', 'None', 'Platform', 'Dynamic', 'Slippery', 'Block'];
  // Erasing a foreground tile must leave an empty tile with CollisionKind::None (1).
  // CollisionKind::Null (0) is for unloaded/un-generated tiles and still collides like Block.
  const SHIP_COLLISION_NONE = 1;
  let entityByCell = new Map();
  let collisionOverrideMask = null, collisionOverrideCount = 0;
  let textureCache = new Map();
  let texturePending = new Set(), textureWantedNames = new Set();
  let templateLayers = null;
  let structureBackground = null;
  let structureBgOriginal = null, structureBgBlank = false;
  let legacyCollisionSuspects = 0;
  let shipCleanBaseline = null;
  const TEXTURE_MIN_SCALE = 2;
  const byId = (id) => document.getElementById(id);

  function fmt(n) { return Number(n).toLocaleString('en-US'); }
  function hexToRgb(hex) { const v = parseInt(hex.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; }
  function hashString(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h; }
  function hslToRgb(h, s, l) { const a = s * Math.min(l, 1 - l); const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }; return [f(0), f(8), f(4)]; }
  function fallbackColor(id) { const h = hashString(shipMaterialName(id)) % 360; return { r: hslToRgb(h, 0.42, 0.5)[0], g: hslToRgb(h, 0.42, 0.5)[1], b: hslToRgb(h, 0.42, 0.5)[2], a: 255 }; }
  function colorForId(id) {
    if (colorCache.has(id)) return colorCache.get(id);
    let c = null;
    if (id >= 65000) c = null;
    else if (window.ShipMaterialCatalog ? window.ShipMaterialCatalog.color(id) : SHIP_COLORS[id]) { const hex = window.ShipMaterialCatalog ? window.ShipMaterialCatalog.color(id) : SHIP_COLORS[id]; const [r, g, b] = hexToRgb(hex); c = { r, g, b, a: 255 }; }
    else c = fallbackColor(id);
    colorCache.set(id, c); return c;
  }
  function cssColor(id) { const c = colorForId(id); return c ? `rgb(${c.r},${c.g},${c.b})` : 'transparent'; }

  function isOpen() { return !overlay.hidden; }
  const dungeonBackgroundSelectors = ['body > .menubar', 'body > .topbar', 'body > .layout', 'body > .statusbar'];
  function setDungeonBackgroundIsolation(active) {
    for (const selector of dungeonBackgroundSelectors) for (const el of document.querySelectorAll(selector)) {
      if (active) { el.setAttribute('aria-hidden', 'true'); el.setAttribute('inert', ''); }
      else { el.removeAttribute('aria-hidden'); el.removeAttribute('inert'); }
    }
  }
  function setShipInspectorOpen(open) {
    const next = !!open;
    document.body.classList.toggle('ship-side-open', next);
    const inspector = byId('shipSide');
    if (inspector) {
      if (window.matchMedia('(max-width: 800px)').matches && !next) inspector.setAttribute('inert', '');
      else inspector.removeAttribute('inert');
    }
    const button = byId('shipInspectorToggleBtn');
    if (button) { button.setAttribute('aria-expanded', String(next)); button.textContent = next ? '隐藏检查器' : '显示检查器'; }
  }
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
      `文件 ${fmt(doc.byteLength)} B (${(doc.byteLength / 1048576).toFixed(2)} MiB) · 瓦片 ${Math.round(doc.tileElapsedMs ?? doc.elapsedMs)} ms${doc.entityStats ? ` · 实体 ${Math.round(doc.entityElapsedMs || 0)} ms` : ' · 实体后台解析中…'}\n` +
      `metadata keys ${md.keys} · worldProperties ${fmt(md.worldPropertiesKeys || 0)} keys\n` +
      (md.playerStart ? `playerStart (${md.playerStart[0].toFixed(2)}, ${md.playerStart[1].toFixed(2)})\n` : '') +
      (cs ? `centralStructure: ${cs.region.join(', ')} · fg ${cs.foregroundBlocks} / bg ${cs.backgroundBlocks} / obj ${cs.objects}\n` : '') +
      (cs && cs.shipUpgrades ? `shipUpgrades: crew ${cs.shipUpgrades.crewSize ?? '?'} · maxFuel ${cs.shipUpgrades.maxFuel ?? '?'}\n` : '') +
      `worldTemplate.size ${(md.worldTemplateSize || []).join('×') || '—'}` +
      (md.shipProps ? `\n结构: ${md.shipProps.vanillaStructure ? '原版结构 ' + (md.shipProps.species || '?') + ' Lv' + (md.shipProps.level ?? '?') : (md.shipProps.fu_byos ? 'BYOS 自建' : '自建/扩建（超出原版结构）')}` : '') +
      (md.shipProps && md.shipProps.level != null ? `\n⚠ 船级污染提醒：此船 ship.level=${md.shipProps.level}，species=${md.shipProps.species || '?'}。若角色 shipUpgrades.shipLevel 比它高，OSB updateShips 会从 old+1 逐级 setCentralStructure(speciesShips[i]) 到 min(speciesShips.size-1, 角色等级)：往空位注入该 species 最高可用的原版船结构，自建 tile 通常仍保留（所以看起来像多了一艘原版船）。测试请用 shipUpgrades.shipLevel=${md.shipProps.level} 的角色，或只对测试 player 副本把 shipUpgrades.shipLevel 调到 ${md.shipProps.level}；不要用高等级角色直接测。` : '');
    const lvInput = byId('shipEditLevel');
    if (lvInput && md.shipProps && md.shipProps.level != null && document.activeElement !== lvInput) lvInput.value = md.shipProps.level;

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
      `碰撞值 ${coll || '—'}\n` +
      `OSB 前景碰撞覆盖：${fmt(collisionOverrideCount)} 格（tile.collision ≠ 材质默认）`;

    const es = doc.entityStats;
    if (es) {
      byId('shipEntityInfo').textContent =
        `实体 ${fmt(es.total)} · 有坐标 ${fmt(es.withPosition ?? 0)} · 区域 ${fmt(es.regionCount)} · 读取失败 ${fmt(es.errors)} · 无名 ${fmt(es.missingName)}\n` +
        es.types.map((t) => `${t.name}: ${fmt(t.count)}`).join(' · ') + '\n' +
        'Top object name:\n' + es.topNames.slice(0, 14).map((t) => `${t.name}: ${fmt(t.count)}`).join('\n');
    } else {
      byId('shipEntityInfo').textContent = `实体后台解析中…（${fmt(doc.entityRegionCount)} entity regions）`;
    }

    renderLegend(doc);
    if (es) renderEntityLegend(doc);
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

  function renderEntityLegend(doc) {
    const el = byId('shipEntityLegend'); if (!el) return;
    el.replaceChildren();
    for (const t of doc.entityStats?.types || []) {
      const row = document.createElement('div'); row.className = 'ship-legend-row ship-entity-row';
      const sw = document.createElement('span'); sw.className = 'ship-swatch'; sw.style.background = ENTITY_COLORS[t.name] || '#d7dbe1';
      const nm = document.createElement('span'); nm.className = 'ship-legend-name'; nm.textContent = t.name;
      const empty = document.createElement('code');
      const ct = document.createElement('span'); ct.className = 'ship-legend-count'; ct.textContent = fmt(t.count);
      row.append(sw, nm, empty, ct); el.append(row);
    }
  }

  function entityColor(type) { return ENTITY_COLORS[type] || '#d7dbe1'; }

  function materialDefaultCollision(id) {
    if (id >= 65000) return null;
    const nm = shipMaterialName(id).toLowerCase(); const def = window.ShipMaterialCatalog ? window.ShipMaterialCatalog.definition(nm) : window.STARBOUND_MATERIAL_DEFS?.[nm];
    if (!def) return null;
    return def.k === 'platform' ? 2 : (def.k === 'none' ? 1 : (def.k === 'slippery' ? 4 : (def.k === 'dynamic' ? 3 : 5)));
  }

  function buildCollisionOverrideMask(doc) {
    collisionOverrideMask = new Uint8Array(doc.width * doc.height); collisionOverrideCount = 0;
    const defaults = new Map();
    for (let i = 0; i < collisionOverrideMask.length; i++) {
      const f = doc.fg[i]; if (f >= 65000) continue;
      if (!defaults.has(f)) defaults.set(f, materialDefaultCollision(f));
      const expected = defaults.get(f);
      if (expected !== null && doc.collision[i] !== expected) { collisionOverrideMask[i] = 1; collisionOverrideCount++; }
    }
  }

  function drawCollisionOverrideMarks() {
    if (!view.showOverrides || !ship) return;
    if (!collisionOverrideMask) buildCollisionOverrideMask(ship);
    const s = view.scale, cw = stage.clientWidth, ch = stage.clientHeight;
    const x0 = Math.max(0, Math.floor(-view.ox / s)), x1 = Math.min(ship.width - 1, Math.floor((cw - view.ox) / s));
    const y0 = Math.max(0, Math.floor(-view.oy / s)), y1 = Math.min(ship.height - 1, Math.floor((ch - view.oy) / s));
    ctx.save();
    if (s >= 2) {
      ctx.fillStyle = 'rgba(255,92,214,0.14)';
      for (let dy = y0; dy <= y1; dy++) { const wy = view.flipY ? ship.height - 1 - dy : dy; for (let x = x0; x <= x1; x++) if (collisionOverrideMask[wy * ship.width + x]) ctx.fillRect(view.ox + x * s, view.oy + dy * s, s, s); }
      ctx.strokeStyle = 'rgba(255,92,214,0.95)'; ctx.lineWidth = Math.max(1, Math.min(2, s * 0.12));
      for (let dy = y0; dy <= y1; dy++) { const wy = view.flipY ? ship.height - 1 - dy : dy; for (let x = x0; x <= x1; x++) if (collisionOverrideMask[wy * ship.width + x]) ctx.strokeRect(view.ox + x * s + 0.5, view.oy + dy * s + 0.5, Math.max(1, s - 1), Math.max(1, s - 1)); }
    } else {
      // Low zoom: 1px cells are nearly invisible. Draw a centered 2.4-4px magenta dot per flagged cell.
      ctx.fillStyle = 'rgba(255,92,214,0.95)'; const dot = Math.max(2.4, Math.min(4, s * 0.65));
      for (let dy = y0; dy <= y1; dy++) { const wy = view.flipY ? ship.height - 1 - dy : dy; for (let x = x0; x <= x1; x++) if (collisionOverrideMask[wy * ship.width + x]) ctx.fillRect(Math.round(view.ox + (x + 0.5) * s - dot / 2), Math.round(view.oy + (dy + 0.5) * s - dot / 2), dot, dot); }
    }
    ctx.restore();
  }

  function buildEntityIndex(doc) {
    shipEntityOrderCache = null;
    entityByCell = new Map();
    for (const e of doc.entities || []) {
      if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) continue;
      const cx = Math.floor(e.x + 0.5);
      const cy = view.flipY ? doc.height - 1 - Math.floor((doc.height - 1 - e.y) + 0.5) : Math.floor(e.y + 0.5);
      const key = `${cx},${cy}`;
      let a = entityByCell.get(key); if (!a) entityByCell.set(key, a = []); a.push(e);
    }
  }

  function shipObjectArtEntry(e) {
    const art = window.STARBOUND_SHIP_OBJECT_ART; if (!art || !art.objects || !e || !e.name) return null;
    const rec = art.objects[String(e.name).toLowerCase()]; if (!rec) return null;
    const idx = Number(e.orientationIndex); let o = Number.isInteger(idx) ? rec.o[idx] : null;
    if (o == null) o = rec.o.find(Boolean) || null;
    if (o && (o.layersL || o.layersR)) { const dir = String(e.direction || '').toLowerCase(); const lr = dir === 'left' ? (o.layersL || o.layersR) : (o.layersR || o.layersL); return { layers: lr || [], ip: o.ip, fl: o.fl }; }
    return o;
  }
  function shipCustomArtEntry(e) {
    if (!e || !e.name) return null;
    const key = e.type + '|' + String(e.name).toLowerCase() + '@' + e.x + ',' + e.y;
    if (autoArtBindings && autoArtBindings[key]) return autoArtBindings[key];
    if (!staticArtAllowed) return null;
    const all = window.STARBOUND_SHIP_CUSTOM_ART?.bindings; if (!all) return null;
    return all[key] || null;
  }
  function shipDirectiveDef(e) { return e && e.type === 'ObjectEntity' ? shipCustomArtEntry(e) : null; }
  function shipMonsterArtDef(e) {
    if (!e || e.type !== 'MonsterEntity') return null;
    const custom = shipCustomArtEntry(e); if (custom) return custom;
    if (!staticArtAllowed) return null;
    const generic = window.STARBOUND_VANILLA_MONSTER_STATIC_SPRITES?.entries?.[String(e.name || '').toLowerCase()];
    return generic || null;
  }
  function shipItemDropArtDef(e) { return e && e.type === 'ItemDropEntity' ? shipCustomArtEntry(e) : null; }
  function shipPreserveEntityArtOnMove(e, oldX, oldY, newX, newY) {
    if (!e || (e.type !== 'MonsterEntity' && e.type !== 'ItemDropEntity')) return;
    const probe = { ...e, x: oldX, y: oldY }, def = e.type === 'MonsterEntity' ? shipMonsterArtDef(probe) : shipItemDropArtDef(probe);
    if (!def) return;
    if (!autoArtBindings) autoArtBindings = {};
    autoArtBindings[e.type + '|' + String(e.name || '').toLowerCase() + '@' + newX + ',' + newY] = JSON.parse(JSON.stringify(def));
  }
  function preloadArtImage(src) {
    if (!src || objectArtImages.has(src) || objectArtPending.has(src)) return;
    objectArtPending.add(src);
    const img = new Image();
    img.onload = () => { objectArtPending.delete(src); objectArtImages.set(src, img); textureEpoch++; scheduleDraw(); };
    img.onerror = () => { objectArtPending.delete(src); };
    img.src = src;
  }
  function preloadShipObjectArt() {
    if (!ship || !window.STARBOUND_SHIP_OBJECT_ART?.objects) return;
    for (const e of ship.entities || []) {
      if (e.type !== 'ObjectEntity') continue;
      const o = shipObjectArtEntry(e); for (const L of o?.layers || []) preloadArtImage(L.img);
    }
    for (const group of [window.STARBOUND_SHIP_CUSTOM_ART?.bindings, autoArtBindings, window.STARBOUND_SHIP_OBJECT_DIRECTIVES, window.STARBOUND_SHIP_MONSTER_ART, window.STARBOUND_SHIP_ITEMDROP_ART]) {
      if (group) for (const dd of Object.values(group)) preloadArtImage(dd.img);
    }
    // Real vanilla static monster frames act as fallback when no fixture-specific custom art exists.
    for (const e of ship.entities || []) if (e.type === 'MonsterEntity') preloadArtImage(shipMonsterArtDef(e)?.img);
  }
  function drawShipObjectSprites(onlyEntity = null) {
    if (!view.showObjects || !ship || !Array.isArray(ship.entities)) return;
    if (!window.STARBOUND_SHIP_OBJECT_ART?.objects) return;
    const s = view.scale, H = ship.height, cw = stage.clientWidth, ch = stage.clientHeight;
    for (const e of (onlyEntity ? [onlyEntity] : ship.entities)) {
      if (e.type !== 'ObjectEntity') continue;
      const dd = shipDirectiveDef(e);
      if (dd) {
        const dimg = objectArtImages.get(dd.img); if (!dimg || !dimg.complete || !dimg.naturalWidth) continue;
        const oo = shipObjectArtEntry(e); if (!oo) continue;
        const fw = dd.fw, fh = dd.fh, tw = fw * s / 8, th = fh * s / 8;
        const ipx = (oo.ip ? Number(oo.ip[0]) || 0 : 0) / 8, ipy = (oo.ip ? Number(oo.ip[1]) || 0 : 0) / 8;
        const x = view.ox + (e.x + ipx) * s; const topWorldY = e.y + fh / 8 + ipy; const syTop = view.flipY ? H - topWorldY : topWorldY; const y = view.oy + syTop * s;
        if (x + tw < 0 || x > cw || y + th < 0 || y > ch) continue;
        ctx.save(); if (oo.fl) { ctx.translate(x + tw, y); ctx.scale(-1, 1); } else ctx.translate(x, y);
        ctx.drawImage(dimg, 0, 0, fw, fh, 0, 0, tw, th); ctx.restore(); continue;
      }
      const o = shipObjectArtEntry(e); if (!o || !o.layers || !o.layers.length) continue;
      const imgs = o.layers.map((L) => objectArtImages.get(L.img)); if (imgs.some((im) => !im || !im.complete || !im.naturalWidth)) continue;
      let fw = o.layers[0].fw || imgs[0].naturalWidth, fh = o.layers[0].fh || imgs[0].naturalHeight;
      for (const L of o.layers) { fw = Math.max(fw, L.fw || 0); fh = Math.max(fh, L.fh || 0); }
      const tw = fw * s / 8, th = fh * s / 8;
      const ipx = (o.ip ? Number(o.ip[0]) || 0 : 0) / 8, ipy = (o.ip ? Number(o.ip[1]) || 0 : 0) / 8;
      const x = view.ox + (e.x + ipx) * s;
      const topWorldY = e.y + fh / 8 + ipy; const syTop = view.flipY ? H - topWorldY : topWorldY; const y = view.oy + syTop * s;
      if (x + tw < 0 || x > cw || y + th < 0 || y > ch) continue;
      ctx.save(); if (o.fl) { ctx.translate(x + tw, y); ctx.scale(-1, 1); } else ctx.translate(x, y);
      for (let k = 0; k < o.layers.length; k++) { const L = o.layers[k], img = imgs[k]; ctx.drawImage(img, L.sx || 0, L.sy || 0, L.fw || img.naturalWidth, L.fh || img.naturalHeight, 0, 0, tw, th); }
      ctx.restore();
    }
  }
  function shipHasAnimatedMonster() {
    if (!ship || !view.showEntities || !Array.isArray(ship.entities)) return false;
    return ship.entities.some((e) => { if (e.type !== 'MonsterEntity') return false; const d = shipMonsterArtDef(e); return !!d?.clips && (d.clips[d.defaultClip]?.frames?.length || 0) > 1; });
  }
  function ensureShipMonsterAnimation() {
    if (shipMonsterAnimRaf || typeof requestAnimationFrame !== 'function' || !shipHasAnimatedMonster()) return;
    const tick = () => {
      if (!shipHasAnimatedMonster()) { shipMonsterAnimRaf = 0; return; }
      const slot = Math.floor((typeof performance !== 'undefined' ? performance.now() : Date.now()) / 100);
      if (slot !== shipMonsterAnimSlot) { shipMonsterAnimSlot = slot; scheduleDraw(); }
      shipMonsterAnimRaf = requestAnimationFrame(tick);
    };
    shipMonsterAnimRaf = requestAnimationFrame(tick);
  }
  function drawShipMonsterSprites(onlyEntity = null) {
    if (!view.showEntities || !ship || !Array.isArray(ship.entities)) return;
    if (!window.STARBOUND_SHIP_MONSTER_ART) return;
    const s = view.scale, H = ship.height, cw = stage.clientWidth, ch = stage.clientHeight;
    for (const e of (onlyEntity ? [onlyEntity] : ship.entities)) {
      if (e.type !== 'MonsterEntity') continue;
      const dd = shipMonsterArtDef(e); if (!dd) continue;
      const img = objectArtImages.get(dd.img); if (!img || !img.complete || !img.naturalWidth) continue;
      // OSB NetworkedAnimator: image drawable is centered, then part offset / scale, then translated to entity position.
      const msc = Number(dd.scale) > 0 ? Number(dd.scale) : 1;
      const fw = dd.fw, fh = dd.fh, tw = fw * s / 8 * msc, th = fh * s / 8 * msc;
      const mox = Number(dd.offsetX) || 0, moy = Number(dd.offsetY) || 0;
      const x = view.ox + (e.x + mox * msc - fw / 16 * msc) * s;
      const topWorldY = e.y + moy * msc + fh / 16 * msc; const syTop = view.flipY ? H - topWorldY : topWorldY; const y = view.oy + syTop * s;
      if (x + tw < 0 || x > cw || y + th < 0 || y > ch) continue;
      const sampled = window.ShipCreatureAnimation?.frameAt(dd, typeof performance !== 'undefined' ? performance.now() : Date.now(), pickedEntity === e ? shipMonsterPreviewClip : '') || dd, sx = Number(sampled.sx) || 0, sy = Number(sampled.sy) || 0;
      if (dd.flip) { ctx.save(); ctx.translate(x + tw, y); ctx.scale(-1, 1); ctx.drawImage(img, sx, sy, fw, fh, 0, 0, tw, th); ctx.restore(); }
      else ctx.drawImage(img, sx, sy, fw, fh, x, y, tw, th);
    }
    ensureShipMonsterAnimation();
  }
  function drawShipItemDropSprites(onlyEntity = null) {
    if (!view.showEntities || !ship || !Array.isArray(ship.entities)) return;
    if (!window.STARBOUND_SHIP_ITEMDROP_ART) return;
    const s = view.scale, H = ship.height, cw = stage.clientWidth, ch = stage.clientHeight;
    for (const e of (onlyEntity ? [onlyEntity] : ship.entities)) {
      if (e.type !== 'ItemDropEntity') continue;
      const dd = shipItemDropArtDef(e); if (!dd) continue;
      const img = objectArtImages.get(dd.img); if (!img || !img.complete || !img.naturalWidth) continue;
      const fw = dd.fw, fh = dd.fh, tw = fw * s / 8, th = fh * s / 8;
      const x = view.ox + (e.x - fw / 16) * s;
      const topWorldY = e.y + fh / 16; const syTop = view.flipY ? H - topWorldY : topWorldY; const y = view.oy + syTop * s;
      if (x + tw < 0 || x > cw || y + th < 0 || y > ch) continue;
      ctx.drawImage(img, 0, 0, fw, fh, x, y, tw, th);
    }
  }
    let shipEntityOrderCache = null;
  const SHIP_ORDER_OVERRIDE_KEY = 'starboundDungeonSketcher.shipOrderOverrides.v1';
  let shipOrderOverrides = null;
  // Live-verified 2026-12-27 (fresh-load controls): after save+reload OSB rebuilds
  // the entity map from the ship.entities storage-array order and later array
  // entries draw later/on top. Desktop GIC original array (lamp→neon→n0→n8)
  // loads with number8 in front; reversed-placement save array (lamp→n8→n0→neon)
  // reloads with neonhologram in front. Placement order only applies in-session
  // before reload. No built-in exceptions.
  const SHIP_ORDER_OBSERVED_DEFAULTS = [];
  function shipOrderSig(e) {
    const r = (v) => Math.round(Number(v) * 10000) / 10000;
    return `${e.type || ''}|${e.name || ''}|${r(e.x)},${r(e.y)}`;
  }
  function shipOrderOverrideStore() {
    if (shipOrderOverrides) return shipOrderOverrides;
    let o = {};
    try {
      const parsed = JSON.parse(localStorage.getItem(SHIP_ORDER_OVERRIDE_KEY) || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) o = parsed;
    } catch (_) {}
    shipOrderOverrides = o;
    return o;
  }
  function shipOrderOverrideOf(e) {
    if (shipSha) {
      const m = shipOrderOverrideStore()[shipSha];
      const v = m && m[shipOrderSig(e)];
      if (v === 'top' || v === 'bottom') return v;
    }
    for (const d of SHIP_ORDER_OBSERVED_DEFAULTS) {
      if (d.name === e.name && Math.abs(Number(e.x) - d.x) < 0.01 && Math.abs(Number(e.y) - d.y) < 0.01) return d.mode;
    }
    return '';
  }
  function setShipOrderOverride(sig, mode) {
    if (!shipSha) return false;
    const st = shipOrderOverrideStore();
    const m = st[shipSha] || (st[shipSha] = {});
    if (mode) m[sig] = mode; else delete m[sig];
    if (!Object.keys(m).length) delete st[shipSha];
    try { localStorage.setItem(SHIP_ORDER_OVERRIDE_KEY, JSON.stringify(st)); } catch (_) {}
    shipEntityOrderCache = null;
    scheduleDraw();
    return true;
  }
  function shipForegroundTileLayer() { return (window.DungeonDebug && DungeonDebug.parseEntityRenderLayerValue) ? DungeonDebug.parseEntityRenderLayerValue('ForegroundTile') : (18 * 134217728); }
  function shipEntityRenderLayer(e) {
    if (e.type === 'ObjectEntity') {
      try { return window.DungeonDebug.objectRenderLayerForEntry({ properties: { object: e.name } }); } catch (_) { return 6 * 134217728; }
    }
    const raw = e.monsterRenderLayer || e.itemRenderLayer || e.renderLayer || '';
    if (raw && window.DungeonDebug && DungeonDebug.parseEntityRenderLayerValue) return DungeonDebug.parseEntityRenderLayerValue(raw);
    return (e.type === 'VehicleEntity' ? 9 : e.type === 'NpcEntity' ? 13 : e.type === 'StagehandEntity' ? 16 : e.type === 'MonsterEntity' ? 12 : 15) * 134217728;
  }
  function shipEntityDrawOrder() {
    if (shipEntityOrderCache && shipEntityOrderCache.ship === ship) return shipEntityOrderCache.items;
    if (!ship || !Array.isArray(ship.entities)) return [];
    const items = [];
    for (let i = 0; i < ship.entities.length; i++) {
      const e = ship.entities[i]; if (!['ObjectEntity', 'MonsterEntity', 'ItemDropEntity', 'NpcEntity', 'StagehandEntity', 'VehicleEntity'].includes(e.type)) continue;
      items.push({ e, layer: shipEntityRenderLayer(e), order: i });
    }
    // Same-layer tie: ship.entities storage-array order. Verified against OSB
    // fresh-load after save/reload (see SHIP_ORDER_OBSERVED_DEFAULTS note).
    // Explicit per-entity overrides remain available in the UI for exceptions.
    items.sort((a, b) => (a.layer - b.layer) || (a.order - b.order));
    let hasOrderOverride = false;
    for (const it of items) { it.shipOrderMode = shipOrderOverrideOf(it.e); if (it.shipOrderMode) hasOrderOverride = true; }
    if (hasOrderOverride) {
      const out = [];
      let i = 0;
      while (i < items.length) {
        let j = i; const layer = items[i].layer;
        while (j < items.length && items[j].layer === layer) j++;
        const seg = items.slice(i, j);
        // Overrides are sector-local: only ordering inside one entity sector can be
        // written back to shipworld. Do not move an item across sectors in the preview.
        const bySector = new Map();
        for (const it of seg) { const k = it.e.sectorKey || ''; let g = bySector.get(k); if (!g) bySector.set(k, (g = [])); g.push(it); }
        for (const g of bySector.values()) out.push(...g.filter((it) => it.shipOrderMode === 'bottom'), ...g.filter((it) => !it.shipOrderMode), ...g.filter((it) => it.shipOrderMode === 'top'));
        i = j;
      }
      items.length = 0; items.push(...out);
    }
    shipEntityOrderCache = { ship, items };
    return items;
  }
  function shipEntityScreenRect(e) {
    if (!ship || !e) return null;
    const s = view.scale, H = ship.height;
    if (e.type === 'ObjectEntity') {
      if (!view.showObjects) return null;
      const dd = shipDirectiveDef(e);
      if (dd) {
        const dimg = objectArtImages.get(dd.img); if (!dimg || !dimg.complete || !dimg.naturalWidth) return null;
        const oo = shipObjectArtEntry(e); if (!oo) return null;
        const tw = dd.fw * s / 8, th = dd.fh * s / 8;
        const ipx = (oo.ip ? Number(oo.ip[0]) || 0 : 0) / 8, ipy = (oo.ip ? Number(oo.ip[1]) || 0 : 0) / 8;
        const x = view.ox + (e.x + ipx) * s, topWorldY = e.y + dd.fh / 8 + ipy;
        return { x, y: view.oy + (view.flipY ? H - topWorldY : topWorldY) * s, w: tw, h: th };
      }
      const o = shipObjectArtEntry(e); if (!o || !o.layers || !o.layers.length) return null;
      const imgs = o.layers.map((L) => objectArtImages.get(L.img)); if (imgs.some((im) => !im || !im.complete || !im.naturalWidth)) return null;
      let fw = o.layers[0].fw || imgs[0].naturalWidth, fh = o.layers[0].fh || imgs[0].naturalHeight;
      for (const L of o.layers) { fw = Math.max(fw, L.fw || 0); fh = Math.max(fh, L.fh || 0); }
      const ipx = (o.ip ? Number(o.ip[0]) || 0 : 0) / 8, ipy = (o.ip ? Number(o.ip[1]) || 0 : 0) / 8;
      const x = view.ox + (e.x + ipx) * s, topWorldY = e.y + fh / 8 + ipy;
      return { x, y: view.oy + (view.flipY ? H - topWorldY : topWorldY) * s, w: fw * s / 8, h: fh * s / 8 };
    }
    if (e.type === 'MonsterEntity') {
      if (!view.showEntities) return null;
      const dd = shipMonsterArtDef(e); if (!dd) return null;
      const img = objectArtImages.get(dd.img); if (!img || !img.complete || !img.naturalWidth) return null;
      const msc = Number(dd.scale) > 0 ? Number(dd.scale) : 1;
      const x = view.ox + (e.x + (Number(dd.offsetX) || 0) * msc - dd.fw / 16 * msc) * s;
      const topWorldY = e.y + (Number(dd.offsetY) || 0) * msc + dd.fh / 16 * msc;
      return { x, y: view.oy + (view.flipY ? H - topWorldY : topWorldY) * s, w: dd.fw * s / 8 * msc, h: dd.fh * s / 8 * msc };
    }
    if (e.type === 'ItemDropEntity') {
      if (!view.showEntities) return null;
      const dd = shipItemDropArtDef(e); if (!dd) return null;
      const img = objectArtImages.get(dd.img); if (!img || !img.complete || !img.naturalWidth) return null;
      const topWorldY = e.y + dd.fh / 16;
      return { x: view.ox + (e.x - dd.fw / 16) * s, y: view.oy + (view.flipY ? H - topWorldY : topWorldY) * s, w: dd.fw * s / 8, h: dd.fh * s / 8 };
    }
    if (e.type === 'NpcEntity' || e.type === 'StagehandEntity' || e.type === 'VehicleEntity') {
      if (!view.showEntities) return null;
      const size = s >= 2.5 ? 5 : (s >= 1 ? 4 : 3), wx = Number(e.x), wy = Number(e.y);
      const cx = view.ox + (wx + 0.5) * s, cy = view.oy + (view.flipY ? H - (wy + 0.5) : wy + 0.5) * s;
      return { x: cx - size / 2, y: cy - size / 2, w: size, h: size };
    }
    return null;
  }
  function shipEntityHitCandidatesAt(px, py) {
    const arr = shipEntityDrawOrder(), out = [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const e = arr[i].e; if (!['ObjectEntity', 'MonsterEntity', 'ItemDropEntity', 'NpcEntity', 'StagehandEntity', 'VehicleEntity'].includes(e.type)) continue;
      const r = shipEntityScreenRect(e);
      if (r && px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) out.push(e);
    }
    return out;
  }
  function updateShipPickInfo() {
    const el = byId('shipEntityPickInfo'); if (!el) return;
    const ex = byId('shipEntityX'), ey = byId('shipEntityY'), mv = byId('shipEntityMoveBtn'), del = byId('shipEntityDeleteBtn'), cp = byId('shipEntityCopyBtn'), dup = byId('shipEntityDuplicateBtn');
    const card = byId('shipEntityPropsCard'), ap = byId('shipEntityApplyProps'), rawCard = byId('shipEntityRawCard'), monsterCard = byId('shipEntityMonsterCard'), structuredCard = byId('shipEntityStructuredCard');
    if (!ship) { el.textContent = '尚未载入飞船。'; return; }
    if (!pickedEntity) { el.textContent = '未选中实体。用选择工具 (V) 在物体/实体图层点击对象。'; if (ex) ex.value = ''; if (ey) ey.value = ''; if (mv) mv.disabled = true; if (del) del.disabled = true; if (cp) cp.disabled = true; if (dup) dup.disabled = true; if (card) card.hidden = true; if (rawCard) rawCard.hidden = true; if (monsterCard) monsterCard.hidden = true; if (structuredCard) structuredCard.hidden = true; if (ap) ap.disabled = true; return; }
    const e = pickedEntity, arr = shipEntityDrawOrder(); let di = -1; for (let i = 0; i < arr.length; i++) if (arr[i].e === e) { di = i; break; }
    el.textContent = `${String(e.type || '').replace(/Entity$/, '')} ${e.name || '(无名)'}\nx ${Number(e.x).toFixed(3)}, y ${Number(e.y).toFixed(3)} · layer ${shipEntityRenderLayer(e)}\nsector ${e.sectorKey || '?'} · slot ${e.slot ?? '?'} / ${e.sectorCount ?? '?'} · drawIndex ${di}\n同层画序: ${shipOrderModeLabel(shipOrderOverrideOf(e))}`;
    if (shipSelectedEntities.length > 1) el.textContent = `已选 ${shipSelectedEntities.length} 个实体（主选 ${e.name || '(无名)'}；Ctrl+单击增减）\n` + el.textContent;
    if (ex && document.activeElement !== ex) ex.value = String(e.type === 'ObjectEntity' ? Math.round(e.x) : Number(Number(e.x).toFixed(4))); if (ey && document.activeElement !== ey) ey.value = String(e.type === 'ObjectEntity' ? Math.round(e.y) : Number(Number(e.y).toFixed(4)));
    const isObj = e.type === 'ObjectEntity', movableType = isObj || ['MonsterEntity', 'NpcEntity', 'StagehandEntity', 'VehicleEntity', 'ItemDropEntity'].includes(e.type);
    if (mv) mv.disabled = !movableType; if (del) { del.disabled = false; del.textContent = shipSelectedEntities.length > 1 ? `删除选中 (${shipSelectedEntities.length})` : '删除实体'; } if (cp) cp.disabled = !movableType; if (dup) dup.disabled = !movableType;
    const structuredDefs = window.ShipCreatureStructured?.definitions(e.type) || [];
    if (card) card.hidden = !isObj; if (rawCard) rawCard.hidden = isObj || !movableType; if (monsterCard) monsterCard.hidden = e.type !== 'MonsterEntity'; if (structuredCard) structuredCard.hidden = !structuredDefs.length; if (ap) ap.disabled = !isObj;
    if (structuredDefs.length) { const title = byId('shipEntityStructuredTitle'); if (title) title.textContent = `${e.type.replace(/Entity$/, '')} 结构化属性（${structuredDefs.length} 项常用字段）`; }
    if (isObj) {
      const dir = byId('shipEntityDirection'), ori = byId('shipEntityOrientation'), nm = byId('shipEntityName'), inter = byId('shipEntityInteractive');
      if (dir && document.activeElement !== dir) dir.value = e.direction === 'right' ? 'right' : 'left';
      if (ori && document.activeElement !== ori) ori.value = String(e.orientationIndex == null ? 0 : e.orientationIndex);
      if (nm && document.activeElement !== nm) nm.value = e.name || '';
      if (inter && document.activeElement !== inter) inter.checked = !!e.interactive;
    }
  }
  function pickShipEntityAtPoint(px, py, opts = {}) {
    const hits = shipEntityHitCandidatesAt(px, py);
    let next = hits[0] || null;
    if (opts.cycle && pickedEntity) { const i = hits.indexOf(pickedEntity); if (i >= 0) next = hits[(i + 1) % hits.length]; }
    if (opts.toggle) {
      if (!next) { setShipStatus('这里没有可选的实体（Object / Monster / NPC / Stagehand / Vehicle / ItemDrop）。'); return 0; }
      shipTileSelection = null; const idx = shipSelectedEntities.indexOf(next);
      if (idx >= 0) { shipSelectedEntities.splice(idx, 1); pickedEntity = shipSelectedEntities.includes(pickedEntity) ? pickedEntity : (shipSelectedEntities[0] || null); pickCandidates = pickedEntity ? [pickedEntity] : []; }
      else { shipSelectedEntities.push(next); pickedEntity = next; pickCandidates = hits; }
      updateShipPickInfo(); refreshShipOrderPicker(); scheduleDraw();
      setShipStatus(shipSelectedEntities.length ? `多选：已选 ${shipSelectedEntities.length} 个实体（Ctrl+单击增减；主选 ${pickedEntity?.name || '(无名)'}）` : '已取消所有实体选择。');
      return hits.length;
    }
    if (next) shipTileSelection = null;
    shipSelectedEntities = next ? [next] : [];
    pickedEntity = next; pickCandidates = hits;
    updateShipPickInfo(); refreshShipOrderPicker(); scheduleDraw();
    if (next) setShipStatus(`已选中 ${next.type.replace(/Entity$/, '')} ${next.name || '(无名)'} @${Number(next.x).toFixed(2)},${Number(next.y).toFixed(2)} · 候选 ${hits.length} 个（Shift+单击循环）`);
    else setShipStatus('这里没有可选的实体（Object / Monster / ItemDrop）。');
    return hits.length;
  }
  async function shipMovePickedEntity() {
    const e = pickedEntity; if (!e) return;
    const ex = byId('shipEntityX'), ey = byId('shipEntityY'); const x = Number(ex.value), y = Number(ey.value);
    if (e.type !== 'ObjectEntity') {
      if (!Number.isFinite(x) || !Number.isFinite(y)) { byId('shipEntityEditStatus').textContent = '生物/掉落物位置需要数字坐标（可为小数，世界坐标）。'; return; }
      const oldSector = e.sectorKey, oldSlot = e.slot;
      const before = captureShipEntitySnapshot();
      try {
        const oldX = e.x, oldY = e.y;
        const r = await window.ShipWorldEdit.moveEntityToSector(shipSourceBytes, oldSector, oldSlot, x, y);
        shipSourceBytes = r.bytes; e.x = x; e.y = y;
        shipPreserveEntityArtOnMove(e, oldX, oldY, x, y);
        if (!r.sameSector) {
          const others = ship.entities.filter((z) => z.sectorKey === oldSector && z !== e).sort((a, b) => a.slot - b.slot);
          others.forEach((z, i) => { z.slot = i; z.sectorCount = others.length; });
          const dest = ship.entities.filter((z) => z.sectorKey === r.toSectorKey);
          dest.forEach((z) => { z.sectorCount = dest.length + 1; });
          e.sectorKey = r.toSectorKey; e.slot = r.toSlot; e.sectorCount = dest.length + 1;
        }
        pickCandidates = [e]; buildEntityIndex(ship); updateShipPickInfo(); refreshShipOrderPicker(); scheduleDraw(); pushShipEntityHistory(before);
        byId('shipEntityEditStatus').textContent = `已移动 ${e.type.replace(/Entity$/, '')} ${e.name || '(无名)'} → (${x}, ${y})；sector ${oldSector}→${e.sectorKey} slot ${e.slot}；写回真实坐标字段，Ctrl+Z 可撤销。`;
        setShipStatus(`已移动 ${e.type.replace(/Entity$/, '')} ${e.name || '(无名)'} → (${x}, ${y}) · sector ${e.sectorKey} slot ${e.slot}`);
      } catch (err) { byId('shipEntityEditStatus').textContent = `移动失败：${err.message || err}`; }
      return;
    }
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > 65535 || y > 65535) { byId('shipEntityEditStatus').textContent = 'tile x/y 必须是 0–65535 的整数。'; return; }
    if (x === Math.round(e.x) && y === Math.round(e.y)) { byId('shipEntityEditStatus').textContent = '位置没有变化。'; return; }
    const before = captureShipEntitySnapshot();
    try {
      const oldSector = e.sectorKey, oldSlot = e.slot;
      const r = await window.ShipWorldEdit.moveObjectEntityToSector(shipSourceBytes, oldSector, oldSlot, x, y);
      shipSourceBytes = r.bytes; e.x = x; e.y = y;
      if (!r.sameSector) {
        const others = ship.entities.filter((z) => z.sectorKey === oldSector && z !== e).sort((a, b) => a.slot - b.slot);
        others.forEach((z, i) => { z.slot = i; z.sectorCount = others.length; });
        const dest = ship.entities.filter((z) => z.sectorKey === r.toSectorKey);
        dest.forEach((z) => { z.sectorCount = dest.length + 1; });
        e.sectorKey = r.toSectorKey; e.slot = r.toSlot; e.sectorCount = dest.length + 1;
      }
      pickCandidates = [e]; buildEntityIndex(ship); updateShipPickInfo(); refreshShipOrderPicker(); scheduleDraw();
      pushShipEntityHistory(before);
      byId('shipEntityEditStatus').textContent = `已移动 Object ${e.name || '(无名)'} → tile (${x}, ${y})；sector ${oldSector}→${e.sectorKey} slot ${e.slot}；Ctrl+Z 可撤销。`;
      setShipStatus(`已移动 Object ${e.name || '(无名)'} → ${x},${y}（sector ${e.sectorKey} slot ${e.slot}）`);
    } catch (err) { byId('shipEntityEditStatus').textContent = `移动失败：${err.message || err}`; }
  }
  async function shipDeletePickedEntity() {
    const targets = (shipSelectedEntities.length ? shipSelectedEntities.slice() : (pickedEntity ? [pickedEntity] : [])).filter((e) => ship.entities.includes(e));
    if (!targets.length) return;
    const before = captureShipEntitySnapshot();
    try {
      const bySector = new Map(); for (const e of targets) { let a = bySector.get(e.sectorKey); if (!a) bySector.set(e.sectorKey, a = []); a.push(e); }
      for (const [sec, arr] of bySector) { arr.sort((a, b) => b.slot - a.slot); for (const e of arr) { const r = await window.ShipWorldEdit.deleteEntitySlot(shipSourceBytes, sec, e.slot); shipSourceBytes = r.bytes; } }
      ship.entities = ship.entities.filter((e) => !targets.includes(e));
      for (const sec of bySector.keys()) { const rest = ship.entities.filter((z) => z.sectorKey === sec).sort((a, b) => a.slot - b.slot); rest.forEach((z, i) => { z.slot = i; z.sectorCount = rest.length; }); }
      pickedEntity = null; pickCandidates = []; shipSelectedEntities = []; buildEntityIndex(ship); updateShipPickInfo(); refreshShipOrderPicker(); scheduleDraw();
      pushShipEntityHistory(before);
      byId('shipEntityEditStatus').textContent = `已删除 ${targets.length} 个实体（${[...bySector.keys()].length} 个 sector）；Ctrl+Z 可撤销。`;
      setShipStatus(`已删除 ${targets.length} 个实体；内存字节已改。`);
    } catch (err) { byId('shipEntityEditStatus').textContent = `删除失败：${err.message || err}`; }
  }
  async function shipApplyObjectProperties() {
    const e = pickedEntity; if (!e) return;
    if (e.type !== 'ObjectEntity') { byId('shipEntityPropsStatus').textContent = '只支持 ObjectEntity 参数编辑。'; return; }
    const direction = byId('shipEntityDirection').value, orientationIndex = Number(byId('shipEntityOrientation').value), name = byId('shipEntityName').value.trim(), interactive = !!byId('shipEntityInteractive').checked;
    if (direction !== 'left' && direction !== 'right') { byId('shipEntityPropsStatus').textContent = 'direction 只能是 left / right。'; return; }
    if (!Number.isInteger(orientationIndex) || orientationIndex < 0 || orientationIndex > 3) { byId('shipEntityPropsStatus').textContent = 'orientationIndex 必须是 0–3 整数。'; return; }
    if (!name) { byId('shipEntityPropsStatus').textContent = 'name 不能为空。'; return; }
    const before = captureShipEntitySnapshot();
    try {
      const r = await window.ShipWorldEdit.setObjectEntityProperties(shipSourceBytes, e.sectorKey, e.slot, { direction, orientationIndex, interactive, name });
      shipSourceBytes = r.bytes; e.direction = direction; e.orientationIndex = orientationIndex; e.interactive = interactive; e.name = name;
      updateShipPickInfo(); refreshShipOrderPicker(); scheduleDraw(); pushShipEntityHistory(before);
      byId('shipEntityPropsStatus').textContent = '已应用 Object 参数；内存字节已改；Ctrl+Z 可撤销。';
      setShipStatus(`已更新 Object ${name} 参数：direction=${direction} orientation=${orientationIndex} interactive=${interactive}`);
    } catch (err) { byId('shipEntityPropsStatus').textContent = `参数应用失败：${err.message || err}`; }
  }
  async function shipLoadRawEntityJson() {
    const e = pickedEntity, ta = byId('shipEntityRawJson'), st = byId('shipEntityRawStatus');
    if (!e || e.type === 'ObjectEntity') { if (st) st.textContent = '请选择一个非 Object 实体。'; return false; }
    try { const vj = await window.ShipWorldEdit.readEntitySlot(shipSourceBytes, e.sectorKey, e.slot); if (ta) ta.value = JSON.stringify(vj.data, null, 2); if (st) st.textContent = `已读取 ${e.type} 原始 data（${e.sectorKey} slot ${e.slot}）。`; return true; }
    catch (err) { if (st) st.textContent = `读取失败：${err.message || err}`; return false; }
  }
  async function shipApplyRawEntityJson() {
    const e = pickedEntity, ta = byId('shipEntityRawJson'), st = byId('shipEntityRawStatus');
    if (!e || e.type === 'ObjectEntity') { if (st) st.textContent = '请选择一个非 Object 实体。'; return false; }
    let data; try { data = JSON.parse(ta?.value || ''); } catch (err) { if (st) st.textContent = `JSON 语法错误：${err.message || err}`; return false; }
    const before = captureShipEntitySnapshot();
    try {
      const oldX = e.x, oldY = e.y;
      const r = await window.ShipWorldEdit.replaceEntityData(shipSourceBytes, e.sectorKey, e.slot, e.type, data);
      shipSourceBytes = r.bytes;
      const p = window.ShipEntityModel?.getPosition(data, e.type);
      if (Array.isArray(p)) { e.x = Number(p[0]); e.y = Number(p[1]); shipPreserveEntityArtOnMove(e, oldX, oldY, e.x, e.y); }
      buildEntityIndex(ship); updateShipPickInfo(); refreshShipOrderPicker(); scheduleDraw(); pushShipEntityHistory(before);
      if (st) st.textContent = `已应用 ${e.type.replace(/Entity$/, '')} 的 data JSON；已写入内存副本，Ctrl+Z 可撤销。`;
      setShipStatus(`已更新 ${e.type.replace(/Entity$/, '')} ${e.name || '(无名)'} 的原始 data。`);
      return true;
    } catch (err) { if (st) st.textContent = `应用失败：${err.message || err}`; return false; }
  }
  async function shipLoadMonsterFields() {
    const e = pickedEntity, st = byId('shipMonsterFieldsStatus');
    if (!e || e.type !== 'MonsterEntity') { if (st) st.textContent = '请先选择一个 MonsterEntity。'; return false; }
    try {
      const vj = await window.ShipWorldEdit.readEntitySlot(shipSourceBytes, e.sectorKey, e.slot);
      if (pickedEntity !== e) return false;
      const d = vj.data || {}, set = (id, v) => { const el = byId(id); if (el) el.value = v; }, chk = (id, v) => { const el = byId(id); if (el) el.checked = !!v; };
      set('shipMonsterLevel', String(Number.isFinite(Number(d.monsterLevel)) ? Math.trunc(Number(d.monsterLevel)) : 1));
      set('shipMonsterFacing', d.movementState?.facingDirection === 'right' ? 'right' : 'left');
      set('shipMonsterActiveSkill', d.activeSkillName || ''); set('shipMonsterDeathSound', d.deathSound || '');
      chk('shipMonsterAggressive', d.aggressive); chk('shipMonsterDamageOnTouch', d.damageOnTouch);
      const clipSel = byId('shipMonsterPreviewClip'), clips = window.ShipCreatureAnimation?.clipsOf(shipMonsterArtDef(e)) || [];
      shipMonsterPreviewClip = '';
      if (clipSel) { clipSel.replaceChildren(new Option('默认 clip', ''), ...clips.map((c) => new Option(c, c))); clipSel.value = ''; }
      ensureShipMonsterAnimation();
      if (st) st.textContent = `已读取 ${e.name || 'Monster'} 的等级、行为开关与动作字段。`;
      return true;
    } catch (err) { if (st) st.textContent = `读取 Monster 属性失败：${err.message || err}`; return false; }
  }
  async function shipApplyMonsterFields() {
    const e = pickedEntity, st = byId('shipMonsterFieldsStatus');
    if (!e || e.type !== 'MonsterEntity') { if (st) st.textContent = '请先选择一个 MonsterEntity。'; return false; }
    const level = Number(byId('shipMonsterLevel')?.value);
    if (!Number.isInteger(level) || level < 0 || level > 10000) { if (st) st.textContent = 'monsterLevel 必须是 0–10000 的整数。'; return false; }
    const before = captureShipEntitySnapshot();
    try {
      // Re-read the slot so structured fields never overwrite concurrent raw edits with stale data.
      const vj = await window.ShipWorldEdit.readEntitySlot(shipSourceBytes, e.sectorKey, e.slot);
      if (e.type !== 'MonsterEntity') throw new Error('所选实体类型已变化');
      const d = vj.data || {}, sound = String(byId('shipMonsterDeathSound')?.value || '').trim();
      d.monsterLevel = level; d.aggressive = !!byId('shipMonsterAggressive')?.checked; d.damageOnTouch = !!byId('shipMonsterDamageOnTouch')?.checked;
      d.activeSkillName = String(byId('shipMonsterActiveSkill')?.value || '').trim(); if (sound) d.deathSound = sound; else delete d.deathSound;
      if (!d.movementState || typeof d.movementState !== 'object') throw new Error('Monster data.movementState 缺失');
      d.movementState.facingDirection = byId('shipMonsterFacing')?.value === 'right' ? 'right' : 'left';
      const r = await window.ShipWorldEdit.replaceEntityData(shipSourceBytes, e.sectorKey, e.slot, e.type, d);
      shipSourceBytes = r.bytes; buildEntityIndex(ship); updateShipPickInfo(); scheduleDraw(); pushShipEntityHistory(before);
      if (st) st.textContent = `已应用 Monster 属性：level=${level}, aggressive=${d.aggressive}, damageOnTouch=${d.damageOnTouch}, facing=${d.movementState.facingDirection}；Ctrl+Z 可撤销。`;
      setShipStatus(`已更新 Monster ${e.name || '(无名)'} 的结构化属性。`);
      return true;
    } catch (err) { if (st) st.textContent = `应用 Monster 属性失败：${err.message || err}`; return false; }
  }
  function shipRenderStructuredFields(type, values) {
    const host = byId('shipEntityStructuredFields'), defs = window.ShipCreatureStructured?.definitions(type) || []; if (!host) return;
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    host.innerHTML = defs.map((d) => {
      const attrs = `data-sfield="${esc(d.key)}" data-skind="${d.kind}"${d.numeric ? ' data-snumeric="1"' : ''}`;
      if (d.kind === 'bool') return `<label><input type="checkbox" ${attrs} ${values[d.key] ? 'checked' : ''}/> ${esc(d.label)}</label>`;
      if (d.kind === 'select') return `<label>${esc(d.label)} <select ${attrs}>${d.options.map(([v, label]) => `<option value="${esc(v)}" ${String(values[d.key]) === String(v) ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>`;
      if (d.kind === 'number') return `<label>${esc(d.label)} <input type="number" min="${d.min}" max="${d.max}" step="1" ${attrs} value="${esc(values[d.key])}"/></label>`;
      return `<label>${esc(d.label)} <input type="text" ${attrs} value="${esc(values[d.key])}"/></label>`;
    }).join('');
  }
  async function shipLoadStructuredFields() {
    const e = pickedEntity, st = byId('shipEntityStructuredStatus'), defs = window.ShipCreatureStructured?.definitions(e?.type) || [];
    if (!e || !defs.length) { if (st) st.textContent = '当前实体没有可用的结构化字段定义。'; return false; }
    try {
      const vj = await window.ShipWorldEdit.readEntitySlot(shipSourceBytes, e.sectorKey, e.slot); if (pickedEntity !== e) return false;
      const values = window.ShipCreatureStructured.read(vj.data || {}, e.type); shipRenderStructuredFields(e.type, values);
      if (st) st.textContent = `已读取 ${e.type.replace(/Entity$/, '')} ${e.name || '(无名)'} 的真实字段。`;
      return true;
    } catch (err) { if (st) st.textContent = `读取失败：${err.message || err}`; return false; }
  }
  async function shipApplyStructuredFields() {
    const e = pickedEntity, st = byId('shipEntityStructuredStatus'), host = byId('shipEntityStructuredFields');
    if (!e || !window.ShipCreatureStructured?.definitions(e.type).length) { if (st) st.textContent = '当前实体没有可用的结构化字段。'; return false; }
    const values = {}; for (const el of host?.querySelectorAll('[data-sfield]') || []) { const d = window.ShipCreatureStructured.definitions(e.type).find((x) => x.key === el.dataset.sfield); values[el.dataset.sfield] = d?.kind === 'bool' ? el.checked : el.value; }
    const before = captureShipEntitySnapshot();
    try {
      const vj = await window.ShipWorldEdit.readEntitySlot(shipSourceBytes, e.sectorKey, e.slot), updated = window.ShipCreatureStructured.apply(vj.data || {}, e.type, values);
      const r = await window.ShipWorldEdit.replaceEntityData(shipSourceBytes, e.sectorKey, e.slot, e.type, updated);
      shipSourceBytes = r.bytes; buildEntityIndex(ship); updateShipPickInfo(); scheduleDraw(); pushShipEntityHistory(before);
      if (st) st.textContent = `已应用 ${e.type.replace(/Entity$/, '')} 结构化属性；Ctrl+Z 可撤销。`;
      setShipStatus(`已更新 ${e.type.replace(/Entity$/, '')} ${e.name || '(无名)'} 的结构化属性。`);
      return true;
    } catch (err) { if (st) st.textContent = `应用失败：${err.message || err}`; return false; }
  }
  function updateShipEntityClipboardStatus() {
    const el = byId('shipEntityClipboardStatus'); if (!el) return;
    const c = shipObjectClipboard;
    el.textContent = c && (shipClipboardKind === 'object' || shipClipboardKind === 'entity') ? `实体剪贴板：${c.label || c.data?.name || c.data?.type || '(无名)'} · ${c.name} · 鼠标移到目标格按 Ctrl+V 粘贴新副本` : '实体剪贴板为空。复制实体后，把鼠标移到目标格按 Ctrl+V 粘贴新对象/生物副本。';
    syncShipTileFlipButtons();
  }
  function syncShipTileFlipButtons() {
    const cb = shipClipboard, tile = shipClipboardKind === 'tile' && cb && Array.isArray(cb.layers);
    for (const [id, active] of [['shipSelectionFlipH', !!cb?.flipH], ['shipSelectionFlipV', !!cb?.flipV]]) {
      const b = byId(id); if (!b) continue;
      b.disabled = !tile; b.classList.toggle('active', tile && active); b.setAttribute('aria-pressed', String(tile && active));
    }
  }
  function newShipEntityUniqueId() {
    const b = new Uint8Array(16); try { crypto.getRandomValues(b); } catch (_) { for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256); }
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }
  async function shipCopyPickedObject() {
    const e = pickedEntity; if (!e) return false;
    if (!['ObjectEntity', 'MonsterEntity', 'NpcEntity', 'StagehandEntity', 'VehicleEntity', 'ItemDropEntity'].includes(e.type)) { setShipStatus(`暂不支持复制 ${e.type}。`); return false; }
    try {
      const vj = await window.ShipWorldEdit.readEntitySlot(shipSourceBytes, e.sectorKey, e.slot);
      let art = null;
      if (e.type === 'MonsterEntity') { const d = shipMonsterArtDef(e); if (d) art = { kind: 'monster', def: JSON.parse(JSON.stringify(d)) }; }
      else if (e.type === 'ItemDropEntity') { const d = shipItemDropArtDef(e); if (d) art = { kind: 'itemdrop', def: JSON.parse(JSON.stringify(d)) }; }
      shipObjectClipboard = { name: vj.name, version: vj.version, label: e.name || '', art, preserveOrientation: e.type === 'ObjectEntity', data: JSON.parse(JSON.stringify(vj.data)) };
      shipClipboardKind = vj.name === 'ObjectEntity' ? 'object' : 'entity'; updateShipEntityClipboardStatus();
      setShipStatus(`已复制 ${vj.name.replace(/Entity$/, '')} ${e.name || '(无名)'} 到实体剪贴板；鼠标移到目标格按 Ctrl+V 粘贴新副本。`);
      return true;
    } catch (err) { setShipStatus(`复制对象失败：${err.message || err}`); return false; }
  }
  // Strict ship placement mirrors OpenStarbound:
  //   ObjectConfig::findValidOrientation -> ObjectOrientation::placementValid + anchorsValid.
  // object-volumes.js stores the RAW orientation order and RAW spaces/anchors relative to
  // ObjectEntity.tilePosition. Never feed ship coordinates through the dungeon image-left helpers:
  // those expect Tiled object image coordinates and subtract imagePosition, which shifts ship cells.
  const SHIP_UNCONNECTABLE_MATERIAL_IDS = new Set([65526, 65534, 65535]); // Boundary, Null, Empty
  const SHIP_FG_OBJECT_SOLID = 65500, SHIP_FG_OBJECT_PLATFORM = 65501;
  const SHIP_TILLED_MOD_IDS = new Set(window.STARBOUND_SHIP_MATERIAL_TRAITS?.tilledModIds || [31, 32]);
  const SHIP_SOIL_MATERIAL_IDS = new Set(window.STARBOUND_SHIP_MATERIAL_TRAITS?.soilMaterialIds || [8, 22, 30, 45, 49, 52, 53, 145, 198, 1451]);
  let shipVolumeLowerIndex = null;
  function shipObjectNameKey(name) { return String(name || '').replace(/_orientation\d+$/i, '').toLowerCase(); }
  function shipVolumesForName(name) {
    const table = window.STARBOUND_OBJECT_VOLUMES || {};
    if (Object.prototype.hasOwnProperty.call(table, name)) return table[name];
    if (!shipVolumeLowerIndex) { shipVolumeLowerIndex = new Map(); for (const k of Object.keys(table)) shipVolumeLowerIndex.set(k.toLowerCase(), table[k]); }
    return shipVolumeLowerIndex.get(shipObjectNameKey(name)) || null;
  }
  function shipOrientationConstraints(name, index) {
    const table = window.STARBOUND_SHIP_ORIENTATION_CONSTRAINTS || {};
    const arr = table[shipObjectNameKey(name)] || table[name];
    return arr && arr[index] ? arr[index] : null;
  }
  function shipMaterialSpacesForOrientation(name, vol, index) {
    const cons = shipOrientationConstraints(name, index);
    if (cons && Array.isArray(cons.materialSpaces)) return cons.materialSpaces.map(([x, y, materialId, collision]) => ({ x, y, materialId: Number(materialId), collision: Number(collision) }));
    if (Array.isArray(vol.cells) && vol.cells.length) {
      const collision = vol.collision === 'solid' ? 5 : vol.collision === 'platform' ? 2 : null;
      if (collision !== null) {
        const materialId = collision === 5 ? SHIP_FG_OBJECT_SOLID : SHIP_FG_OBJECT_PLATFORM;
        return vol.cells.map(([x, y]) => ({ x, y, materialId, collision }));
      }
    }
    return [];
  }
  // Build the world state that the original placement query observes: base tiles + existing
  // TileEntity spaces (ObjectEntity in shipworld) + object materialSpaces baked into ServerTile.
  function shipBuildPlacementContext() {
    const W = ship.width, H = ship.height, total = W * H;
    const wrapX = (x) => ((x % W) + W) % W;
    const keyOf = (x, y) => wrapX(x) + ',' + y;
    const oldSpaces = new Set();
    const objectMaterialCells = new Map(); // foreground material placed by objects (only when base fg Empty)
    const objectCollisionCells = new Map(); // ServerTile.objectCollision from object materialSpaces
    let approximateOld = 0, missingOldVolume = 0;
    for (const e of ship.entities || []) {
      if (!Number.isFinite(Number(e.x)) || !Number.isFinite(Number(e.y))) continue;
      if (e.type !== 'ObjectEntity' || !e.name) continue;
      const ex = Math.round(Number(e.x)), ey = Math.round(Number(e.y));
      const vols = shipVolumesForName(e.name);
      if (!Array.isArray(vols) || !vols.length) {
        // Modded/unknown object without extracted orientation data: keep old AABB approximation.
        const rec = window.STARBOUND_SHIP_OBJECT_ART?.objects?.[String(e.name).toLowerCase()];
        let fw = 32, fh = 32;
        for (const o of (rec?.o || [])) { const L = (o?.layers || [])[0]; if (L) { fw = Math.max(fw, L.fw || 0); fh = Math.max(fh, L.fh || 0); } }
        const wc = Math.max(1, Math.ceil(fw / 8)), hc = Math.max(1, Math.ceil(fh / 8));
        for (let yy = ey - hc + 1; yy <= ey; yy++) for (let xx = ex; xx < ex + wc; xx++) oldSpaces.add(keyOf(xx, yy));
        missingOldVolume++; approximateOld++;
        continue;
      }
      let oi = Number(e.orientationIndex);
      if (!Number.isInteger(oi) || oi < 0 || oi >= vols.length) { oi = 0; approximateOld++; }
      const vol = vols[oi]; if (!vol) { approximateOld++; continue; }
      for (const [sx, sy] of (Array.isArray(vol.spaces) ? vol.spaces : [])) oldSpaces.add(keyOf(ex + sx, ey - sy));
      for (const m of shipMaterialSpacesForOrientation(e.name, vol, oi)) {
        const cx = wrapX(ex + m.x), cy = ey - m.y;
        if (!(cy >= 0 && cy < H)) continue;
        const k = cx + ',' + cy, idx = cy * W + cx;
        if (ship.fg[idx] === 65535 && !objectMaterialCells.has(k)) objectMaterialCells.set(k, m.materialId);
        const prev = objectCollisionCells.get(k);
        // ServerTile keeps one objectCollision; prefer a blocking kind if multiple objects overlap.
        if (prev == null || m.collision > prev) objectCollisionCells.set(k, m.collision);
      }
    }
    const protectedValues = ship.metadata && Array.isArray(ship.metadata.protectedDungeonIdValues) ? ship.metadata.protectedDungeonIdValues : [];
    return { W, H, total, wrapX, oldSpaces, objectMaterialCells, objectCollisionCells, approxOld: approximateOld, missingOldVolume, protectedIds: new Set(protectedValues.map(Number)) };
  }
  function shipDefaultTileInfo() { return { fg: 65534, bg: 65534, collision: 0, fgMod: 65535, bgMod: 65535, dungeonId: 65535 }; }
  function shipTileInfoAt(ctx, x, y) {
    if (!(y >= 0 && y < ctx.H)) return shipDefaultTileInfo();
    const cx = ctx.wrapX(x), idx = y * ctx.W + cx;
    return {
      cx, idx,
      fg: ship.fg[idx], bg: ship.bg[idx], collision: ship.collision ? ship.collision[idx] : 1,
      fgMod: ship.fgMod ? ship.fgMod[idx] : 65535, bgMod: ship.bgMod ? ship.bgMod[idx] : 65535,
      dungeonId: ship.dungeonId ? ship.dungeonId[idx] : 65535
    };
  }
  function shipEffectiveCollisionAt(ctx, cell, k) {
    let kind = cell.collision;
    const oc = ctx.objectCollisionCells.get(k);
    // ServerTile::getCollision(): objectCollision overrides except Platform on top of non-None base.
    if (oc != null && oc !== 1 && (oc !== 2 || kind === 1)) kind = oc;
    return kind;
  }
  function shipEffectiveForegroundMaterialAt(ctx, cell, k) {
    if (cell.fg === 65535) { const om = ctx.objectMaterialCells.get(k); if (om != null) return om; }
    return cell.fg;
  }
  function shipTileProtectedAt(ctx, cell) { return ctx.protectedIds.size > 0 && ctx.protectedIds.has(cell.dungeonId); }
  function shipRawAnchorCoords(vol) {
    const spaces = Array.isArray(vol.spaces) ? vol.spaces : [], out = [];
    if (!spaces.length) return out;
    for (const a of (Array.isArray(vol.anchors) ? vol.anchors : [])) {
      if (a === 'background') { for (const s of spaces) out.push({ layer: 'background', x: s[0], y: s[1] }); }
      else if (a === 'bottom') { const minY = Math.min(...spaces.map((s) => s[1])); for (const s of spaces) if (s[1] === minY) out.push({ layer: 'foreground', x: s[0], y: s[1] - 1 }); }
      else if (a === 'top') { const maxY = Math.max(...spaces.map((s) => s[1])); for (const s of spaces) if (s[1] === maxY) out.push({ layer: 'foreground', x: s[0], y: s[1] + 1 }); }
      else if (a === 'left') { const minX = Math.min(...spaces.map((s) => s[0])); for (const s of spaces) if (s[0] === minX) out.push({ layer: 'foreground', x: s[0] - 1, y: s[1] }); }
      else if (a === 'right') { const maxX = Math.max(...spaces.map((s) => s[0])); for (const s of spaces) if (s[0] === maxX) out.push({ layer: 'foreground', x: s[0] + 1, y: s[1] }); }
    }
    for (const a of (Array.isArray(vol.bgAnchors) ? vol.bgAnchors : [])) out.push({ layer: 'background', x: a[0], y: a[1] });
    for (const a of (Array.isArray(vol.fgAnchors) ? vol.fgAnchors : [])) out.push({ layer: 'foreground', x: a[0], y: a[1] });
    return out;
  }
  function shipAnchorCellValid(ctx, ex, ey, anchor, cons) {
    const x = ex + anchor.x, y = ey - anchor.y;
    const cell = shipTileInfoAt(ctx, x, y), k = cell.cx + ',' + y;
    if (anchor.layer === 'background') {
      if (SHIP_UNCONNECTABLE_MATERIAL_IDS.has(cell.bg)) return false; // WorldTile::isConnectable(Background)
      const bg = cell.bg;
      if (cons && cons.tilled && !SHIP_TILLED_MOD_IDS.has(cell.bgMod)) return false;
      if (cons && cons.soil && !SHIP_SOIL_MATERIAL_IDS.has(bg)) return false;
      if (cons && cons.anchorMaterial != null && bg !== Number(cons.anchorMaterial)) return false;
      return true;
    }
    const fg = shipEffectiveForegroundMaterialAt(ctx, cell, k);
    // WorldTile::isConnectable is non-virtual and reads the BASE tile collision field only
    // (unlike ServerTile::getCollision used by tileIsOccupied). Object materialSpaces contribute
    // here only by filling an Empty foreground with their material id.
    const collision = cell.collision;
    // WorldTile::isConnectable(Foreground, materialOnly=false):
    // connectable material OR collision Block/Platform. Object materialSpaces fill empty fg first.
    const connectable = !SHIP_UNCONNECTABLE_MATERIAL_IDS.has(fg) || collision === 5 || collision === 2;
    if (!connectable) return false;
    if (cons) {
      if (cons.tilled && !SHIP_TILLED_MOD_IDS.has(cell.fgMod)) return false;
      if (cons.soil && !SHIP_SOIL_MATERIAL_IDS.has(fg)) return false;
      if (cons.anchorMaterial != null && fg !== Number(cons.anchorMaterial)) return false;
    }
    return true;
  }
  function shipOrientationPlacementReason(ctx, name, index, ex, ey) {
    const vols = shipVolumesForName(name), vol = vols && vols[index];
    if (!vol) return '缺少原版 orientation 数据';
    const spaces = Array.isArray(vol.spaces) ? vol.spaces : [];
    for (const [sx, sy] of spaces) {
      const x = ex + sx, y = ey - sy, cell = shipTileInfoAt(ctx, x, y), k = cell.cx + ',' + y;
      if (shipTileProtectedAt(ctx, cell)) return '原版 isTileProtected 阻止放置（该格 dungeonId 受保护）';
      if (shipEffectiveCollisionAt(ctx, cell, k) >= 3) return '与前景碰撞方块重叠（仅 collision >= Dynamic 阻挡；Platform/None 不阻挡）';
      if (ctx.oldSpaces.has(k)) return '与已有对象的占用范围（spaces）重叠';
    }
    const anchors = shipRawAnchorCoords(vol);
    if (!anchors.length) return '';
    const cons = shipOrientationConstraints(name, index);
    let anyValid = false;
    for (const a of anchors) {
      const ok = shipAnchorCellValid(ctx, ex, ey, a, cons);
      if (ok) anyValid = true;
      else if (vol.anchorAny !== true) return '原版 anchors 锚点条件不满足（material/requireTilled/requireSoil/受保护 wall或支撑）';
    }
    return (vol.anchorAny === true ? anyValid : true) ? '' : '原版 anchors 锚点条件不满足（anchorAny 未命中）';
  }
  function shipValidateObjectPlacement(name, x, y, direction, preferredOrientationIndex = null) {
    if (!ship) return { ok: false, reason: '尚未载入飞船' };
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= ship.width || y >= ship.height) return { ok: false, reason: '超出地图范围（实体 tilePosition 必须在地图内）' };
    const vols = shipVolumesForName(name);
    if (!Array.isArray(vols) || !vols.length) return { ok: false, reason: '缺少原版对象体积 / anchors 数据，拒绝放置' };
    const requested = direction === 'left' || direction === 'right' ? direction : '';
    // ObjectConfig::findValidOrientation: matching directionAffinity in order first, then all in order.
    const order = [];
    if (requested) for (let i = 0; i < vols.length; i++) if (vols[i].direction === requested) order.push(i);
    for (let i = 0; i < vols.length; i++) if (!order.includes(i)) order.push(i);
    const ctx = shipBuildPlacementContext();
    let firstReason = '';
    // A copied entity keeps its stored placement parameters when that exact orientation can
    // legally fit at the target. New palette placements still use the normal direction-first
    // ObjectConfig::findValidOrientation order.
    if (Number.isInteger(preferredOrientationIndex) && preferredOrientationIndex >= 0 && preferredOrientationIndex < vols.length) {
      const reason = shipOrientationPlacementReason(ctx, name, preferredOrientationIndex, x, y);
      if (!reason) {
        const vol = vols[preferredOrientationIndex];
        const finalDirection = (vol.direction === 'left' || vol.direction === 'right') ? vol.direction : (requested || 'right');
        return { ok: true, reason: '', orientationCandidate: preferredOrientationIndex, orientationIndex: preferredOrientationIndex, direction: finalDirection, preservedOrientation: true, checkedOrientations: [preferredOrientationIndex], approximateOldObjects: ctx.approxOld };
      }
    }
    for (const i of order) {
      const reason = shipOrientationPlacementReason(ctx, name, i, x, y);
      if (!reason) {
        const vol = vols[i];
        const finalDirection = (vol.direction === 'left' || vol.direction === 'right') ? vol.direction : (requested || 'right');
        return { ok: true, reason: '', orientationCandidate: i, orientationIndex: i, direction: finalDirection, preservedOrientation: false, checkedOrientations: order.slice(0, order.indexOf(i) + 1), approximateOldObjects: ctx.approxOld };
      }
      if (!firstReason) firstReason = reason;
    }
    return { ok: false, reason: firstReason || '原版 orientation 均不满足放置条件', checkedOrientations: order, approximateOldObjects: ctx.approxOld };
  }
  // ===== Ship wiring mode =====
  // Dungeon polylines serialize a wire brush per vertex; shipworld instead stores real
  // ObjectEntity.inputWireNodes / outputWireNodes connections (bidirectional endpoint records).
  // Only the data shapes are analogous, so each side keeps its own serialization/UI.
  function shipWireDefFor(name, params = null) {
    const table = window.STARBOUND_OBJECT_WIRES || {}, key = String(name || '').toLowerCase();
    const def = table[key] || Object.entries(table).find(([k]) => k.toLowerCase() === key)?.[1] || null;
    const norm = (list) => (Array.isArray(list) ? list : []).filter((p) => Array.isArray(p) && p.length >= 2).map((p) => [Number(p[0]) || 0, Number(p[1]) || 0]);
    const ins = Array.isArray(params?.inputNodes) ? norm(params.inputNodes) : norm(def?.in);
    const outs = Array.isArray(params?.outputNodes) ? norm(params.outputNodes) : norm(def?.out);
    return { in: ins, out: outs };
  }
  function shipEmptyWireNodes(count) { return Array.from({ length: Math.max(0, count | 0) }, () => ({ state: false, connections: [] })); }
  function shipCloneWireNodes(value) {
    if (!Array.isArray(value)) return [];
    return value.map((node) => ({
      state: !!(node && node.state),
      connections: Array.isArray(node?.connections) ? node.connections.filter((c) => Array.isArray(c) && Array.isArray(c[0]) && c[0].length >= 2).map((c) => [[Math.round(Number(c[0][0]) || 0), Math.round(Number(c[0][1]) || 0)], Math.max(0, Number(c[1]) | 0)]) : []
    }));
  }
  function shipEnsureWireNodeCount(arr, count) { while (arr.length < count) arr.push({ state: false, connections: [] }); return arr; }
  // A pasted ObjectEntity is a brand-new entity: keep node slots sized for the object config but
  // never copy the source's wire connections (they reference the old entity location/id and would
  // create dangling or duplicate wiring records).
  function shipClearCopiedObjectWires(copy) {
    if (!copy || copy.name !== 'ObjectEntity' || !copy.data) return copy;
    const clear = (arr) => shipCloneWireNodes(arr).map(() => ({ state: false, connections: [] }));
    copy.data.inputWireNodes = clear(copy.data.inputWireNodes);
    copy.data.outputWireNodes = clear(copy.data.outputWireNodes);
    return copy;
  }
  function shipEntityTilePos(e) { return [Math.round(Number(e.x) || 0), Math.round(Number(e.y) || 0)]; }
  function shipWireNodeKeyParts(n) { const [x, y] = shipEntityTilePos(n.e); return { x, y, dir: n.dir === 'out' ? 'out' : 'in', index: n.index }; }
  function shipWireNodeKey(n) { const p = shipWireNodeKeyParts(n); return `${p.x},${p.y},${p.dir},${p.index}`; }
  function shipAllWireNodes() {
    if (!ship) return [];
    const out = [];
    for (const e of ship.entities || []) {
      if (e.type !== 'ObjectEntity' || !e.name || !Number.isFinite(Number(e.x)) || !Number.isFinite(Number(e.y))) continue;
      const def = shipWireDefFor(e.name), [ex, ey] = shipEntityTilePos(e);
      for (const [dir, list] of [['in', def.in], ['out', def.out]]) for (let i = 0; i < list.length; i++) out.push({ e, dir, index: i, dx: list[i][0], dy: list[i][1], wx: ex + list[i][0], wy: ey + list[i][1] });
    }
    return out;
  }
  function shipWireNodeScreen(n) {
    const s = view.scale, H = ship.height, sy = view.flipY ? H - 1 - n.wy : n.wy;
    return { x: view.ox + (n.wx + 0.5) * s, y: view.oy + (sy + 0.5) * s };
  }
  function shipWireConnections() {
    const nodes = shipAllWireNodes(), byKey = new Map(nodes.map((n) => [shipWireNodeKey(n), n])), out = [], seen = new Set();
    const add = (from, to) => { if (!from || !to) return; const key = shipWireNodeKey(from) + '>' + shipWireNodeKey(to); if (seen.has(key)) return; seen.add(key); out.push({ key, from, to }); };
    for (const e of ship.entities || []) {
      if (e.type !== 'ObjectEntity' || !e.name || !Number.isFinite(Number(e.x)) || !Number.isFinite(Number(e.y))) continue;
      const [ex, ey] = shipEntityTilePos(e);
      const inputs = Array.isArray(e.inputWireNodes) ? e.inputWireNodes : [], outputs = Array.isArray(e.outputWireNodes) ? e.outputWireNodes : [];
      for (let i = 0; i < inputs.length; i++) {
        const to = byKey.get(`${ex},${ey},in,${i}`); if (!to) continue;
        for (const conn of inputs[i]?.connections || []) {
          const loc = conn?.[0], idx = Number(conn?.[1] || 0), from = byKey.get(`${Math.round(Number(loc?.[0]) || 0)},${Math.round(Number(loc?.[1]) || 0)},out,${idx}`);
          add(from, to);
        }
      }
      for (let i = 0; i < outputs.length; i++) {
        const from = byKey.get(`${ex},${ey},out,${i}`); if (!from) continue;
        for (const conn of outputs[i]?.connections || []) {
          const loc = conn?.[0], idx = Number(conn?.[1] || 0), to = byKey.get(`${Math.round(Number(loc?.[0]) || 0)},${Math.round(Number(loc?.[1]) || 0)},in,${idx}`);
          add(from, to);
        }
      }
    }
    return out;
  }
  function shipWireNodeAtPoint(px, py, preferDir = null) {
    const nodes = shipAllWireNodes(), hit = Math.max(7, Math.min(13, view.scale * 0.58)); let best = null, bestScore = Infinity;
    for (const n of nodes) {
      const p = shipWireNodeScreen(n), d = Math.hypot(p.x - px, p.y - py); if (d > hit) continue;
      // Prefer nodes not already used as pending, then preferred direction (usually opposite pending).
      let score = d;
      if (shipWirePending && shipWireNodeKey(n) === shipWireNodeKey(shipWirePending)) score += hit * 3;
      if (preferDir && n.dir !== preferDir) score += hit * 0.75;
      if (score < bestScore) { bestScore = score; best = n; }
    }
    return best;
  }
  function shipWireDistanceToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0; t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }
  function shipWireHitAtPoint(px, py) {
    let best = null, bestD = 6.5;
    for (const c of shipWireConnections()) {
      const a = shipWireNodeScreen(c.from), b = shipWireNodeScreen(c.to), d = shipWireDistanceToSegment(px, py, a.x, a.y, b.x, b.y);
      if (d <= bestD) { bestD = d; best = c; }
    }
    return best;
  }
  function drawShipWireOverlay() {
    if (!ship) return;
    const conns = shipWireConnections(), nodes = shipAllWireNodes();
    const dpr = Math.max(1, window.devicePixelRatio || 1), cssW = canvas.width / dpr, cssH = canvas.height / dpr;
    if (conns.length) {
      ctx.save(); ctx.lineCap = 'round';
      for (const c of conns) {
        const a = shipWireNodeScreen(c.from), b = shipWireNodeScreen(c.to), sel = c.key === shipWireSelected;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = 'rgba(6, 14, 22, 0.9)'; ctx.lineWidth = sel ? 5 : 4; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = sel ? '#ffe36e' : '#f0ad45'; ctx.lineWidth = sel ? 3 : 2; ctx.stroke();
      }
      ctx.restore();
    }
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const zoomed = view.scale >= 0.9, r = zoomed ? Math.max(3.4, Math.min(6.5, view.scale * 0.34)) : 2.5, font = Math.max(6.5, Math.min(10, r * 1.55));
    for (const n of nodes) {
      const p = shipWireNodeScreen(n);
      if (p.x < -20 || p.y < -20 || p.x > cssW + 20 || p.y > cssH + 20) continue;
      const pending = shipWirePending && shipWireNodeKey(n) === shipWireNodeKey(shipWirePending);
      const hovered = shipWireHover && shipWireNodeKey(n) === shipWireNodeKey(shipWireHover);
      ctx.beginPath(); ctx.arc(p.x, p.y, pending || hovered ? r + 1.2 : r, 0, Math.PI * 2);
      ctx.fillStyle = pending ? '#fff36b' : (n.dir === 'out' ? '#ff9b3d' : '#41bdff'); ctx.fill();
      ctx.lineWidth = pending || hovered ? 2 : 1.4; ctx.strokeStyle = pending || hovered ? '#ffffff' : '#071019'; ctx.stroke();
      if (zoomed || pending || hovered) { ctx.fillStyle = '#06101a'; ctx.font = `700 ${font}px monospace`; ctx.fillText(n.dir === 'out' ? 'O' : 'I', p.x, p.y + 0.3); }
    }
    if (shipWirePending && shipWireHover && shipWireNodeKey(shipWireHover) !== shipWireNodeKey(shipWirePending)) {
      const a = shipWireNodeScreen(shipWirePending), b = shipWireNodeScreen(shipWireHover);
      ctx.strokeStyle = '#fff36b'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.restore();
  }
  function syncShipLightPreviewControls() {
    const on = byId('shipShowLightPreview'), time = byId('shipLightPreviewTime');
    if (on) on.checked = !!shipShowLightPreview;
    if (time) { time.value = shipLightPreviewTime === 'day' ? 'day' : 'night'; time.disabled = !shipShowLightPreview; }
  }
  // Ship projects raw ObjectEntity.tilePosition + orientation lightPosition into the current
  // view (including Y flip). Shared glow/beam drawing lives in render-lighting.js.
  // Preview/export only differ in coordinate mapper; pure projection/occlusion math lives in
  // ship-lighting-projector.js and is covered by dependency-free tests.
  function collectShipLightRecords(project) {
    return window.ShipLightProjector?.collect(ship, view.showObjects, (name) => window.StarboundLightPreview?.profile(name), project) || [];
  }
  function collectShipLights() {
    const s = view.scale, H = ship ? ship.height : 0;
    return collectShipLightRecords({ x: (wx) => view.ox + wx * s, y: (wy) => view.oy + (view.flipY ? H - wy : wy) * s });
  }
  function drawShipLightPreview(cw, ch) {
    if (!shipShowLightPreview) return;
    window.StarboundLightPreview?.draw(ctx, { lights: collectShipLights(), tileW: view.scale, tileH: view.scale, time: shipLightPreviewTime, bounds: { x: 0, y: 0, w: cw, h: ch }, yAxisUp: view.flipY });
  }
  // Export projection: same original light fields and beam occlusion as preview, but mapped to the
  // requested transparent-export rectangle at export pixel scale instead of the current viewport.
  function collectShipLightsForExport(rect, mult) {
    const s = 8 * mult, H = ship ? ship.height : 0;
    return collectShipLightRecords({ x: (wx) => (wx - rect.x0) * s, y: (wy) => ((view.flipY ? H - wy : wy) - rect.y0) * s });
  }
  function enterShipWireMode() {
    if (!ship || shipWireMode) return;
    shipWireMode = true; shipWirePending = null; shipWireHover = null; shipWireSelected = null; shipWireBusy = false; shipWireHistoryBase = shipEditUndo.length;
    shipStroke = null; shipShape = null; shipMarquee = null; shipSelectionMove = null; shipSelectPending = null; shipObjectPending = null; shipObjectMarquee = null; shipPalettePlacement = false;
    // Like dungeon's hard modal, wiring is deliberate: disable editing controls except the toggle.
    const list = [...document.querySelectorAll('#shipOverlay button, #shipOverlay input, #shipOverlay textarea, #shipOverlay select')].filter((el) => el.id !== 'shipWireModeBtn' && el.id !== 'shipCanvas').map((el) => [el, el.disabled]);
    list.forEach(([el]) => { el.disabled = true; });
    shipWireDisabled = list;
    document.body.classList.add('ship-wire-mode'); byId('shipWireModeBtn')?.classList.add('ship-wire-on');
    const b = byId('shipWireModeBtn'); if (b) { b.textContent = '退出接线模式'; b.blur(); }
    syncShipToolButtons(); scheduleDraw();
    setShipStatus('ship 接线模式：点橙色输出 O，再点蓝色输入 I；右键/Esc 取消待接线；点已有连线后 Delete 删除；Ctrl+Z 撤销接线；Esc 无待接线时退出。');
  }
  function exitShipWireMode(silent = false) {
    if (!shipWireMode) return;
    shipWireMode = false; shipWirePending = null; shipWireHover = null; shipWireSelected = null; shipWireBusy = false; shipWireHistoryBase = 0;
    for (const [el, was] of shipWireDisabled || []) { try { el.disabled = was; } catch (_) {} } shipWireDisabled = null;
    document.body.classList.remove('ship-wire-mode'); const b = byId('shipWireModeBtn'); if (b) { b.classList.remove('ship-wire-on'); b.textContent = '接线模式'; }
    syncShipToolButtons(); scheduleDraw();
    if (!silent) setShipStatus('已退出 ship 接线模式。');
  }
  function shipWireNodeSummary(n) { return `${n.dir === 'out' ? 'O' : 'I'}${n.index} @ ${n.e.name || 'Object'} (${shipEntityTilePos(n.e).join(',')})`; }
  async function shipWireCreateConnection(from, to) {
    if (shipWireBusy || !from || !to || from.dir !== 'out' || to.dir !== 'in') return false;
    if (shipWireConnections().some((c) => shipWireNodeKey(c.from) === shipWireNodeKey(from) && shipWireNodeKey(c.to) === shipWireNodeKey(to))) {
      shipWirePending = null; shipWireSelected = shipWireNodeKey(from) + '>' + shipWireNodeKey(to); scheduleDraw(); setShipStatus('这条接线已经存在。'); return false;
    }
    shipWireBusy = true;
    const before = captureShipEntitySnapshot(), [fx, fy] = shipEntityTilePos(from.e), [tx, ty] = shipEntityTilePos(to.e);
    try {
      const fromArr = shipEnsureWireNodeCount(shipCloneWireNodes(from.e.outputWireNodes), from.index + 1);
      const toArr = shipEnsureWireNodeCount(shipCloneWireNodes(to.e.inputWireNodes), to.index + 1);
      if (!fromArr[from.index].connections.some((c) => c[0][0] === tx && c[0][1] === ty && c[1] === to.index)) fromArr[from.index].connections.push([[tx, ty], to.index]);
      if (!toArr[to.index].connections.some((c) => c[0][0] === fx && c[0][1] === fy && c[1] === from.index)) toArr[to.index].connections.push([[fx, fy], from.index]);
      const changes = new Map();
      const change = (e) => { const k = e.sectorKey + '|' + e.slot; if (!changes.has(k)) changes.set(k, { sectorKey: e.sectorKey, slot: e.slot }); return changes.get(k); };
      change(from.e).outputWireNodes = fromArr; change(to.e).inputWireNodes = toArr;
      const r = await window.ShipWorldEdit.setObjectEntityWireNodes(shipSourceBytes, [...changes.values()]);
      shipSourceBytes = r.bytes; from.e.outputWireNodes = fromArr; to.e.inputWireNodes = toArr;
      shipWirePending = null; shipWireSelected = shipWireNodeKey(from) + '>' + shipWireNodeKey(to);
      pushShipEntityHistory(before); scheduleDraw();
      setShipStatus(`已连接 ${shipWireNodeSummary(from)} → ${shipWireNodeSummary(to)}；已写入 shipworld 实体数据，Ctrl+Z 可撤销。`);
      return true;
    } catch (err) { setShipStatus(`接线失败：${err?.message || err}`); return false; }
    finally { shipWireBusy = false; }
  }
  async function shipWireDeleteSelected() {
    if (shipWireBusy) return false;
    if (!shipWireSelected) { setShipStatus('先点选一条已有接线，再按 Delete 删除。'); return false; }
    const c = shipWireConnections().find((x) => x.key === shipWireSelected); if (!c) { shipWireSelected = null; scheduleDraw(); setShipStatus('选中的接线已不存在。'); return false; }
    shipWireBusy = true; const before = captureShipEntitySnapshot(), [fx, fy] = shipEntityTilePos(c.from.e), [tx, ty] = shipEntityTilePos(c.to.e);
    try {
      const fromArr = shipEnsureWireNodeCount(shipCloneWireNodes(c.from.e.outputWireNodes), c.from.index + 1);
      const toArr = shipEnsureWireNodeCount(shipCloneWireNodes(c.to.e.inputWireNodes), c.to.index + 1);
      fromArr[c.from.index].connections = fromArr[c.from.index].connections.filter((x) => !(x[0][0] === tx && x[0][1] === ty && x[1] === c.to.index));
      toArr[c.to.index].connections = toArr[c.to.index].connections.filter((x) => !(x[0][0] === fx && x[0][1] === fy && x[1] === c.from.index));
      const changes = new Map(); const change = (e) => { const k = e.sectorKey + '|' + e.slot; if (!changes.has(k)) changes.set(k, { sectorKey: e.sectorKey, slot: e.slot }); return changes.get(k); };
      change(c.from.e).outputWireNodes = fromArr; change(c.to.e).inputWireNodes = toArr;
      const r = await window.ShipWorldEdit.setObjectEntityWireNodes(shipSourceBytes, [...changes.values()]);
      shipSourceBytes = r.bytes; c.from.e.outputWireNodes = fromArr; c.to.e.inputWireNodes = toArr;
      shipWireSelected = null; pushShipEntityHistory(before); scheduleDraw();
      setShipStatus(`已删除接线 ${shipWireNodeSummary(c.from)} → ${shipWireNodeSummary(c.to)}；Ctrl+Z 可撤销。`);
      return true;
    } catch (err) { setShipStatus(`删除接线失败：${err?.message || err}`); return false; }
    finally { shipWireBusy = false; }
  }
  function shipWirePointerDown(px, py, evt) {
    if (!shipWireMode || !ship) return;
    if (evt && evt.button === 2) { if (shipWirePending) { shipWirePending = null; shipWireHover = null; setShipStatus('已取消待接线。'); } else { shipWireSelected = null; setShipStatus('接线模式：点橙色输出 O，再点蓝色输入 I；点已有连线可选中。'); } scheduleDraw(); return; }
    const prefer = shipWirePending ? 'in' : null, n = shipWireNodeAtPoint(px, py, prefer);
    if (n) {
      if (shipWirePending && n.dir === 'in') { void shipWireCreateConnection(shipWirePending, n); return; }
      if (n.dir === 'out') { shipWirePending = n; shipWireSelected = null; shipWireHover = null; scheduleDraw(); setShipStatus(`已选输出 ${shipWireNodeSummary(n)}；请再点一个蓝色输入 I，右键/Esc 取消。`); return; }
      if (shipWirePending) { setShipStatus('接线模式：请点蓝色输入节点（I），或右键/Esc 取消。'); return; }
      const hit = shipWireConnections().find((c) => shipWireNodeKey(c.to) === shipWireNodeKey(n) || shipWireNodeKey(c.from) === shipWireNodeKey(n));
      if (hit) { shipWireSelected = hit.key; scheduleDraw(); setShipStatus('已选中接到该节点的接线；按 Delete 删除。'); return; }
      setShipStatus('这是输入节点 I，不能作为接线起点；请先点橙色输出节点 O。'); return;
    }
    if (shipWirePending) { setShipStatus('接线模式：请点蓝色输入节点（I），或右键/Esc 取消。'); return; }
    const hit = shipWireHitAtPoint(px, py);
    if (hit) { shipWireSelected = hit.key; scheduleDraw(); setShipStatus('已选中接线；按 Delete 删除，右键/Esc 取消选择。'); return; }
    shipWireSelected = null; scheduleDraw(); setShipStatus('这里没有 wire 节点或接线；请点对象的橙色 O / 蓝色 I 节点。');
  }
  async function shipPasteObjectEntityAt(point) {
    const v = shipObjectClipboard; if (!v || shipClipboardKind !== 'object') return false;
    if (!point) { setShipStatus('先载入飞船并把鼠标移到目标格，再按 Ctrl+V。'); return false; }
    const x = point.x, y = point.y;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= ship.width || y >= ship.height) { setShipStatus('粘贴位置超出地图范围。'); return false; }
    const preferredOrientation = v.preserveOrientation && Number.isInteger(v.data?.orientationIndex) ? v.data.orientationIndex : null;
    const vr = shipValidateObjectPlacement(v.data?.name || '', x, y, v.data?.direction, preferredOrientation); if (!vr.ok) { setShipStatus(`不能放置 ${v.data?.name || ''}：${vr.reason}`); return false; }
    const copy = JSON.parse(JSON.stringify(v)); copy.data.tilePosition = [x, y]; if (Number.isInteger(vr.orientationIndex)) copy.data.orientationIndex = vr.orientationIndex; if (vr.direction) copy.data.direction = vr.direction;
    shipClearCopiedObjectWires(copy);
    if (copy.data.uniqueId) copy.data.uniqueId = newShipEntityUniqueId();
    const before = captureShipEntitySnapshot();
    try {
      const r = await window.ShipWorldEdit.appendObjectEntity(shipSourceBytes, x, y, copy);
      shipSourceBytes = r.bytes; const dest = ship.entities.filter((z) => z.sectorKey === r.toSectorKey);
      dest.forEach((z) => { z.sectorCount = dest.length + 1; });
      const d = copy.data, summary = { type: 'ObjectEntity', name: d.name || '', x, y, direction: typeof d.direction === 'string' ? d.direction : '', orientationIndex: Number.isFinite(Number(d.orientationIndex)) ? Number(d.orientationIndex) : null, interactive: !!d.interactive, uniqueId: typeof d.uniqueId === 'string' ? d.uniqueId : '', inputWireNodes: shipCloneWireNodes(d.inputWireNodes), outputWireNodes: shipCloneWireNodes(d.outputWireNodes), sectorKey: r.toSectorKey, slot: r.toSlot, sectorCount: dest.length + 1 };
      ship.entities.push(summary); pickedEntity = summary; pickCandidates = [summary]; shipSelectedEntities = [summary]; shipTileSelection = null; buildEntityIndex(ship); updateShipPickInfo(); refreshShipOrderPicker(); preloadShipObjectArt(); scheduleDraw(); pushShipEntityHistory(before);
      setShipStatus(`已在 (${x},${y}) 粘贴新 Object ${summary.name || '(无名)'}（${vr.preservedOrientation ? '保留原朝向与参数' : `自动选择合法朝向 ${summary.orientationIndex}`}，sector ${r.toSectorKey} slot ${r.toSlot}）· Ctrl+Z 可撤销。`);
      return true;
    } catch (err) { setShipStatus(`粘贴对象失败：${err.message || err}`); return false; }
  }
  async function shipPasteCreatureClipboardAt(point) {
    const v = shipObjectClipboard; if (!v || shipClipboardKind !== 'entity') return false;
    if (!point) { setShipStatus('先把鼠标移到目标位置，再按 Ctrl+V 粘贴实体副本。'); return false; }
    const x = Number(point.x), y = Number(point.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || Math.floor(x) >= ship.width || Math.floor(y) >= ship.height) { setShipStatus('实体粘贴位置超出地图范围。'); return false; }
    const copy = JSON.parse(JSON.stringify({ name: v.name, version: v.version, data: v.data }));
    // Duplicated NPCs must not share an identity/uniqueId. Null/absent IDs stay null; non-empty IDs
    // (including Monsters spawned with persistence identity) receive a fresh UUID-like id.
    if (v.name === 'NpcEntity' || copy.data.uniqueId) copy.data.uniqueId = newShipEntityUniqueId();
    const before = captureShipEntitySnapshot();
    try {
      const r = await window.ShipWorldEdit.appendEntity(shipSourceBytes, x, y, copy);
      shipSourceBytes = r.bytes;
      const dest = ship.entities.filter((z) => z.sectorKey === r.toSectorKey);
      dest.forEach((z) => { z.sectorCount = dest.length + 1; });
      const d = copy.data, summary = { type: r.type, name: v.label || d.name || d.type || '', x, y, direction: '', orientationIndex: null, interactive: !!d.interactive, uniqueId: typeof d.uniqueId === 'string' ? d.uniqueId : '', inputWireNodes: [], outputWireNodes: [], sectorKey: r.toSectorKey, slot: r.toSlot, sectorCount: dest.length + 1 };
      // Cloned sample creatures keep the editor-side decoded sprite binding of the copied sample.
      // (The actual game derives creature sprites from its own catalog; this is only viewer/export art.)
      if (v.art && v.art.kind === 'monster' && r.type === 'MonsterEntity') { if (!autoArtBindings) autoArtBindings = {}; autoArtBindings['MonsterEntity|' + String(summary.name || '').toLowerCase() + '@' + x + ',' + y] = JSON.parse(JSON.stringify(v.art.def)); }
      if (v.art && v.art.kind === 'itemdrop' && r.type === 'ItemDropEntity') { if (!autoArtBindings) autoArtBindings = {}; autoArtBindings['ItemDropEntity|' + String(summary.name || '').toLowerCase() + '@' + x + ',' + y] = JSON.parse(JSON.stringify(v.art.def)); }
      ship.entities.push(summary); pickedEntity = summary; pickCandidates = [summary]; shipSelectedEntities = [summary]; shipTileSelection = null; buildEntityIndex(ship); updateShipPickInfo(); refreshShipOrderPicker(); preloadShipObjectArt(); scheduleDraw(); pushShipEntityHistory(before);
      byId('shipEntityEditStatus').textContent = `已粘贴 ${r.type.replace(/Entity$/, '')} ${summary.name || '(无名)'} 副本 → sector ${r.toSectorKey} slot ${r.toSlot}；Ctrl+Z 可撤销。`;
      setShipStatus(`已在 (${x}, ${y}) 粘贴 ${r.type.replace(/Entity$/, '')} ${summary.name || '(无名)'} 副本。`);
      return true;
    } catch (err) { setShipStatus(`粘贴实体失败：${err?.message || err}`); return false; }
  }
  async function shipCopySelectionOrEntity() { if (shipTileSelection) shipCopyTileSelection(); else if (pickedEntity) await shipCopyPickedObject(); }
  async function shipPasteClipboardAuto() { if (shipClipboardKind === 'object' && shipObjectClipboard) return shipPasteObjectEntityAt(hover || selectedCell); if (shipClipboardKind === 'entity' && shipObjectClipboard) return shipPasteCreatureClipboardAt(hover || selectedCell); return shipPasteTileClipboard(); }
  async function shipDuplicatePickedEntity() {
    const e = pickedEntity; if (!e) { setShipStatus('先选中一个实体，再复制到旁格。'); return; }
    if (e.type !== 'ObjectEntity') { if (await shipCopyPickedObject()) await shipPasteCreatureClipboardAt({ x: Number(e.x) + 1, y: Number(e.y) }); return; }
    const x = Math.round(e.x) + 1, y = Math.round(e.y); if (x >= ship.width || y < 0 || y >= ship.height) { setShipStatus('旁格超出地图范围。'); return; }
    if (await shipCopyPickedObject()) await shipPasteObjectEntityAt({ x, y });
  }
  const SHIP_TOOL_INFO = { paint: ['画笔', 'B'], erase: ['橡皮擦', 'E'], select: ['选择', 'V'], line: ['直线', 'L'], rect: ['矩形', 'R'], fill: ['填充', 'F'], eyedropper: ['取色器', 'I'], inspect: ['检查', 'Q'] };
  function syncShipToolButtons() {
    for (const b of document.querySelectorAll('#shipCanvasToolbar [data-ship-tool]')) { const on = b.dataset.shipTool === shipActiveTool; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); }
    const gridBtn = byId('shipGridBtn'); if (gridBtn) { gridBtn.classList.toggle('active', shipShowGrid); gridBtn.setAttribute('aria-pressed', String(shipShowGrid)); }
    const hint = byId('shipToolHint'); if (hint) {
      if (shipWireMode) { hint.textContent = '接线模式 · 点橙色 O 输出 → 蓝色 I 输入 · 右键/Esc 取消 · Delete 删除选中 · Ctrl+Z 撤销'; const fillField0 = byId('shipFillModeField'); if (fillField0) fillField0.hidden = true; const selField0 = byId('shipSelectionModeField'); if (selField0) selField0.hidden = true; const brushField0 = byId('shipBrushField'); if (brushField0) brushField0.hidden = true; return; }
      const nm = (SHIP_TOOL_INFO[shipActiveTool] || ['', ''])[0], key = (SHIP_TOOL_INFO[shipActiveTool] || ['', ''])[1], layer = shipTileLayerName();
      let tip = `${nm} (${key})`;
      if (shipActiveTool === 'paint' || shipActiveTool === 'erase' || shipActiveTool === 'fill') tip += ` · 当前层 ${layer || '未选（先点图层面板的 前景/背景）'} · 笔刷 ${shipBrushSize}`;
      if (shipActiveTool === 'paint' || shipActiveTool === 'erase') tip += ' · Shift点击连上次落点 / Ctrl吸附';
      else if (shipActiveTool === 'select') tip += (view.activeLayer === 'objects' || view.activeLayer === 'entities') ? ' · 单击对象（Shift循环 / Ctrl单击多选）· 拖动框选对象' : ' · 单击对象（Shift循环 / Ctrl单击多选）· 拖动框选瓦片 · Shift加选 Ctrl减选';
      else if (shipActiveTool === 'line' || shipActiveTool === 'rect') tip += ' · 拖动画' + (shipActiveTool === 'line' ? '直线' : '实心矩形');
      else if (shipActiveTool === 'eyedropper') tip += ' · 点击格子取材质到表单';
      hint.textContent = tip + ' · 空格/中键拖动平移';
    }
    const fillField = byId('shipFillModeField'); if (fillField) fillField.hidden = shipActiveTool !== 'fill';
    const selField = byId('shipSelectionModeField'); if (selField) selField.hidden = shipActiveTool !== 'select' || view.activeLayer === 'objects' || view.activeLayer === 'entities';
    const brushField = byId('shipBrushField'); if (brushField) brushField.hidden = !['paint', 'erase', 'line', 'rect', 'fill'].includes(shipActiveTool);
  }
  function setShipTool(tool) {
    if (!SHIP_TOOL_INFO[tool]) return;
    if (shipWireMode) return;
    shipActiveTool = tool; shipShape = null; shipMarquee = null; shipStroke = null; shipSelectionMove = null; shipSelectPending = null; shipObjectPending = null; shipObjectMarquee = null;
    canvas.style.cursor = tool === 'inspect' ? 'help' : (tool === 'eyedropper' ? 'copy' : 'crosshair');
    syncShipToolButtons(); scheduleDraw();
  }
  function toggleShipGrid() { shipShowGrid = !shipShowGrid; syncShipToolButtons(); setShipStatus(shipShowGrid ? (view.scale >= 2 ? '网格：开' : '网格：开（缩放到 ≥2× 后显示）') : '网格：关'); scheduleDraw(); }
  function buildShipEntityOrderExportPlan() {
    if (!ship || !Array.isArray(ship.entities)) return { orders: {}, sectors: 0, slotsChanged: 0 };
    const draw = shipEntityDrawOrder(); const rank = new Map(), layerOf = new Map();
    for (let i = 0; i < draw.length; i++) { rank.set(draw[i].e, i); layerOf.set(draw[i].e, draw[i].layer); }
    const sectors = new Map();
    for (const e of ship.entities) {
      if (!e.sectorKey || e.slot == null) continue;
      let g = sectors.get(e.sectorKey); if (!g) sectors.set(e.sectorKey, (g = []));
      g.push(e);
    }
    const orders = {}; let sectorsChanged = 0, slotsChanged = 0;
    for (const [h, ents] of sectors) {
      ents.sort((a, b) => a.slot - b.slot);
      if (!ents.length || ents[0].sectorCount !== ents.length) continue; // 有不完整解析的 sector 不动
      if (ents.some((e, i) => e.slot !== i)) continue;
      const groups = new Map();
      for (const e of ents) {
        if (!rank.has(e)) continue;
        const layer = layerOf.get(e); let p = groups.get(layer);
        if (!p) groups.set(layer, (p = []));
        p.push(e);
      }
      const order = ents.map(e => e.slot);
      for (const p of groups.values()) {
        if (p.length < 2) continue;
        const want = p.slice().sort((a, b) => rank.get(a) - rank.get(b));
        for (let i = 0; i < p.length; i++) order[ents.indexOf(p[i])] = want[i].slot;
      }
      let changed = 0; for (let i = 0; i < order.length; i++) if (order[i] !== i) changed++;
      if (changed) { orders[h] = order; sectorsChanged++; slotsChanged += changed; }
    }
    return { orders, sectors: sectorsChanged, slotsChanged };
  }
  function drawShipEntitiesPass(match) {
    for (const it of shipEntityDrawOrder()) {
      if (!match(it.layer)) continue;
      if (it.e.type === 'ObjectEntity') drawShipObjectSprites(it.e);
      else if (it.e.type === 'MonsterEntity') drawShipMonsterSprites(it.e);
      else if (it.e.type === 'ItemDropEntity') drawShipItemDropSprites(it.e);
    }
  }
function drawEntityMarkers() {
    if (!view.showEntities || !Array.isArray(ship.entities)) return;
    const cssW = stage.clientWidth, cssH = stage.clientHeight, size = view.scale >= 2.5 ? 5 : (view.scale >= 1 ? 4 : 3);
    ctx.save(); ctx.globalAlpha = 0.95;
    for (const e of ship.entities) {
      if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) continue;
      if (e.type === 'ObjectEntity' && view.scale < 1.5) continue;
      if (e.type === 'ObjectEntity' && view.showObjects) { const dd = shipDirectiveDef(e); if (dd) { const di = objectArtImages.get(dd.img); if (di && di.complete) continue; } else { const so = shipObjectArtEntry(e), im = so && objectArtImages.get(so.img); if (im && im.complete) continue; } }
      if (e.type === 'MonsterEntity') { const md = shipMonsterArtDef(e); if (md) { const mi = objectArtImages.get(md.img); if (mi && mi.complete) continue; } }
      if (e.type === 'ItemDropEntity') { const idm = shipItemDropArtDef(e); if (idm) { const ii = objectArtImages.get(idm.img); if (ii && ii.complete) continue; } }
      const sx = view.ox + (e.x + 0.5) * view.scale, sy = view.oy + ((view.flipY ? ship.height - 1 - e.y : e.y) + 0.5) * view.scale;
      if (sx < -size || sy < -size || sx > cssW + size || sy > cssH + size) continue;
      ctx.fillStyle = entityColor(e.type); ctx.fillRect(Math.round(sx - size / 2), Math.round(sy - size / 2), size, size);
    }
    ctx.restore();
  }

  function shipOrderModeLabel(mode) { return mode === 'top' ? '置顶（最后画）' : mode === 'bottom' ? '置底（最先画）' : '默认'; }
  function refreshShipOrderPicker() {
    const sel = byId('shipOrderPick'); if (!sel) return;
    const prev = sel.value;
    const at = pickedEntity && pickCandidates.length ? pickCandidates : (hover ? (entityByCell.get(`${hover.x},${hover.y}`) || []) : []);
    const ents = at.filter((e) => ['ObjectEntity', 'MonsterEntity', 'ItemDropEntity', 'NpcEntity', 'StagehandEntity', 'VehicleEntity'].includes(e.type));
    sel.replaceChildren();
    if (!ents.length) {
      const o = document.createElement('option'); o.value = ''; o.textContent = ship ? '(鼠标移到有实体的格子；选择工具点击可选实体)' : '(尚未载入飞船)'; sel.append(o); sel.disabled = true;
    } else {
      for (const e of ents) {
        const o = document.createElement('option'); o.value = shipOrderSig(e);
        o.textContent = `${(e.type || '').replace(/Entity$/, '')} ${e.name || '(无名)'} @${Number(e.x).toFixed(2)},${Number(e.y).toFixed(2)} · ${shipOrderModeLabel(shipOrderOverrideOf(e))}`;
        sel.append(o);
      }
      sel.disabled = false;
      if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
      if (pickedEntity && ents.includes(pickedEntity)) sel.value = shipOrderSig(pickedEntity);
    }
    const st = byId('shipOrderStatus');
    if (st) {
      if (!ents.length) st.textContent = ship ? '把鼠标移到有 Object / Monster / ItemDrop 的格子上；或切到物体/实体图层用选择工具点击。' : '—';
      else {
        const e = ents.find((x) => shipOrderSig(x) === sel.value) || ents[0];
        const mode = shipOrderOverrideOf(e);
        st.textContent = `当前：${e.name || e.type} → ${shipOrderModeLabel(mode)}${mode ? '' : '（未 override）'}`;
      }
    }
    updateShipPickInfo();
  }
  function setShipOrderForPicked(mode) {
    const sel = byId('shipOrderPick'); if (!sel || sel.disabled || !sel.value) return;
    if (!shipSha) { const st = byId('shipOrderStatus'); if (st) st.textContent = '存档 hash 还在计算，稍后再点。'; return; }
    if (setShipOrderOverride(sel.value, mode)) updateCellInfo();
  }
  function updateCellInfo() {
    const el = byId('shipCellInfo');
    if (!ship || !hover) { el.textContent = ship ? '把鼠标移到画布上查看格子。' : '尚未载入飞船。'; refreshShipOrderPicker(); return; }
    const { x, y } = hover, i = y * ship.width + x;
    const f = ship.fg[i], b = ship.bg[i];
    el.textContent =
      `世界格 x ${x}, y ${y}\n` +
      `前景 #${f} ${shipMaterialName(f)}\n` +
      `背景 #${b} ${shipMaterialName(b)}\n` +
      `碰撞 ${ship.collision[i]} ${COLLISION_NAMES[ship.collision[i]] || '?'} · 液体 ${ship.liquid[i]} · dungeon ${ship.dungeonId[i] === 65535 ? '—' : ship.dungeonId[i]}`;
    if (collisionOverrideMask?.[i]) el.textContent += `\nOSB 前景碰撞覆盖：材质默认 ${COLLISION_NAMES[materialDefaultCollision(f)] || '?'} → 当前 ${COLLISION_NAMES[ship.collision[i]] || ship.collision[i]}`;
    const at = entityByCell.get(`${x},${y}`);
    if (at?.length) {
      const shown = at.slice(0, 4).map((e) => `${e.type.replace(/Entity$/, '')} ${e.name || '(无名)'}`);
      el.textContent += `\n实体 ${at.length}: ${shown.join('；')}${at.length > shown.length ? ' …' : ''}`;
    }
    refreshShipOrderPicker();
  }

  function editableCellState(x, y) {
    const i = y * ship.width + x;
    return { x, y, fg: ship.fg[i], bg: ship.bg[i], fgHue: ship.fgHue[i], fgColorVariant: ship.fgColorVariant[i], bgHue: ship.bgHue[i], bgColorVariant: ship.bgColorVariant[i], collision: ship.collision[i], liquid: ship.liquid[i], dungeonId: ship.dungeonId[i] };
  }
  function ensureMaterialOptions() {
    if (materialNameToId) return materialNameToId;
    materialNameToId = new Map();
    const dl = byId('shipEditMatList'); const frag = document.createDocumentFragment();
    for (let id = 1; id < 65000; id++) {
      const nm = shipMaterialName(id); if (!nm || nm.startsWith('? #')) continue;
      const key = nm.toLowerCase(); if (materialNameToId.has(key)) continue; materialNameToId.set(key, id);
      const opt = document.createElement('option'); opt.value = nm; opt.label = '#' + id; frag.appendChild(opt);
    }
    if (dl && !dl.childElementCount) dl.appendChild(frag);
    return materialNameToId;
  }
  function materialIdFromInput(v) {
    const raw = String(v == null ? '' : v).trim().replace(/^#/, ''); if (!raw) throw new Error('材质不能为空');
    if (raw.toLowerCase() === 'empty') return 65535;
    if (/^\d+$/.test(raw)) { const id = Number(raw); if (id >= 0 && id <= 65535) return id; throw new Error('材质 ID 必须在 0..65535'); }
    ensureMaterialOptions(); const id = materialNameToId.get(raw.toLowerCase()); if (id === undefined) throw new Error(`找不到材质“${raw}”`); return id;
  }
  function setMaterialField(el, id) { const nm = shipMaterialName(id); el.value = (nm && !nm.startsWith('? #')) ? nm : String(id); }
  function readIntField(id, min, max, label) { const raw = byId(id).value.trim(); if (!/^-?\d+$/.test(raw)) throw new Error(`${label} 需要整数`); const n = Number(raw); if (n < min || n > max) throw new Error(`${label} 必须在 ${min}..${max}`); return n; }
  function updateEditSelection() {
    const sel = byId('shipEditSelection'), st = byId('shipEditStatus'); if (!sel || !st) return;
    if (!ship) { sel.textContent = '尚未载入飞船。'; st.textContent = 'P1 实验：改动只在内存；导出会生成新的 .shipworld 文件。'; return; }
    if (!selectedCell) { sel.textContent = '未选格。开启“选格编辑”后单击画布。'; st.textContent = pendingEdits.size ? `内存改动 ${pendingEdits.size} 格 · 尚未导出；原文件没被修改。` : 'P1 实验：改动只在内存；导出会生成新的 .shipworld 文件。'; return; }
    const x = selectedCell.x, y = selectedCell.y, p = editableCellState(x, y), has = pendingEdits.has(`${x},${y}`);
    sel.textContent = `已选 x${x}, y${y} · 前景 #${p.fg} ${shipMaterialName(p.fg)}\n背景 #${p.bg} ${shipMaterialName(p.bg)} · 碰撞 ${p.collision} ${COLLISION_NAMES[p.collision] || ''}` + (has ? '\n此格有未导出改动。' : '');
    setMaterialField(byId('shipEditFg'), p.fg); setMaterialField(byId('shipEditBg'), p.bg);
    byId('shipEditFgHue').value = p.fgHue; byId('shipEditFgColorVariant').value = p.fgColorVariant;
    byId('shipEditBgHue').value = p.bgHue; byId('shipEditBgColorVariant').value = p.bgColorVariant;
    byId('shipEditCollision').value = p.collision; byId('shipEditLiquid').value = p.liquid; byId('shipEditDungeon').value = p.dungeonId;
    st.textContent = pendingEdits.size ? `内存改动 ${pendingEdits.size} 格 · 尚未导出；原文件没被修改。` : '已选格：修改字段后点“应用到所选格”。';
  }
  function applyEditInputs() {
    if (!ship || !selectedCell) { byId('shipEditStatus').textContent = '先载入舰船并选一格。'; return; }
    try {
      const x = selectedCell.x, y = selectedCell.y, i = y * ship.width + x;
      const v = { fg: materialIdFromInput(byId('shipEditFg').value), bg: materialIdFromInput(byId('shipEditBg').value), fgHue: readIntField('shipEditFgHue', 0, 255, 'fgHue'), fgColorVariant: readIntField('shipEditFgColorVariant', 0, 255, 'fgColorVariant'), bgHue: readIntField('shipEditBgHue', 0, 255, 'bgHue'), bgColorVariant: readIntField('shipEditBgColorVariant', 0, 255, 'bgColorVariant'), collision: readIntField('shipEditCollision', 0, 255, '碰撞'), liquid: readIntField('shipEditLiquid', 0, 255, '液体'), dungeonId: readIntField('shipEditDungeon', 0, 65535, 'dungeon') };
      pushShipEditHistory(); rememberShipCellOriginal(x, y);
      ship.fg[i] = v.fg; ship.bg[i] = v.bg; ship.fgHue[i] = v.fgHue; ship.fgColorVariant[i] = v.fgColorVariant; ship.bgHue[i] = v.bgHue; ship.bgColorVariant[i] = v.bgColorVariant; ship.collision[i] = v.collision; ship.liquid[i] = v.liquid; ship.dungeonId[i] = v.dungeonId;
      pendingEdits.set(`${x},${y}`, editableCellState(x, y));
      if (v.fg < 65000 && !ship.usedRealMaterialIds.includes(v.fg)) ship.usedRealMaterialIds.push(v.fg);
      if (v.bg < 65000 && !ship.usedRealMaterialIds.includes(v.bg)) ship.usedRealMaterialIds.push(v.bg);
      buildCollisionOverrideMask(ship); prepareShipTextures(ship); buildBitmap(); scheduleDraw(); updateEditSelection();
      byId('shipEditStatus').textContent = `已应用到 (${x},${y})。内存改动 ${pendingEdits.size} 格；尚未导出 / 原文件未改。`;
    } catch (err) { byId('shipEditStatus').textContent = `应用失败：${err.message || err}`; }
  }
  function shipCellKey(x, y) { return x + ',' + y; }
  function resetShipEditSession() {
    if (shipWireMode) exitShipWireMode(true);
    shipRenderExportMode = false; shipRenderExportStart = null; shipRenderExportRect = null; shipRenderExportPointer = null;
    shipTileSelection = null; shipMarquee = null; shipSelectionMove = null; shipShape = null; shipStroke = null; shipClipboard = null; shipObjectClipboard = null; shipClipboardKind = null; shipPalettePlacement = false; shipPaletteSelectedObject = ''; shipGesturePointer = null; shipSelectPending = null; shipSelectedEntities = []; shipObjectPending = null; shipObjectMarquee = null; shipLastPaintPoint = null; shipShiftHeld = false; shipShiftSnap = false;
    shipEditUndo = []; shipEditRedo = []; shipEditOriginal = new Map(); shipActiveTool = 'paint'; shipLayerSelection = ['fg'];
    shipCleanBaseline = null;
    legacyCollisionSuspects = 0; refreshLegacyCollisionUi(0);
    try { updateShipUndoButtons(); syncShipToolButtons(); updateShipEntityClipboardStatus(); } catch (_) {}
  }
  function snapshotShipPending() { const m = new Map(); for (const [k, v] of pendingEdits) m.set(k, { ...v }); return m; }
  function updateShipUndoButtons() { const u = byId('shipUndoBtn'), r = byId('shipRedoBtn'); if (u) u.disabled = !shipEditUndo.length; if (r) r.disabled = !shipEditRedo.length; }
  function pushShipEditHistory() { shipEditUndo.push({ kind: 'tile', pending: snapshotShipPending() }); if (shipEditUndo.length > 50) shipEditUndo.shift(); shipEditRedo = []; updateShipUndoButtons(); }
  function captureShipEntitySnapshot() { return { kind: 'entity', bytes: shipSourceBytes, entities: JSON.parse(JSON.stringify(ship.entities || [])) }; }
  function pushShipEntityHistory(snap) { shipEditUndo.push(snap); if (shipEditUndo.length > 50) shipEditUndo.shift(); shipEditRedo = []; updateShipUndoButtons(); }
  function restoreShipEntitySnapshot(snap) {
    shipSourceBytes = snap.bytes; ship.entities = JSON.parse(JSON.stringify(snap.entities || []));
    pickedEntity = null; pickCandidates = []; shipSelectedEntities = []; buildEntityIndex(ship); updateShipPickInfo(); refreshShipOrderPicker(); updateEditSelection(); scheduleDraw();
  }
  function rememberShipCellOriginal(x, y) { const k = shipCellKey(x, y); if (!shipEditOriginal.has(k)) shipEditOriginal.set(k, editableCellState(x, y)); }
  function applyShipStateArrays(s) {
    const i = s.y * ship.width + s.x;
    ship.fg[i] = s.fg; ship.bg[i] = s.bg; ship.fgHue[i] = s.fgHue; ship.fgColorVariant[i] = s.fgColorVariant; ship.bgHue[i] = s.bgHue; ship.bgColorVariant[i] = s.bgColorVariant; ship.collision[i] = s.collision; ship.liquid[i] = s.liquid; ship.dungeonId[i] = s.dungeonId;
  }
  let shipLastRefreshTimings = null;
  function refreshAfterShipEdits(syncForm = true) { if (!ship) return; const t0 = performance.now(); if (view.showOverrides) buildCollisionOverrideMask(ship); else { collisionOverrideMask = null; collisionOverrideCount = 0; } const t1 = performance.now(); prepareShipTextures(ship); const t2 = performance.now(); if (view.useTextures && view.scale >= TEXTURE_MIN_SCALE) shipBitmapDirty = true; else buildBitmap(); const dprNow = Math.max(1, window.devicePixelRatio || 1); if (shipBitmapDirty && shipUsesOverviewBitmap(canvas.width / dprNow, canvas.height / dprNow)) buildBitmap(); const t3 = performance.now(); if (syncForm) updateEditSelection(); updateShipUndoButtons(); scheduleDraw(); const t4 = performance.now(); shipLastRefreshTimings = { mask: t1 - t0, prepare: t2 - t1, bitmap: t3 - t2, post: t4 - t3, total: t4 - t0 }; }
  function restoreShipPendingSnapshot(snap) {
    for (const k of pendingEdits.keys()) if (!snap.has(k)) { const o = shipEditOriginal.get(k); if (o) applyShipStateArrays(o); }
    for (const s of snap.values()) applyShipStateArrays(s);
    pendingEdits = new Map([...snap].map(([k, v]) => [k, { ...v }]));
    refreshAfterShipEdits(false);
    byId('shipEditStatus').textContent = `内存改动 ${pendingEdits.size} 格 · 尚未导出；原文件未修改。`;
  }
  function undoShipEdit() {
    if (!shipEditUndo.length) return; const prev = shipEditUndo.pop();
    if (prev.kind === 'entity') { shipEditRedo.push(captureShipEntitySnapshot()); restoreShipEntitySnapshot(prev); setShipStatus('已撤销实体编辑。'); }
    else { shipEditRedo.push({ kind: 'tile', pending: snapshotShipPending() }); restoreShipPendingSnapshot(prev.pending); }
    updateShipUndoButtons();
  }
  function redoShipEdit() {
    if (!shipEditRedo.length) return; const nxt = shipEditRedo.pop();
    if (nxt.kind === 'entity') { shipEditUndo.push(captureShipEntitySnapshot()); restoreShipEntitySnapshot(nxt); setShipStatus('已重做实体编辑。'); }
    else { shipEditUndo.push({ kind: 'tile', pending: snapshotShipPending() }); restoreShipPendingSnapshot(nxt.pending); }
    updateShipUndoButtons();
  }
  function shipTileLayerName() { return view.activeLayer === 'bg' ? 'bg' : (view.activeLayer === 'fg' ? 'fg' : null); }
  function shipSelectedTileLayerNames() {
    if (!Array.isArray(shipLayerSelection)) shipLayerSelection = [];
    shipLayerSelection = [...new Set(shipLayerSelection.filter((n) => n === 'fg' || n === 'bg'))];
    return shipLayerSelection.slice();
  }
  function shipSyncLayerButtons() {
    for (const b of document.querySelectorAll('.ship-layer-select')) {
      b.classList.toggle('active', b.dataset.layer === view.activeLayer);
      b.classList.toggle('selected', shipLayerSelection.includes(b.dataset.layer));
    }
    const selectAll = byId('shipLayerSelectAll');
    if (selectAll) {
      const all = shipLayerSelection.includes('fg') && shipLayerSelection.includes('bg');
      selectAll.textContent = all ? '取消全选' : '选择全部';
      selectAll.setAttribute('aria-pressed', String(all));
    }
  }
  function shipSymmetryPoints(c) {
    const pts = [{ x: c.x, y: c.y }], W = ship.width, H = ship.height;
    if (shipSymmetryX) pts.push({ x: W - 1 - c.x, y: c.y });
    if (shipSymmetryY) pts.push({ x: c.x, y: H - 1 - c.y });
    if (shipSymmetryX && shipSymmetryY) pts.push({ x: W - 1 - c.x, y: H - 1 - c.y });
    const seen = new Set(); return pts.filter((p) => { const k = p.x + ',' + p.y; if (seen.has(k) || p.x < 0 || p.y < 0 || p.x >= W || p.y >= H) return false; seen.add(k); return true; });
  }
  function shipBrushCellsAt(c) {
    const size = Math.max(1, Math.min(9, Number(shipBrushSize) || 1)), r = Math.floor(size / 2), seen = new Set(), out = [];
    for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
      const x = c.x - r + dx, y = c.y - r + dy; if (x < 0 || y < 0 || x >= ship.width || y >= ship.height) continue;
      for (const p of shipSymmetryPoints({ x, y })) { const k = p.x + ',' + p.y; if (!seen.has(k)) { seen.add(k); out.push(p); } }
    }
    return out;
  }
  function readShipEditFormValues() {
    return { fg: materialIdFromInput(byId('shipEditFg').value), bg: materialIdFromInput(byId('shipEditBg').value), fgHue: readIntField('shipEditFgHue', 0, 255, 'fgHue'), fgColorVariant: readIntField('shipEditFgColorVariant', 0, 255, 'fgColorVariant'), bgHue: readIntField('shipEditBgHue', 0, 255, 'bgHue'), bgColorVariant: readIntField('shipEditBgColorVariant', 0, 255, 'bgColorVariant'), collision: readIntField('shipEditCollision', 0, 255, '碰撞'), liquid: readIntField('shipEditLiquid', 0, 255, '液体'), dungeonId: readIntField('shipEditDungeon', 0, 65535, 'dungeon') };
  }
  function shipApplyBrushCells(cells, values, erase) {
    const layer = shipTileLayerName(); if (!layer) return 0;
    let n = 0;
    for (const c of cells) {
      const x = c.x, y = c.y, k = shipCellKey(x, y); if (x < 0 || y < 0 || x >= ship.width || y >= ship.height) continue;
      const s = editableCellState(x, y);
      if (erase) {
        if (layer === 'fg') { s.fg = 65535; s.fgHue = 0; s.fgColorVariant = 0; s.collision = SHIP_COLLISION_NONE; }
        else { s.bg = 65535; s.bgHue = 0; s.bgColorVariant = 0; }
      } else if (layer === 'fg') {
        s.fg = values.fg; s.fgHue = values.fgHue; s.fgColorVariant = shipMaterialColorable(values.fg) ? shipPaintColorVariant : 0; s.collision = values.collision; s.liquid = values.liquid; s.dungeonId = values.dungeonId;
      } else {
        s.bg = values.bg; s.bgHue = values.bgHue; s.bgColorVariant = shipMaterialColorable(values.bg) ? shipPaintColorVariant : 0;
      }
      rememberShipCellOriginal(x, y); applyShipStateArrays(s); pendingEdits.set(k, s); if (s.fg < 65000 && !ship.usedRealMaterialIds.includes(s.fg)) ship.usedRealMaterialIds.push(s.fg); if (s.bg < 65000 && !ship.usedRealMaterialIds.includes(s.bg)) ship.usedRealMaterialIds.push(s.bg); n++;
    }
    return n;
  }
  function shipShapeCells(a, b, kind) {
    const W = ship.width, H = ship.height, inside = (c) => c.x >= 0 && c.y >= 0 && c.x < W && c.y < H, cells = [];
    if (kind === 'rect') { for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) cells.push({ x, y }); return cells; }
    let x = a.x, y = a.y, dx = Math.abs(b.x - a.x), sx = a.x < b.x ? 1 : -1, dy = -Math.abs(b.y - a.y), sy = a.y < b.y ? 1 : -1, error = dx + dy;
    while (true) { cells.push({ x, y }); if (x === b.x && y === b.y) break; const e2 = 2 * error; if (e2 >= dy) { error += dy; x += sx; } if (e2 <= dx) { error += dx; y += sy; } }
    return cells.filter(inside);
  }
  function shipFillWithBrush(start, values, erase) {
    const layer = shipTileLayerName(); if (!layer) return 0;
    const W = ship.width, H = ship.height, total = W * H, mask = shipTileSelection && shipTileSelection.layers.includes(layer) ? shipTileSelection.mask : null;
    const mat = layer === 'fg' ? ship.fg : ship.bg, hue = layer === 'fg' ? ship.fgHue : ship.bgHue, varArr = layer === 'fg' ? ship.fgColorVariant : ship.bgColorVariant;
    const si = start.y * W + start.x, om = mat[si], oh = hue[si], ov = varArr[si], targets = [];
    const mode = shipFillMode || 'connected';
    if (shipFillErase) erase = true;
    if (mode === 'layer') { for (let i = 0; i < total; i++) targets.push(i); }
    else if (mode === 'selection') { if (!mask) { setShipStatus('填充模式“选区”需要先做出一个选区。'); return 0; } for (let i = 0; i < total; i++) if (mask[i]) targets.push(i); }
    else if (mode === 'all') { for (let i = 0; i < total; i++) if (mat[i] === om && hue[i] === oh && varArr[i] === ov) targets.push(i); }
    else {
      const q = [si], vis = new Uint8Array(total); vis[si] = 1;
      while (q.length) { const i = q.pop(); if (mat[i] !== om || hue[i] !== oh || varArr[i] !== ov) continue; targets.push(i); const x = i % W, y = (i - x) / W; for (const [ax, ay] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]) { if (ax < 0 || ay < 0 || ax >= W || ay >= H) continue; const j = ay * W + ax; if (!vis[j]) { vis[j] = 1; q.push(j); } } }
    }
    if (targets.length > 250000) { setShipStatus(`填充会改 ${targets.length} 格（超过 250000 上限）；请先用“选区”限定范围。`); return 0; }
    pushShipEditHistory();
    const cells = targets.map((i) => ({ x: i % W, y: Math.floor(i / W) }));
    return shipApplyBrushCells(cells, values, erase);
  }
  function shipSelectionModeForEvent(evt) { return evt.shiftKey ? 'add' : ((evt.ctrlKey || evt.metaKey) ? 'subtract' : (shipSelectionMode || 'create')); }
  function shipSameLayerList(a, b) { return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]); }
  function shipSetTileSelectionMask(mask, layers) {
    layers = (Array.isArray(layers) ? layers : [layers]).filter((n) => n === 'fg' || n === 'bg');
    const W = ship.width, H = ship.height; let minX = W, minY = H, maxX = -1, maxY = -1, count = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (mask[y * W + x]) { count++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    if (!count || !layers.length) { shipTileSelection = null; return null; }
    const primary = layers.includes(shipTileLayerName()) ? shipTileLayerName() : layers[0];
    shipTileSelection = { layer: primary, layers, mask, x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, count };
    return shipTileSelection;
  }
  function shipRectMask(x1, y1, x2, y2) {
    const W = ship.width, H = ship.height, mask = new Uint8Array(W * H);
    const xa = Math.max(0, Math.min(x1, x2)), xb = Math.min(W - 1, Math.max(x1, x2)), ya = Math.max(0, Math.min(y1, y2)), yb = Math.min(H - 1, Math.max(y1, y2));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) mask[y * W + x] = 1;
    return mask;
  }
  function shipCombineMasks(base, rect, mode) {
    const out = new Uint8Array(base.length);
    for (let i = 0; i < out.length; i++) out[i] = mode === 'create' ? rect[i] : (mode === 'add' ? (base[i] || rect[i] ? 1 : 0) : (mode === 'subtract' ? (base[i] && !rect[i] ? 1 : 0) : (base[i] && rect[i] ? 1 : 0)));
    return out;
  }
  function shipUpdateMarquee(c) {
    const m = shipMarquee; if (!m) return;
    m.x2 = c.x; m.y2 = c.y;
    shipSetTileSelectionMask(shipCombineMasks(m.base, shipRectMask(m.x1, m.y1, c.x, c.y), m.mode), m.layers);
    scheduleDraw();
  }
  function shipBeginMarquee(c, evt) {
    const layers = shipSelectedTileLayerNames(); if (!layers.length) { setShipStatus('先在右侧图层面板选择 前景 和/或 背景 层（Shift+单击可同时选中两者）。'); return false; }
    const mode = shipSelectionModeForEvent(evt), W = ship.width, H = ship.height;
    const base = (mode !== 'create' && shipTileSelection && shipSameLayerList(shipTileSelection.layers, layers)) ? shipTileSelection.mask.slice() : new Uint8Array(W * H);
    if (pickedEntity || pickCandidates.length || shipSelectedEntities.length) { pickedEntity = null; pickCandidates = []; shipSelectedEntities = []; updateShipPickInfo(); refreshShipOrderPicker(); }
    shipMarquee = { layers, x1: c.x, y1: c.y, x2: c.x, y2: c.y, mode, base };
    shipUpdateMarquee(c); return true;
  }
  function shipFinishMarquee() {
    const m = shipMarquee; shipMarquee = null; if (!m) return;
    const b = shipTileSelection; const label = { create: '新建', add: '加选', subtract: '减选', intersect: '交集' }[m.mode] || '新建';
    if (b) setShipStatus(`已${label}选区：${b.layers.join(' + ')} ${b.w}×${b.h} 格（${b.count} 格）· 拖动移动 / Ctrl+C 复制 / Ctrl+V 粘贴 / Delete 清除`);
    else setShipStatus(`选区为空（${label}）。`);
  }
  function shipDeleteTileSelection() {
    const sel = shipTileSelection; if (!sel) return false;
    const targets = sel.layers.filter((l) => shipSelectedTileLayerNames().includes(l));
    if (!targets.length) { setShipStatus('当前选区属于未选中的图层；请先在图层面板选中对应层。'); return false; }
    pushShipEditHistory();
    const W = ship.width; let n = 0;
    for (let y = sel.y; y < sel.y + sel.h; y++) for (let x = sel.x; x < sel.x + sel.w; x++) if (sel.mask[y * W + x]) {
      for (const layer of targets) {
        const s = editableCellState(x, y);
        if (layer === 'fg') { s.fg = 65535; s.fgHue = 0; s.fgColorVariant = 0; s.collision = SHIP_COLLISION_NONE; } else { s.bg = 65535; s.bgHue = 0; s.bgColorVariant = 0; }
        rememberShipCellOriginal(x, y); applyShipStateArrays(s); pendingEdits.set(shipCellKey(x, y), s); n++;
      }
    }
    refreshAfterShipEdits();
    setShipStatus(`已清除选区 ${sel.count} 格 × ${targets.length} 层（${targets.join(' + ')}，共 ${n} 个层格）。`);
    return true;
  }
  function shipCopyTileSelection() {
    const sel = shipTileSelection; if (!sel) return false;
    const W = ship.width, pieces = [];
    for (const layer of sel.layers) {
      const entries = [];
      for (let y = 0; y < sel.h; y++) for (let x = 0; x < sel.w; x++) {
        const sx = sel.x + x, sy = sel.y + y, i = sy * W + sx; if (!sel.mask[i]) continue;
        // Each tile layer copies only its own values; metadata is carried only by the foreground piece.
        if (layer === 'fg') entries.push({ dx: x, dy: y, material: ship.fg[i], hue: ship.fgHue[i], variant: ship.fgColorVariant[i], collision: ship.collision[i], liquid: ship.liquid[i], dungeonId: ship.dungeonId[i] });
        else entries.push({ dx: x, dy: y, material: ship.bg[i], hue: ship.bgHue[i], variant: ship.bgColorVariant[i] });
      }
      pieces.push({ layer, entries });
    }
    shipClipboard = { w: sel.w, h: sel.h, layers: pieces, flipH: false, flipV: false };
    shipClipboardKind = 'tile'; updateShipEntityClipboardStatus();
    setShipStatus(`已复制选区 ${sel.w}×${sel.h}（${sel.count} 格，${sel.layers.join(' + ')} 层）→ 鼠标移到目标格按 Ctrl+V 粘贴；X 水平翻转 / Y 垂直翻转`);
    return true;
  }
  function shipFlipTileClipboard(axis) {
    const cb = shipClipboard;
    if (!cb || shipClipboardKind !== 'tile' || !Array.isArray(cb.layers)) { setShipStatus('剪贴板里没有瓦片选区；请先框选并 Ctrl+C。'); return false; }
    if (axis === 'h') cb.flipH = !cb.flipH; else if (axis === 'v') cb.flipV = !cb.flipV; else return false;
    syncShipTileFlipButtons(); scheduleDraw();
    setShipStatus(`剪贴板 ${cb.w}×${cb.h}：水平翻转 ${cb.flipH ? '开' : '关'} · 垂直翻转 ${cb.flipV ? '开' : '关'} → 鼠标移到目标格 Ctrl+V 粘贴`);
    return true;
  }
  function shipPasteTileClipboard() {
    const cb = shipClipboard; if (!cb || !Array.isArray(cb.layers)) return false;
    const base = hover || selectedCell, targets = shipSelectedTileLayerNames(); if (!base || !targets.length) { setShipStatus('先选一个目标格和至少一个瓦片层，再 Ctrl+V 粘贴。'); return false; }
    pushShipEditHistory();
    const W = ship.width, H = ship.height, mask = new Uint8Array(W * H); let n = 0; const pastedLayers = [];
    for (const layer of targets) {
      // Only paste a layer that was actually copied. Never reuse the foreground piece for the
      // background (or vice versa) when the user later selects both layers.
      const piece = cb.layers.find((p) => p.layer === layer); if (!piece) continue;
      pastedLayers.push(layer);
      for (const it of piece.entries) {
        const dx = cb.flipH ? cb.w - 1 - it.dx : it.dx, dy = cb.flipV ? cb.h - 1 - it.dy : it.dy;
        const x = base.x + dx, y = base.y + dy; if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const s = editableCellState(x, y), k = shipCellKey(x, y);
        // Preserve the destination's other layer. FG metadata copies only from an FG piece.
        if (layer === 'fg') { s.fg = it.material; s.fgHue = it.hue; s.fgColorVariant = it.variant; if (piece.layer === 'fg') { s.collision = it.collision; s.liquid = it.liquid; s.dungeonId = it.dungeonId; } }
        else { s.bg = it.material; s.bgHue = it.hue; s.bgColorVariant = it.variant; }
        rememberShipCellOriginal(x, y); applyShipStateArrays(s); pendingEdits.set(k, s); mask[y * W + x] = 1; n++;
      }
    }
    const skipped = targets.filter((layer) => !pastedLayers.includes(layer));
    shipTileSelection = null; shipSetTileSelectionMask(mask, pastedLayers); refreshAfterShipEdits();
    setShipStatus(`已粘贴选区 ${cb.w}×${cb.h} → ${pastedLayers.join(' + ')} 层（${n} 个层格），左上角位于 ${base.x},${base.y}${cb.flipH ? ' · 水平翻转' : ''}${cb.flipV ? ' · 垂直翻转' : ''}${skipped.length ? `；剪贴板不含 ${skipped.join(' + ')}，对应层保持不变（复制时需同时选中该层）` : '；未选中的层保持不变'}。`);
    return true;
  }
  function shipSelectAllTiles() {
    const layers = shipSelectedTileLayerNames(); if (!layers.length) { setShipStatus('先在右侧图层面板选择 前景 和/或 背景 层。'); return; }
    const mask = new Uint8Array(ship.width * ship.height).fill(1); shipSetTileSelectionMask(mask, layers);
    setShipStatus(`已选择全部 ${ship.width}×${ship.height} 格（${layers.join(' + ')} 层）`); scheduleDraw();
  }
  function shipBrushValuesOrWarn() {
    if (!ship || !shipTileLayerName()) { setShipStatus('先在右侧图层面板选择 前景 或 背景 层；画笔只写当前 active 层。'); return null; }
    if (!selectedCell) { selectedCell = hover ? { x: hover.x, y: hover.y } : null; if (selectedCell) updateEditSelection(); }
    try { return readShipEditFormValues(); } catch (err) { setShipStatus(`画笔表单无效：${err.message || err}`); return null; }
  }
  function shipToolCursor() { return shipActiveTool === 'inspect' ? 'help' : (shipActiveTool === 'eyedropper' ? 'copy' : 'crosshair'); }
  function shipApplyStrokeTo(c) {
    const st = shipStroke; if (!st) return 0;
    const path = shipShapeCells(st.last, c, 'line'), seen = new Set(), cells = [];
    for (const p of path) for (const q of shipBrushCellsAt(p)) { const k = q.x + ',' + q.y; if (!seen.has(k)) { seen.add(k); cells.push(q); } }
    const n = shipApplyBrushCells(cells, st.values, st.erase); st.last = { x: c.x, y: c.y };
    shipLastPaintPoint = { x: c.x, y: c.y };
    if (n) { if (!st.affected) st.affected = new Set(); for (const q of cells) st.affected.add(q.x + ',' + q.y); updateShipUndoButtons(); scheduleDraw(); }
    return n;
  }
  function shipSnapLineTarget(from, to, snap) {
    if (!snap) return { x: to.x, y: to.y };
    const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy); if (!length) return { x: to.x, y: to.y };
    const at = (r) => Math.atan(r) * 180 / Math.PI;
    let base = [0, 45];
    if (length > 16) base = [0, at(1 / 6), at(1 / 3), at(1 / 2), 33.75, 45, 56.25, 63.4349488, 71.5650512, 80.5376778];
    else if (length > 10) base = [0, at(1 / 3), at(1 / 2), 45, 63.4349488, 71.5650512];
    else if (length > 4) base = [0, at(1 / 2), 45, 63.4349488];
    const vals = base.slice(), osv = base.slice(); for (const k of [1, -1, -2]) vals.push(...osv.map((v) => v + k * 90));
    const angle = Math.atan2(dy, dx) * 180 / Math.PI; let best = vals[0], bd = Infinity;
    for (const v of vals) { const d = Math.abs(((angle - v + 180) % 360 + 360) % 360 - 180); if (d < bd) { bd = d; best = v; } }
    const rad = best * Math.PI / 180; return { x: Math.round(from.x + Math.cos(rad) * length), y: Math.round(from.y + Math.sin(rad) * length) };
  }
  function shipPatchBitmapCells(keys) {
    if (!ship || !bitmap || shipBitmapDirty) return false;
    const W = ship.width, H = ship.height, bc = bitmap.getContext('2d'), uc = underlayBitmap ? underlayBitmap.getContext('2d') : null;
    const col = (i) => { let r = BASE[0], g = BASE[1], b = BASE[2]; if (view.showBg) { const c = colorForId(ship.bg[i]); if (c) { r = Math.round(c.r * 0.62); g = Math.round(c.g * 0.62); b = Math.round(c.b * 0.62); } } if (view.showFg) { const c = colorForId(ship.fg[i]); if (c) { const a = c.a / 255; r = Math.round(c.r * a + r * (1 - a)); g = Math.round(c.g * a + g * (1 - a)); b = Math.round(c.b * a + b * (1 - a)); } } return [r, g, b]; };
    for (const k of keys) { const [x, y] = k.split(',').map(Number); if (!(x >= 0 && y >= 0 && x < W && y < H)) continue; const i = y * W + x, sy = view.flipY ? H - 1 - y : y, c = col(i); bc.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; bc.fillRect(x, sy, 1, 1); if (uc) { if (ship.bg[i] === 65535) uc.fillStyle = `rgb(${BASE[0]},${BASE[1]},${BASE[2]})`; else uc.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; uc.fillRect(x, sy, 1, 1); } }
    return true;
  }
  let shipLastPatchResult = '';
  function shipPatchSceneCells(keys) {
    if (!ship || !templateLayers || !sceneCtx || !sceneFgCtx) return shipLastPatchResult = 'state';
    if (!(view.useTextures && view.scale >= TEXTURE_MIN_SCALE) || !sceneCanvas || sceneKey !== sceneCacheKey() || sceneJob) return shipLastPatchResult = 'cache-or-job:' + (sceneKey === sceneCacheKey()) + ':' + !!sceneJob;
    const bridge = window.ShipWorldTextures; if (!bridge?.drawTemplateLayer) return shipLastPatchResult = 'bridge';
    const W = ship.width, H = ship.height, tl = templateLayers, dirty = new Set();
    for (const k of keys) { const [x0, y0] = k.split(',').map(Number), cx = Math.floor(x0 / 16) * 16, cy = Math.floor(y0 / 16) * 16; for (let yy = cy; yy < cy + 16; yy++) for (let xx = cx; xx < cx + 16; xx++) if (xx >= 0 && yy >= 0 && xx < W && yy < H) dirty.add(yy * W + xx); }
    const dirtyArr = [...dirty].sort((a, b) => a - b);
    let sx0 = W, sx1 = -1, sy0 = H, sy1 = -1;
    for (const i of dirtyArr) { const x = i % W, y = Math.floor(i / W), sy = view.flipY ? H - 1 - y : y; if (x < sx0) sx0 = x; if (x > sx1) sx1 = x; if (sy < sy0) sy0 = sy; if (sy > sy1) sy1 = sy; }
    if (sx1 < sx0 || sy1 < sy0) return shipLastPatchResult = 'ok-empty' && true;
    sx0 = Math.max(0, sx0 - 16); sy0 = Math.max(0, sy0 - 16); sx1 = Math.min(W, sx1 + 17); sy1 = Math.min(H, sy1 + 17);
    const ensureMapped = (id) => {
      if (tl.zByMat.has(id)) return true;
      const nm = shipMaterialName(id); const nmL = nm.toLowerCase(); const gid = bridge.materialGid(nm); if (!gid) return false;
      const C = window.ShipMaterialCatalog, def = C ? C.definition(nmL) : (window.STARBOUND_MATERIAL_DEFS || {})[nmL];
      tl.zByMat.set(id, C ? C.z(nmL) : (Number((window.SHIP_MATERIAL_Z || {})[nmL]) || 0)); tl.colorableByMat.set(id, !!(def && def.c)); textureWantedNames.add(nmL); return true;
    };
    for (let sy = sy0; sy < sy1; sy++) for (let x = sx0; x < sx1; x++) { const y = view.flipY ? H - 1 - sy : sy, i = y * W + x, f = ship.fg[i], b = ship.bg[i]; if (f < 65000 && !tl.zByMat.has(f) && !ensureMapped(f)) return shipLastPatchResult = 'unmapped-fg:' + f; if (b < 65000 && !tl.zByMat.has(b) && !ensureMapped(b)) return shipLastPatchResult = 'unmapped-bg:' + b; if (ship.fgHue[i] && !tl.front.hueShifts) return shipLastPatchResult = 'fgHue'; if (ship.bgHue[i] && !tl.back.hueShifts) return shipLastPatchResult = 'bgHue'; }
    for (let sy = sy0; sy < sy1; sy++) for (let x = sx0; x < sx1; x++) {
      const y = view.flipY ? H - 1 - sy : sy, i = y * W + x, si = sy * W + x;
      tl.front.data[si] = ship.fg[i] < 65000 ? (bridge.materialGid(shipMaterialName(ship.fg[i])) || 0) : 0;
      tl.back.data[si] = ship.bg[i] < 65000 ? (bridge.materialGid(shipMaterialName(ship.bg[i])) || 0) : 0;
      tl.front.colorVariants[si] = ship.fgColorVariant[i]; tl.back.colorVariants[si] = ship.bgColorVariant[i];
      if (tl.front.hueShifts) tl.front.hueShifts[si] = ship.fgHue[i]; if (tl.back.hueShifts) tl.back.hueShifts[si] = ship.bgHue[i];
    }
    const s = view.scale, px0 = view.ox + sx0 * s, py0 = view.oy + sy0 * s, pw = (sx1 - sx0) * s, ph = (sy1 - sy0) * s;
    const tuc = (templateUnderlayBmp && templateUnderlayTl === tl) ? templateUnderlayBmp.getContext('2d') : null;
    sceneCtx.clearRect(px0, py0, Math.ceil(pw), Math.ceil(ph)); sceneFgCtx.clearRect(px0, py0, Math.ceil(pw), Math.ceil(ph));
    for (let sy = sy0; sy < sy1; sy++) for (let x = sx0; x < sx1; x++) {
      const y = view.flipY ? H - 1 - sy : sy, i = y * W + x, si = sy * W + x, px = view.ox + x * s, py = view.oy + sy * s;
      let r = BASE[0], g = BASE[1], b = BASE[2];
      if (view.showBg && !tl.back.data[si]) { const bc = colorForId(ship.bg[i]); if (bc) { r = Math.round(bc.r * 0.62); g = Math.round(bc.g * 0.62); b = Math.round(bc.b * 0.62); } }
      if (view.showFg && !tl.front.data[si]) { const fc = colorForId(ship.fg[i]); if (fc) { const a = fc.a / 255; r = Math.round(fc.r * a + r * (1 - a)); g = Math.round(fc.g * a + g * (1 - a)); b = Math.round(fc.b * a + b * (1 - a)); } }
      sceneCtx.fillStyle = `rgb(${r},${g},${b})`; sceneCtx.fillRect(px, py, Math.ceil(s), Math.ceil(s)); if (tuc) { tuc.fillStyle = `rgb(${r},${g},${b})`; tuc.fillRect(x, sy, 1, 1); }
    }
    drawStructureBackground(sceneCtx, canvas.width, canvas.height);
    sceneCtx.save(); sceneFgCtx.save(); sceneCtx.translate(view.ox, view.oy); sceneFgCtx.translate(view.ox, view.oy);
    try {
      const bounds = { x0: sx0, y0: sy0, x1: sx1, y1: sy1 };
      if (view.showBg) bridge.drawTemplateLayer(tl.back, view.scale / 8, bounds, sceneCtx, tl.front);
      if (view.showFg) bridge.drawTemplateLayer(tl.front, view.scale / 8, bounds, sceneFgCtx, tl.front);
    } finally { sceneCtx.restore(); sceneFgCtx.restore(); }
    if (!shipPatchBitmapCells(keys)) shipBitmapDirty = true; shipLastPatchResult = 'OK'; return true;
  }

  function shipPointerDown(c, evt, p) {
    if (!ship || !c) return;
    if (shipPalettePlacement && shipActiveTool === 'paint' && view.activeLayer === 'objects') { shipPasteObjectEntityAt({ x: c.x, y: c.y }); return; }
    if (shipActiveTool === 'select' && (view.activeLayer === 'objects' || view.activeLayer === 'entities')) {
      shipObjectPending = { x: c.x, y: c.y, px: p.x, py: p.y, shiftKey: !!evt.shiftKey, ctrlKey: !!evt.ctrlKey, metaKey: !!evt.metaKey };
      return;
    }
    if (shipActiveTool === 'inspect' || shipActiveTool === 'eyedropper') {
      selectedCell = { x: c.x, y: c.y }; updateEditSelection(); scheduleDraw();
      if (shipActiveTool === 'inspect') { const s = editableCellState(c.x, c.y); setShipStatus(`检查 x${c.x},y${c.y}: fg #${s.fg} ${shipMaterialName(s.fg)} / bg #${s.bg} ${shipMaterialName(s.bg)} · collision ${s.collision} · liquid ${s.liquid} · dungeon ${s.dungeonId}`); }
      else setShipStatus(`取色：x${c.x},y${c.y} 的现场材质已填入编辑表单；切到画笔 (B) 可刷。`);
      return;
    }
    if (shipActiveTool === 'select') {
      if (!shipTileLayerName()) return;
      selectedCell = { x: c.x, y: c.y }; updateEditSelection();
      if (shipTileSelection && shipTileSelection.layers.includes(view.activeLayer) && shipSelectedTileLayerNames().some((l) => shipTileSelection.layers.includes(l)) && shipTileSelection.mask[c.y * ship.width + c.x] && shipSelectionModeForEvent(evt) === 'create') {
        shipSelectionMove = { start: { x: c.x, y: c.y }, dx: 0, dy: 0 }; return;
      }
      shipSelectPending = { x: c.x, y: c.y, layer: shipTileLayerName(), shiftKey: !!evt.shiftKey, ctrlKey: !!evt.ctrlKey, metaKey: !!evt.metaKey };
      return;
    }
    if (shipActiveTool === 'paint' || shipActiveTool === 'erase') {
      const values = shipBrushValuesOrWarn(); if (!values && shipActiveTool === 'paint') return; if (!shipTileLayerName()) return;
      const start = hover || c;
      if (evt.shiftKey && shipLastPaintPoint) {
        const target = shipSnapLineTarget(shipLastPaintPoint, start, !!(evt.ctrlKey || evt.metaKey));
        selectedCell = { x: target.x, y: target.y };
        pushShipEditHistory(); shipStroke = { last: { x: shipLastPaintPoint.x, y: shipLastPaintPoint.y }, values, erase: shipActiveTool === 'erase', affected: new Set(), shiftLine: true };
        shipApplyStrokeTo(target); return;
      }
      selectedCell = { x: start.x, y: start.y };
      pushShipEditHistory(); shipStroke = { last: { x: start.x, y: start.y }, values, erase: shipActiveTool === 'erase', affected: new Set(), shiftLine: false };
      shipApplyStrokeTo(start);
      return;
    }
    if (shipActiveTool === 'line' || shipActiveTool === 'rect') {
      const values = shipBrushValuesOrWarn(); if (!values) return;
      shipShape = { kind: shipActiveTool, x1: c.x, y1: c.y, x2: c.x, y2: c.y, values }; scheduleDraw(); return;
    }
    if (shipActiveTool === 'fill') {
      const values = shipBrushValuesOrWarn(); if (!values) return;
      const start = hover || c; selectedCell = { x: start.x, y: start.y };
      const n = shipFillWithBrush(start, values, shipFillErase);
      if (n) { shipLastPaintPoint = { x: start.x, y: start.y }; refreshAfterShipEdits(); setShipStatus(`已填充 ${n} 格（${shipTileLayerName()}，模式 ${shipFillMode}）`); }
      return;
    }
  }
  function shipPointerMoveEdit(c) {
    if (shipObjectPending) { if (c.x !== shipObjectPending.x || c.y !== shipObjectPending.y) { const p = shipObjectPending; shipObjectPending = null; shipObjectMarquee = { x1: p.x, y1: p.y, x2: c.x, y2: c.y, shiftKey: p.shiftKey, ctrlKey: p.ctrlKey, metaKey: p.metaKey }; scheduleDraw(); } return 0; }
    if (shipObjectMarquee) { shipObjectMarquee.x2 = c.x; shipObjectMarquee.y2 = c.y; scheduleDraw(); return 0; }
    if (shipStroke) { let tc = c; if (shipStroke.shiftLine && shipShiftHeld && shipShiftSnap && shipStroke.last) tc = shipSnapLineTarget(shipStroke.last, c, true); return shipApplyStrokeTo(tc); }
    if (shipMarquee) { shipUpdateMarquee(c); return 0; }
    if (shipSelectPending) { if (c.x !== shipSelectPending.x || c.y !== shipSelectPending.y) { const p = shipSelectPending; shipSelectPending = null; shipBeginMarquee({ x: p.x, y: p.y }, p); shipUpdateMarquee(c); } return 0; }
    if (shipSelectionMove) { shipSelectionMove.dx = c.x - shipSelectionMove.start.x; shipSelectionMove.dy = c.y - shipSelectionMove.start.y; return 0; }
    if (shipShape) { shipShape.x2 = c.x; shipShape.y2 = c.y; scheduleDraw(); return 0; }
    return 0;
  }
  function shipPointerUpEdit(evt) {
    if (shipObjectPending) { const p = shipObjectPending; shipObjectPending = null; pickShipEntityAtPoint(p.px, p.py, { cycle: !!evt.shiftKey, toggle: !!(evt.ctrlKey || evt.metaKey) }); return true; }
    if (shipObjectMarquee) { const m = shipObjectMarquee; shipObjectMarquee = null; shipCommitShipObjectMarquee(m); return true; }
    if (shipStroke) {
      const n = pendingEdits.size, affected = shipStroke.affected ? [...shipStroke.affected] : []; shipStroke = null;
      if (view.scale >= 8 && shipPatchSceneCells(affected)) { updateEditSelection(); updateShipUndoButtons(); scheduleDraw(); } else refreshAfterShipEdits();
      setShipStatus(`当前层笔触完成 · 内存改动 ${n} 格 · Ctrl+Z 可撤销。`); return true;
    }
    if (shipSelectPending) {
      const p = shipSelectPending; shipSelectPending = null; const point = pointInCanvas(evt); const hits = shipEntityHitCandidatesAt(point.x, point.y);
      if (hits.length) { shipTileSelection = null; pickShipEntityAtPoint(point.x, point.y, { cycle: !!evt.shiftKey, toggle: !!(evt.ctrlKey || evt.metaKey) }); scheduleDraw(); return true; }
      shipBeginMarquee({ x: p.x, y: p.y }, p); shipFinishMarquee(); return true;
    }
    if (shipMarquee) { shipFinishMarquee(); return true; }
    if (shipSelectionMove) { const m = shipSelectionMove; shipSelectionMove = null; shipMoveTileSelection(m.dx, m.dy); return true; }
    if (shipShape) {
      const s = shipShape; shipShape = null; const cells = shipShapeCells({ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }, s.kind), seen = new Set(), out = [];
      for (const p of cells) for (const q of shipBrushCellsAt(p)) { const k = q.x + ',' + q.y; if (!seen.has(k)) { seen.add(k); out.push(q); } }
      selectedCell = { x: s.x1, y: s.y1 }; pushShipEditHistory(); shipApplyBrushCells(out, s.values, !!s.erase); refreshAfterShipEdits();
      shipLastPaintPoint = { x: s.x2, y: s.y2 };
      setShipStatus(`已应用${s.kind === 'line' ? '直线' : '矩形'} · ${out.length} 格 · Ctrl+Z 可撤销。`); return true;
    }
    return false;
  }
  function shipCommitShipObjectMarquee(m) {
    const xa = Math.min(m.x1, m.x2), xb = Math.max(m.x1, m.x2), ya = Math.min(m.y1, m.y2), yb = Math.max(m.y1, m.y2);
    const s = view.scale, H = ship.height, mr = { x: view.ox + xa * s, y: view.oy + (view.flipY ? H - (yb + 1) : ya) * s, w: (xb - xa + 1) * s, h: (yb - ya + 1) * s };
    const hits = ship.entities.filter((e) => {
      if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) return false;
      // Match dungeon object marquee: full visual AABB intersection, not only the entity origin.
      const r = shipEntityScreenRect(e);
      if (r) return r.x < mr.x + mr.w && r.x + r.w > mr.x && r.y < mr.y + mr.h && r.y + r.h > mr.y;
      return e.x >= xa && e.x < xb + 1 && e.y >= ya && e.y < yb + 1;
    });
    let merged;
    if (m.shiftKey) merged = [...new Set([...shipSelectedEntities, ...hits])];
    else if (m.ctrlKey || m.metaKey) merged = shipSelectedEntities.filter((e) => !hits.includes(e));
    else merged = hits.slice();
    shipSelectedEntities = merged; pickedEntity = merged.includes(pickedEntity) ? pickedEntity : (merged[merged.length - 1] || null); pickCandidates = pickedEntity ? [pickedEntity] : [];
    shipTileSelection = null; updateShipPickInfo(); refreshShipOrderPicker(); scheduleDraw();
    setShipStatus(merged.length ? `对象框选：已选 ${merged.length} 个实体（Shift+拖框加选 / Ctrl+拖框减选；Ctrl+单击增减）` : '对象框选：选区为空。');
  }
  function shipMoveTileSelection(dx, dy) {
    const sel = shipTileSelection; if (!sel || (!dx && !dy)) return;
    const layers = sel.layers.filter((l) => shipSelectedTileLayerNames().includes(l));
    if (!layers.length) { setShipStatus('选区属于未选中的图层；请先在图层面板选中对应层。'); return; }
    pushShipEditHistory();
    const W = ship.width, H = ship.height, pieces = layers.map((layer) => ({ layer, entries: [] }));
    // Snapshot all selected layers before clearing, so overlapping moves and FG/BG copies stay consistent.
    for (let y = sel.y; y < sel.y + sel.h; y++) for (let x = sel.x; x < sel.x + sel.w; x++) if (sel.mask[y * W + x]) {
      const i = y * W + x;
      for (const p of pieces) {
        if (p.layer === 'fg') p.entries.push({ x, y, material: ship.fg[i], hue: ship.fgHue[i], variant: ship.fgColorVariant[i], collision: ship.collision[i], liquid: ship.liquid[i], dungeonId: ship.dungeonId[i] });
        else p.entries.push({ x, y, material: ship.bg[i], hue: ship.bgHue[i], variant: ship.bgColorVariant[i] });
      }
    }
    for (const p of pieces) for (const en of p.entries) {
      const s = editableCellState(en.x, en.y);
      if (p.layer === 'fg') { s.fg = 65535; s.fgHue = 0; s.fgColorVariant = 0; s.collision = SHIP_COLLISION_NONE; s.liquid = 0; s.dungeonId = 0; }
      else { s.bg = 65535; s.bgHue = 0; s.bgColorVariant = 0; }
      rememberShipCellOriginal(en.x, en.y); applyShipStateArrays(s); pendingEdits.set(shipCellKey(en.x, en.y), s);
    }
    const mask = new Uint8Array(W * H); let n = 0;
    for (const p of pieces) for (const en of p.entries) {
      const x = en.x + dx, y = en.y + dy; if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const s = editableCellState(x, y);
      if (p.layer === 'fg') { s.fg = en.material; s.fgHue = en.hue; s.fgColorVariant = en.variant; s.collision = en.collision; s.liquid = en.liquid; s.dungeonId = en.dungeonId; }
      else { s.bg = en.material; s.bgHue = en.hue; s.bgColorVariant = en.variant; }
      rememberShipCellOriginal(x, y); applyShipStateArrays(s); pendingEdits.set(shipCellKey(x, y), s); mask[y * W + x] = 1; n++;
    }
    if (!shipSetTileSelectionMask(mask, layers)) setShipStatus(`已把选区移出画幅：图幅内剩余部分已写入，${layers.join(' + ')} 层 · 偏移 ${dx},${dy} · Ctrl+Z 可撤销。`);
    else setShipStatus(`已移动选区 ${sel.w}×${sel.h} → 偏移 ${dx},${dy}（${layers.join(' + ')} 层，${n} 个层格）· Ctrl+Z 可撤销。`);
    refreshAfterShipEdits();
  }
  function shipPaletteColor(id) {
    const c = window.ShipMaterialCatalog?.color(id) || (window.SHIP_MATERIAL_COLORS || {})[id]; if (c) return c;
    const f = fallbackColor(id); return `rgb(${f.r}, ${f.g}, ${f.b})`;
  }
  const SHIP_PALETTE_TRANSPARENT = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
  function shipMaterialColorable(id) { const nm = shipMaterialName(id).toLowerCase(); const C = window.ShipMaterialCatalog; const def = C ? C.definition(nm) : (window.STARBOUND_MATERIAL_DEFS || {})[nm]; return !!(def && def.c); }
  function renderShipPalettePager(total, shown) { const p = byId('shipPalettePager'), c = byId('shipPalettePagerCount'); if (!p) return; p.hidden = total <= shown; if (!p.hidden && c) c.textContent = `已显示 ${shown} / ${total}`; }
  const shipColorGroupOrder = ['红色', '橙色', '黄色', '绿色', '青色', '蓝色', '紫色', '棕色', '黑色', '白色', '深灰', '浅灰', '灰色', '透明', '未分析'];
  const shipColorGroupColors = { '红色': '#cf4e55', '橙色': '#dd8245', '黄色': '#d6bd45', '绿色': '#5ba967', '青色': '#45b8ad', '蓝色': '#4b93df', '紫色': '#9c6fca', '棕色': '#996847', '黑色': '#181a1d', '白色': '#f0f2f4', '深灰': '#454c56', '浅灰': '#aeb6c1', '灰色': '#747d89', '透明': '#66717d', '未分析': '#8c7aa5' };
  function shipMaterialColorGroup(id) {
    const hex = shipPaletteColor(id); if (!hex) return '未分析'; let r, g, b; try { [r, g, b] = hexToRgb(hex); } catch (_) { return '未分析'; }
    const max = Math.max(r, g, b), min = Math.min(r, g, b), light = max / 255, spread = max - min;
    if (max < 45) return '黑色'; if (min > 215) return '白色'; if (spread < 22) return light < .35 ? '深灰' : light > .75 ? '浅灰' : '灰色';
    let hue; if (max === r) hue = ((g - b) / spread) % 6; else if (max === g) hue = (b - r) / spread + 2; else hue = (r - g) / spread + 4; hue = Math.round(hue * 60); if (hue < 0) hue += 360;
    if (hue < 15 || hue >= 345) return '红色'; if (hue < 40) return light < .55 ? '棕色' : '橙色'; if (hue < 70) return '黄色'; if (hue < 165) return '绿色'; if (hue < 205) return '青色'; if (hue < 260) return '蓝色'; if (hue < 315) return '紫色'; return '红色';
  }
  const shipObjectGroupOrder = ['大型对象', '家具 / 容器', '制作 / 功能', '光源', '其他对象'];
  function shipObjectCategory(name) {
    const T = window.STARBOUND_SHIP_OBJECT_TEMPLATES?.[name]; const cat = String(T?.category || '').toLowerCase();
    const rec = window.STARBOUND_SHIP_OBJECT_ART?.objects?.[String(name).toLowerCase()]; let big = false; for (const o of (rec?.o || [])) { const L = (o?.layers || [])[0]; if (L && ((L.fw || 0) >= 80 || (L.fh || 0) >= 80)) { big = true; break; } }
    if (big) return '大型对象';
    if (cat === 'light') return '光源';
    if (['crafting', 'trap', 'wire', 'railpoint', 'seed', 'teleportmarker', 'teleporter', 'playerstation', 'terraformer'].includes(cat)) return '制作 / 功能';
    if (['decorative', 'furniture', 'pretty', 'light', 'pot', 'breakable', 'door', 'storage', 'fridgeStorage'].includes(cat)) return '家具 / 容器';
    return '其他对象';
  }
  function renderShipObjectGroups(list) {
    const host = byId('shipPaletteColorGroups'); if (!host) return; host.hidden = false;
    const counts = new Map(); for (const n of list) { const g = shipObjectCategory(n); counts.set(g, (counts.get(g) || 0) + 1); }
    const frag = document.createDocumentFragment(), colors = ['#4b93df', '#5ba967', '#d6bd45', '#dd8245', '#dd8245', '#9c6fca']; let ci = 0;
    const add = (value, label, n, color) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'color-chip' + (shipPaletteObjectGroup === value ? ' active' : ''); b.dataset.shipObjectGroup = value; b.title = label + (n != null ? ' · ' + n + ' 项' : ''); const dot = document.createElement('span'); dot.className = 'color-chip-dot'; dot.style.background = color; const tx = document.createElement('span'); tx.className = 'color-chip-label'; tx.textContent = label + (n != null ? ' ' + n : ''); b.append(dot, tx); frag.appendChild(b); };
    add('all', '全部分类', list.length, 'conic-gradient(#d66 0 14%, #db3 14% 28%, #8c6 28% 42%, #4bc 42% 56%, #58f 56% 70%, #b6c 70% 86%, #d66 86%)');
    for (const g of shipObjectGroupOrder) if (counts.has(g)) add(g, g, counts.get(g), colors[ci++ % colors.length]);
    host.replaceChildren(frag);
  }
  function renderShipColorGroups(list) {
    const host = byId('shipPaletteColorGroups'); if (!host) return; host.hidden = shipPaletteKind !== 'materials';
    if (shipPaletteKind !== 'materials') { host.replaceChildren(); return; }
    const counts = new Map(), colorable = []; for (const id of list) { const g = shipMaterialColorGroup(id); counts.set(g, (counts.get(g) || 0) + 1); if (shipMaterialColorable(id)) colorable.push(id); }
    const frag = document.createDocumentFragment(), add = (value, label, n, color) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'color-chip' + (shipPaletteColorGroup === value ? ' active' : ''); b.dataset.shipColorGroup = value; b.title = label + (n != null ? ' · ' + n + ' 项' : ''); const dot = document.createElement('span'); dot.className = 'color-chip-dot'; dot.style.background = color; const tx = document.createElement('span'); tx.className = 'color-chip-label'; tx.textContent = label + (n != null ? ' ' + n : ''); b.append(dot, tx); frag.appendChild(b); };
    add('all', '全部颜色', list.length, 'conic-gradient(#d66 0 14%, #db3 14% 28%, #8c6 28% 42%, #4bc 42% 56%, #58f 56% 70%, #b6c 70% 86%, #d66 86%)');
    for (const g of shipColorGroupOrder) if (counts.has(g)) add(g, g, counts.get(g), shipColorGroupColors[g]);
    if (colorable.length) add('colorable', '可染色', colorable.length, '#c58cff');
    host.replaceChildren(frag);
  }
  function saveShipRecent() { try { localStorage.setItem('shipRecentMaterials.v1', JSON.stringify(shipRecentMaterials)); } catch (_) {} }
  function renderShipRecentBlocks() {
    const box = byId('shipRecentBlocks'), list = byId('shipRecentBlockList'); if (!box || !list) return;
    if (shipPaletteKind !== 'materials' || !shipRecentMaterials.length) { box.hidden = true; list.replaceChildren(); return; }
    box.hidden = false; const frag = document.createDocumentFragment();
    for (const id of shipRecentMaterials) { if (!shipMaterialName(id)) continue; const b = document.createElement('button'); b.type = 'button'; b.className = 'recent-block-item' + (shipPaletteSelectedId === id ? ' selected' : ''); b.title = `最近使用：${shipMaterialName(id)} / #${id}`; const sw = document.createElement('img'); sw.className = 'palette-swatch'; sw.alt = ''; sw.style.background = shipPaletteColor(id); sw.src = SHIP_PALETTE_TRANSPARENT; const lab = document.createElement('span'); lab.className = 'recent-block-label'; lab.textContent = shipMaterialName(id) || ('# ' + id); b.append(sw, lab); b.onclick = () => shipChoosePaletteMaterial(id); frag.appendChild(b); }
    list.replaceChildren(frag);
  }
  function shipPalettePreviewUrl(id) {
    const name = shipMaterialName(id); if (!name) return Promise.resolve(''); const row = shipPaintColorVariant;
    const key = name.toLowerCase() + '#' + row; if (shipPalettePreviewCache.has(key)) return shipPalettePreviewCache.get(key);
    const p = (async () => { const bridge = window.ShipWorldTextures; if (!bridge?.materialCanvas) return ''; try { const c = await bridge.materialCanvas(name, row); return c ? c.toDataURL('image/png') : ''; } catch (_) { return ''; } })();
    p.then((url) => { if (!url) shipPalettePreviewCache.delete(key); }); shipPalettePreviewCache.set(key, p); return p;
  }
  async function loadShipPalettePreviews(host, token) {
    const els = [...host.querySelectorAll('.palette-item')];
    for (let i = 0; i < els.length; i += 16) {
      if (token !== shipPalettePreviewGeneration) return;
      await Promise.all(els.slice(i, i + 16).map(async (el) => {
        const url = await shipPalettePreviewUrl(Number(el.dataset.shipMaterial)); if (token !== shipPalettePreviewGeneration || !url) return;
        const im = el.querySelector('img.palette-swatch'); if (im) { im.src = url; im.style.background = ''; }
      }));
    }
    if (token === shipPalettePreviewGeneration && isOpen() && ship && shipPaletteKind === 'materials' && !shipPalettePreviewRetryTimer) {
      const missing = els.some((el) => { const im = el.querySelector('img.palette-swatch'); return im && im.src === SHIP_PALETTE_TRANSPARENT; });
      if (missing) shipPalettePreviewRetryTimer = setTimeout(() => { shipPalettePreviewRetryTimer = 0; if (isOpen() && ship && shipPaletteKind === 'materials') renderShipPalette(); }, 2000);
    }
  }
  function updateShipPalettePreview() {
    const im = byId('shipPalettePreview'), lab = byId('shipPalettePreviewLabel'), meta = byId('shipPalettePreviewMeta'); if (!im || !lab) return;
    const id = shipPaletteSelectedId;
    if (!id) { im.src = SHIP_PALETTE_TRANSPARENT; im.style.background = ''; lab.textContent = '未选择材质'; if (meta) meta.textContent = '选择材质查看预览'; return; }
    const name = shipMaterialName(id) || (`? #${id}`);
    im.src = SHIP_PALETTE_TRANSPARENT; im.style.background = shipPaletteColor(id); lab.textContent = `#${id} ${name}`; if (meta) meta.textContent = `${view.activeLayer === 'bg' ? '背景 bg' : '前景 fg'} · 点击画布绘制`;
    shipPalettePreviewUrl(id).then((url) => { if (shipPaletteSelectedId === id && url) { im.src = url; im.style.background = ''; } });
  }
  function shipObjectPaletteNames() { const T = window.STARBOUND_SHIP_OBJECT_TEMPLATES; if (T) { const ks = Object.keys(T); if (ks.length) return ks.sort((a, b) => a.localeCompare(b)); } const seen = new Set(); for (const e of (ship?.entities || [])) if (e.type === 'ObjectEntity' && e.name) seen.add(e.name); return [...seen].sort((a, b) => a.localeCompare(b)); }
  function shipObjectPaletteThumb(name) { const rec = window.STARBOUND_SHIP_OBJECT_ART?.objects?.[String(name).toLowerCase()]; if (!rec) return ''; const o = (rec.o || []).find(Boolean) || null; if (!o) return ''; const layer = (o.layers && o.layers[0]) || (o.layersL || [])[0] || (o.layersR || [])[0]; return layer?.img || ''; }
  function renderShipPalette() {
    const host = byId('shipPalette'), st = byId('shipPaletteStatus'), srch = byId('shipPaletteSearch'); if (!host) return;
    const token = ++shipPalettePreviewGeneration;
    renderShipRecentBlocks();
    const km = byId('shipPaletteKindMaterials'), ko = byId('shipPaletteKindObjects'), ft = byId('shipPaletteFilterTabs');
    if (km) km.classList.toggle('active', shipPaletteKind === 'materials'); if (ko) ko.classList.toggle('active', shipPaletteKind === 'objects'); if (ft) ft.hidden = shipPaletteKind === 'objects';
    if (srch) srch.placeholder = shipPaletteKind === 'objects' ? '搜索对象名' : '搜索材质名 / #ID';
    const q = shipPaletteQuery.trim().toLowerCase();
    if (shipPaletteKind === 'objects') {
      let list = shipObjectPaletteNames(); if (q) list = list.filter((name) => name.toLowerCase().includes(q));
      const objectBase = list; if (shipPaletteObjectGroup !== 'all') list = list.filter((name) => shipObjectCategory(name) === shipPaletteObjectGroup);
      renderShipObjectGroups(objectBase);
      const shown = list.slice(0, shipPaletteLimit);
      host.replaceChildren(...shown.map((name) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'palette-item' + (shipPaletteSelectedObject === name ? ' selected' : ''); b.dataset.shipObject = name; b.title = name;
        const sw = document.createElement('img'); sw.className = 'palette-swatch'; sw.alt = ''; sw.src = shipObjectPaletteThumb(name) || SHIP_PALETTE_TRANSPARENT;
        const nm = document.createElement('span'); nm.className = 'palette-label'; nm.textContent = name;
        b.append(sw, nm); return b;
      }));
      if (st) st.textContent = ship ? `对象模板 ${list.length} 种${list.length > shipPaletteLimit ? ' · 已显示前 ${shipPaletteLimit}，可点显示更多' : ''} · 点击后在画布落点放置新副本` : '载入飞船并等待实体解析后可选择对象。';
      renderShipPalettePager(list.length, shown.length);
      return;
    }
    const all = Object.keys(window.SHIP_MATERIAL_IDS || {}).map(Number).filter(Number.isFinite);
    let list = all;
    if (shipPaletteFilter === 'used') { const used = new Set(Array.isArray(ship?.usedRealMaterialIds) ? ship.usedRealMaterialIds : []); list = list.filter((id) => used.has(id)); }
    if (q) list = list.filter((id) => { const nm = shipMaterialName(id).toLowerCase(); return nm.includes(q) || String(id) === q || String(id).includes(q); });
    const colorBase = list;
    if (shipPaletteColorGroup === 'colorable') list = list.filter((id) => shipMaterialColorable(id)); else if (shipPaletteColorGroup !== 'all') list = list.filter((id) => shipMaterialColorGroup(id) === shipPaletteColorGroup);
    renderShipColorGroups(colorBase);
    const shown = list.slice(0, shipPaletteLimit);
    host.replaceChildren(...shown.map((id) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'palette-item' + (shipPaletteSelectedId === id ? ' selected' : ''); b.dataset.shipMaterial = String(id); b.title = `#${id} ${shipMaterialName(id) || ''}`;
      const sw = document.createElement('img'); sw.className = 'palette-swatch'; sw.alt = ''; sw.style.background = shipPaletteColor(id); sw.src = SHIP_PALETTE_TRANSPARENT;
      const nm = document.createElement('span'); nm.className = 'palette-label'; nm.textContent = shipMaterialName(id) || `? #${id}`;
      b.append(sw, nm); return b;
    }));
    renderShipPalettePager(list.length, shown.length);
    void loadShipPalettePreviews(host, token); updateShipPalettePreview();
    const ba = byId('shipPaletteAll'), bu = byId('shipPaletteUsed'); if (ba) ba.classList.toggle('active', shipPaletteFilter === 'all'); if (bu) bu.classList.toggle('active', shipPaletteFilter === 'used');
    if (srch && document.activeElement !== srch) srch.value = shipPaletteQuery;
    if (st) st.textContent = ship ? `共 ${list.length} 种${list.length > shipPaletteLimit ? ' · 已显示前 ${shipPaletteLimit}，可点显示更多' : ''} · 点击写入当前 active 层 (${view.activeLayer === 'bg' ? 'bg' : 'fg'})` : '载入飞船后可选择材质。';
  }
  async function shipChoosePaletteObject(name) {
    if (!ship) return; const sample = (ship.entities || []).find((e) => e.type === 'ObjectEntity' && e.name === name);
    try {
      let vj;
      if (sample) vj = await window.ShipWorldEdit.readEntitySlot(shipSourceBytes, sample.sectorKey, sample.slot);
      else {
        const tpl = window.STARBOUND_SHIP_OBJECT_TEMPLATES?.[name]; if (!tpl) { setShipStatus(`对象调色板里 ${name} 没有可用的 .object 定义模板。`); return; }
        const params = JSON.parse(JSON.stringify(tpl)), ori = (Array.isArray(params.orientations) && params.orientations[0]) || {};
        const wd = shipWireDefFor(params.objectName || name, params);
        vj = { name: 'ObjectEntity', version: 9, data: { orientationIndex: 0, tilePosition: [0, 0], inputWireNodes: shipEmptyWireNodes(wd.in.length), direction: ori.direction === 'right' ? 'right' : 'left', name: params.objectName || name, scriptStorage: {}, parameters: params, uniqueId: null, outputWireNodes: shipEmptyWireNodes(wd.out.length), interactive: false } };
      }
      shipObjectClipboard = { name: vj.name, version: vj.version, preserveOrientation: false, data: JSON.parse(JSON.stringify(vj.data)) }; shipClipboardKind = 'object';
      shipPalettePlacement = true; shipPaletteSelectedObject = name; if (view.activeLayer !== 'objects') setShipActiveLayer('objects'); setShipTool('paint'); const palHost = byId('shipPalette'), palTop = palHost ? palHost.scrollTop : 0; renderShipPalette(); if (palHost) palHost.scrollTop = palTop; updateShipEntityClipboardStatus();
      setShipStatus(`对象调色板：${name} 模板 → 点击画布格子放置新副本（Esc 取消）`);
    } catch (err) { setShipStatus(`准备对象模板失败：${err.message || err}`); }
  }
  function setShipPaletteKind(kind) { shipPaletteKind = kind === 'objects' ? 'objects' : 'materials'; shipPaletteLimit = 200; shipPalettePlacement = false; shipPaletteSelectedObject = ''; if (shipPaletteKind === 'materials') shipPaletteSelectedId = shipPaletteSelectedId || 0; renderShipPalette(); }

  function shipChoosePaletteMaterial(id) {
    if (!ship) return;
    shipPalettePlacement = false; shipPaletteSelectedObject = '';
    if (view.activeLayer !== 'bg' && view.activeLayer !== 'fg') setShipActiveLayer('fg');
    if (!selectedCell) { selectedCell = hover ? { x: hover.x, y: hover.y } : { x: Math.floor(ship.width / 2), y: Math.floor(ship.height / 2) }; updateEditSelection(); }
    setMaterialField(byId(view.activeLayer === 'bg' ? 'shipEditBg' : 'shipEditFg'), id);
    byId(view.activeLayer === 'bg' ? 'shipEditBgHue' : 'shipEditFgHue').value = '0';
    const defaultCollision = materialDefaultCollision(id);
    if (view.activeLayer === 'fg' && defaultCollision !== null) byId('shipEditCollision').value = defaultCollision;
    shipPaletteSelectedId = id;
    shipRecentMaterials = [id, ...shipRecentMaterials.filter((x) => x !== id)].slice(0, 10); saveShipRecent();
    if (shipActiveTool !== 'paint' && shipActiveTool !== 'fill') setShipTool('paint'); else { syncShipToolButtons(); scheduleDraw(); }
    renderShipPalette();
    setShipStatus(`调色板材质 #${id} ${shipMaterialName(id)} → ${view.activeLayer}；当前画笔将使用它，点击画布绘制。`);
  }
  async function exportEditedCopy() {
    if (editBusy) return;
    const clearBg = structureBgBlank;
    const clearStructure = !!(byId('shipEditClearStructure') && byId('shipEditClearStructure').checked);
    const orderPlan = ship ? buildShipEntityOrderExportPlan() : null;
    const hasOrderEdits = !!(orderPlan && orderPlan.sectors > 0);
    let requestedLevel = null;
    const levelInput = byId('shipEditLevel');
    if (ship && levelInput && ship.metadata && ship.metadata.shipProps && ship.metadata.shipProps.level != null) {
      const lvt = String(levelInput.value ?? '').trim();
      if (lvt !== '') {
        const nv = Number(lvt);
        if (!Number.isInteger(nv) || nv < 0 || nv > 255) { byId('shipEditStatus').textContent = 'ship.level 必须是 0–255 的整数。'; return; }
        if (nv !== ship.metadata.shipProps.level) requestedLevel = nv;
      }
    }
    if (!ship || !shipSourceBytes || (!pendingEdits.size && !clearBg && !clearStructure && requestedLevel === null && !hasOrderEdits)) { byId('shipEditStatus').textContent = '没有待导出的改动（或空置原版背景 / 勾选「清空 Structure」/ 填了不同的 ship.level / 改了同层画序）。'; return; }
    if (!window.ShipWorldEdit || !window.ShipWorldEdit.applyTileEdits) { byId('shipEditStatus').textContent = '写入器未加载。'; return; }
    editBusy = true; byId('shipEditSave').disabled = true; const edits = [...pendingEdits.values()];
    try {
      byId('shipEditStatus').textContent = `正在生成编辑副本…（${edits.length} 格）`;
      let bytes = shipSourceBytes, res = null, bgRes = null;
      if (edits.length) { res = await window.ShipWorldEdit.applyTileEdits(shipSourceBytes, edits); bytes = res.bytes; }
      if (clearBg) { if (!window.ShipWorldEdit.deleteCentralBackgroundField) throw new Error('写入器没有 deleteCentralBackgroundField'); bgRes = await window.ShipWorldEdit.deleteCentralBackgroundField(bytes); bytes = bgRes.bytes; }
      let stRes = null;
      if (clearStructure) { if (!window.ShipWorldEdit.clearStructureBlocks) throw new Error('写入器没有 clearStructureBlocks'); stRes = await window.ShipWorldEdit.clearStructureBlocks(bytes); bytes = stRes.bytes; }
      let lvRes = null;
      if (requestedLevel !== null) { if (!window.ShipWorldEdit.setShipLevel) throw new Error('写入器没有 setShipLevel'); lvRes = await window.ShipWorldEdit.setShipLevel(bytes, requestedLevel); bytes = lvRes.bytes; }
      let ordRes = null;
      if (hasOrderEdits) { if (!window.ShipWorldEdit.applyEntitySectorOrders) throw new Error('写入器没有 applyEntitySectorOrders'); ordRes = await window.ShipWorldEdit.applyEntitySectorOrders(bytes, orderPlan.orders); bytes = ordRes.bytes; }
      const check = new lib.BTreeDB5(bytes); if (check.name !== 'World4' || check.getAllKeys().length !== ship.keyTotal) throw new Error('导出校验失败（BTree 键数不一致）');
      const blob = new Blob([bytes], { type: 'application/octet-stream' });
      const base = (byId('shipFileLabel').textContent || 'shipworld').replace(/\.shipworld$/i, '');
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${base}.edited.shipworld`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      markShipClean(requestedLevel);
      byId('shipEditStatus').textContent = `已下载副本：${edits.length} 格${bgRes ? ` · 已删除 backgroundOverlays 字段（${bgRes.cleared} 条）` : ''}${stRes ? ` · 已清空 Structure fg${stRes.clearedFg}/bg${stRes.clearedBg}` : ''}${lvRes ? ` · ship.level ${lvRes.before}→${lvRes.level}` : ''}${ordRes ? ` · 已重排 entity sector ${ordRes.sectorsChanged} 个（${ordRes.slotsChanged} slot）` : ''} · ${fmt(bytes.length)} B · 原文件未改。`;
      setShipStatus(`已生成编辑副本 ${base}.edited.shipworld（${edits.length} 格）${bgRes ? ' · 背景字段已删除' : ''}${stRes ? ' · Structure 阻挡块已清空' : ''}${lvRes ? ` · ship.level ${lvRes.before}→${lvRes.level}` : ''}${ordRes ? ' · 同层画序已写入 entity sector' : ''} · 原文件未写回。`);
    } catch (err) { byId('shipEditStatus').textContent = `导出失败：${err.message || err}`; setShipStatus(`导出失败，原文件没有被修改。${err.message || err}`); }
    finally { editBusy = false; byId('shipEditSave').disabled = false; }
  }
  function setShipPlayerStatus(text) { const e = byId('shipPlayerStatus'); if (e) e.textContent = text; }
  function fillShipPlayerFields(su) {
    const map = { shipLevel:'shipPlayerShipLevel', maxFuel:'shipPlayerMaxFuel', crewSize:'shipPlayerCrewSize', shipSpeed:'shipPlayerShipSpeed', fuelEfficiency:'shipPlayerFuelEfficiency' };
    for (const k of Object.keys(map)) { const el = byId(map[k]); if (el) el.value = su && su[k] != null ? su[k] : ''; }
  }
  function clearShipPlayer() {
    shipPlayerState = null; const i = byId('shipPlayerInfo'); if (i) i.textContent = '尚未导入角色。';
    fillShipPlayerFields({}); const inp = byId('shipPlayerInput'); if (inp) inp.value = ''; setShipPlayerStatus('—');
  }
  async function loadShipPlayerFile(file) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!window.ShipWorldEdit || !window.ShipWorldEdit.playerShipSummary) throw new Error('角色读写器未加载');
      const sm = window.ShipWorldEdit.playerShipSummary(bytes); shipPlayerState = { fileName:file.name, bytes, summary:sm };
      byId('shipPlayerInfo').textContent =
        `文件 ${file.name} · ${fmt(bytes.length)} B · PlayerEntity\n` +
        `uuid ${sm.uuid || '—'} · name ${sm.name || '?'} · species ${sm.species || '?'} · root keys ${sm.rootKeys}\n` +
        `shipUpgrades: ${JSON.stringify(sm.shipUpgrades)}\n` + (sm.tail ? `⚠ 文件尾还有 ${sm.tail} bytes 未解析` : '解析到 EOF');
      fillShipPlayerFields(sm.shipUpgrades); setShipPlayerStatus('已导入。修改数字后点「导出 .player 副本」。');
      const sl = ship && ship.metadata && ship.metadata.shipProps ? ship.metadata.shipProps.level : null;
      if (sl != null && sm.shipUpgrades && sm.shipUpgrades.shipLevel > sl) setShipPlayerStatus(`⚠ 该角色 shipUpgrades.shipLevel=${sm.shipUpgrades.shipLevel} > 当前船 ship.level=${sl}：加载可能触发 OSB updateShips 刷入原版船；BYOS 船必须 shipLevel=0。可在这里把 shipLevel 改成 ${sl} 再导出 .player 副本。`);
    } catch (err) { shipPlayerState = null; byId('shipPlayerInfo').textContent = `导入失败：${err.message || err}`; setShipPlayerStatus('未导入。'); }
  }
  async function exportShipPlayer() {
    if (!shipPlayerState) { setShipPlayerStatus('先导入 .player 文件。'); return; }
    try {
      const su = shipPlayerState.summary.shipUpgrades || {}, patch = {};
      const specs = [['shipLevel','shipPlayerShipLevel'],['maxFuel','shipPlayerMaxFuel'],['crewSize','shipPlayerCrewSize'],['shipSpeed','shipPlayerShipSpeed'],['fuelEfficiency','shipPlayerFuelEfficiency']];
      for (const [k, id] of specs) { const raw = String(byId(id).value || '').trim(); if (raw === '') continue; const nv = Number(raw); if (!Number.isFinite(nv)) throw new Error(`shipUpgrades.${k} 不是有限数字`); if (nv !== su[k]) patch[k] = nv; }
      if (!Object.keys(patch).length) { setShipPlayerStatus('shipUpgrades 没有修改的字段。'); return; }
      const r = window.ShipWorldEdit.editPlayerShipFields(shipPlayerState.bytes, patch);
      if (!r.changed.length) { setShipPlayerStatus('shipUpgrades 没有修改的字段。'); return; }
      shipPlayerState.bytes = r.bytes; shipPlayerState.summary = window.ShipWorldEdit.playerShipSummary(r.bytes);
      const blob = new Blob([r.bytes], { type:'application/octet-stream' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = shipPlayerState.fileName.replace(/\.player$/i, '') + '.edited.player'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      setShipPlayerStatus(`已导出 .edited.player · ${r.changed.map(k => `${k} ${r.before[k]}→${r.after[k]}`).join(' · ')} · ${fmt(r.bytes.length)} B · 原角色未改。`);
    } catch (err) { setShipPlayerStatus(`导出失败：${err.message || err}`); }
  }
  function shipPendingSignature() {
    if (!pendingEdits.size) return '';
    return JSON.stringify([...pendingEdits.entries()].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }
  function shipLevelInputValue() {
    const raw = String(byId('shipEditLevel')?.value ?? '').trim();
    return raw === '' ? null : Number(raw);
  }
  function markShipClean(exportedLevel = null) {
    if (!ship) { shipCleanBaseline = null; return; }
    const savedLevel = ship.metadata?.shipProps?.level;
    const level = exportedLevel != null && Number.isFinite(Number(exportedLevel)) ? Number(exportedLevel) : (savedLevel != null ? Number(savedLevel) : null);
    shipCleanBaseline = { pendingSig: shipPendingSignature(), bytes: shipSourceBytes, structureBgBlank: !!structureBgBlank, level };
  }
  function hasUnsavedShipChanges() {
    if (!ship || !shipCleanBaseline) return false;
    if (shipPendingSignature() !== shipCleanBaseline.pendingSig) return true;
    if (shipSourceBytes !== shipCleanBaseline.bytes) return true;
    if (!!structureBgBlank !== !!shipCleanBaseline.structureBgBlank) return true;
    const level = shipLevelInputValue();
    return level !== null && shipCleanBaseline.level !== null && level !== shipCleanBaseline.level;
  }
  function shipUnsavedSummary() {
    if (!shipCleanBaseline) return '内存修改';
    const parts = [];
    if (shipPendingSignature() !== shipCleanBaseline.pendingSig) parts.push(pendingEdits.size ? `当前瓦片待写回 ${fmt(pendingEdits.size)} 格` : '瓦片编辑已撤销');
    if (shipSourceBytes !== shipCleanBaseline.bytes) parts.push('实体/结构数据');
    if (!!structureBgBlank !== !!shipCleanBaseline.structureBgBlank) parts.push(structureBgBlank ? '原版背景 overlays 已空置' : '原版背景 overlays 已恢复');
    const level = shipLevelInputValue();
    if (level !== null && shipCleanBaseline.level !== null && level !== shipCleanBaseline.level) parts.push(`ship.level ${shipCleanBaseline.level}→${level}`);
    return parts.join('、') || '内存修改';
  }
  function hasShipSessionChanges() {
    if (!ship) return pendingEdits.size > 0 || shipEditUndo.length > 0;
    if (pendingEdits.size > 0 || shipEditUndo.length > 0 || structureBgBlank) return true;
    const level = shipLevelInputValue(), savedLevel = ship.metadata?.shipProps?.level;
    return level !== null && savedLevel != null && level !== Number(savedLevel);
  }
  function shipSessionChangesSummary() {
    const parts = [];
    if (pendingEdits.size) parts.push(`瓦片 ${fmt(pendingEdits.size)} 格`);
    if (shipEditUndo.length) parts.push(`操作历史 ${shipEditUndo.length} 步`);
    if (structureBgBlank) parts.push('原版背景 overlays 已空置');
    const level = shipLevelInputValue(), savedLevel = ship?.metadata?.shipProps?.level;
    if (level !== null && savedLevel != null && level !== Number(savedLevel)) parts.push(`ship.level ${savedLevel}→${level}`);
    return parts.join('、') || '内存修改';
  }
  function requestCloseShipViewer(reason = '关闭飞船编辑') {
    if (!isOpen()) return true;
    if (!hasUnsavedShipChanges()) { closeShipViewer(true); return true; }
    if (editBusy) { setShipStatus('正在生成导出副本，暂时不能关闭。'); return false; }
    if (!window.confirm(`飞船存档还有未导出的修改（${shipUnsavedSummary()}）。\n\n${reason}会丢弃这些内存修改，原始 .shipworld 文件不会被改写。\n\n确定继续吗？`)) {
      setShipStatus(`已取消${reason}；未导出的修改仍然保留。`);
      return false;
    }
    closeShipViewer(true);
    return true;
  }
  function discardPendingEdits() {
    if (editBusy) return;
    if (!hasShipSessionChanges()) { byId('shipEditStatus').textContent = '没有可丢弃的改动。'; return; }
    if (!window.confirm(`丢弃全部已导出或未导出的内存修改（${shipSessionChangesSummary()}）并重新载入原件？`)) return;
    if (currentShipFile) loadShipFile(currentShipFile, { forceDiscard: true }); else location.reload();
  }
  function buildBitmap() {
    shipBitmapDirty = false;
    if (!ship) { bitmap = null; return; }
    const W = ship.width, H = ship.height;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const cc = c.getContext('2d'); const img = cc.createImageData(W, H), d = img.data;
    const colorLut = new Array(65536), showBg = view.showBg, showFg = view.showFg;
    for (let y = 0; y < H; y++) {
      const sy = view.flipY ? H - 1 - y : y;
      for (let x = 0; x < W; x++) {
        const i = y * W + x, p = (sy * W + x) * 4;
        let r = BASE[0], g = BASE[1], b = BASE[2];
        let bc = null;
        if (showBg) { const id = ship.bg[i]; bc = colorLut[id]; if (bc === undefined) { bc = colorForId(id); colorLut[id] = bc; } }
        if (bc) { const f = 0.62; r = Math.round(bc.r * f); g = Math.round(bc.g * f); b = Math.round(bc.b * f); }
        let fc = null;
        if (showFg) { const id = ship.fg[i]; fc = colorLut[id]; if (fc === undefined) { fc = colorForId(id); colorLut[id] = fc; } }
        if (fc) { const a = fc.a / 255; r = Math.round(fc.r * a + r * (1 - a)); g = Math.round(fc.g * a + g * (1 - a)); b = Math.round(fc.b * a + b * (1 - a)); }
        d[p] = r; d[p + 1] = g; d[p + 2] = b; d[p + 3] = 255;
      }
    }
    cc.putImageData(img, 0, 0); bitmap = c; sceneKey = ''; cancelSceneJob();
    // Texture-mode underlay: a copy of the average bitmap where cells with an
    // EMPTY background (MaterialId 65535) must not leak the foreground's average
    // colour through transparent template pixels. Those pixels show only BASE.
    if (ship) {
      underlayBitmap = document.createElement('canvas'); underlayBitmap.width = W; underlayBitmap.height = H;
      const uc = underlayBitmap.getContext('2d'); uc.drawImage(bitmap, 0, 0);
      const ui = uc.getImageData(0, 0, W, H), ud = ui.data;
      for (let y = 0; y < H; y++) { const sy = view.flipY ? H - 1 - y : y; for (let x = 0; x < W; x++) { const i = y * W + x; if (ship.bg[i] !== 65535) continue; const p = (sy * W + x) * 4; ud[p] = BASE[0]; ud[p + 1] = BASE[1]; ud[p + 2] = BASE[2]; ud[p + 3] = 255; } }
      uc.putImageData(ui, 0, 0);
    } else underlayBitmap = null;
  }

  function prepareShipTextures(doc) {
    textureCache = new Map();
    texturePending = new Set(); textureWantedNames = new Set(); templateLayers = null; sceneKey = ''; textureQueryKey = ''; textureEpoch++; cancelSceneJob(); lastTemplateSkip = false;
    for (const id of shipTextureMaterialIds(doc)) textureWantedNames.add(shipMaterialName(id).toLowerCase());
    updateTextureNote();
  }

  function updateTextureNote() {
    const note = byId('shipTextureInfo'); if (!note) return;
    const total = textureWantedNames.size, loaded = textureCache.size;
    if (!window.ShipWorldTextures) { note.textContent = '原版材质贴图桥不可用（仅显示材质平均色）'; return; }
    if (!view.useTextures) { note.textContent = `原版贴图已关闭（${loaded}/${total} 种已载）`; return; }
    if (view.scale < TEXTURE_MIN_SCALE) { note.textContent = `原版材质贴图：按需加载 ${loaded}/${total} 种（放大 ≥${TEXTURE_MIN_SCALE}× 时显示）`; return; }
    let extra = texturePending.size ? `（请求中 ${texturePending.size}）` : '';
    if (!texturePending.size && lastTemplateSkip) extra += ' · 高密度视野先用平均色，放大后显示模板';
    if (!texturePending.size && sceneJob) extra += ` · 高清模板渲染 ${Math.round(sceneJob.doneCells / Math.max(1, sceneJob.total) * 100)}%`;
    note.textContent = `原版材质贴图：${loaded}/${total} 种已载 · 可见区按需加载${extra}`;
  }

  function ensureVisibleTextures() {
    if (!ship || !view.useTextures || view.scale < TEXTURE_MIN_SCALE) return;
    const bridge = window.ShipWorldTextures; if (!bridge) return;
    const s = view.scale, cw = stage.clientWidth, ch = stage.clientHeight;
    const x0 = Math.max(0, Math.floor(-view.ox / s)), x1 = Math.min(ship.width - 1, Math.floor((cw - view.ox) / s));
    const y0 = Math.max(0, Math.floor(-view.oy / s)), y1 = Math.min(ship.height - 1, Math.floor((ch - view.oy) / s));
    if (x1 < x0 || y1 < y0) return;
    const need = new Set();
    for (let dy = y0; dy <= y1; dy++) {
      const wy = view.flipY ? ship.height - 1 - dy : dy;
      for (let x = x0; x <= x1; x++) { const i = wy * ship.width + x; if (ship.fg[i] < 65000) need.add(shipMaterialName(ship.fg[i]).toLowerCase()); if (ship.bg[i] < 65000) need.add(shipMaterialName(ship.bg[i]).toLowerCase()); }
    }
    const myShip = ship;
    for (const name of need) {
      if (textureCache.has(name) || texturePending.has(name)) continue;
      texturePending.add(name);
      bridge.materialCanvas(name).then((cv) => {
        if (ship !== myShip) return;
        texturePending.delete(name); if (cv && cv.width && cv.height) textureCache.set(name, cv); textureEpoch++;
        updateTextureNote(); scheduleDraw();
      }).catch(() => { if (ship === myShip) { texturePending.delete(name); updateTextureNote(); } });
    }
    updateTextureNote();
  }

  // OSB staticRandomU32(x, y, TerrainLayer, "main") exact port (XXH32 seed 2938728349).
  const shipVariantScratch = new Uint8Array(16), shipVariantView = new DataView(shipVariantScratch.buffer);
  shipVariantScratch.set([109, 97, 105, 110], 12); // "main"
  function shipXXH32(data, seed) {
    const P1 = 0x9E3779B1, P2 = 0x85EBCA77, P3 = 0xC2B2AE3D, P4 = 0x27D4EB2F, P5 = 0x165667B1;
    const rot = (x, r) => (x << r) | (x >>> (32 - r));
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength), len = data.length;
    let i = 0, h;
    if (len >= 16) {
      let v1 = (seed + P1 + P2) | 0, v2 = (seed + P2) | 0, v3 = seed | 0, v4 = (seed - P1) | 0;
      while (i + 16 <= len) {
        v1 = Math.imul(rot((v1 + Math.imul(dv.getUint32(i, true), P2)) | 0, 13), P1); i += 4;
        v2 = Math.imul(rot((v2 + Math.imul(dv.getUint32(i, true), P2)) | 0, 13), P1); i += 4;
        v3 = Math.imul(rot((v3 + Math.imul(dv.getUint32(i, true), P2)) | 0, 13), P1); i += 4;
        v4 = Math.imul(rot((v4 + Math.imul(dv.getUint32(i, true), P2)) | 0, 13), P1); i += 4;
      }
      h = (rot(v1, 1) + rot(v2, 7) + rot(v3, 12) + rot(v4, 18)) | 0;
    } else h = (seed + P5) | 0;
    h = (h + len) | 0;
    while (i + 4 <= len) { h = Math.imul(rot((h + Math.imul(dv.getUint32(i, true), P3)) | 0, 17), P4); i += 4; }
    while (i < len) { h = Math.imul(rot((h + Math.imul(data[i], P5)) | 0, 11), P1); i++; }
    h ^= h >>> 15; h = Math.imul(h, P2); h ^= h >>> 13; h = Math.imul(h, P3); h ^= h >>> 16;
    return h >>> 0;
  }
  function shipStaticVariant(x, worldY, terrainLayer, variants) {
    shipVariantView.setInt32(0, ((x % ship.width) + ship.width) % ship.width, true);
    shipVariantView.setInt32(4, worldY, true); shipVariantView.setInt32(8, terrainLayer, true);
    return shipXXH32(shipVariantScratch, 2938728349) % Math.max(1, variants);
  }
  function shipTextureMaterialIds(doc) {
    return new Set(Array.isArray(doc.usedRealMaterialIds) ? doc.usedRealMaterialIds : []);
  }

  function shipTilesetsRevision() { return (window.DungeonDebug && DungeonDebug.getState) ? (DungeonDebug.getState().tilesetsRevision || 0) : 0; }
  function ensureTemplateLayers() {
    if (!ship) return null;
    if (templateLayers && templateLayers.flipY === view.flipY && templateLayers.doc === ship && templateLayers.revision === shipTilesetsRevision()) return templateLayers;
    const bridge = window.ShipWorldTextures; if (!bridge || !bridge.materialGid || !bridge.drawTemplateLayer) return null;
    const W = ship.width, H = ship.height, total = W * H;
    const gids = new Map();
    const tids = shipTextureMaterialIds(ship);
    for (const id of tids) { const gid = bridge.materialGid(shipMaterialName(id)); if (gid) gids.set(id, gid); }
    const fgData = new Uint32Array(total), bgData = new Uint32Array(total);
    const fgHue = new Uint8Array(total), fgColor = new Uint8Array(total), bgHue = new Uint8Array(total), bgColor = new Uint8Array(total);
    const sfg = ship.fg, sbg = ship.bg, sfh = ship.fgHue, sfc = ship.fgColorVariant, sbh = ship.bgHue, sbc = ship.bgColorVariant;
    let anyFgHue = false, anyBgHue = false; for (let i = 0; i < total; i++) { if (sfh[i]) anyFgHue = true; if (sbh[i]) anyBgHue = true; if (anyFgHue && anyBgHue) break; }
    for (let y = 0; y < H; y++) {
      const sy = view.flipY ? H - 1 - y : y, srow = sy * W, row = y * W;
      for (let x = 0; x < W; x++) {
        const i = row + x, f = sfg[i], b = sbg[i];
        fgData[srow + x] = f < 65000 ? (gids.get(f) || 0) : 0;
        bgData[srow + x] = b < 65000 ? (gids.get(b) || 0) : 0;
        fgHue[srow + x] = sfh[i]; fgColor[srow + x] = sfc[i]; bgHue[srow + x] = sbh[i]; bgColor[srow + x] = sbc[i];
      }
    }
    const zNames = window.SHIP_MATERIAL_Z || {}, materialDefs = window.STARBOUND_MATERIAL_DEFS || {}, cat = window.ShipMaterialCatalog;
    const zByMat = new Map(), colorableByMat = new Map();
    for (const id of tids) { const nm = shipMaterialName(id).toLowerCase(); const def = cat ? cat.definition(nm) : materialDefs[nm]; zByMat.set(id, cat ? cat.z(nm) : (Number(zNames[nm]) || 0)); colorableByMat.set(id, !!(def && def.c)); }
    const isFlip = view.flipY;
    const mk = (name, data, hue, color, opacity, terrainLayer) => {
      const layer = { name, type: 'tilelayer', width: W, height: H, tilewidth: 8, tileheight: 8, opacity, fullOpacity: true, data, hueShifts: hue, colorVariants: color };
      layer.variantIndexAt = (x, sy, variants) => shipStaticVariant(x, isFlip ? H - 1 - sy : sy, terrainLayer, variants);
      return layer;
    };
    templateLayers = { doc: ship, flipY: view.flipY, revision: shipTilesetsRevision(), front: mk('front', fgData, anyFgHue ? fgHue : null, fgColor, 1, 2), back: mk('back', bgData, anyBgHue ? bgHue : null, bgColor, 0.82, 0), mappedIds: gids.size, anyFgHue, anyBgHue, zByMat, colorableByMat };
    return templateLayers;
  }

  // OSB v0.1.14 TilePainter order: per layer, primitives sort by materialZLevel
  // (zLevel<<32 | material<<16 | hue<<8 | colorVariant). Equal keys keep the
  // deterministic chunk scan order: xChunk, yChunk(world), x, worldY; yChunk order
  // is reversed on screen when view.flipY is true. JS sort is stable.
  function buildShipLayerOps(tl, isFront, x0, y0, x1, y1) {
    const W = ship.width, H = ship.height, layer = isFront ? tl.front : tl.back;
    const data = layer.data, sf = isFront ? ship.fg : ship.bg, sh = isFront ? ship.fgHue : ship.bgHue, sc = isFront ? ship.fgColorVariant : ship.bgColorVariant;
    const src = isFront ? ship.fg : ship.bg;
    const worldMinY = view.flipY ? H - 1 - y1 : y0, worldMaxY = view.flipY ? H - 1 - y0 : y1;
    const entries = [];
    for (let cx = x0 >> 4; cx <= (x1 >> 4); cx++) for (let cy = worldMinY >> 4; cy <= (worldMaxY >> 4); cy++) {
      const xs = Math.max(x0, cx * 16), xe = Math.min(x1, cx * 16 + 15), ys = Math.max(worldMinY, cy * 16), ye = Math.min(worldMaxY, cy * 16 + 15);
      for (let x = xs; x <= xe; x++) for (let wy = ys; wy <= ye; wy++) {
        const sy = view.flipY ? H - 1 - wy : wy, si = sy * W + x; if (!data[si]) continue;
        const oi = wy * W + x, m = src[oi]; if (m >= 65000) continue;
        const z = tl.zByMat.get(m) || 0, cv = tl.colorableByMat.get(m) ? sc[oi] : 0;
        entries.push({ i: si, d: z * 4294967296 + m * 65536 + sh[oi] * 256 + cv });
      }
    }
    entries.sort((a, b) => a.d - b.d);
    const ops = new Uint32Array(entries.length); for (let k = 0; k < entries.length; k++) ops[k] = entries[k].i;
    return ops;
  }

  function syncCanvas() {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(stage.clientWidth * dpr)), h = Math.max(1, Math.round(stage.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return dpr;
  }
  function scheduleDraw() { if (drawQueued) return; drawQueued = true; requestAnimationFrame(() => { drawQueued = false; drawShip(); }); }
  function cancelInteraction() { if (settleTimer) { clearTimeout(settleTimer); settleTimer = 0; } }
  function beginFastInteraction() {
    cancelSceneJob();
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { settleTimer = 0; scheduleDraw(); }, SETTLE_MS);
  }
  function sceneCacheKey() { return [loadSeq, canvas.width, canvas.height, view.scale, view.ox, view.oy, view.flipY ? 1 : 0, view.showBg ? 1 : 0, view.showFg ? 1 : 0, view.useTextures ? 1 : 0, textureEpoch].join('|'); }
  function drawBitmapRegion(target, cw, ch, bmp = bitmap) {
    if (!bmp || !ship) return;
    const s = view.scale;
    const x0 = Math.max(0, Math.floor(-view.ox / s)), y0 = Math.max(0, Math.floor(-view.oy / s));
    const x1 = Math.min(ship.width, Math.ceil((cw - view.ox) / s)), y1 = Math.min(ship.height, Math.ceil((ch - view.oy) / s));
    if (x1 <= x0 || y1 <= y0) return;
    target.imageSmoothingEnabled = false;
    target.drawImage(bmp, x0, y0, x1 - x0, y1 - y0, view.ox + x0 * s, view.oy + y0 * s, (x1 - x0) * s, (y1 - y0) * s);
  }
  function visibleCellCount(cw, ch) {
    const s = view.scale, x0 = Math.max(0, Math.floor(-view.ox / s)), x1 = Math.min(ship.width, Math.ceil((cw - view.ox) / s));
    const y0 = Math.max(0, Math.floor(-view.oy / s)), y1 = Math.min(ship.height, Math.ceil((ch - view.oy) / s));
    return Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  }
  function shipUsesOverviewBitmap(cw, ch) { return !view.useTextures || view.scale < TEXTURE_MIN_SCALE || visibleCellCount(cw, ch) > TEMPLATE_MAX_VISIBLE_CELLS; }

  async function loadStructureBackground(doc) {
    structureBackground = null;
    const sp = doc && doc.metadata && doc.metadata.shipProps; if (!sp) return;
    if (!sp.vanillaStructure) return; // BYOS / 超出原版结构范围的自建船不配原版背景
    const cs = doc.metadata.centralStructure; if (!cs) return;
    // Use overlays stored in the shipworld's own centralStructure. They are fixed when the
    // ship is created, so selecting a structure-overriding mod later cannot remove them.
    const arr = Array.isArray(cs.backgroundOverlays) ? cs.backgroundOverlays : [];
    const overlays = [];
    for (const o of arr) {
      if (!o || typeof o.image !== 'string') continue;
      let src; try { const im = await window.ShipAutoArt.getImage(o.image); src = window.ShipAutoArt.toDataUrl(im); } catch(e) { continue; }
      const im = new Image(); await new Promise((resolve) => { im.onload = resolve; im.onerror = resolve; im.src = src; });
      const pos = Array.isArray(o.min) ? o.min : (Array.isArray(o.position) ? o.position : [0,0]);
      if (im.complete && im.naturalWidth) overlays.push({ img: im, x: Number(pos[0]) || 0, y: Number(pos[1]) || 0 });
    }
    if (overlays.length && ship === doc) structureBackground = { species: sp.species, level: sp.level, overlays };
  }
  function drawStructureBackground(ctx, cw, ch) {
    if (!view.showStructureBg) return; const b = structureBackground; if (!b || !ship) return;
    const s = view.scale, H = ship.height;
    ctx.save(); ctx.imageSmoothingEnabled = false;
    for (const o of b.overlays) {
      const im = o.img; if (!im || !im.complete || !im.naturalWidth) continue;
      const wt = im.naturalWidth / 8, ht = im.naturalHeight / 8;
      const x = view.ox + o.x * s;
      const topWorldY = o.y + ht;
      const syTop = view.flipY ? H - topWorldY : topWorldY;
      const y = view.oy + syTop * s;
      ctx.drawImage(im, x, y, wt * s, ht * s);
    }
    ctx.restore();
  }
  let templateUnderlayTl = null, templateUnderlayBmp = null;
  function resetSceneCanvas(cw, ch, dpr, useUnderlay = false, tl = null) {
    sceneLayered = false;
    if (!sceneCanvas) sceneCanvas = document.createElement('canvas');
    if (sceneCanvas.width !== canvas.width || sceneCanvas.height !== canvas.height) { sceneCanvas.width = canvas.width; sceneCanvas.height = canvas.height; sceneCtx = null; }
    if (!sceneCtx) sceneCtx = sceneCanvas.getContext('2d');
    sceneCtx.imageSmoothingEnabled = false;
    sceneCtx.setTransform(dpr, 0, 0, dpr, 0, 0); sceneCtx.clearRect(0, 0, cw, ch); sceneCtx.fillStyle = '#0e1520'; sceneCtx.fillRect(0, 0, cw, ch);
    if (useUnderlay && tl) {
      if (!templateUnderlayBmp || templateUnderlayTl !== tl) {
        const W = ship.width, H = ship.height, c = document.createElement('canvas'); c.width = W; c.height = H; const cc = c.getContext('2d'); const img = cc.createImageData(W, H), d = img.data; const lf = tl.front.data, lb = tl.back.data; const lut = new Array(65536);
        const getc = (id) => { let v = lut[id]; if (v === undefined) v = lut[id] = colorForId(id); return v; };
        for (let y = 0; y < H; y++) { const sy = view.flipY ? H - 1 - y : y; const row = sy * W; for (let x = 0; x < W; x++) { const i = y * W + x, p2 = (row + x) * 4; let r = BASE[0], g = BASE[1], b = BASE[2]; if (view.showBg && !lb[row + x]) { const bc = getc(ship.bg[i]); if (bc) { const f = 0.62; r = Math.round(bc.r * f); g = Math.round(bc.g * f); b = Math.round(bc.b * f); } } if (view.showFg && !lf[row + x]) { const fc = getc(ship.fg[i]); if (fc) { const a = fc.a / 255; r = Math.round(fc.r * a + r * (1 - a)); g = Math.round(fc.g * a + g * (1 - a)); b = Math.round(fc.b * a + b * (1 - a)); } } d[p2] = r; d[p2 + 1] = g; d[p2 + 2] = b; d[p2 + 3] = 255; } }
        cc.putImageData(img, 0, 0); templateUnderlayBmp = c; templateUnderlayTl = tl;
      }
      drawBitmapRegion(sceneCtx, cw, ch, templateUnderlayBmp);
    } else {
      drawBitmapRegion(sceneCtx, cw, ch, useUnderlay && underlayBitmap ? underlayBitmap : bitmap);
    }
    if (useUnderlay) drawStructureBackground(sceneCtx, cw, ch);
  }

function resetSceneFgCanvas(cw, ch, dpr) {
    if (!sceneFgCanvas) sceneFgCanvas = document.createElement('canvas');
    if (sceneFgCanvas.width !== canvas.width || sceneFgCanvas.height !== canvas.height) { sceneFgCanvas.width = canvas.width; sceneFgCanvas.height = canvas.height; sceneFgCtx = null; }
    if (!sceneFgCtx) sceneFgCtx = sceneFgCanvas.getContext('2d');
    sceneFgCtx.imageSmoothingEnabled = false;
    sceneFgCtx.setTransform(dpr, 0, 0, dpr, 0, 0); sceneFgCtx.clearRect(0, 0, cw, ch);
  }
    function cancelSceneJob() {
    if (sceneJobRaf) { cancelAnimationFrame(sceneJobRaf); sceneJobRaf = 0; }
    sceneJob = null; sceneJobToken++;
  }
  function renderScenePlain(key, cw, ch, dpr) {
    cancelSceneJob(); resetSceneCanvas(cw, ch, dpr); sceneKey = key;
  }
  function scheduleSceneJobTick() {
    if (!sceneJob || sceneJobRaf) return;
    const token = sceneJob.token;
    sceneJobRaf = requestAnimationFrame(() => { sceneJobRaf = 0; sceneTick(token); });
  }
  function startSceneJob(key, cw, ch, dpr) {
    cancelSceneJob();
    const tl = ensureTemplateLayers();
    if (!tl) { resetSceneCanvas(cw, ch, dpr, true); sceneKey = key; return; }
    resetSceneCanvas(cw, ch, dpr, true, tl); sceneKey = '';
    resetSceneFgCanvas(cw, ch, dpr);
    if (!view.showBg && !view.showFg) { sceneKey = key; return; }
    const s = view.scale;
    const x0 = Math.max(0, Math.floor(-view.ox / s)), x1 = Math.min(ship.width - 1, Math.floor((cw - view.ox) / s));
    const y0 = Math.max(0, Math.floor(-view.oy / s)), y1 = Math.min(ship.height - 1, Math.floor((ch - view.oy) / s));
    if (x1 < x0 || y1 < y0) { sceneKey = key; return; }
    const bgOps = view.showBg ? buildShipLayerOps(tl, false, x0, y0, x1, y1) : new Uint32Array(0);
    const fgOps = view.showFg ? buildShipLayerOps(tl, true, x0, y0, x1, y1) : new Uint32Array(0);
    if (!bgOps.length && !fgOps.length) { sceneKey = key; return; }
    sceneJob = { key, cw, ch, dpr, scale: s, token: ++sceneJobToken, phase: 'bg', pos: 0, bgOps, fgOps, doneCells: 0, total: bgOps.length + fgOps.length };
    scheduleSceneJobTick();
  }
  function sceneTick(token) {
    if (!sceneJob || sceneJob.token !== token) return;
    const job = sceneJob;
    if (job.key !== sceneCacheKey()) { cancelSceneJob(); scheduleDraw(); return; }
    const bridge = window.ShipWorldTextures, tl = templateLayers;
    if (!bridge || !bridge.drawTemplateLayer || !tl) { cancelSceneJob(); sceneKey = job.key; scheduleDraw(); return; }
    const t0 = performance.now();
    sceneCtx.imageSmoothingEnabled = false; sceneFgCtx.imageSmoothingEnabled = false;
    sceneCtx.save(); sceneCtx.translate(view.ox, view.oy);
    sceneFgCtx.save(); sceneFgCtx.translate(view.ox, view.oy);
    try {
      while (sceneJob === job && performance.now() - t0 < SCENE_FRAME_BUDGET_MS) {
        if (job.phase === 'bg' && job.pos >= job.bgOps.length) { job.phase = 'fg'; job.pos = 0; job.doneCells = job.bgOps.length; }
        if (job.phase === 'fg' && job.pos >= job.fgOps.length) { job.phase = 'done'; break; }
        if (job.phase === 'done') break;
        const isBg = job.phase === 'bg';
        const ops = isBg ? job.bgOps : job.fgOps;
        const i = ops[job.pos++];
        const x = i % ship.width, sy = Math.floor(i / ship.width);
        bridge.drawTemplateLayer(isBg ? tl.back : tl.front, job.scale / 8, { x0: x, y0: sy, x1: x + 1, y1: sy + 1 }, isBg ? sceneCtx : sceneFgCtx, tl.front);
        job.doneCells++;
      }
    } finally { sceneCtx.restore(); sceneFgCtx.restore(); }
    if (sceneJob === job && job.phase === 'done') { sceneKey = job.key; sceneJob = null; lastTemplateSkip = false; sceneLayered = true; }
    drawShip();
    if (sceneJob === job) scheduleSceneJobTick();
  }
  function drawStructureLayer(ctx, cw, ch) {
    if (!view.showStructure || !ship) return;
    const s = view.scale, W = ship.width, H = ship.height;
    const sx0 = Math.max(0, Math.floor(-view.ox / s)), sx1 = Math.min(W - 1, Math.floor((cw - view.ox) / s));
    const sy0 = Math.max(0, Math.floor(-view.oy / s)), sy1 = Math.min(H - 1, Math.floor((ch - view.oy) / s));
    ctx.save(); ctx.fillStyle = 'rgba(184,120,255,0.28)'; ctx.strokeStyle = 'rgba(225,180,255,0.55)'; ctx.lineWidth = 1;
    for (let sy = sy0; sy <= sy1; sy++) { const y = view.flipY ? H - 1 - sy : sy, row = y * W, py = view.oy + sy * s;
      for (let x = sx0; x <= sx1; x++) { const i = row + x; if (ship.fg[i] !== 65533 && ship.bg[i] !== 65533) continue; const px = view.ox + x * s; ctx.fillRect(px, py, Math.ceil(s), Math.ceil(s)); if (s >= 7) { ctx.beginPath(); ctx.moveTo(px, py + s); ctx.lineTo(px + s, py); ctx.stroke(); } }
    }
    ctx.restore();
  }
  function clearStructureAt(x, y) {
    if (!ship) return false; const i = y * ship.width + x; let n = 0;
    rememberShipCellOriginal(x, y);
    if (ship.fg[i] === 65533) { ship.fg[i] = 65535; ship.collision[i] = SHIP_COLLISION_NONE; n++; }
    if (ship.bg[i] === 65533) { ship.bg[i] = 65535; n++; }
    if (!n) return false;
    pushShipEditHistory();
    selectedCell = { x, y }; pendingEdits.set(`${x},${y}`, editableCellState(x, y));
    buildCollisionOverrideMask(ship); prepareShipTextures(ship); buildBitmap(); scheduleDraw(); updateEditSelection();
    byId('shipEditStatus').textContent = `已把 (${x},${y}) 的 Structure 清为空气（${n} 层）。内存改动 ${pendingEdits.size} 格；导出才保存。`;
    return true;
  }
  function drawShipGrid(cw, ch) {
    if (!ship || !shipShowGrid) return; const s = view.scale; if (s < 2) return;
    const x0 = Math.max(0, Math.floor(-view.ox / s)), x1 = Math.min(ship.width, Math.ceil((cw - view.ox) / s));
    const y0 = Math.max(0, Math.floor(-view.oy / s)), y1 = Math.min(ship.height, Math.ceil((ch - view.oy) / s));
    ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = x0; x <= x1; x++) { const px = Math.round(view.ox + x * s) + .5; ctx.moveTo(px, 0); ctx.lineTo(px, ch); }
    for (let y = y0; y <= y1; y++) { const py = Math.round(view.oy + y * s) + .5; ctx.moveTo(0, py); ctx.lineTo(cw, py); }
    ctx.stroke(); ctx.restore();
  }
  function drawShip() {
    const dt0 = performance.now();
    const dpr = syncCanvas(), cw = canvas.width / dpr, ch = canvas.height / dpr;
    view.ox = Math.round(view.ox * dpr) / dpr; view.oy = Math.round(view.oy * dpr) / dpr;
    ctx.imageSmoothingEnabled = false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, cw, ch);
    ctx.fillStyle = '#0e1520'; ctx.fillRect(0, 0, cw, ch);
    if (!bitmap || !ship) return;
    if (shipBitmapDirty && shipUsesOverviewBitmap(cw, ch)) buildBitmap();
    const interacting = settleTimer !== 0;
    let mode = 'cache', layered = false;
    if (interacting) {
      drawBitmapRegion(ctx, cw, ch); mode = 'fast';
    } else {
      if (view.useTextures && view.scale >= TEXTURE_MIN_SCALE) {
        const tq = `${view.scale}|${view.ox}|${view.oy}|${view.flipY ? 1 : 0}`;
        if (tq !== textureQueryKey) { textureQueryKey = tq; ensureVisibleTextures(); }
      }
      if (view.useTextures && view.scale >= TEXTURE_MIN_SCALE && texturePending.size) {
        if (sceneJob) cancelSceneJob();
        drawBitmapRegion(ctx, cw, ch); mode = 'texture-loading'; lastTemplateSkip = false;
      } else {
        const key = sceneCacheKey();
        if (key === sceneKey && sceneCanvas) {
          ctx.drawImage(sceneCanvas, 0, 0, cw, ch); mode = 'cache'; layered = sceneLayered;
        } else if (view.useTextures && view.scale >= TEXTURE_MIN_SCALE && visibleCellCount(cw, ch) > TEMPLATE_MAX_VISIBLE_CELLS) {
          renderScenePlain(key, cw, ch, dpr); lastTemplateSkip = true; ctx.drawImage(sceneCanvas, 0, 0, cw, ch); mode = 'overview';
        } else if (view.useTextures && view.scale >= TEXTURE_MIN_SCALE) {
          lastTemplateSkip = false;
          if (!sceneJob || sceneJob.key !== key || sceneJob.cw !== cw || sceneJob.ch !== ch) startSceneJob(key, cw, ch, dpr);
          drawBitmapRegion(ctx, cw, ch);
          mode = sceneKey === key ? 'cache' : 'building';
        } else {
          cancelSceneJob(); lastTemplateSkip = false; renderScenePlain(key, cw, ch, dpr); ctx.drawImage(sceneCanvas, 0, 0, cw, ch); mode = 'overview';
        }
      }
    }
    // OSB WorldPainter order: background tile -> entities below ForegroundTile -> foreground tile -> entities at/above it.
    if (layered) drawShipEntitiesPass((layer) => layer < shipForegroundTileLayer());
    if (layered && sceneFgCanvas) ctx.drawImage(sceneFgCanvas, 0, 0, cw, ch);
    drawShipEntitiesPass((layer) => !layered || layer >= shipForegroundTileLayer());
    drawShipLightPreview(cw, ch);
    drawStructureLayer(ctx, cw, ch);
    drawEntityMarkers();
    drawCollisionOverrideMarks();
    if (shipWireMode) drawShipWireOverlay();
    if (shipRenderExportMode && shipRenderExportRect) drawShipExportSelectionOverlay();
    if (shipShowGrid) drawShipGrid(cw, ch);
    if (hover) {
      const sx = hover.x, sy = view.flipY ? ship.height - 1 - hover.y : hover.y;
      const rx = view.ox + sx * view.scale, ry = view.oy + sy * view.scale, sz = Math.max(1, view.scale);
      ctx.strokeStyle = '#ffe18a'; ctx.lineWidth = 1.5; ctx.strokeRect(Math.round(rx) + .5, Math.round(ry) + .5, Math.max(1, sz - 1), Math.max(1, sz - 1));
    }
    for (const he of (shipSelectedEntities.length ? shipSelectedEntities : (pickedEntity ? [pickedEntity] : []))) {
      const r = shipEntityScreenRect(he);
      if (r) { ctx.save(); ctx.strokeStyle = '#ff4d9d'; ctx.lineWidth = 2; ctx.setLineDash([6, 3]); ctx.strokeRect(Math.round(r.x) + .5, Math.round(r.y) + .5, Math.max(1, Math.round(r.w) - 1), Math.max(1, Math.round(r.h) - 1)); ctx.restore(); }
    }
    if (shipObjectMarquee) {
      const om = shipObjectMarquee, xa = Math.min(om.x1, om.x2), xb = Math.max(om.x1, om.x2), ya = Math.min(om.y1, om.y2), yb = Math.max(om.y1, om.y2), sy0 = view.flipY ? ship.height - (yb + 1) : ya, s = view.scale;
      ctx.save(); ctx.fillStyle = 'rgba(255,207,110,0.12)'; ctx.strokeStyle = '#ffcf6e'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
      ctx.fillRect(view.ox + xa * s, view.oy + sy0 * s, (xb - xa + 1) * s, (yb - ya + 1) * s); ctx.strokeRect(Math.round(view.ox + xa * s) + .5, Math.round(view.oy + sy0 * s) + .5, Math.max(1, Math.round((xb - xa + 1) * s) - 1), Math.max(1, Math.round((yb - ya + 1) * s) - 1)); ctx.restore();
    }
    if (shipTileSelection) {
      const sel = shipTileSelection, s = view.scale, H = ship.height, W = ship.width, m = sel.mask;
      ctx.save(); ctx.fillStyle = 'rgba(80,170,255,0.16)'; ctx.strokeStyle = 'rgba(105,183,255,0.95)'; ctx.lineWidth = 1;
      if (sel.count <= 30000) {
        for (let y = sel.y; y < sel.y + sel.h; y++) { const sy = view.flipY ? H - 1 - y : y; for (let x = sel.x; x < sel.x + sel.w; x++) if (m[y * W + x]) ctx.fillRect(view.ox + x * s, view.oy + sy * s, Math.ceil(s), Math.ceil(s)); }
      } else { const sy0 = view.flipY ? H - (sel.y + sel.h) : sel.y; ctx.fillRect(view.ox + sel.x * s, view.oy + sy0 * s, sel.w * s, sel.h * s); }
      const sy0 = view.flipY ? H - (sel.y + sel.h) : sel.y; ctx.strokeRect(Math.round(view.ox + sel.x * s) + .5, Math.round(view.oy + sy0 * s) + .5, Math.max(1, Math.round(sel.w * s) - 1), Math.max(1, Math.round(sel.h * s) - 1));
      ctx.restore();
    }
    if (shipShape) {
      const sh = shipShape, cs = shipShapeCells({ x: sh.x1, y: sh.y1 }, { x: sh.x2, y: sh.y2 }, sh.kind), s = view.scale, H = ship.height;
      ctx.save(); ctx.fillStyle = 'rgba(255,179,92,0.22)'; ctx.strokeStyle = 'rgba(255,179,92,0.9)'; ctx.lineWidth = 1;
      for (const c of cs) { const sy = view.flipY ? H - 1 - c.y : c.y; ctx.fillRect(view.ox + c.x * s, view.oy + sy * s, Math.ceil(s), Math.ceil(s)); }
      ctx.restore();
    }
    if (shipShiftHeld && shipLastPaintPoint && hover && !shipStroke && !shipShape && (shipActiveTool === 'paint' || shipActiveTool === 'erase')) {
      const target = shipSnapLineTarget(shipLastPaintPoint, hover, shipShiftSnap), cs = shipShapeCells(shipLastPaintPoint, target, 'line'), s = view.scale, H = ship.height;
      ctx.save(); ctx.fillStyle = 'rgba(122,194,255,0.26)'; ctx.strokeStyle = 'rgba(122,194,255,0.9)'; ctx.lineWidth = 1;
      for (const c of cs) { const sy = view.flipY ? H - 1 - c.y : c.y; ctx.fillRect(view.ox + c.x * s, view.oy + sy * s, Math.ceil(s), Math.ceil(s)); }
      ctx.restore();
    }
    if (shipShowSymmetryAxes && (shipSymmetryX || shipSymmetryY)) {
      const drawW = ship.width * view.scale, drawH = ship.height * view.scale, cx = view.ox + drawW / 2, cy = view.oy + drawH / 2;
      ctx.save(); ctx.globalAlpha = 1; ctx.lineWidth = 2; ctx.setLineDash([7, 4]); ctx.font = '12px sans-serif';
      if (shipSymmetryX) { ctx.strokeStyle = '#ffcf6e'; ctx.beginPath(); ctx.moveTo(cx, view.oy); ctx.lineTo(cx, view.oy + drawH); ctx.stroke(); ctx.fillStyle = '#ffe1a3'; ctx.fillText('左右对称轴', cx + 4, view.oy + 14); }
      if (shipSymmetryY) { ctx.strokeStyle = '#76d4ff'; ctx.beginPath(); ctx.moveTo(view.ox, cy); ctx.lineTo(view.ox + drawW, cy); ctx.stroke(); ctx.fillStyle = '#b8e9ff'; ctx.fillText('上下对称轴', view.ox + 4, Math.max(12, cy - 4)); }
      ctx.restore();
    }
    if (shipStroke && shipStroke.affected && shipStroke.affected.size) {
      const W = ship.width, H = ship.height, s = view.scale; ctx.save();
      for (const k of shipStroke.affected) { const com = k.indexOf(','), xs = Number(k.slice(0, com)), ys = Number(k.slice(com + 1)), i = ys * W + xs; let r = 14, g = 21, b = 32; const bc = colorForId(ship.bg[i]); if (view.showBg && bc) { r = Math.round(bc.r * 0.62); g = Math.round(bc.g * 0.62); b = Math.round(bc.b * 0.62); } const fc = colorForId(ship.fg[i]); if (view.showFg && fc) { const a = fc.a / 255; r = Math.round(fc.r * a + r * (1 - a)); g = Math.round(fc.g * a + g * (1 - a)); b = Math.round(fc.b * a + b * (1 - a)); } const sy = view.flipY ? H - 1 - ys : ys; ctx.fillStyle = `rgb(${r},${g},${b})`; ctx.fillRect(view.ox + xs * s, view.oy + sy * s, Math.ceil(s), Math.ceil(s)); }
      ctx.restore();
    }
    byId('shipZoomLabel').textContent = `${view.scale.toFixed(2)}×`;
    updateTextureNote();
    lastDrawStats = { mode, ms: performance.now() - dt0, scale: view.scale, building: !!sceneJob, skip: lastTemplateSkip, progress: sceneJob ? sceneJob.doneCells / Math.max(1, sceneJob.total) : 1, cells: visibleCellCount(cw, ch) };
  }
  // ===== Transparent render export (ship) =====
  function drawShipExportSelectionOverlay() {
    const r = shipRenderExportRect; if (!r) return;
    const s = view.scale, x = view.ox + r.x0 * s, y = view.oy + r.y0 * s, w = r.w * s, h = r.h * s;
    window.StarboundRenderExport?.drawSelection(ctx, r, s, s, view.ox, view.oy, `导出区域 ${r.w}×${r.h} 格`);
  }
  function startShipRenderExport() {
    if (!ship) { setShipStatus('先载入 .shipworld，再导出渲染图。'); return; }
    exitShipWireMode(true);
    shipPalettePlacement = false; shipStroke = null; shipShape = null; shipMarquee = null; shipSelectionMove = null; shipSelectPending = null; shipObjectPending = null; shipObjectMarquee = null; shipTileSelection = null; shipSelectedEntities = []; pickedEntity = null; pickCandidates = [];
    shipRenderExportMode = true; shipRenderExportStart = null; shipRenderExportRect = null; shipRenderExportPointer = null;
    document.body.classList.add('ship-render-export'); syncShipToolButtons(); scheduleDraw();
    setShipStatus('导出渲染图：在画布上拖框选择要导出的矩形范围（按当前画布显示方向与可见图层）；Esc 取消。');
  }
  function cancelShipRenderExportSelection(silent = false) {
    shipRenderExportMode = false; shipRenderExportStart = null; shipRenderExportRect = null; shipRenderExportPointer = null;
    document.body.classList.remove('ship-render-export'); syncShipToolButtons(); scheduleDraw();
    if (!silent) setShipStatus('已取消导出渲染图。');
  }
  function shipRenderExportBaseName() { return String(currentShipFile?.name || 'ship').replace(/\.shipworld$/i, '') || 'ship'; }
  function shipExportFallbackTiles(oc, rect, mult, isFront, tl) {
    const W = ship.width, H = ship.height, tilePx = 8 * mult, px = rect.x0, py = rect.y0;
    for (let y = rect.y0; y <= rect.y1; y++) {
      const worldY = view.flipY ? H - 1 - y : y, row = y * W;
      for (let x = rect.x0; x <= rect.x1; x++) {
        const layerIndex = row + x;
        if (tl && (isFront ? tl.front.data[layerIndex] : tl.back.data[layerIndex])) continue;
        const idx = worldY * W + x, id = isFront ? ship.fg[idx] : ship.bg[idx];
        if (id >= 65000) continue;
        const col = colorForId(id); if (!col) continue;
        const alpha = (col.a / 255) * (isFront ? 1 : 0.82); if (alpha <= 0) continue;
        oc.fillStyle = `rgba(${col.r},${col.g},${col.b},${alpha})`;
        oc.fillRect((x - px) * tilePx, (y - py) * tilePx, tilePx, tilePx);
      }
    }
  }
  function shipExportStructureBackground(oc, rect, mult) {
    if (!view.showStructureBg || !structureBackground) return;
    const tilePx = 8 * mult, H = ship.height;
    for (const o of structureBackground.overlays) {
      const im = o.img; if (!im || !im.complete || !im.naturalWidth) continue;
      const wt = im.naturalWidth / 8, ht = im.naturalHeight / 8, topWorldY = o.y + ht;
      const sy = view.flipY ? H - topWorldY : topWorldY;
      oc.drawImage(im, (o.x - rect.x0) * tilePx, (sy - rect.y0) * tilePx, im.naturalWidth * mult, im.naturalHeight * mult);
    }
  }
  function shipExportEntitiesPass(oc, rect, mult, match) {
    const H = ship.height, s = 8 * mult, outW = oc.canvas.width, outH = oc.canvas.height;
    const marker = (e) => {
      if (!view.showEntities) return;
      const size = Math.max(4, Math.floor(s * 0.62)), wx = Number(e.x), wy = Number(e.y), sy = view.flipY ? H - (wy + 0.5) : wy + 0.5;
      const x = Math.round((wx + 0.5 - rect.x0) * s - size / 2), y = Math.round((sy - rect.y0) * s - size / 2);
      if (x + size <= 0 || y + size <= 0 || x >= outW || y >= outH) return;
      oc.save(); oc.fillStyle = entityColor(e.type) || '#ffffff'; oc.fillRect(x, y, size, size);
      oc.lineWidth = Math.max(1, mult * 0.5); oc.strokeStyle = 'rgba(7,16,26,0.9)'; oc.strokeRect(x + .5, y + .5, size - 1, size - 1); oc.restore();
    };
    for (const it of shipEntityDrawOrder()) {
      if (!match(it.layer)) continue;
      const e = it.e;
      if (e.type === 'ObjectEntity') {
        if (!view.showObjects) continue;
        const dd = shipDirectiveDef(e);
        if (dd) {
          const dimg = objectArtImages.get(dd.img); if (!dimg || !dimg.complete || !dimg.naturalWidth) continue;
          const oo = shipObjectArtEntry(e); if (!oo) continue;
          const fw = dd.fw, fh = dd.fh, ipx = (oo.ip ? Number(oo.ip[0]) || 0 : 0) / 8, ipy = (oo.ip ? Number(oo.ip[1]) || 0 : 0) / 8;
          const topWorldY = e.y + fh / 8 + ipy, sy = view.flipY ? H - topWorldY : topWorldY;
          const x = (e.x + ipx - rect.x0) * s, y = (sy - rect.y0) * s, tw = fw * mult, th = fh * mult;
          if (x + tw <= 0 || y + th <= 0 || x >= outW || y >= outH) continue;
          oc.save(); if (oo.fl) { oc.translate(x + tw, y); oc.scale(-1, 1); } else oc.translate(x, y);
          oc.drawImage(dimg, 0, 0, fw, fh, 0, 0, tw, th); oc.restore(); continue;
        }
        const o = shipObjectArtEntry(e); if (!o || !o.layers || !o.layers.length) continue;
        const imgs = o.layers.map((L) => objectArtImages.get(L.img)); if (imgs.some((im) => !im || !im.complete || !im.naturalWidth)) continue;
        let fw = o.layers[0].fw || imgs[0].naturalWidth, fh = o.layers[0].fh || imgs[0].naturalHeight;
        for (const L of o.layers) { fw = Math.max(fw, L.fw || 0); fh = Math.max(fh, L.fh || 0); }
        const ipx = (o.ip ? Number(o.ip[0]) || 0 : 0) / 8, ipy = (o.ip ? Number(o.ip[1]) || 0 : 0) / 8;
        const topWorldY = e.y + fh / 8 + ipy, sy = view.flipY ? H - topWorldY : topWorldY;
        const x = (e.x + ipx - rect.x0) * s, y = (sy - rect.y0) * s, tw = fw * mult, th = fh * mult;
        if (x + tw <= 0 || y + th <= 0 || x >= outW || y >= outH) continue;
        oc.save(); if (o.fl) { oc.translate(x + tw, y); oc.scale(-1, 1); } else oc.translate(x, y);
        for (let k = 0; k < o.layers.length; k++) { const L = o.layers[k], img = imgs[k]; oc.drawImage(img, L.sx || 0, L.sy || 0, L.fw || img.naturalWidth, L.fh || img.naturalHeight, 0, 0, tw, th); }
        oc.restore();
      } else if (e.type === 'MonsterEntity') {
        if (!view.showEntities) continue;
        const dd = shipMonsterArtDef(e); if (!dd) { marker(e); continue; }
        const img = objectArtImages.get(dd.img); if (!img || !img.complete || !img.naturalWidth) { marker(e); continue; }
        const msc = Number(dd.scale) > 0 ? Number(dd.scale) : 1, fw = dd.fw, fh = dd.fh, tw = fw * mult * msc, th = fh * mult * msc;
        const mox = Number(dd.offsetX) || 0, moy = Number(dd.offsetY) || 0;
        const topWorldY = e.y + moy * msc + fh / 16 * msc, sy = view.flipY ? H - topWorldY : topWorldY;
        const x = (e.x + mox * msc - fw / 16 * msc - rect.x0) * s, y = (sy - rect.y0) * s;
        if (x + tw <= 0 || y + th <= 0 || x >= outW || y >= outH) continue;
        const sampled = window.ShipCreatureAnimation?.frameAt(dd, 0) || dd, sx = Number(sampled.sx) || 0, sourceY = Number(sampled.sy) || 0;
        if (dd.flip) { oc.save(); oc.translate(x + tw, y); oc.scale(-1, 1); oc.drawImage(img, sx, sourceY, fw, fh, 0, 0, tw, th); oc.restore(); }
        else oc.drawImage(img, sx, sourceY, fw, fh, x, y, tw, th);
      } else if (e.type === 'ItemDropEntity') {
        if (!view.showEntities) continue;
        const dd = shipItemDropArtDef(e); if (!dd) { marker(e); continue; }
        const img = objectArtImages.get(dd.img); if (!img || !img.complete || !img.naturalWidth) { marker(e); continue; }
        const fw = dd.fw, fh = dd.fh, tw = fw * mult, th = fh * mult, topWorldY = e.y + fh / 16, sy = view.flipY ? H - topWorldY : topWorldY;
        const x = (e.x - fw / 16 - rect.x0) * s, y = (sy - rect.y0) * s;
        if (x + tw <= 0 || y + th <= 0 || x >= outW || y >= outH) continue;
        oc.drawImage(img, 0, 0, fw, fh, x, y, tw, th);
      } else if (e.type === 'NpcEntity' || e.type === 'StagehandEntity' || e.type === 'VehicleEntity') {
        marker(e);
      }
    }
  }
  async function shipRenderExportCanvas(rect, scale, options = {}) {
    if (!ship) throw new Error('尚未载入飞船');
    // Object sprites are loaded on demand for normal preview; make sure pending art has settled
    // so an export requested immediately after opening the ship does not silently omit objects.
    preloadShipObjectArt();
    { const t0 = performance.now(); while (objectArtPending.size && performance.now() - t0 < 12000) await new Promise((r) => setTimeout(r, 50)); }
    const mult = Math.max(1, Number(scale) || 1), tilePx = 8 * mult, w = rect.w * tilePx, h = rect.h * tilePx;
    const err = window.StarboundRenderExport?.validateSize(w, h); if (err) throw new Error(err);
    const out = document.createElement('canvas'); out.width = w; out.height = h;
    const oc = out.getContext('2d'); if (!oc) throw new Error('浏览器无法创建导出画布'); oc.imageSmoothingEnabled = false; oc.clearRect(0, 0, w, h);
    let tl = null;
    if (view.useTextures) { tl = ensureTemplateLayers(); if (tl && (!tl.mappedIds || tl.doc !== ship || tl.flipY !== view.flipY)) tl = null; }
    shipExportStructureBackground(oc, rect, mult);
    if (view.showBg) shipExportFallbackTiles(oc, rect, mult, false, tl);
    if (view.showBg && tl) { oc.save(); oc.imageSmoothingEnabled = false; oc.translate(-rect.x0 * tilePx, -rect.y0 * tilePx); try { window.ShipWorldTextures.drawTemplateLayer(tl.back, mult, { x0: rect.x0, y0: rect.y0, x1: rect.x1 + 1, y1: rect.y1 + 1 }, oc, tl.front); } finally { oc.restore(); } }
    shipExportEntitiesPass(oc, rect, mult, (layer) => layer < shipForegroundTileLayer());
    if (view.showFg) shipExportFallbackTiles(oc, rect, mult, true, tl);
    if (view.showFg && tl) { oc.save(); oc.imageSmoothingEnabled = false; oc.translate(-rect.x0 * tilePx, -rect.y0 * tilePx); try { window.ShipWorldTextures.drawTemplateLayer(tl.front, mult, { x0: rect.x0, y0: rect.y0, x1: rect.x1 + 1, y1: rect.y1 + 1 }, oc, tl.front); } finally { oc.restore(); } }
    shipExportEntitiesPass(oc, rect, mult, (layer) => layer >= shipForegroundTileLayer());
    if (options.lights) {
      const lights = collectShipLightsForExport(rect, mult);
      window.StarboundLightPreview?.applyToCanvas(out, { lights, tileW: tilePx, tileH: tilePx, time: options.lightTime === 'day' ? 'day' : 'night', yAxisUp: view.flipY });
    }
    return out;
  }
  function openShipRenderExportDialog(rect) {
    window.StarboundRenderExport.openDialog({
      title: '导出飞船渲染图', intro: '透明底 RGBA PNG：按当前可见图层（背景、前景、物体、实体、原版背景；受各层显示开关与 Y 轴方向影响）重新渲染所选区域。网格、选框、碰撞覆盖和结构诊断叠层不会写入图片；可勾选“叠加光源效果”，灯光只照亮已有画面像素，空白处仍保持透明。',
      supportsLights: true, defaultLights: false, defaultLightTime: shipLightPreviewTime === 'day' ? 'day' : 'night',
      tileW: 8, tileH: 8, rect, defaultScale: 2, scales: [1, 2, 4],
      render: (scale, size, options) => shipRenderExportCanvas(rect, scale, options),
      fileName: (scale, canvas, options) => `${shipRenderExportBaseName()}-render-${canvas.width}x${canvas.height}@${scale}x${options?.lights ? '-lit' : ''}.png`,
      onExported: (info) => { cancelShipRenderExportSelection(true); setShipStatus(`已导出飞船渲染图 ${info.name}（${info.width}×${info.height} px，透明底 PNG，${(info.bytes / 1024).toFixed(1)} KB）。`); },
      onCancel: () => cancelShipRenderExportSelection(true),
      onReselect: () => startShipRenderExport()
    });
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
    // Same quarter-step zoom as dungeon (app.js zoomAtPoint); keep a higher max because ship maps need > 8x.
    const next = Math.max(0.5, Math.min(32, Math.round(view.scale * factor * 4) / 4)); if (next === view.scale) return;
    const ix = (px - view.ox) / view.scale, iy = (py - view.oy) / view.scale;
    view.scale = next; view.ox = px - ix * next; view.oy = py - iy * next; beginFastInteraction(); scheduleDraw();
  }
  function centerZoom(factor) { zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, factor); }

  function goToCell(x, y, opts = {}) {
    if (!ship) return;
    x = Math.max(0, Math.min(ship.width - 1, Math.floor(Number(x)))); y = Math.max(0, Math.min(ship.height - 1, Math.floor(Number(y))));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const cw = stage.clientWidth, ch = stage.clientHeight;
    view.scale = Math.max(opts.zoom || 4, Math.min(16, view.scale));
    const sx = x + 0.5, sy = (view.flipY ? ship.height - 1 - y : y) + 0.5;
    view.ox = cw / 2 - sx * view.scale; view.oy = ch / 2 - sy * view.scale;
    hover = { x, y }; byId('shipGoX').value = x; byId('shipGoY').value = y;
    updateCellInfo(); cancelInteraction(); drawShip();
  }

  function pointInCanvas(e) { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  function updateHoverFromEvent(e) {
    if (!ship) return;
    const p = pointInCanvas(e); const sx = Math.floor((p.x - view.ox) / view.scale), sy = Math.floor((p.y - view.oy) / view.scale);
    if (sx < 0 || sy < 0 || sx >= ship.width || sy >= ship.height) { hover = null; }
    else { const y = view.flipY ? ship.height - 1 - sy : sy; hover = (hover && hover.x === sx && hover.y === y) ? hover : { x: sx, y }; }
    updateCellInfo(); scheduleDraw();
  }

  function resetInfo() {
    for (const id of ['shipSummary', 'shipTileInfo', 'shipEntityInfo', 'shipCellInfo', 'shipLegend', 'shipEntityLegend', 'shipTextureInfo']) { const el = byId(id); if (el) el.replaceChildren(); }
    byId('shipZoomLabel').textContent = '—'; byId('shipFlipY').checked = view.flipY; byId('shipShowBg').checked = view.showBg; byId('shipShowFg').checked = view.showFg; byId('shipShowEntities').checked = view.showEntities; byId('shipUseTextures').checked = view.useTextures; byId('shipShowOverrides').checked = view.showOverrides; byId('shipShowObjects').checked = view.showObjects; byId('shipShowStructure').checked = view.showStructure; byId('shipShowStructureBg').checked = view.showStructureBg; for (const b of document.querySelectorAll('.ship-layer-select')) b.classList.toggle('active', b.dataset.layer === view.activeLayer); syncStructureBgBlankUi(); syncShipToolButtons();
  }

  async function addShipModPaks(files) {
    if (!window.ShipModAssets) { console.warn('ShipModAssets missing'); return; }
    const infos = [];
    for (const f of files) { try { infos.push(await window.ShipModAssets.addFile(f)); } catch (e) { console.warn('mod pak load failed', f.name, e); } }
    const info = byId('shipModPakInfo');
    if (info) info.textContent = window.ShipModAssets.list().map(x => x.name + ' (' + x.entries + ' assets)').join(' · ');
    if (currentShipFile) await loadShipFile(currentShipFile);
  }

    // One-time, aggregated dependency notice (details live in the 日志 dialog now).
  let shipDepNoticeParts = null, shipDepNoticeTimer = 0;
  const shipDepNoticeShown = new Set();
  function closeShipDepToast() { const t = byId('shipDepToast'); if (t) t.hidden = true; }
  function queueShipDepNotice(patch) {
    shipDepNoticeParts = Object.assign(shipDepNoticeParts || {}, patch);
    if (shipDepNoticeTimer) clearTimeout(shipDepNoticeTimer);
    shipDepNoticeTimer = setTimeout(flushShipDepNotice, 250);
  }
  function flushShipDepNotice() {
    shipDepNoticeTimer = 0; const p = shipDepNoticeParts; shipDepNoticeParts = null; if (!p) return;
    const parts = [];
    if (p.materials) parts.push('素材 ' + p.materials + ' 项');
    if (p.objectArt) parts.push('对象 art ' + p.objectArt + ' 项');
    if (p.missingMaterial) parts.push('材质定义 ' + p.missingMaterial + ' 项');
    if (p.conflicts) parts.push('materialId 冲突 ' + p.conflicts + ' 项');
    if (p.unsupported) parts.push('未支持模板 ' + p.unsupported + ' 项');
    if (!parts.length) return;
    const sig = parts.join('|'); if (shipDepNoticeShown.has(sig)) return; shipDepNoticeShown.add(sig);
    const tx = byId('shipDepToastText'); if (tx) tx.textContent = '⚠ 素材依赖缺失：' + parts.join('，') + '。详情已记入日志。';
    const t = byId('shipDepToast'); if (t) t.hidden = false;
  }

function showShipDeps(dep) {
    const el = byId('shipDepsInfo'); if (!el) return;
    el.style.whiteSpace = 'pre-wrap';
    const ma = dep.missingAbs || [], mr = dep.missingRel || []; const total = ma.length + mr.length;
    if (!total) { el.textContent = (dep.modHits ? '✓ 素材依赖：原版 ' + dep.vanillaHits + ' 项 + 已选 mod pak 提供 ' + dep.modHits + ' 项。' : '✓ 素材依赖：directive 引用的路径均在原版索引中。'); return; }
    const lines = ['⚠ 缺少 ' + total + ' 项素材（可能是 mod 自定义图）'];
    for (const p of ma.slice(0, 14)) lines.push('  ' + p);
    for (const p of mr.slice(0, 10)) lines.push('  [相对] ' + p);
    if (total > 24) lines.push('  …');
    if (dep.hints && dep.hints.length) {
      lines.push(''); lines.push('来自本机已知的 Steam Workshop mod：');
      for (const h of dep.hints) lines.push('  ' + h.name + ' (Workshop ' + h.workshopId + ') — 命中 ' + h.count + ' 项\n    ' + h.path);
    }
    lines.push(''); lines.push('请确认对应 mod 已安装。Steam 路径：…\\steamapps\\workshop\\content\\211820\\<id>\\contents.pak');
    el.textContent = lines.join('\n');
    queueShipDepNotice({ materials: total });
  }

  function showMissingObjectArt(oa) {
    const el = byId('shipDepsInfo'); if (!el || !oa || !oa.missing || !oa.missing.length) return;
    const lines = ['', '⚠ 缺少 ' + oa.missing.length + ' 个 object art 定义（已选 mod pak 里没找到 .object）'];
    for (const it of oa.missing.slice(0, 12)) {
      const ow = Array.isArray(it.owner) ? it.owner : (it.owner ? [it.owner] : []);
      let line = '  ' + it.name;
      if (ow.length) { const titles = window.STARBOUND_WORKSHOP_TITLES || {}; line += ' — 来自 Workshop ' + ow.map(id => id + (titles[id] ? ' ' + titles[id] : '')).join(' / '); }
      else line += ' — 未知来源 mod（可能未安装或 pak 未选）';
      lines.push(line);
    }
    if (oa.missing.length > 12) lines.push('  …');
    lines.push('  请把对应 Workshop 的 contents.pak 加到「选择 mod .pak」再重新载入船。');
    el.textContent += '\n' + lines.join('\n');
    queueShipDepNotice({ objectArt: oa.missing.length });
  }

  function showMissingMaterial(ms) {
    const el = byId('shipDepsInfo'); if (!el || !ms) return;
    const lines = [];
    if (ms.missing && ms.missing.length) {
      lines.push('', '⚠ 缺少 ' + ms.missing.length + ' 个材质定义（已选 mod pak 里没找到 .material）');
      for (const it of ms.missing.slice(0, 12)) {
        const ow = Array.isArray(it.owner) ? it.owner : (it.owner ? [it.owner] : []);
        let line = '  #' + it.id + (it.name ? ' ' + it.name : '');
        if (ow.length) { const titles = window.STARBOUND_WORKSHOP_TITLES || {}; line += ' — 来自 Workshop ' + ow.map(id => id + (titles[id] ? ' ' + titles[id] : '')).join(' / '); }
        else line += ' — 未知来源 mod（可能未安装或 pak 未选）';
        lines.push(line);
      }
      if (ms.missing.length > 12) lines.push('  …');
      lines.push('  请把对应 Workshop 的 contents.pak 加到「选择 mod .pak」再重新载入船。');
    }
    if (ms.conflicts && ms.conflicts.length) {
      if (lines.length) lines.push('');
      lines.push('⚠ materialId 冲突：' + ms.conflicts.length + ' 个 id 被多个已选 pak 定义成不同材质');
      for (const c of ms.conflicts.slice(0, 12)) {
        lines.push('  #' + c.id + '：' + c.names.join(' / '));
        if (c.chosen) lines.push('    当前 viewer 采用：' + c.chosen + '（按已选 pak 顺序，后加入者优先）');
      }
      lines.push('  游戏中重复 materialId 会抛 Duplicate material id；请只启用其中一个 pak，或改用空闲 id。');
    }
    if (ms.unsupportedTemplates && ms.unsupportedTemplates.length) {
      if (lines.length) lines.push('');
      lines.push('⚠ 未支持的 renderTemplate：' + ms.unsupportedTemplates.slice(0, 12).join('，'));
      if (ms.unsupportedTemplates.length > 12) lines.push('  …');
      lines.push('  这些材质暂按 fallback 色显示；需要补对应模板映射。');
    }
    if (!lines.length) return;
    el.textContent += '\n' + lines.join('\n');
queueShipDepNotice({ missingMaterial:(ms.missing||[]).length, conflicts:(ms.conflicts||[]).length, unsupported:(ms.unsupportedTemplates||[]).length });
  }

  async function runAutoArtForShip(doc, rawEntitySource, buffer, seq) {
  lastRawEntitySource = rawEntitySource;
    try {
      let hex = '';
      if (window.crypto && crypto.subtle) {
        const dig = await crypto.subtle.digest('SHA-256', buffer);
        hex = Array.from(new Uint8Array(dig), (b) => b.toString(16).padStart(2, '0')).join('');
      }
      if (seq !== loadSeq || ship !== doc) return;
      shipSha = hex;
      shipEntityOrderCache = null; scheduleDraw();
      const mf = window.STARBOUND_SHIP_CUSTOM_ART;
      staticArtAllowed = !mf || !mf.shipSha256 || !hex || hex.startsWith(mf.shipSha256);
    } catch (e) { staticArtAllowed = true; }
    if (seq !== loadSeq || ship !== doc) return;
    if (!window.ShipAutoArt) return;
    try { const deps = await window.ShipAutoArt.analyzeDependencies(rawEntitySource); if (seq !== loadSeq || ship !== doc) return; showShipDeps(deps); } catch (e) { console.warn('ShipDependencyAudit failed', e); }
    try { if (window.ShipObjectArtLive) { const oa = await window.ShipObjectArtLive.ensure(doc); if (seq !== loadSeq || ship !== doc) return; console.info('[ShipObjectArtLive]', oa); showMissingObjectArt(oa); } } catch (e) { console.warn('ShipObjectArtLive failed', e); }
    try { if (window.ShipMaterialLive) { const ms = await window.ShipMaterialLive.ensure(doc); if (seq !== loadSeq || ship !== doc) return; if (ms.imported) { prepareShipTextures(doc); colorCache.clear(); buildBitmap(); scheduleDraw(); } showMissingMaterial(ms); console.info('[ShipMaterialLive]', ms); } } catch (e) { console.warn('ShipMaterialLive failed', e); }
    try { await loadStructureBackground(doc); if (seq !== loadSeq || ship !== doc) return; if (structureBackground) { sceneKey = ''; scheduleDraw(); console.info('[ShipStructureBackground]', structureBackground.species, structureBackground.level, structureBackground.overlays.length); } } catch (e) { console.warn('ShipStructureBackground failed', e); }
    if (location.protocol === 'file:') { console.warn('ShipAutoArt: file:// cannot fetch reference assets; run launch.ps1 for local HTTP serving'); const fi=byId('shipEntityInfo'); if (fi) fi.textContent += ' · file:// 模式：自动黑科技解码需用 launch.ps1 启动本地 HTTP'; return; }
    try {
      setShipStatus('实体已解析 · 正在离线解码黑科技 directive…');
      const res = await window.ShipAutoArt.decodeShip(doc, rawEntitySource);
      if (seq !== loadSeq || ship !== doc) return;
      autoArtBindings = res.bindings; autoArtStats = res.stats;
      console.info('[ShipAutoArt] decoded', res.stats.decoded, res.stats.byType, res.stats.failed, res.stats.warnings);
      const info = byId('shipEntityInfo');
      if (info) info.textContent += ` · 离线解码 ${res.stats.decoded} 张（失败 ${res.stats.failed}）`;
    } catch (e) {
      autoArtStats = {error: String(e && e.message || e)};
      console.warn('ShipAutoArt failed', e);
    }
  }

  // Old (pre-mod277) editors wrote collision 0 / Null when erasing foreground. Original shipworld
  // files legitimately also contain huge Null areas, but in the reference GIC save these are all
  // connected to the map border. This conservative scan flags only empty-foreground Null cells
  // that are enclosed by non-Null cells, or that still carry a background material / liquid /
  // dungeonId (none of which occur in the reference file's legitimate Null regions).
  function shipScanLegacyCollision(doc = ship) {
    if (!doc || !doc.fg || !doc.collision) return { count: 0, indices: [] };
    const W = doc.width, H = doc.height, total = W * H, fg = doc.fg, bg = doc.bg, collision = doc.collision;
    const suspect = new Set();
    for (let i = 0; i < total; i++) {
      if (fg[i] !== 65535 || collision[i] !== 0) continue;
      if ((bg && bg[i] !== 65535) || (doc.liquid && doc.liquid[i] !== 0) || (doc.dungeonId && doc.dungeonId[i] !== 65535)) suspect.add(i);
    }
    const seen = new Uint8Array(total), queue = new Int32Array(total);
    for (let start = 0; start < total; start++) {
      if (seen[start] || fg[start] !== 65535 || collision[start] !== 0) continue;
      let head = 0, tail = 1; queue[0] = start; seen[start] = 1; let edge = false;
      while (head < tail) {
        const i = queue[head++], x = i % W, y = (i - x) / W;
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) edge = true;
        if (x > 0) { const j = i - 1; if (!seen[j] && fg[j] === 65535 && collision[j] === 0) { seen[j] = 1; queue[tail++] = j; } }
        if (x < W - 1) { const j = i + 1; if (!seen[j] && fg[j] === 65535 && collision[j] === 0) { seen[j] = 1; queue[tail++] = j; } }
        if (y > 0) { const j = i - W; if (!seen[j] && fg[j] === 65535 && collision[j] === 0) { seen[j] = 1; queue[tail++] = j; } }
        if (y < H - 1) { const j = i + W; if (!seen[j] && fg[j] === 65535 && collision[j] === 0) { seen[j] = 1; queue[tail++] = j; } }
      }
      if (!edge) for (let k = 0; k < tail; k++) suspect.add(queue[k]);
    }
    return { count: suspect.size, indices: Array.from(suspect) };
  }
  function refreshLegacyCollisionUi(count = legacyCollisionSuspects) {
    legacyCollisionSuspects = Number(count) || 0;
    const b = byId('shipEditRepairLegacyCollision');
    if (b) { b.disabled = legacyCollisionSuspects <= 0; b.textContent = legacyCollisionSuspects > 0 ? `修复旧版碰撞残留 (${fmt(legacyCollisionSuspects)})` : '旧版碰撞残留：未检测到'; }
  }
  function repairLegacyCollision() {
    if (!ship) return false;
    const scan = shipScanLegacyCollision(ship); refreshLegacyCollisionUi(scan.count);
    if (!scan.count) { byId('shipEditStatus').textContent = '未检测到可安全判定的旧版空前景 Null 碰撞格。'; return false; }
    if (!window.confirm(`检测到 ${fmt(scan.count)} 个疑似旧版擦除残留的空前景 Null 碰撞格（包括被非 Null 格包围的空格，或仍带背景材质/液体/dungeonId 的空格）。\n\n把这些格的 collision 从 0/Null 改为 1/None，并加入待导出副本；原文件不会修改。与地图边缘连通的普通空前景 Null 无法仅凭存档可靠区分，不会自动处理。\n\n继续修复吗？`)) return false;
    pushShipEditHistory();
    let n = 0, W = ship.width;
    for (const i of scan.indices) {
      if (ship.fg[i] !== 65535 || ship.collision[i] !== 0) continue;
      const x = i % W, y = (i - x) / W, s = editableCellState(x, y); s.collision = SHIP_COLLISION_NONE;
      rememberShipCellOriginal(x, y); applyShipStateArrays(s); pendingEdits.set(shipCellKey(x, y), s); n++;
    }
    refreshAfterShipEdits();
    refreshLegacyCollisionUi(0);
    byId('shipEditStatus').textContent = `已修复 ${fmt(n)} 个旧版空前景 Null 碰撞格 → None(1)，已加入待导出副本；Ctrl+Z 可撤销。`;
    setShipStatus(`已修复 ${fmt(n)} 个旧版擦除残留碰撞格；仍需点击“导出副本 shipworld”才会写入新文件。`);
    return n > 0;
  }

  async function loadShipFile(file, options = {}) {
    if (!file) return;
    if (window.__dungeonBootReady && window.__dungeonBootDone !== true) { try { await window.__dungeonBootReady; } catch (_) {} }
    if (isOpen() && hasUnsavedShipChanges() && !options.forceDiscard) {
      if (editBusy) { setShipStatus('正在生成导出副本，暂时不能载入其他存档。'); return; }
      if (!window.confirm(`当前飞船存档还有未导出的修改（${shipUnsavedSummary()}）。\n\n载入另一个 .shipworld 会丢弃这些内存修改，原始文件不会被改写。\n\n继续载入吗？`)) { setShipStatus('已取消载入其他存档；当前未导出的修改仍然保留。'); return; }
    }
    if (window.DungeonDebug && DungeonDebug.beginShipTilesetIsolation) DungeonDebug.beginShipTilesetIsolation();
    closeShipDepToast(); if (shipDepNoticeTimer) { clearTimeout(shipDepNoticeTimer); shipDepNoticeTimer = 0; } shipDepNoticeParts = null;
    if (!/\.shipworld$/i.test(file.name)) { setShipStatus(`请选择 .shipworld 文件（你选的是 ${file.name}）。`); return; }
    // Large read-only ship tables (~12 MiB raw together) are only needed after entering ship mode.
    // Load them on first ship open to keep dungeon startup lean; failure must not block parsing.
    try { await ensureShipRuntimeData(); } catch (e) { console.warn('Ship runtime data lazy load failed', e); }
    currentShipFile = file; selectedCell = null; pendingEdits.clear(); shipSourceBytes = null; editBusy = false; autoArtBindings = null; autoArtStats = null; staticArtAllowed = false; shipSha = ''; pickedEntity = null; pickCandidates = []; resetShipEditSession();
    const seq = ++loadSeq; cancelInteraction(); cancelSceneJob(); sceneKey = ''; structureBackground = null; structureBgOriginal = null; structureBgBlank = false; overlay.hidden = false; window.__shipViewerOpen = true; document.body.classList.add('ship-view-open'); window.DungeonUI?.setRightPanelOpen?.(false); setDungeonBackgroundIsolation(true); setShipInspectorOpen(false);
    textureCache = new Map(); texturePending = new Set(); textureWantedNames = new Set(); objectArtImages = new Map(); objectArtPending = new Set();
    byId('shipFileLabel').textContent = file.name; setBusy(true);
    ship = null; bitmap = null; hover = null; drag = null; resetInfo();
    setEmpty('正在读取 shipworld…', '准备读取本地文件…', false); setShipStatus('P1 副本编辑：正在解析本地 .shipworld（原文件只读，改动只存内存）。');
    scheduleDraw();
    try {
      const buffer = await file.arrayBuffer();
      if (seq !== loadSeq) return;
      shipSourceBytes = new Uint8Array(buffer);
      const doc = await lib.loadShipWorld(buffer, { fileName: file.name, deferEntities: true, onProgress: (p) => {
        if (seq !== loadSeq) return;
        const pct = p.total ? Math.min(100, Math.round(p.value / p.total * 100)) : 0;
        setShipStatus(`${p.text} · ${pct}%`); byId('shipEmptyText').textContent = `${p.text} · ${pct}%`;
      } });
      if (seq !== loadSeq) return;
      const rawEntitySource = doc._entitySource;
      ship = doc; view.flipY = true; view.showBg = true; view.showFg = true; view.showEntities = true; view.useTextures = true; view.showObjects = true; view.showOverrides = false; view.showStructure = false; view.showStructureBg = true; view.activeLayer = 'fg'; shipLayerSelection = ['fg']; structureBgOriginal = JSON.parse(JSON.stringify((doc.metadata.centralStructure && doc.metadata.centralStructure.backgroundOverlays) || [])); structureBgBlank = false; buildCollisionOverrideMask(doc); buildEntityIndex(doc); markShipClean();
      const legacyScan = shipScanLegacyCollision(doc); refreshLegacyCollisionUi(legacyScan.count);
      const legacyNotice = legacyScan.count > 0 ? ` · ⚠ 检测到 ${fmt(legacyScan.count)} 个疑似旧版空前景 Null 碰撞残留（见右侧修复按钮）` : '';
      byId('shipFlipY').checked = view.flipY; byId('shipShowBg').checked = view.showBg; byId('shipShowFg').checked = view.showFg; byId('shipShowEntities').checked = view.showEntities; byId('shipUseTextures').checked = view.useTextures; byId('shipShowOverrides').checked = view.showOverrides; byId('shipShowObjects').checked = view.showObjects; byId('shipShowStructure').checked = view.showStructure; byId('shipShowStructureBg').checked = view.showStructureBg; shipSyncLayerButtons(); syncStructureBgBlankUi(); syncShipToolButtons();
      setBusy(false); hideEmpty(); summarize(doc); updateCellInfo(); buildBitmap(); ensureMaterialOptions(); updateEditSelection();
      if (legacyScan.count > 0) byId('shipEditStatus').textContent = `⚠ 检测到 ${fmt(legacyScan.count)} 个疑似旧版擦除残留的空前景 Null 碰撞格；可点“修复旧版碰撞残留”加入待导出副本（原文件不改）。`;
      fitShipView(); drawShip();
      prepareShipTextures(doc);
      requestAnimationFrame(() => { if (seq !== loadSeq || ship !== doc) return; fitShipView(); drawShip(); });
      setShipStatus(`已载入 ${file.name} · ${doc.width}×${doc.height} · 瓦片 ${Math.round(doc.tileElapsedMs)}ms · ${fmt(doc.tileRegionCount)} tile regions · 实体后台解析中…${legacyNotice} · Ctrl+滚轮缩放 / 空格+左键或中键拖动平移 / Esc 取消当前操作。`);
  renderShipPalette();
      lib.loadShipEntities(doc, { onProgress: (p) => {
        if (seq !== loadSeq || ship !== doc) return;
        const pct = p.total ? Math.min(100, Math.round(p.value / p.total * 100)) : 0;
        byId('shipEntityInfo').textContent = `${p.text} · ${pct}%`;
      } }).then(async (loaded) => {
        if (seq !== loadSeq || ship !== doc) return;
        buildEntityIndex(doc); summarize(doc); updateCellInfo();
        await runAutoArtForShip(doc, rawEntitySource, buffer, seq);
        if (seq !== loadSeq || ship !== doc) return;
        preloadShipObjectArt(); scheduleDraw(); renderShipPalette();
        setShipStatus(`已载入 ${file.name} · ${doc.width}×${doc.height} · 瓦片 ${Math.round(doc.tileElapsedMs)}ms · ${fmt(doc.tileRegionCount)} tile regions · 实体 ${fmt(doc.entityStats.total)}（${Math.round(doc.entityElapsedMs)}ms）${legacyNotice} · Ctrl+滚轮缩放 / 空格+左键或中键拖动平移 / Esc 取消当前操作。`);
      }).catch((err) => {
        if (seq !== loadSeq || ship !== doc) return;
        byId('shipEntityInfo').textContent = `实体后台解析失败：${err && err.message || err}`;
        setShipStatus('实体解析失败，tile 和材质预览已就绪（只读）。');
      });
    } catch (err) {
      if (seq !== loadSeq) return;
      ship = null; bitmap = null; shipSourceBytes = null; pendingEdits.clear(); selectedCell = null; pickedEntity = null; pickCandidates = []; resetShipEditSession(); setBusy(false); updateEditSelection(); setEmpty('shipworld 读取失败', String(err && err.message || err), true);
      setShipStatus('读取失败：未修改原文件，也不会写回。请确认这是 Starbound 的 BTreeDB5 / World4 .shipworld 存档。'); scheduleDraw();
    }
  }

  function openPicker() { byId('shipInput').click(); }
  // Enter ship mode without forcing a file picker: show the empty ship workspace first.
  let shipOpening = false;
async function openShipView() {
    if (isOpen() || shipOpening) return;
    shipOpening = true;
    if (window.__dungeonBootReady && window.__dungeonBootDone !== true) { try { await window.__dungeonBootReady; } catch (_) {} }
    shipOpening = false;
    if (isOpen()) return;
    if (window.DungeonDebug && DungeonDebug.beginShipTilesetIsolation) DungeonDebug.beginShipTilesetIsolation();
    loadSeq++; cancelInteraction(); cancelSceneJob(); sceneKey = '';
    overlay.hidden = false; window.__shipViewerOpen = true; document.body.classList.add('ship-view-open'); window.DungeonUI?.setRightPanelOpen?.(false); setDungeonBackgroundIsolation(true); setShipInspectorOpen(false);
    ship = null; bitmap = null; hover = null; drag = null; selectedCell = null; pickedEntity = null; pickCandidates = []; pendingEdits.clear(); shipSourceBytes = null; currentShipFile = null; editBusy = false; autoArtBindings = null; autoArtStats = null; staticArtAllowed = true; shipSha = ''; resetShipEditSession();
    setBusy(false); resetInfo(); updateEditSelection();
    byId('shipFileLabel').textContent = '未选择 .shipworld';
    setEmpty('还没有飞船存档', '先选择一个 .shipworld 文件。原文件只读，改动只在内存，导出为新的 .shipworld 副本。', true);
    setShipStatus('飞船预览：请选择 .shipworld 文件。原文件只读；改动只在内存，导出为新副本。');
    scheduleDraw();
  }

  function closeShipViewer() {
    if (!isOpen()) return; loadSeq++;
    if (window.DungeonDebug && DungeonDebug.endShipTilesetIsolation) DungeonDebug.endShipTilesetIsolation();
    if (window.ShipWorldTextures && ShipWorldTextures.invalidateMaterialPreviewLookup) ShipWorldTextures.invalidateMaterialPreviewLookup(); cancelInteraction(); cancelSceneJob(); sceneKey = ''; overlay.hidden = true; window.__shipViewerOpen = false; document.body.classList.remove('ship-view-open'); setDungeonBackgroundIsolation(false); setShipInspectorOpen(false); spaceDown = false; canvas.style.cursor = '';
    ship = null; bitmap = null; hover = null; drag = null; selectedCell = null; pickedEntity = null; pickCandidates = []; pendingEdits.clear(); shipSourceBytes = null; currentShipFile = null; editBusy = false; autoArtBindings = null; autoArtStats = null; staticArtAllowed = true; shipSha = ''; resetShipEditSession(); setBusy(false); updateEditSelection();
    setShipStatus('P1 副本编辑：原文件只读；改动只在内存，导出为新的 .shipworld 副本。');
  }

  byId('shipInput').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) loadShipFile(f); });
  const shipModPakInput = byId('shipModPakInput'); if (shipModPakInput) shipModPakInput.addEventListener('change', async (e) => { const fs = [...(e.target.files || [])]; e.target.value = ''; if (fs.length) await addShipModPaks(fs); });
  const shipModPakBtn = byId('shipModPakBtn'); if (shipModPakBtn && shipModPakInput) shipModPakBtn.onclick = () => shipModPakInput.click();
  const shipModDirInput = byId('shipModDirInput'); if (shipModDirInput) shipModDirInput.addEventListener('change', async (e) => { const fs = [...(e.target.files || [])].filter(f => /\.pak$/i.test(f.name)); e.target.value = ''; if (fs.length) await addShipModPaks(fs); });
  const shipModDirBtn = byId('shipModDirBtn'); if (shipModDirBtn && shipModDirInput) shipModDirBtn.onclick = () => shipModDirInput.click();
  const openShipBtn = document.getElementById('openShipBtn'); if (openShipBtn) openShipBtn.addEventListener('click', openPicker);
  byId('shipChooseBtn').onclick = openPicker;
  const shipDepToastLog = byId('shipDepToastLog'); if (shipDepToastLog) shipDepToastLog.onclick = () => { closeShipDepToast(); const lb = byId('logMenuBtn'); if (lb) lb.click(); };
  const shipDepToastClose = byId('shipDepToastClose'); if (shipDepToastClose) shipDepToastClose.onclick = closeShipDepToast;
  const shipLogBtn = byId('shipLogBtn'); if (shipLogBtn) shipLogBtn.onclick = () => { const lb = byId('logMenuBtn'); if (lb) lb.click(); };
  const shipHelpShortcuts = byId('shipHelpShortcuts'); if (shipHelpShortcuts) shipHelpShortcuts.onclick = () => { setShipStatus('快捷键：B画笔 E橡皮 V选择 L直线 R矩形 F填充 I取色 Q检查 / Ctrl+Z撤销 Ctrl+Y重做 / Ctrl+C复制 Ctrl+V粘贴 Ctrl+A全选 Delete清除选区 / 瓦片复制后 X水平翻转 Y垂直翻转 / Ctrl+滚轮缩放 / 空格+左键或中键平移 / Esc取消当前选择或操作；有未导出修改时不会直接关闭。'); };
  const shipOpenAnotherBtn = byId('shipOpenAnotherBtn'); if (shipOpenAnotherBtn) shipOpenAnotherBtn.onclick = openPicker;
  const shipInspectorToggleBtn = byId('shipInspectorToggleBtn'); if (shipInspectorToggleBtn) shipInspectorToggleBtn.onclick = () => setShipInspectorOpen(!document.body.classList.contains('ship-side-open'));
  setShipInspectorOpen(false);
  window.addEventListener('resize', () => setShipInspectorOpen(document.body.classList.contains('ship-side-open')));
  const shipMenuSelectTool = byId('shipMenuSelectTool'); if (shipMenuSelectTool) shipMenuSelectTool.onclick = () => setShipTool('select');
  for (const b of document.querySelectorAll('.ship-menubar [data-target]')) b.onclick = () => { const el = byId(b.dataset.target); if (el) el.click(); };
  byId('shipCloseBtn').onclick = () => requestCloseShipViewer('关闭飞船编辑');
  byId('shipFitBtn').onclick = () => { fitShipView(); drawShip(); };
  byId('shipZoomInBtn').onclick = () => centerZoom(1.25);
  byId('shipZoomOutBtn').onclick = () => centerZoom(0.8);
  byId('shipFlipY').onchange = (e) => { view.flipY = e.target.checked; if (ship) { templateLayers = null; buildBitmap(); buildEntityIndex(ship); fitShipView(); } };
  byId('shipShowBg').onchange = (e) => { view.showBg = e.target.checked; if (ship) { buildBitmap(); scheduleDraw(); } };
  byId('shipShowFg').onchange = (e) => { view.showFg = e.target.checked; if (ship) { buildBitmap(); scheduleDraw(); } };
  byId('shipShowEntities').onchange = (e) => { view.showEntities = e.target.checked; scheduleDraw(); };
  byId('shipShowObjects').onchange = (e) => { view.showObjects = e.target.checked; scheduleDraw(); };
  function setShipActiveLayer(name) {
    if (name !== view.activeLayer) { shipTileSelection = null; shipMarquee = null; shipShape = null; shipSelectionMove = null; shipSelectPending = null; shipObjectPending = null; shipObjectMarquee = null; }
    view.activeLayer = name;
    shipLayerSelection = (name === 'fg' || name === 'bg') ? [name] : [];
    shipSyncLayerButtons();
    syncShipToolButtons(); renderShipPalette(); scheduleDraw();
  }
  function toggleShipTileLayerSelection(name) {
    if (!ship || (name !== 'fg' && name !== 'bg')) return;
    let names = shipSelectedTileLayerNames();
    if (names.includes(name)) {
      if (names.length <= 1) { setShipStatus('至少保留一个选中的瓦片层（前景或背景）。'); return; }
      names = names.filter((n) => n !== name);
      if (view.activeLayer === name) view.activeLayer = names[0];
    } else {
      names.push(name);
      if (view.activeLayer !== 'fg' && view.activeLayer !== 'bg') view.activeLayer = name;
    }
    shipLayerSelection = names;
    if (shipTileSelection) shipSetTileSelectionMask(shipTileSelection.mask, names);
    shipSyncLayerButtons(); syncShipToolButtons(); renderShipPalette(); scheduleDraw();
    setShipStatus(`选中瓦片层 (${names.length})：${names.join(' + ')} · 主层 ${view.activeLayer}；Shift+单击可继续加选/减选`);
  }
  function toggleAllShipTileLayers() {
    if (!ship) { setShipStatus('先载入 .shipworld 再选择图层。'); return false; }
    const names = shipSelectedTileLayerNames();
    const all = names.includes('fg') && names.includes('bg');
    if (all) {
      const keep = (view.activeLayer === 'fg' || view.activeLayer === 'bg') ? view.activeLayer : (names[0] || 'fg');
      view.activeLayer = keep; shipLayerSelection = [keep];
      if (shipTileSelection) shipSetTileSelectionMask(shipTileSelection.mask, shipLayerSelection);
      setShipStatus(`已取消全选瓦片层，仅保留 ${keep} 为活动层。`);
    } else {
      if (view.activeLayer !== 'fg' && view.activeLayer !== 'bg') setShipActiveLayer('fg');
      shipLayerSelection = ['fg', 'bg'];
      if (shipTileSelection) shipSetTileSelectionMask(shipTileSelection.mask, shipLayerSelection);
      setShipStatus('已选择全部瓦片层：fg + bg（前景 + 背景）。Ctrl+A 仍是全选当前选中层的瓦片格。');
    }
    shipSyncLayerButtons(); syncShipToolButtons(); renderShipPalette(); scheduleDraw();
    return true;
  }
  for (const b of document.querySelectorAll('.ship-layer-select')) b.addEventListener('click', (e) => { if (e.shiftKey && (b.dataset.layer === 'fg' || b.dataset.layer === 'bg')) toggleShipTileLayerSelection(b.dataset.layer); else setShipActiveLayer(b.dataset.layer); });
  const shipLayerSelectAllBtn = byId('shipLayerSelectAll'); if (shipLayerSelectAllBtn) shipLayerSelectAllBtn.onclick = toggleAllShipTileLayers;
  function syncStructureBgBlankUi() {
    const row = byId('shipStructureBgRow'), btn = byId('shipStructureBgBlankBtn'), sel = row && row.querySelector('.ship-layer-select'), cb = byId('shipShowStructureBg'); if (!row) return;
    const hasOrig = !!(structureBgOriginal && structureBgOriginal.length);
    row.classList.toggle('is-blank', structureBgBlank);
    if (sel) sel.disabled = structureBgBlank;
    if (cb) { cb.disabled = structureBgBlank; cb.checked = !structureBgBlank && view.showStructureBg; }
    if (btn) { btn.textContent = structureBgBlank ? '恢复' : '空置'; btn.disabled = !structureBgBlank && !hasOrig; btn.title = structureBgBlank ? '恢复加载时原版 backgroundOverlays 并写回存档' : (hasOrig ? '空置：导出时删除 centralStructure.backgroundOverlays 字段' : '这艘船没有 backgroundOverlays'); }
  }
  async function toggleStructureBgBlank() {
    if (!ship) return;
    if (!structureBgBlank) {
      if (!structureBgOriginal || !structureBgOriginal.length) return;
      if (view.activeLayer === 'structureBg') setShipActiveLayer('fg');
      structureBgBlank = true; view.showStructureBg = false; structureBackground = null;
      if (ship.metadata.centralStructure) delete ship.metadata.centralStructure.backgroundOverlays;
    } else {
      structureBgBlank = false; view.showStructureBg = true;
      if (ship.metadata.centralStructure) ship.metadata.centralStructure.backgroundOverlays = JSON.parse(JSON.stringify(structureBgOriginal || []));
      structureBackground = null; await loadStructureBackground(ship);
    }
    syncStructureBgBlankUi(); syncShipToolButtons(); sceneKey = ''; scheduleDraw();
  }
  byId('shipShowStructure').onchange = (e) => { view.showStructure = e.target.checked; scheduleDraw(); };
  byId('shipShowStructureBg').onchange = (e) => { view.showStructureBg = e.target.checked; sceneKey = ''; scheduleDraw(); };
  byId('shipStructureBgBlankBtn').onclick = () => toggleStructureBgBlank();
  byId('shipUseTextures').onchange = (e) => { view.useTextures = e.target.checked; scheduleDraw(); };
  byId('shipShowOverrides').onchange = (e) => { view.showOverrides = e.target.checked; if (view.showOverrides) buildCollisionOverrideMask(ship); scheduleDraw(); };
  const shipShowLightPreviewEl = byId('shipShowLightPreview'); if (shipShowLightPreviewEl) shipShowLightPreviewEl.onchange = () => { shipShowLightPreview = !!shipShowLightPreviewEl.checked; syncShipLightPreviewControls(); scheduleDraw(); setShipStatus(shipShowLightPreview ? `ship 光源预览已开启：${shipLightPreviewTime === 'day' ? '白天' : '夜晚'}（按原版灯光参数近似，仅预览，不写入 shipworld）` : 'ship 光源预览已关闭。'); };
  const shipLightPreviewTimeEl = byId('shipLightPreviewTime'); if (shipLightPreviewTimeEl) shipLightPreviewTimeEl.onchange = () => { shipLightPreviewTime = shipLightPreviewTimeEl.value === 'day' ? 'day' : 'night'; if (shipShowLightPreview) { scheduleDraw(); setShipStatus(`ship 光源预览：${shipLightPreviewTime === 'day' ? '白天' : '夜晚'}`); } };
  byId('shipGoBtn').onclick = () => goToCell(byId('shipGoX').value, byId('shipGoY').value);
  byId('shipStartBtn').onclick = () => { const p = ship?.metadata?.playerStart; if (p) goToCell(p[0], p[1], { zoom: 4 }); };
  byId('shipGoX').addEventListener('keydown', (e) => { if (e.key === 'Enter') byId('shipGoBtn').click(); });
  byId('shipGoY').addEventListener('keydown', (e) => { if (e.key === 'Enter') byId('shipGoBtn').click(); });
  const shipOrderTopBtn = byId('shipOrderTop'); if (shipOrderTopBtn) shipOrderTopBtn.onclick = () => setShipOrderForPicked('top');
  const shipOrderBottomBtn = byId('shipOrderBottom'); if (shipOrderBottomBtn) shipOrderBottomBtn.onclick = () => setShipOrderForPicked('bottom');
  const shipOrderClearBtn = byId('shipOrderClear'); if (shipOrderClearBtn) shipOrderClearBtn.onclick = () => setShipOrderForPicked('');
  const shipEntityMoveBtn = byId('shipEntityMoveBtn'); if (shipEntityMoveBtn) shipEntityMoveBtn.onclick = shipMovePickedEntity;
  const shipEntityDeleteBtn = byId('shipEntityDeleteBtn'); if (shipEntityDeleteBtn) shipEntityDeleteBtn.onclick = shipDeletePickedEntity;
  const shipEntityApplyPropsBtn = byId('shipEntityApplyProps'); if (shipEntityApplyPropsBtn) shipEntityApplyPropsBtn.onclick = shipApplyObjectProperties;
  const shipEntityRawLoadBtn = byId('shipEntityRawLoad'); if (shipEntityRawLoadBtn) shipEntityRawLoadBtn.onclick = shipLoadRawEntityJson;
  const shipEntityRawApplyBtn = byId('shipEntityRawApply'); if (shipEntityRawApplyBtn) shipEntityRawApplyBtn.onclick = shipApplyRawEntityJson;
  const shipMonsterFieldsLoadBtn = byId('shipMonsterFieldsLoad'); if (shipMonsterFieldsLoadBtn) shipMonsterFieldsLoadBtn.onclick = shipLoadMonsterFields;
  const shipMonsterFieldsApplyBtn = byId('shipMonsterFieldsApply'); if (shipMonsterFieldsApplyBtn) shipMonsterFieldsApplyBtn.onclick = shipApplyMonsterFields;
  const shipMonsterPreviewClipSel = byId('shipMonsterPreviewClip'); if (shipMonsterPreviewClipSel) shipMonsterPreviewClipSel.addEventListener('change', () => { shipMonsterPreviewClip = shipMonsterPreviewClipSel.value || ''; shipMonsterAnimSlot = -1; ensureShipMonsterAnimation(); scheduleDraw(); });
  const shipEntityStructuredLoadBtn = byId('shipEntityStructuredLoad'); if (shipEntityStructuredLoadBtn) shipEntityStructuredLoadBtn.onclick = shipLoadStructuredFields;
  const shipEntityStructuredApplyBtn = byId('shipEntityStructuredApply'); if (shipEntityStructuredApplyBtn) shipEntityStructuredApplyBtn.onclick = shipApplyStructuredFields;
  const shipEntityCopyBtn = byId('shipEntityCopyBtn'); if (shipEntityCopyBtn) shipEntityCopyBtn.onclick = shipCopyPickedObject;
  const shipEntityDuplicateBtn = byId('shipEntityDuplicateBtn'); if (shipEntityDuplicateBtn) shipEntityDuplicateBtn.onclick = shipDuplicatePickedEntity;
  updateShipEntityClipboardStatus();
  updateShipPickInfo();
  const shipPlayerInput = byId('shipPlayerInput'); if (shipPlayerInput) shipPlayerInput.addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) loadShipPlayerFile(f); });
  const shipPlayerExportBtn = byId('shipPlayerExport'); if (shipPlayerExportBtn) shipPlayerExportBtn.onclick = exportShipPlayer;
  const shipPlayerClearBtn = byId('shipPlayerClear'); if (shipPlayerClearBtn) shipPlayerClearBtn.onclick = clearShipPlayer;

  canvas.addEventListener('wheel', (e) => { if (!ship || !e.ctrlKey) return; e.preventDefault(); e.stopPropagation(); zoomAt(pointInCanvas(e).x, pointInCanvas(e).y, e.deltaY < 0 ? 1.25 : 0.8); }, { passive: false });
  canvas.addEventListener('pointerdown', (e) => {
    if (!ship) return;
    const panGesture = e.button === 1 || (e.button === 0 && spaceDown);
    if (!panGesture) {
      if (e.button === 0) {
        if (shipRenderExportMode) {
          const pt = pointInCanvas(e), cx = Math.max(0, Math.min(ship.width - 1, Math.floor((pt.x - view.ox) / view.scale))), cy = Math.max(0, Math.min(ship.height - 1, Math.floor((pt.y - view.oy) / view.scale)));
          shipRenderExportStart = { x: cx, y: cy }; shipRenderExportRect = { x0: cx, y0: cy, x1: cx, y1: cy, w: 1, h: 1 }; shipRenderExportPointer = e.pointerId;
          try { canvas.setPointerCapture(e.pointerId); } catch (_) {} scheduleDraw(); e.preventDefault(); return;
        }
        if (shipWireMode) {
          const pt = pointInCanvas(e); shipWireHover = shipWireNodeAtPoint(pt.x, pt.y, shipWirePending ? 'in' : null); shipWirePointerDown(pt.x, pt.y, e); e.preventDefault(); return;
        }
        updateHoverFromEvent(e);
        if (hover) {
          if (view.activeLayer === 'structure' && view.showStructure && ['paint', 'erase'].includes(shipActiveTool) && clearStructureAt(hover.x, hover.y)) { e.preventDefault(); return; }
          shipPointerDown(hover, e, pointInCanvas(e));
          if (shipStroke || shipMarquee || shipShape || shipSelectionMove || shipSelectPending || shipObjectPending || shipObjectMarquee) { shipGesturePointer = e.pointerId; try { canvas.setPointerCapture(e.pointerId); } catch (_) {} }
        }
        e.preventDefault(); return;
      }
      return;
    }
    drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy }; try { canvas.setPointerCapture(e.pointerId); } catch (_) {} canvas.classList.add('ship-dragging'); e.preventDefault();
  });
  canvas.addEventListener('pointermove', (e) => {
    shipShiftHeld = !!e.shiftKey; shipShiftSnap = !!(e.ctrlKey || e.metaKey);
    if (drag && drag.pointerId === e.pointerId) { view.ox = drag.ox + e.clientX - drag.x; view.oy = drag.oy + e.clientY - drag.y; beginFastInteraction(); scheduleDraw(); return; }
    if (shipRenderExportMode) {
      if (shipRenderExportPointer === e.pointerId && shipRenderExportStart) {
        const pt = pointInCanvas(e), cx = Math.max(0, Math.min(ship.width - 1, Math.floor((pt.x - view.ox) / view.scale))), cy = Math.max(0, Math.min(ship.height - 1, Math.floor((pt.y - view.oy) / view.scale)));
        shipRenderExportRect = window.StarboundRenderExport.cellRect(shipRenderExportStart, { x: cx, y: cy }, { w: ship.width, h: ship.height }); scheduleDraw();
      }
      return;
    }
    if (shipWireMode) {
      const pt = pointInCanvas(e), h = shipWireNodeAtPoint(pt.x, pt.y, shipWirePending ? 'in' : null);
      const oldKey = shipWireHover ? shipWireNodeKey(shipWireHover) : '', newKey = h ? shipWireNodeKey(h) : '';
      if (oldKey !== newKey) { shipWireHover = h; scheduleDraw(); }
      return;
    }
    if (shipGesturePointer === e.pointerId) { updateHoverFromEvent(e); if (hover) shipPointerMoveEdit(hover); return; }
    updateHoverFromEvent(e);
  });
  function endDrag(e) {
    if (shipRenderExportMode && e && shipRenderExportPointer === e.pointerId) {
      shipRenderExportPointer = null; shipRenderExportStart = null; try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
      if (e.type === 'pointercancel' || !shipRenderExportRect) { cancelShipRenderExportSelection(); return; }
      scheduleDraw(); openShipRenderExportDialog(shipRenderExportRect); return;
    }
    if (e && shipGesturePointer === e.pointerId) { shipGesturePointer = null; try { canvas.releasePointerCapture(e.pointerId); } catch (_) {} updateHoverFromEvent(e); shipPointerUpEdit(e); scheduleDraw(); return; }
    if (!drag || (e && drag.pointerId !== e.pointerId)) return; try { canvas.releasePointerCapture(drag.pointerId); } catch (_) {} drag = null; canvas.classList.remove('ship-dragging'); if (e) updateHoverFromEvent(e);
  }
  canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', () => { if (drag) return; hover = null; if (shipWireMode) shipWireHover = null; updateCellInfo(); scheduleDraw(); });
  canvas.addEventListener('contextmenu', (e) => {
    if (!ship) return;
    if (shipWireMode) { e.preventDefault(); const pt = pointInCanvas(e); shipWirePointerDown(pt.x, pt.y, { button: 2 }); }
    else if (shipRenderExportMode) { e.preventDefault(); cancelShipRenderExportSelection(); }
  });
  window.addEventListener('keydown', (e) => {
    if (!isOpen()) return;
    const editing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(String(e.target?.tagName || '').toUpperCase());
    if (window.StarboundRenderExport?.isOpen()) { if (e.key === 'Escape') { e.preventDefault(); window.StarboundRenderExport.cancelDialog(); } e.stopImmediatePropagation(); return; }
    if (shipRenderExportMode) { e.stopImmediatePropagation(); if (e.key === 'Escape') { e.preventDefault(); cancelShipRenderExportSelection(); } return; }
    if (!editing && e.key === 'Shift' && !shipShiftHeld) { shipShiftHeld = true; scheduleDraw(); }
    if (!editing && (e.key === 'Control' || e.key === 'Meta') && !shipShiftSnap) { shipShiftSnap = true; scheduleDraw(); }
    if (e.code === 'Space' && !editing) { e.preventDefault(); if (!spaceDown) { spaceDown = true; canvas.style.cursor = 'grab'; } }
    if (shipWireMode) {
      const k = String(e.key || '').toLowerCase();
      if (k === 'escape') { e.preventDefault(); if (shipWirePending) { shipWirePending = null; shipWireHover = null; setShipStatus('已取消待接线。'); scheduleDraw(); } else exitShipWireMode(); e.stopImmediatePropagation(); return; }
      if ((k === 'delete' || k === 'backspace') && !editing) { e.preventDefault(); void shipWireDeleteSelected(); e.stopImmediatePropagation(); return; }
      if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { e.preventDefault(); if (shipEditUndo.length > shipWireHistoryBase) { shipWirePending = null; shipWireSelected = null; undoShipEdit(); setShipStatus('已撤销接线编辑。'); } else setShipStatus('接线模式中没有可撤销的接线；进入前的编辑不会被撤销。'); e.stopImmediatePropagation(); return; }
      if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); if (shipEditRedo.length) { shipWirePending = null; shipWireSelected = null; redoShipEdit(); setShipStatus('已重做接线编辑。'); } e.stopImmediatePropagation(); return; }
      if (e.ctrlKey || e.metaKey || e.key === 'Shift' || e.key === 'Control' || e.key === 'Meta' || e.code === 'Space') { e.stopImmediatePropagation(); return; }
      if (!editing) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    }
    if (!editing) {
      const k = String(e.key || '').toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (k === 'z') { e.preventDefault(); if (e.shiftKey) redoShipEdit(); else undoShipEdit(); }
        else if (k === 'y') { e.preventDefault(); redoShipEdit(); }
        else if (k === 'a') { e.preventDefault(); shipSelectAllTiles(); }
        else if (k === 'c') { e.preventDefault(); shipCopySelectionOrEntity(); }
        else if (k === 'v') { e.preventDefault(); shipPasteClipboardAuto(); }
      } else {
        const toolByKey = { b: 'paint', e: 'erase', v: 'select', l: 'line', r: 'rect', f: 'fill', i: 'eyedropper', q: 'inspect' };
        if (toolByKey[k]) { e.preventDefault(); setShipTool(toolByKey[k]); }
        else if ((k === 'x' || k === 'y') && shipClipboardKind === 'tile' && shipClipboard) { e.preventDefault(); shipFlipTileClipboard(k === 'x' ? 'h' : 'v'); }
        else if (k === 'g') { e.preventDefault(); toggleShipGrid(); }
        else if (k === '0') { e.preventDefault(); fitShipView(); }
        else if (k === 'delete' || k === 'backspace') { e.preventDefault(); if (shipTileSelection) shipDeleteTileSelection(); else if (pickedEntity) shipDeletePickedEntity(); }
        else if (k === 'escape') {
          e.preventDefault();
          if (document.body.classList.contains('ship-side-open')) { setShipInspectorOpen(false); byId('shipInspectorToggleBtn')?.focus(); e.stopImmediatePropagation(); return; }
          const hadInteraction = !!(shipPalettePlacement || shipTileSelection || shipMarquee || shipShape || shipSelectionMove || shipSelectPending || shipObjectPending || shipObjectMarquee || pickedEntity || pickCandidates.length || shipSelectedEntities.length);
          shipPalettePlacement = false; shipTileSelection = null; shipMarquee = null; shipShape = null; shipSelectionMove = null; shipSelectPending = null; shipObjectPending = null; shipObjectMarquee = null; pickedEntity = null; pickCandidates = []; shipSelectedEntities = []; updateShipPickInfo(); refreshShipOrderPicker(); scheduleDraw();
          if (hadInteraction) { setShipStatus('已取消当前选择/操作；未导出的存档修改仍然保留。'); e.stopImmediatePropagation(); return; }
          if (hasUnsavedShipChanges()) { setShipStatus(`飞船有未导出的修改（${shipUnsavedSummary()}）。Esc 不会关闭存档；请先导出副本，或点击关闭按钮并确认丢弃。`); e.stopImmediatePropagation(); return; }
          closeShipViewer(true); e.stopImmediatePropagation(); return;
        }
      }
    }
    e.stopImmediatePropagation();
  }, true);
  window.addEventListener('keyup', (e) => { if (!isOpen()) return; if (e.code === 'Space' && spaceDown) { spaceDown = false; canvas.style.cursor = shipToolCursor(); e.stopImmediatePropagation(); } }, true);
  window.addEventListener('keyup', (e) => { if (!isOpen()) return; if (e.key === 'Shift') { shipShiftHeld = false; scheduleDraw(); } if (e.key === 'Control' || e.key === 'Meta') { shipShiftSnap = false; scheduleDraw(); } }, true);
  window.addEventListener('blur', () => { if (spaceDown) { spaceDown = false; canvas.style.cursor = shipToolCursor(); } shipShiftHeld = false; shipShiftSnap = false; scheduleDraw(); });
  window.addEventListener('beforeunload', (e) => { if (isOpen() && hasUnsavedShipChanges()) { e.preventDefault(); e.returnValue = ''; } });
  new ResizeObserver(() => { if (isOpen()) scheduleDraw(); }).observe(stage);
  overlay.addEventListener('dragover', (e) => { e.preventDefault(); });
  overlay.addEventListener('drop', (e) => { e.preventDefault(); const f = [...(e.dataTransfer?.files || [])].find((x) => /\.shipworld$/i.test(x.name)); if (f) loadShipFile(f); else setShipStatus('请拖入 .shipworld 存档。'); });
  for (const b of document.querySelectorAll('#shipCanvasToolbar [data-ship-tool]')) b.onclick = () => setShipTool(b.dataset.shipTool);
  for (const b of document.querySelectorAll('#shipFillMode [data-ship-fill-mode]')) b.onclick = () => { shipFillMode = b.dataset.shipFillMode; for (const x of document.querySelectorAll('#shipFillMode [data-ship-fill-mode]')) x.classList.toggle('active', x === b); syncShipToolButtons(); setShipStatus(`填充模式：${b.title}`); };
  const shipUndoBtn = byId('shipUndoBtn'); if (shipUndoBtn) shipUndoBtn.onclick = undoShipEdit;
  const shipRedoBtn = byId('shipRedoBtn'); if (shipRedoBtn) shipRedoBtn.onclick = redoShipEdit;
  const shipSelectionCopyBtn = byId('shipSelectionCopyBtn'); if (shipSelectionCopyBtn) shipSelectionCopyBtn.onclick = () => { if (shipTileSelection || pickedEntity) void shipCopySelectionOrEntity(); else setShipStatus('复制：请先用选择工具 (V) 框选前景/背景瓦片，或点选一个实体。'); };
  const shipSelectionPasteBtn = byId('shipSelectionPasteBtn'); if (shipSelectionPasteBtn) shipSelectionPasteBtn.onclick = () => { if ((shipClipboardKind === 'object' || shipClipboardKind === 'entity') && shipObjectClipboard || shipClipboard) void shipPasteClipboardAuto(); else setShipStatus('粘贴：剪贴板为空，请先复制瓦片选区或实体。'); };
  const shipSelectionFlipHBtn = byId('shipSelectionFlipH'); if (shipSelectionFlipHBtn) shipSelectionFlipHBtn.onclick = () => shipFlipTileClipboard('h');
  const shipSelectionFlipVBtn = byId('shipSelectionFlipV'); if (shipSelectionFlipVBtn) shipSelectionFlipVBtn.onclick = () => shipFlipTileClipboard('v');
  const shipSelectionAllBtn = byId('shipSelectionAllBtn'); if (shipSelectionAllBtn) shipSelectionAllBtn.onclick = () => shipSelectAllTiles();
  const shipSelectionDeleteBtn = byId('shipSelectionDeleteBtn'); if (shipSelectionDeleteBtn) shipSelectionDeleteBtn.onclick = () => { if (!shipDeleteTileSelection()) setShipStatus('删除选区：请先在 前景/背景 层创建瓦片选区。'); };
  const shipFitViewBtn = byId('shipFitViewBtn'); if (shipFitViewBtn) shipFitViewBtn.onclick = fitShipView;
  const shipGridBtn = byId('shipGridBtn'); if (shipGridBtn) shipGridBtn.onclick = toggleShipGrid;
  const shipWireModeBtn = byId('shipWireModeBtn'); if (shipWireModeBtn) shipWireModeBtn.onclick = () => shipWireMode ? exitShipWireMode() : enterShipWireMode();
  const shipRenderExportBtn = byId('shipRenderExportBtn'); if (shipRenderExportBtn) shipRenderExportBtn.onclick = startShipRenderExport;
  const shipBrushSizeInput = byId('shipBrushSize'); if (shipBrushSizeInput) shipBrushSizeInput.oninput = () => { shipBrushSize = Number(shipBrushSizeInput.value) || 1; const e = byId('shipBrushSizeValue'); if (e) e.textContent = String(shipBrushSize); syncShipToolButtons(); };
  const shipFillEraseInput = byId('shipFillErase'); if (shipFillEraseInput) shipFillEraseInput.onchange = () => { shipFillErase = shipFillEraseInput.checked; setShipStatus(shipFillErase ? '填充擦除：开（填充按当前模式擦成空气）' : '填充擦除：关'); };
  const shipSelectionModeInput = byId('shipSelectionMode'); if (shipSelectionModeInput) shipSelectionModeInput.onchange = () => { shipSelectionMode = shipSelectionModeInput.value; };
  const shipSymmetryXInput = byId('shipSymmetryX'); if (shipSymmetryXInput) shipSymmetryXInput.onchange = () => { shipSymmetryX = shipSymmetryXInput.checked; scheduleDraw(); };
  const shipSymmetryYInput = byId('shipSymmetryY'); if (shipSymmetryYInput) shipSymmetryYInput.onchange = () => { shipSymmetryY = shipSymmetryYInput.checked; scheduleDraw(); };
  const shipShowSymmetryAxesInput = byId('shipShowSymmetryAxes'); if (shipShowSymmetryAxesInput) shipShowSymmetryAxesInput.onchange = () => { shipShowSymmetryAxes = shipShowSymmetryAxesInput.checked; scheduleDraw(); };
  const shipPaletteSearch = byId('shipPaletteSearch'); if (shipPaletteSearch) shipPaletteSearch.oninput = () => { shipPaletteQuery = shipPaletteSearch.value || ''; shipPaletteLimit = 200; renderShipPalette(); };
  const shipPaletteAllBtn = byId('shipPaletteAll'); if (shipPaletteAllBtn) shipPaletteAllBtn.onclick = () => { shipPaletteFilter = 'all'; shipPaletteLimit = 200; renderShipPalette(); };
  const shipPaletteUsedBtn = byId('shipPaletteUsed'); if (shipPaletteUsedBtn) shipPaletteUsedBtn.onclick = () => { shipPaletteFilter = 'used'; shipPaletteLimit = 200; renderShipPalette(); };
  const shipPaletteShowMore = byId('shipPaletteShowMore'); if (shipPaletteShowMore) shipPaletteShowMore.onclick = () => { shipPaletteLimit += 200; renderShipPalette(); };
  const shipPaletteShowAll = byId('shipPaletteShowAll'); if (shipPaletteShowAll) shipPaletteShowAll.onclick = () => { shipPaletteLimit = Math.max(shipPaletteLimit, 100000); renderShipPalette(); };
  const shipPaletteHost = byId('shipPalette'); if (shipPaletteHost) shipPaletteHost.onclick = (evt) => { const b = evt.target.closest('[data-ship-material]'); if (b) shipChoosePaletteMaterial(Number(b.dataset.shipMaterial)); else { const ob = evt.target.closest('[data-ship-object]'); if (ob) shipChoosePaletteObject(ob.dataset.shipObject); } };
  const shipPaletteKindMaterials = byId('shipPaletteKindMaterials'); if (shipPaletteKindMaterials) shipPaletteKindMaterials.onclick = () => setShipPaletteKind('materials');
  const shipColorNames = ['默认颜色', '红', '蓝', '绿', '黄', '橙', '粉', '黑', '白'];
  const shipColorBtns = [...document.querySelectorAll('#shipPaintColorPalette [data-variant]')];
  for (const b of shipColorBtns) b.onclick = () => { shipPaintColorVariant = Number(b.dataset.variant) || 0; for (const x of shipColorBtns) x.classList.toggle('active', x === b); const nm = byId('shipPaintColorName'); if (nm) nm.textContent = shipColorNames[shipPaintColorVariant] || '默认颜色'; const host = byId('shipPalette'), top = host ? host.scrollTop : 0; renderShipPalette(); if (host) host.scrollTop = top; updateShipPalettePreview(); setShipStatus(`原版染色：${shipColorNames[shipPaintColorVariant] || '默认颜色'}（colorVariant ${shipPaintColorVariant}）`); };

  const shipPaletteKindObjects = byId('shipPaletteKindObjects'); if (shipPaletteKindObjects) shipPaletteKindObjects.onclick = () => setShipPaletteKind('objects');
  const shipClearRecent = byId('clearShipRecentBlocks'); if (shipClearRecent) shipClearRecent.onclick = () => { shipRecentMaterials = []; saveShipRecent(); renderShipPalette(); };
  const shipColorGroupHost = byId('shipPaletteColorGroups'); if (shipColorGroupHost) shipColorGroupHost.onclick = (evt) => { const ob = evt.target.closest('[data-ship-object-group]'); if (ob) { shipPaletteObjectGroup = ob.dataset.shipObjectGroup; shipPaletteLimit = 200; renderShipPalette(); return; } const b = evt.target.closest('[data-ship-color-group]'); if (!b) return; shipPaletteColorGroup = b.dataset.shipColorGroup; shipPaletteLimit = 200; renderShipPalette(); };
  syncShipToolButtons();
  syncShipLightPreviewControls();
  renderShipPalette();
  const shipOrderPickSel = byId('shipOrderPick'); if (shipOrderPickSel) shipOrderPickSel.addEventListener('change', () => {
    const pool = pickedEntity && pickCandidates.length ? pickCandidates : (hover ? (entityByCell.get(`${hover.x},${hover.y}`) || []) : []);
    const e = pool.find((x) => shipOrderSig(x) === shipOrderPickSel.value); if (!e) return;
    pickedEntity = e; if (pickCandidates.indexOf(e) < 0) pickCandidates = pool.slice(); updateShipPickInfo(); scheduleDraw();
  });
  byId('shipEditApply').onclick = applyEditInputs;
  byId('shipEditSave').onclick = exportEditedCopy;
  byId('shipEditDiscard').onclick = discardPendingEdits;
  const shipRepairLegacyBtn = byId('shipEditRepairLegacyCollision'); if (shipRepairLegacyBtn) shipRepairLegacyBtn.onclick = () => repairLegacyCollision();
  window.ShipViewer = { isOpen, open: openShipView, close: () => closeShipViewer(true), loadFile: loadShipFile, openPicker, version: 'P1', _debug: { getShipShiftState: () => ({ held: shipShiftHeld, snap: shipShiftSnap, last: shipLastPaintPoint }), getRefreshTimings: () => shipLastRefreshTimings, getLastPatchResult: () => shipLastPatchResult, getObjectArtState: (name) => { const e=(ship?.entities||[]).find(x=>x.type==='ObjectEntity'&&x.name===name); if(!e)return {entity:false}; const o=shipObjectArtEntry(e); return {entity:true,dir:e.direction,oi:e.orientationIndex,art:!!o,layers:o?.layers?.map(L=>({img:L.img,loaded:!!objectArtImages.get(L.img)?.complete,nw:objectArtImages.get(L.img)?.naturalWidth||0,pending:objectArtPending.has(L.img)}))}; }, getSceneSmoothing: () => ({ scene: sceneCtx?.imageSmoothingEnabled, fg: sceneFgCtx?.imageSmoothingEnabled }), getShipObjectPending: () => shipObjectPending, getShipSelectedEntities: () => shipSelectedEntities.map(e => ({ type: e.type, name: e.name, x: e.x, y: e.y, slot: e.slot, sectorKey: e.sectorKey })), getSymmetryState: () => ({ x: shipSymmetryX, y: shipSymmetryY, showAxes: shipShowSymmetryAxes }), getSourceBytes: () => shipSourceBytes, getAutoArt: () => ({count: autoArtBindings ? Object.keys(autoArtBindings).length : 0, stats: autoArtStats, staticArtAllowed, shipSha, images: objectArtImages.size, autoImages: autoArtBindings ? Object.values(autoArtBindings).filter((dd) => objectArtImages.has(dd.img)).length : 0, autoPending: autoArtBindings ? Object.values(autoArtBindings).filter((dd) => objectArtPending.has(dd.img)).length : 0}), getShip: () => ship, getView: () => view, fit: fitShipView, getDrawStats: () => lastDrawStats, getSceneKey: () => sceneKey, getSceneLayered: () => sceneLayered, getRawEntitySource: () => lastRawEntitySource, getEntityOrderProbe: (names) => { const want = new Set(names || []); const arr = shipEntityDrawOrder(); const out = []; for (let i = 0; i < arr.length; i++) { const e = arr[i].e; if (want.has(e.name)) out.push({ name: e.name, x: e.x, y: e.y, index: i, layer: arr[i].layer, type: e.type }); } return out; }, getOrderOverrides: () => ({builtin: SHIP_ORDER_OBSERVED_DEFAULTS, custom: (shipSha && shipOrderOverrideStore()[shipSha]) || {}}), getShipOrderExportPlan: () => { const p = buildShipEntityOrderExportPlan(); return { sectors: p.sectors, slotsChanged: p.slotsChanged, sectorKeys: Object.keys(p.orders) }; }, setOrderOverride: (sig, mode) => setShipOrderOverride(sig, mode), getTemplateLayers: () => templateLayers, isSettling: () => settleTimer !== 0, isSceneBuilding: () => !!sceneJob, getSceneProgress: () => sceneJob ? { done: sceneJob.doneCells, total: sceneJob.total, phase: sceneJob.phase, key: sceneJob.key } : null, getPickedEntity: () => pickedEntity ? { type: pickedEntity.type, name: pickedEntity.name, x: pickedEntity.x, y: pickedEntity.y, sectorKey: pickedEntity.sectorKey, slot: pickedEntity.slot, sectorCount: pickedEntity.sectorCount } : null, getPickCandidates: () => pickCandidates.map((e) => ({ type: e.type, name: e.name, x: e.x, y: e.y, sectorKey: e.sectorKey, slot: e.slot })), getShipEntityScreenRectFor: (name, x, y) => { const e = ship && ship.entities && ship.entities.find((z) => z.name === name && z.x === x && z.y === y); return e ? shipEntityScreenRect(e) : null; }, getShipEntityHitCandidatesAtClient: (px, py) => shipEntityHitCandidatesAt(px, py).map((e) => ({ type: e.type, name: e.name, x: e.x, y: e.y })), pickShipEntityAtClientPoint: (px, py, cycle) => pickShipEntityAtPoint(px, py, { cycle: !!cycle }), setShipTool: (tool) => setShipTool(tool), getShipActiveTool: () => shipActiveTool, getShipTileSelection: () => shipTileSelection ? { layer: shipTileSelection.layer, x: shipTileSelection.x, y: shipTileSelection.y, w: shipTileSelection.w, h: shipTileSelection.h, count: shipTileSelection.count } : null, getShipEditHistory: () => ({ undo: shipEditUndo.length, redo: shipEditRedo.length }), getPendingEdits: () => [...pendingEdits.values()], getSelectedCell: () => selectedCell, selectCell: (x, y) => { if (!ship) return; selectedCell = { x, y }; updateEditSelection(); scheduleDraw(); }, applyEditInputs, exportEditedCopy } };
  Object.assign(window.ShipViewer._debug, {
    validateObjectPlacement: shipValidateObjectPlacement,
    getStrictPlacementContext: () => { const c = shipBuildPlacementContext(); return { oldSpaces: c.oldSpaces.size, objectMaterialCells: c.objectMaterialCells.size, objectCollisionCells: c.objectCollisionCells.size, approximateOldObjects: c.approxOld, missingOldVolume: c.missingOldVolume, protectedIds: [...c.protectedIds] }; },
    getOrientationPlacementReason: (name, x, y, index) => { const c = shipBuildPlacementContext(); return shipOrientationPlacementReason(c, name, index, x, y); },
    setTileSelectionRectForTest: (layer, x, y, w, h) => { const W = ship.width, mask = new Uint8Array(W * ship.height); for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (xx >= 0 && yy >= 0 && xx < W && yy < ship.height) mask[yy * W + xx] = 1; shipSetTileSelectionMask(mask, layer); scheduleDraw(); return shipTileSelection && { layer: shipTileSelection.layer, layers: shipTileSelection.layers.slice(), x: shipTileSelection.x, y: shipTileSelection.y, w: shipTileSelection.w, h: shipTileSelection.h, count: shipTileSelection.count }; },
    getTileSelectionForTest: () => shipTileSelection ? { layer: shipTileSelection.layer, layers: shipTileSelection.layers.slice(), x: shipTileSelection.x, y: shipTileSelection.y, w: shipTileSelection.w, h: shipTileSelection.h, count: shipTileSelection.count } : null,
    getSelectedTileLayersForTest: () => shipSelectedTileLayerNames(),
    moveTileSelectionForTest: (dx, dy) => { shipMoveTileSelection(dx, dy); return shipTileSelection ? { x: shipTileSelection.x, y: shipTileSelection.y, layers: shipTileSelection.layers.slice(), count: shipTileSelection.count } : null; },
    setHoverForTest: (x, y) => { hover = { x, y }; selectedCell = { x, y }; },
    getCellForTest: (x, y) => editableCellState(x, y),
    setObjectClipboardForTest: (v, kind = 'object') => { shipObjectClipboard = v; shipClipboardKind = kind; return true; },
    pasteObjectEntityAt: shipPasteObjectEntityAt,
    pasteCreatureClipboardAt: shipPasteCreatureClipboardAt,
    getWireNodes: () => shipAllWireNodes().map((n) => ({ ...shipWireNodeKeyParts(n), name: n.e.name })),
    getWireConnections: () => shipWireConnections().map((c) => ({ key: c.key, from: shipWireNodeSummary(c.from), to: shipWireNodeSummary(c.to) })),
    enterWireMode: enterShipWireMode, exitWireMode: exitShipWireMode, deleteSelectedWire: shipWireDeleteSelected,
    connectWireAt: (fx, fy, fi, tx, ty, ti) => { const nodes = shipAllWireNodes(), exy = (n) => shipEntityTilePos(n.e); const from = nodes.find((n) => n.dir === 'out' && n.index === fi && exy(n)[0] === fx && exy(n)[1] === fy), to = nodes.find((n) => n.dir === 'in' && n.index === ti && exy(n)[0] === tx && exy(n)[1] === ty); if (!from || !to) return Promise.resolve(false); return shipWireCreateConnection(from, to); },
    getWireUiState: () => ({ mode: shipWireMode, pending: shipWirePending ? shipWireNodeSummary(shipWirePending) : '', selected: shipWireSelected || '', busy: shipWireBusy }),
    getRenderExportUiState: () => ({ mode: shipRenderExportMode, rect: shipRenderExportRect ? { ...shipRenderExportRect } : null, dialogOpen: !!window.StarboundRenderExport?.isOpen() }),
    undoEdit: undoShipEdit, redoEdit: redoShipEdit,
    hasUnsavedChanges: () => hasUnsavedShipChanges(),
    legacyCollisionScan: () => shipScanLegacyCollision(ship),
    repairLegacyCollision: () => repairLegacyCollision(),
    pickEntityByTypeForTest: (type, name = '', orientationIndex = null) => { const e = ship.entities.find((x) => x.type === type && (!name || x.name === name) && (orientationIndex === null || Number(x.orientationIndex) === Number(orientationIndex))); if (!e) return null; pickedEntity = e; pickCandidates = [e]; shipSelectedEntities = [e]; updateShipPickInfo(); refreshShipOrderPicker(); scheduleDraw(); return { type: e.type, name: e.name, x: e.x, y: e.y, orientationIndex: e.orientationIndex, direction: e.direction, moveDisabled: byId('shipEntityMoveBtn').disabled, copyDisabled: byId('shipEntityCopyBtn').disabled, dupDisabled: byId('shipEntityDuplicateBtn').disabled }; },
    copyPicked: shipCopyPickedObject, duplicatePicked: shipDuplicatePickedEntity,
    movePicked: shipMovePickedEntity,
    getCreatureArtDef: (type, x, y, name) => { const e = { type, x, y, name: name || '' }; return type === 'MonsterEntity' ? (shipMonsterArtDef(e) ? JSON.parse(JSON.stringify(shipMonsterArtDef(e))) : null) : type === 'ItemDropEntity' ? (shipItemDropArtDef(e) ? JSON.parse(JSON.stringify(shipItemDropArtDef(e))) : null) : null; },
    sanitizeObjectCloneForTest: (v) => shipClearCopiedObjectWires(JSON.parse(JSON.stringify(v))).data,
    startRenderExport: startShipRenderExport, cancelRenderExportSelection: cancelShipRenderExportSelection, renderExportCanvas: shipRenderExportCanvas, openRenderExportDialog: openShipRenderExportDialog,
    getCollectShipLights: () => collectShipLights(),
    setLightPreview: (on, time) => { shipShowLightPreview = !!on; if (time === 'day' || time === 'night') shipLightPreviewTime = time; syncShipLightPreviewControls(); scheduleDraw(); return { on: shipShowLightPreview, time: shipLightPreviewTime }; }
  });
  // Top-level mode switch (dungeon <-> ship preview). The ship UI used to be a full-screen
  // overlay with no way to tell which workspace you were in; now the mode bar stays visible
  // above it and stays in sync with the real overlay state.
  (function initTopModeSwitch(){
    const db = document.getElementById('modeDungeonBtn');
    const sb = document.getElementById('modeShipBtn');
    if (!db || !sb) return;
    const sync = () => {
      const shipOpen = isOpen();
      db.classList.toggle('active', !shipOpen); sb.classList.toggle('active', shipOpen);
      db.setAttribute('aria-pressed', String(!shipOpen)); sb.setAttribute('aria-pressed', String(shipOpen));
      const hint = document.getElementById('modeHint');
      if (hint) hint.textContent = shipOpen ? '飞船预览：只读副本编辑，导出为新 .shipworld　·　关闭后回到地牢地图' : '地牢编辑：编辑 Tiled 地图　·　切到飞船预览可选择 .shipworld';
    };
    db.addEventListener('click', () => { if (isOpen()) requestCloseShipViewer('切回地牢模式'); else sync(); });
    sb.addEventListener('click', () => { if (!isOpen()) openShipView(); });
    new MutationObserver(sync).observe(overlay, { attributes: true, attributeFilter: ['hidden'] });
    sync();
  })();
})();
