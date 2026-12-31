(() => {
  'use strict';
  document.querySelectorAll('.app-badge').forEach((badge) => { badge.textContent = 'Beta 0.1.14'; });

  const $ = (id) => document.getElementById(id);
  const els = {
    canvas: $('mapCanvas'), wrap: $('canvasWrap'), hint: $('emptyHint'), status: $('status'),
    width: $('mapWidth'), height: $('mapHeight'), tileWidth: $('tileWidth'), tileHeight: $('tileHeight'),
    mapName: $('mapName'), dungeonName: $('dungeonName'), anchorName: $('anchorName'), dungeonGravity: $('dungeonGravity'), dungeonMaxRadius: $('dungeonMaxRadius'), protectedMap: $('protectedMap'), embedTilesets: $('embedTilesets'), undoBtn: $('undoBtn'), redoBtn: $('redoBtn'),
zoom: $('zoomRange'), zoomValue: $('zoomValue'), brushSize: $('brushSize'), brushSizeValue: $('brushSizeValue'), fillMode: $('fillMode'), fillModeField: $('fillModeField'), fillErase: $('fillErase'), symmetryX: $('symmetryX'), symmetryY: $('symmetryY'), showSymmetryAxes: $('showSymmetryAxes'), objectFlipH: $('objectFlipH'), paintColorName: $('paintColorName'), showGrid: $('showGrid'), showCoords: $('showCoords'), showMarkers: $('showMarkers'), showObjectBounds: $('showObjectBounds'), showLightPreview: $('showLightPreview'), lightPreviewTime: $('lightPreviewTime'), forceFullRender: $('forceFullRender'),
    layers: $('layerButtons'), layersRight: $('layerButtonsRight'), palette: $('palette'), paletteSearch: $('paletteSearch'), tilesetList: $('tilesetList'), colorGroup: $('colorGroupSelect'), paletteClassifierLabel: $('paletteClassifierLabel'), selectedPreview: $('selectedPreview'), selectedPreviewLabel: $('selectedPreviewLabel'), selectedPreviewMeta: $('selectedPreviewMeta'), selectedPreviewHelp: $('selectedPreviewHelp'),
    tilesetInfo: $('tilesetInfo'), cursorInfo: $('cursorInfo'), restoreDirBtn: $('restoreDirBtn'), inspectorEmpty: $('inspectorEmpty'), inspectorForm: $('inspectorForm'), tileInspector: $('tileInspector'),
    objectName: $('objectName'), objectX: $('objectX'), objectY: $('objectY'), objectW: $('objectW'), objectH: $('objectH'),
objectType: $('objectType'), objectNpc: $('objectNpc'), objectTypeName: $('objectTypeName'), objectMonster: $('objectMonster'), objectParameters: $('objectParameters'), objectTreasurePool: $('objectTreasurePool')
  };
let ctx = els.canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
const baseCanvas = document.createElement('canvas');
const baseCtx = baseCanvas.getContext('2d');
const viewportCanvas = $('mapViewport');
const viewportCtx = viewportCanvas.getContext('2d');
viewportCtx.imageSmoothingEnabled = false;
let largeViewportTransform = null;
let viewportSettleTimer = 0;
let viewportSettling = false;
let colorGroupRefreshTimer = 0;
let baseCacheKey = '';
let pendingBaseRegion = null;
let templateRenderOverride = null; // shipworld template draw must not inherit editor map tile size/active layer
let activeMapImages = new Set();
let pendingMapImages = new Set();
let mapImageRedrawTimer = 0;
let mapImageFallbackTimer = 0;
let templateSpriteCache = new Map();
let templateSpriteCacheMap = null;
let templateMatchCache = new WeakMap();
let lastImportedMapFile = null;
let importedModDirectorySignatures = new Set();
function clearTemplateSpriteCache() {
  templateSpriteCache.clear();
  try { window.StarboundGpuTiles?.invalidateAtlas?.(); } catch (_) {}
}
function invalidateBaseCache(clearTemplateMatches = true) { baseCacheKey = ''; pendingBaseRegion = null; if (clearTemplateMatches) templateMatchCache = new WeakMap(); }
function markActiveMapImage(img) {
  if (!img) return;
  activeMapImages.add(img);
  if (!img.complete) {
    pendingMapImages.add(img);
    if (!mapImageFallbackTimer) mapImageFallbackTimer = setTimeout(() => { mapImageFallbackTimer = 0; scheduleMapImageRedraw(); }, 2500);
  }
}
function settleMapImageLoad(img) {
  if (!activeMapImages.has(img)) { schedulePaletteRefresh(); return; }
  clearTemplateSpriteCache();
  pendingMapImages.delete(img);
  if (pendingMapImages.size) return;
  clearTimeout(mapImageFallbackTimer); mapImageFallbackTimer = 0;
  scheduleMapImageRedraw();
}
// Palette thumbnails and color-group sampling load many images. Their onload must not force a
// full map render unless that same decoded image is actually drawn by the current map frame.
function scheduleMapImageRedraw() {
  if (mapImageRedrawTimer) clearTimeout(mapImageRedrawTimer);
  mapImageRedrawTimer = setTimeout(() => { mapImageRedrawTimer = 0; invalidateBaseCache(false); scheduleRender(); }, 100);
}
function markBaseEditCell(x, y) {
  templateMatchCache = new WeakMap();
  if (!baseCacheKey) return;
  const x0 = Math.max(0, x - 4), y0 = Math.max(0, y - 4);
  if (!pendingBaseRegion) pendingBaseRegion = { x0, y0, x1: x + 5, y1: y + 5 };
  else { pendingBaseRegion.x0 = Math.min(pendingBaseRegion.x0, x0); pendingBaseRegion.y0 = Math.min(pendingBaseRegion.y0, y0); pendingBaseRegion.x1 = Math.max(pendingBaseRegion.x1, x + 5); pendingBaseRegion.y1 = Math.max(pendingBaseRegion.y1, y + 5); }
}
  const modMaterialImages = new Map();
  const modObjectImages = new Map();
  let objectOccupancyCache = null;
  function invalidateObjectOccupancy() { objectOccupancyCache = null; }
  const foregroundOnlyMaterials = new Set(['aerogelcompositerail', 'aerogelrail', 'akkimarirail', 'alliancerail', 'arcana_rail_lightrail', 'avikandarkrail', 'avikanrail', 'compositerail', 'rustyrail', 'trinkrail']);
  const colorableMaterials = new Set();
  const modMaterialVariants = new Map();
  // OSB EntityRenderLayer numeric order (StarEntityRenderingTypes.hpp): high 5 bits are the base layer ordinal.
  const OBJECT_RENDER_LAYERS = window.STARBOUND_OBJECT_RENDER_LAYERS || {};
  const ENTITY_RENDER_LAYER_RANK = { backgroundoverlay: 1, backgroundtile: 2, platform: 3, plant: 4, plantdrop: 5, object: 6, previewobject: 7, backparticle: 8, vehicle: 9, effect: 10, projectile: 11, monster: 12, npc: 13, player: 14, itemdrop: 15, liquid: 16, middleparticle: 17, foregroundtile: 18, foregroundentity: 19, foregroundoverlay: 20, frontparticle: 21, overlay: 22 };
  const ENTITY_RENDER_LAYER_BASE = (() => { const m = new Map(); for (const [k, v] of Object.entries(ENTITY_RENDER_LAYER_RANK)) if (v !== undefined) m.set(k, v); return m; })();
  const ENTITY_RENDER_LAYER_SHIFT = 134217728; // 1 << RenderLayerLowerBits (32 - 5)
  function parseEntityRenderLayerValue(v) {
    let s = String(v == null ? 'Object' : v).trim(); let offset = 0;
    const m = /^(.*?)([+-])(\d+)$/.exec(s);
    if (m) { s = m[1]; offset = (m[2] === '-' ? -1 : 1) * Number(m[3]); }
    const rank = ENTITY_RENDER_LAYER_BASE.get(s.toLowerCase()); return (rank === undefined ? 6 : rank) * ENTITY_RENDER_LAYER_SHIFT + offset;
  }
  function objectRenderLayerForEntry(entry) {
    const p = entry?.properties || {};
    const name = String(p.object || p.objectName || p['//name'] || entry?.label || '').replace(/_orientation\d+$/i, '').toLowerCase();
    return parseEntityRenderLayerValue(OBJECT_RENDER_LAYERS[name] || 'Object');
  }
  const MATERIAL_ID_BY_NAME = (() => { const m = new Map(); for (const [id, name] of Object.entries(window.SHIP_MATERIAL_IDS || {})) { const k = String(name).toLowerCase(); if (!m.has(k)) m.set(k, Number(id)); } return m; })();
  let materialNameCache = new WeakMap(), materialDefinitionCache = new WeakMap(), materialTemplateCache = new WeakMap();
  let genericTemplateCache = new WeakMap(), markerEntryCache = new WeakMap(), surfaceEntryCache = new WeakMap();
  function invalidateEntryMetadataCaches() {
    materialNameCache = new WeakMap(); materialDefinitionCache = new WeakMap(); materialTemplateCache = new WeakMap();
    genericTemplateCache = new WeakMap(); markerEntryCache = new WeakMap(); surfaceEntryCache = new WeakMap();
    clearTemplateSpriteCache(); templateSpriteCacheMap = null;
  }
  const materialRenderInfoCache = new WeakMap();
  function materialRenderInfoForEntry(entry) {
    let c = materialRenderInfoCache.get(entry); if (c) return c;
    const nm = materialNameForEntry(entry);
    const _mc = window.ShipMaterialCatalog;
    c = { z: Number(_mc ? _mc.z(nm) : (window.SHIP_MATERIAL_Z || {})[nm]) || 0, id: _mc ? _mc.idOf(nm) : (MATERIAL_ID_BY_NAME.get(nm) || 0) };
    materialRenderInfoCache.set(entry, c); return c;
  }
  function materialNameForEntry(entry) {
    if (entry && typeof entry === 'object') { const cached = materialNameCache.get(entry); if (cached !== undefined) return cached; }
    const p = entry?.properties || {};
    const name = String(p.material || p.materialName || baseName(entry?.imagePath || '').replace(/^\d+[_-]/, '').replace(/\.png$/i, '')).toLowerCase();
    if (entry && typeof entry === 'object') materialNameCache.set(entry, name);
    return name;
  }
  function entryIsForegroundOnly(entry) {
    const p = entry?.properties || {}, name = materialNameForEntry(entry);
    return p.foregroundOnly === 'true' || foregroundOnlyMaterials.has(name);
  }
  function entryIsColorable(entry) {
    if (!entry || (entry.tilesetKind && entry.tilesetKind !== 'materials') || isLiquidMaterialEntry(entry)) return false;
    if (entry.properties?.multiColored === 'true' || entry.properties?.multiColored === true || entry.colorable) return true;
    if (colorableMaterials.has(materialNameForEntry(entry))) return true;
    const definition = materialDefinitionFor(entry);
    return !!(definition && definition.c);
  }
  let entryVariantCache = new WeakMap();
  function entryVariantCount(entry) {
    const cached = entryVariantCache.get(entry); if (cached !== undefined) return cached;
    const definition = materialDefinitionFor(entry);
    const count = definition?.v ? Math.max(1, Number(definition.v) || 1) : Math.max(1, Number(modMaterialVariants.get(materialNameForEntry(entry))) || 1);
    entryVariantCache.set(entry, count);
    return count;
  }
  function tileVariantIndex(x, y, layerName, variants) {
    if (!(variants > 1)) return 0;
    let h = (Math.imul((x + 1) | 0, 374761393) + Math.imul((y + 1) | 0, 668265263) + Math.imul(layerName === 'front' ? 2 : 1, 2246822519)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) % variants;
  }
  function layerHueAt(layer, x, y) {
    if (!layer || !(Array.isArray(layer.hueShifts) || ArrayBuffer.isView(layer.hueShifts))) return null;
    const value = layer.hueShifts[y * (layer.width || state.map.width) + x];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }
  function ensureColorVariantArray(layer) {
    const w = layer.width || state.map.width, h = layer.height || state.map.height;
    if (!Array.isArray(layer.colorVariants) || layer.colorVariants.length !== w * h) layer.colorVariants = new Array(w * h).fill(null);
    return layer.colorVariants;
  }
  function layerColorVariantAt(layer, x, y) {
    if (!layer || !(Array.isArray(layer.colorVariants) || ArrayBuffer.isView(layer.colorVariants))) return null;
    const value = layer.colorVariants[y * (layer.width || state.map.width) + x];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }
  function tileFillColor(layer, x, y) {
    const w = layer.width || state.map.width;
    const gid = layer.data[y * w + x]; if (!gid) return null;
    const found = findEntry(gid); if (!found?.entry || !entryIsColorable(found.entry)) return null;
    return layerColorVariantAt(layer, x, y) ?? state.materialColorRow;
  }
  function writeTileValue(layer, x, y, value) {
    const w = layer.width || state.map.width, i = y * w + x;
    layer.data[i] = value;
    markBaseEditCell(x, y);
    if (state.strokeEditedCells) state.strokeEditedCells.add(`${layer.name}:${x},${y}`);
    if (Array.isArray(layer.hueShifts)) layer.hueShifts[i] = null;
    const colors = ensureColorVariantArray(layer);
    if (!value) { colors[i] = null; return; }
    const found = findEntry(value);
    colors[i] = found && entryIsColorable(found.entry) ? state.paintColorVariant : null;
  }
  function isLiquidMaterialEntry(entry) {
    const p = entry?.properties || {};
    return !!p.liquid || /\/liquids\//i.test(entry?.imagePath || '');
  }
  function isMaterialLegalForLayer(entry, layerName) {
    if (layerName !== 'back') return true;
    return !isLiquidMaterialEntry(entry) && !entryIsForegroundOnly(entry);
  }
  function selectedMaterialIsIllegalBack() {
    const f = selectedEntry(); return f?.ts.kind === 'materials' && !isMaterialLegalForLayer(f.entry, 'back');
  }
  const entryLookupCache = new Map();
  let renderScheduled = false;
  let zoomRenderScheduled = false;
  let paletteRefreshTimer = 0;
  function schedulePaletteRefresh(delay = 180) {
    clearTimeout(paletteRefreshTimer);
    paletteRefreshTimer = setTimeout(() => { paletteRefreshTimer = 0; renderPalette(); }, delay);
  }
  function scheduleRender() {
    if (renderScheduled) return;
    renderScheduled = true;
    requestAnimationFrame(() => { renderScheduled = false; render(); schedulePaletteRefresh(); });
  }
  function scheduleZoomRender() {
    if (zoomRenderScheduled) return;
    zoomRenderScheduled = true;
    requestAnimationFrame(() => { zoomRenderScheduled = false; render(); });
  }
  let hoverRenderScheduled = false;
  function scheduleHoverRender() {
    if (hoverRenderScheduled) return;
    hoverRenderScheduled = true;
    requestAnimationFrame(() => { hoverRenderScheduled = false; render(); });
  }
  function hoverNeedsRender() {
    if (!state.map) return false;
    const layer = state.map.layers.find((l) => l.type === 'objectgroup' && l.name === state.activeLayer);
    if (!layer) return false;
    const found = selectedEntry();
    return state.activeTool === 'paint' && !!found && (found.ts.kind === 'objects' || isMarkerEntry(found.ts, found.entry));
  }
  const state = {
    map: null, tilesets: [], fileMap: new Map(), imageCache: new Map(),
    activeLayer: 'back', layerSelection: ['back'], activeTool: 'paint', selectionMode: 'create', tileMarquee: null, paletteMode: 'materials', fillMode: 'connected', fillErase: false, symmetryX: false, symmetryY: false, showSymmetryAxes: true, objectFlipH: false, objectGroup: 'all', markerGroup: 'all', colorGroup: 'all', materialColorRow: 0, paintColorVariant: 0, selectedTileset: 'all', selected: null,
    selectedObject: null, selectedObjects: [], objectMarquee: null, inspectedTile: null, tileSelection: null, selecting: false, selectionMove: null, hoverCell: null, lastBrushCell: null, clipboardTiles: null, painting: false, nextObjectId: 1, history: [], historyIndex: -1, strokeBefore: null, strokeEditedCells: new Set(),
    strokeStart: null, strokeEnd: null, strokeErase: false, filledThisStroke: false, shiftLine: null,
    lastPaintPoint: null, shiftPreview: null,
 panning: false, panStart: null, spaceDown: false, viewPan: { x: 0, y: 0 }, showMarkers: false, showObjectBounds: false, showLightPreview: false, lightPreviewTime: 'night', forceFullRender: false, resourceHandle: null, resourceHandles: [], resourceDirectoryName: '', resourceDirectoryNames: [], wireMode: false, wirePending: null, wireHover: null, selectedWire: null, wireHistoryBase: 0, wireDisabled: null, renderExporting: false, renderExportMode: false, renderExportStart: null, renderExportRect: null
  };
  Object.defineProperty(state, 'selectedObject', {
    configurable: true, enumerable: true,
    get() { return this.selectedObjects[0] || null; },
    set(value) { this.selectedObjects = value ? [value] : []; }
  });
  let dungeonCleanSignature = null;
  const BUILTIN_PREVIEWS = {
    bh_diamond: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAACDSURBVDhPzY7BEUAwEEXTixbcteKgA4W4KUIJrs5qYr7ZZzYkwc2feWMS+182/D911W1gV+X4ghj6+eRRooG2GaOSR/+yEsoMpcqvBcu0HvgifBIIXwSr3MOAXvYC7sSjgBf9+qltrBInJ2AjzkWBlwDrF8sEyRUJ9LWxb0Fix18lhB1snO1GJ2U4DAAAAABJRU5ErkJggg=='
  };

  const objectLightByName = new Map();
  for (const [name, info] of Object.entries(window.STARBOUND_OBJECT_LIGHTS || {})) objectLightByName.set(name.toLowerCase(), info);
  function cloneMap(map = state.map) { return JSON.parse(JSON.stringify(map)); }
  function mapSignature(map = state.map) { return JSON.stringify(map); }
  function dungeonDocumentSignature() {
    if (!state.map) return '';
    return JSON.stringify({
      map: state.map,
      meta: {
        mapName: els.mapName?.value ?? '',
        dungeonName: els.dungeonName?.value ?? '',
        anchor: els.anchorName?.value ?? '',
        gravity: els.dungeonGravity?.value ?? '',
        maxRadius: els.dungeonMaxRadius?.value ?? '',
        protected: !!els.protectedMap?.checked,
        embedTilesets: !!els.embedTilesets?.checked
      }
    });
  }
  function markDungeonClean() { dungeonCleanSignature = dungeonDocumentSignature(); }
  function hasUnsavedDungeonChanges() { return !!state.map && dungeonCleanSignature !== null && dungeonCleanSignature !== dungeonDocumentSignature(); }
  function confirmDungeonReplace(reason) {
    if (!hasUnsavedDungeonChanges()) return true;
    return window.confirm(`当前地牢还有未保存的修改。\n\n${reason}会替换当前画布并丢弃这些编辑；要保留请先点“保存工程”。\n\n继续吗？`);
  }
  function updateHistoryButtons() {
    if (els.undoBtn) els.undoBtn.disabled = state.historyIndex <= 0;
    if (els.redoBtn) els.redoBtn.disabled = state.historyIndex < 0 || state.historyIndex >= state.history.length - 1;
  }
  function resetHistory() {
    state.history = state.map ? [cloneMap()] : [];
    state.historyIndex = state.history.length ? 0 : -1;
    state.strokeBefore = null;
    updateHistoryButtons();
    markDungeonClean();
  }
  function applyViewPan() {
    if (els.canvas) {
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      state.viewPan.x = Math.round(state.viewPan.x * dpr) / dpr; state.viewPan.y = Math.round(state.viewPan.y * dpr) / dpr;
      els.canvas.style.transform = `translate(${state.viewPan.x}px, ${state.viewPan.y}px)`;
    }
  }
  function clampViewPan() {
    if (!state.map || !els.canvas) return;
    const maxX = Math.max(0, (els.canvas.offsetWidth - els.wrap.clientWidth) / 2);
    const maxY = Math.max(0, (els.canvas.offsetHeight - els.wrap.clientHeight) / 2);
    state.viewPan.x = Math.max(-maxX, Math.min(maxX, state.viewPan.x));
    state.viewPan.y = Math.max(-maxY, Math.min(maxY, state.viewPan.y));
  }
  function recordHistory(preserveBase = false) {
    if (!state.map) return;
    if (!preserveBase) invalidateBaseCache();
    invalidateObjectOccupancy();
    const current = mapSignature();
    if (state.historyIndex >= 0 && mapSignature(state.history[state.historyIndex]) === current) return;
    state.history = state.history.slice(0, state.historyIndex + 1);
    state.history.push(cloneMap());
    state.historyIndex = state.history.length - 1;
    updateHistoryButtons();
  }
  function beginHistoryStroke() { if (!state.strokeBefore && state.map) state.strokeBefore = cloneMap(); }
  function endHistoryStroke(preserveBase = false) {
    if (state.strokeBefore && mapSignature(state.strokeBefore) !== mapSignature()) recordHistory(preserveBase);
    state.strokeBefore = null;
  }
  function restoreHistory(index) {
    if (index < 0 || index >= state.history.length) return;
    state.map = cloneMap(state.history[index]);
    normalizeLayerSelection();
    state.historyIndex = index;
    state.selectedObject = null; state.selectedWire = null; state.wirePending = null;
    renderAll();
    updateHistoryButtons();
  }
  function undo() { if (state.historyIndex > 0) restoreHistory(state.historyIndex - 1); }
  function redo() { if (state.historyIndex >= 0 && state.historyIndex < state.history.length - 1) restoreHistory(state.historyIndex + 1); }

  function defaultMap(width = 64, height = 40, tw = 8, th = 8) {
    return {
      width, height, tilewidth: tw, tileheight: th, orientation: 'orthogonal', renderorder: 'right-down',
    layers: [tileLayer('back', width, height), tileLayer('front', width, height), objectLayer('objects'), objectLayer('anchors etc'), objectLayer('air', 5)]
    };
  }
  function tileLayer(name, width, height) {
    return { id: name === 'back' ? 1 : name === 'front' ? 2 : 3, name, type: 'tilelayer', width, height, x: 0, y: 0, opacity: 1, visible: true, data: Array(width * height).fill(0) };
  }
  function objectLayer(name, id = 3) {
    return { id, name, type: 'objectgroup', draworder: 'topdown', x: 0, y: 0, opacity: 1, visible: true, objects: [] };
  }
  function isClearBrushEntry(entry) {
    return String(entry?.properties?.clear ?? '').toLowerCase() === 'true';
  }
  function normalizeAirLayer(map) {
    if (!map || !Array.isArray(map.layers)) return null;
    let airLayer = map.layers.find((l) => l && l.type === 'objectgroup' && l.name === 'air');
    if (!airLayer) {
      const id = map.layers.reduce((max, layer) => Math.max(max, Number(layer?.id) || 0), 0) + 1;
      airLayer = objectLayer('air', id);
      map.layers.push(airLayer);
    }
    if (!Array.isArray(airLayer.objects)) airLayer.objects = [];
    for (const layer of map.layers) {
      if (!layer || layer === airLayer || layer.type !== 'objectgroup' || !Array.isArray(layer.objects)) continue;
      const stay = [];
      for (const object of layer.objects) {
        if (object && String(object.name || '').trim().toLowerCase() === 'air') airLayer.objects.push(object);
        else stay.push(object);
      }
      layer.objects = stay;
    }
    return airLayer;
  }
  function syncNextObjectId(map = state.map) {
    let max = 0;
    for (const layer of map?.layers || []) {
      for (const object of layer.objects || []) max = Math.max(max, Number(object.id) || 0);
    }
    state.nextObjectId = max + 1;
  }
  function setStatus(msg) { els.status.textContent = msg; }
  function normalizePath(p) {
    const parts = String(p || '').replaceAll('\\', '/').split('/');
    const out = [];
    parts.forEach((part) => {
      if (!part || part === '.') return;
      if (part === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else out.push(part); }
      else out.push(part);
    });
    return out.join('/').toLowerCase();
  }
  function dirname(p) { const n = String(p || '').replaceAll('\\', '/'); const i = n.lastIndexOf('/'); return i < 0 ? '' : n.slice(0, i); }
  function joinPath(a, b) { return normalizePath((a ? a + '/' : '') + b); }
  function baseName(p) { return String(p || '').split(/[\\/]/).pop(); }
  const preferredFileSuffixCache = new Map();
  let preferredFileBuckets = null;
  function buildPreferredFileBuckets() {
    const buckets = new Map();
    for (const key of state.fileMap.keys()) {
      const base = key.slice(key.lastIndexOf('/') + 1), list = buckets.get(base);
      if (list) list.push(key); else buckets.set(base, [key]);
    }
    preferredFileBuckets = buckets;
  }
  function invalidateFileLookupCaches() { preferredFileSuffixCache.clear(); preferredFileBuckets = null; }
  function findPreferredFile(suffix) {
    if (preferredFileSuffixCache.has(suffix)) return preferredFileSuffixCache.get(suffix);
    if (!preferredFileBuckets) buildPreferredFileBuckets();
    let fallback = '';
    const base = String(suffix).slice(String(suffix).lastIndexOf('/') + 1);
    for (const key of (preferredFileBuckets.get(base) || [])) {
      if (!key.endsWith(suffix)) continue;
      if (key.toLowerCase().includes('/assets/')) { preferredFileSuffixCache.set(suffix, key); return key; }
      if (!fallback) fallback = key;
    }
    preferredFileSuffixCache.set(suffix, fallback);
    return fallback;
  }
  function findPalettePreview(id, imagePath) {
    const base = baseName(imagePath).toLowerCase(); if (!base) return '';
    const suffix = `/tiled/palette/${id}_${base}`;
    return findPreferredFile(suffix);
  }
  function findPackedMaterialImage(imagePath) {
    const base = baseName(imagePath).replace(/^\d+[_-]/, '').toLowerCase(); if (!base) return '';
    const suffix = `/tiled/packed/materials/${base}`;
    return findPreferredFile(suffix);
  }
  function findOriginalMaterialImage(imagePath) {
    const base = baseName(imagePath).replace(/^\d+[_-]/, '').toLowerCase(); if (!base) return '';
    const suffix = `/tiles/materials/${base}`;
    return findPreferredFile(suffix);
  }
  function builtinPreview(entry) {
    const key = baseName(entry?.imagePath || '').replace(/^\d+[_-]/, '').replace(/\.png$/i, '').toLowerCase();
    return BUILTIN_PREVIEWS[key] || '';
  }
  function isSlopedMaterial(entry) { return /sloped/i.test(baseName(entry?.imagePath || '')); }
  const MATERIAL_TEMPLATE_NAMES = {
    column: ['pillarblock'],
    screw: ['silverscrew'],
    row: ['log', 'logblock'],
    girder: ['girder', 'apexshipsupport', 'outpostsupport', 'pressurisedgirder'],
    pipe: ['dermisblock', 'heavypipe', 'sewerpipe', 'tentaclepipe'],
    platform: ['platform', 'platform2', 'apexshipplatformplatform'],
    rail: ['compositerail', 'rustyrail']
  };
  const MATERIAL_TEMPLATE_KEYS = {
    classicmaterialtemplate: 'classic', slopedmaterialtemplate: 'sloped', girdertemplate: 'girder', pipetemplate: 'pipe',
    columntemplate: 'column', screwtemplate: 'screw', rowtemplate: 'row', platformtemplate: 'platform', railtemplate: 'rail'
  };
  const GENERIC_TEMPLATE_NAMES = new Set(['classic', 'row', 'sloped', 'girder', 'pipe', 'column', 'screw', 'platform', 'rail']);
  function hasGenericTemplate(entry) {
    if (entry && typeof entry === 'object' && genericTemplateCache.has(entry)) return genericTemplateCache.get(entry);
    const name = materialTemplateFor(entry);
    const result = !!name && !!window.STARBOUND_MATERIAL_TEMPLATES?.[name];
    if (entry && typeof entry === 'object') genericTemplateCache.set(entry, result);
    return result;
  }
  function materialDefinitionFor(entry) {
    if (entry && typeof entry === 'object' && materialDefinitionCache.has(entry)) return materialDefinitionCache.get(entry);
    if (entry?.tilesetKind && entry.tilesetKind !== 'materials') return null;
    const name = materialNameForEntry(entry);
    const definition = (window.ShipMaterialCatalog && window.ShipMaterialCatalog.definition(name)) || window.STARBOUND_MATERIAL_DEFS?.[name] || null;
    // Non-material entries are intentionally not cached because they return before resolution.
    if (entry && typeof entry === 'object' && entry.tilesetKind === 'materials') materialDefinitionCache.set(entry, definition);
    return definition;
  }
  // 取自原版 classic/girder/pipe/column/screw/row/sloped 模板的 representativePiece 区域。
  // 坐标为变体 0、颜色行 0 的源图裁切，不是在 16×16 palette 预览上再裁。
  const MATERIAL_TEMPLATE_PREVIEWS = {
    classic: { x: 4, y: 12, w: 8, h: 8 },
    girder: { x: 11, y: 1, w: 8, h: 8 },
    pipe: { x: 68, y: 36, w: 8, h: 8 },
    column: { x: 2, y: 38, w: 8, h: 8 },
    screw: { x: 2, y: 38, w: 8, h: 8 },
    row: { x: 2, y: 38, w: 8, h: 8 },
    sloped: { x: 24, y: 0, w: 8, h: 8 },
    platform: { x: 8, y: 0, w: 8, h: 8 },
    rail: { x: 4, y: 4, w: 8, h: 8 }
  };
  function materialTemplateFor(entry) {
    if (entry && typeof entry === 'object') { const cached = materialTemplateCache.get(entry); if (cached !== undefined) return cached || null; }
    let result = null;
    const definition = materialDefinitionFor(entry);
    const fromDefinition = definition && (MATERIAL_TEMPLATE_KEYS[definition.t] || MATERIAL_TEMPLATE_KEYS[(window.ShipMaterialCatalog && window.ShipMaterialCatalog.canonicalTemplate(definition.t)) || '']);
    if (fromDefinition) result = fromDefinition;
    else if (definition && definition.t && window.STARBOUND_MATERIAL_TEMPLATES?.[definition.t]) result = definition.t;
    else {
      const name = baseName(entry?.imagePath || '').replace(/^\d+[_-]/, '').toLowerCase().replace(/\.png$/, '');
      for (const [template, names] of Object.entries(MATERIAL_TEMPLATE_NAMES)) if (names.includes(name)) { result = template; break; }
      if (!result && name.startsWith('sloped')) result = 'sloped';
      if (!result) {
        const path = normalizePath(entry?.imagePath || '').toLowerCase();
        if (path.includes('/palette/')) result = findPackedMaterialImage(entry.imagePath) ? 'classic' : null;
        else if (path.includes('/packed/materials/') || path.includes('/tiles/materials/')) result = 'classic';
      }
    }
    if (entry && typeof entry === 'object') materialTemplateCache.set(entry, result || '');
    return result;
  }
  function materialCollisionKindFor(entry) {
    const definition = materialDefinitionFor(entry);
    if (definition) return definition.k || 'block';
    const template = materialTemplateFor(entry);
    if (template === 'platform') return 'platform';
    if (template === 'rail') return 'none';
    return 'block';
  }
  function materialTemplatePreview(entry) { return MATERIAL_TEMPLATE_PREVIEWS[materialTemplateFor(entry)] || null; }
  const MATERIAL_TEXTURE_ALIASES = { logblock: 'log.png' };
  function materialTemplateSource(entry) {
    if (!materialTemplateFor(entry)) return '';
    const definition = materialDefinitionFor(entry);
    if (definition?.x) {
      for (const suffix of [`/tiled/packed/materials/${definition.x}`, `/tiles/materials/${definition.x}`, `/tiles/platforms/${definition.x}`, `/tiles/rails/${definition.x}`]) {
        const key = findPreferredFile(suffix); if (key) return key;
      }
    }
    const sourceName = baseName(entry?.imagePath || '').replace(/^\d+[_-]/, '').toLowerCase();
    const alias = MATERIAL_TEXTURE_ALIASES[sourceName];
    if (alias) {
      for (const suffix of [`/tiled/packed/materials/${alias}`, `/tiles/materials/${alias}`]) {
        const key = findPreferredFile(suffix); if (key) return key;
      }
    }
    const path = normalizePath(entry?.imagePath || '').toLowerCase();
    if (path.includes('/packed/materials/') || path.includes('/tiles/materials/')) return entry.imagePath;
    return findPackedMaterialImage(entry?.imagePath || '');
  }
  // 通用模板求值器：移植 OpenStarbound TileDrawer::determineMatchingPieces 的规则语义。
  function templateNeighborAt(layer, x, y, w, h, cache) {
    if (x < 0 || y < 0 || x >= w || y >= h) return null;
    const idx = y * w + x;
    if (cache && cache.has(idx)) return cache.get(idx);
    const gid = layer.data[idx]; let found = null;
    if (gid) { const f = findEntry(gid); if (f?.entry && f.entry.properties?.invalid !== 'true' && !isSurfaceEntry(f.entry)) found = f; }
    if (cache) cache.set(idx, found);
    return found;
  }
  let templateShadowFrontOverride = null;
  function templateShadowsAt(layer, x, y) {
    if (!layer || layer.name !== 'back') return false;
    const front = templateShadowFrontOverride || mapLayer('front'); if (!front) return false;
    const gid = front.data[y * (front.width || state.map.width) + x]; if (!gid) return false;
    const found = findEntry(gid); if (!found?.entry) return false;
    const def = materialDefinitionFor(found.entry);
    return !(def && def.l);
  }
  function templateRuleMatches(ruleName, rule, neighbor, baseEntry, layer, px, py, baseX, baseY) {
    if (ruleName === 'IsRail' || ruleName === 'NotRail') {
      const isRail = !!neighbor && materialTemplateFor(neighbor.entry) === 'rail';
      return ruleName === 'IsRail' ? isRail : !isRail;
    }
    let result = String(rule.join || 'all').toLowerCase() === 'any' ? false : true;
    for (const entry of rule.entries || []) {
      let valid = false;
      if (entry.type === 'EqualsSelf') {
        valid = !!neighbor && materialNameForEntry(neighbor.entry) === materialNameForEntry(baseEntry);
        if (valid && entry.matchHue) {
          const baseHue = layerHueAt(layer, baseX, baseY) ?? 0;
          const neighborHue = layerHueAt(layer, px, py) ?? 0;
          valid = baseHue === neighborHue;
        }
      } else if (entry.type === 'Connects') valid = !!neighbor && neighbor.entry.properties?.invalid !== 'true';
      else if (entry.type === 'Shadows') valid = templateShadowsAt(layer, px, py);
      if (entry.inverse) valid = !valid;
      if (String(rule.join || 'all').toLowerCase() === 'any') { result = result || valid; if (result) break; }
      else { result = result && valid; if (!result) return false; }
    }
    return result;
  }
  function templateMatchList(template, matchList, baseEntry, layer, w, h, baseX, baseY, result, neighborCache) {
    let any = false;
    for (const match of matchList || []) {
      if (match.requiredLayer === 'foreground' && layer.name !== 'front') continue;
      if (match.requiredLayer === 'background' && layer.name !== 'back') continue;
      let ok = true;
      const points = match.points || [];
      if (points.length) {
        const join = String(match.join || 'all').toLowerCase();
        ok = join === 'any' ? false : true;
        for (const point of points) {
          const dx = point[0][0], dy = point[0][1], ruleName = point[1];
          const neighborX = baseX + dx, neighborY = baseY - dy;
          const neighbor = templateNeighborAt(layer, neighborX, neighborY, w, h, neighborCache);
          const rule = (template.rules || {})[ruleName] || { entries: [] };
          const valid = templateRuleMatches(ruleName, rule, neighbor, baseEntry, layer, neighborX, neighborY, baseX, baseY);
          if (join === 'any') { ok = ok || valid; if (ok) break; }
          else { ok = ok && valid; if (!ok) break; }
        }
      }
      if (!ok) continue;
      any = true;
      for (const piece of match.pieces || []) result.push({ name: piece[0], offset: piece[1] });
      if (match.subMatches?.length) {
        const subAny = templateMatchList(template, match.subMatches, baseEntry, layer, w, h, baseX, baseY, result, neighborCache);
        if (subAny && match.haltOnSubMatch) break;
      }
      if (match.haltOnMatch) break;
    }
    return any;
  }
  let shadowAtlasImage = null;
  function getShadowAtlasImage() {
    if (!shadowAtlasImage) {
      shadowAtlasImage = new Image();
      const atlas = shadowAtlasImage;
      shadowAtlasImage.onload = () => settleMapImageLoad(atlas);
      shadowAtlasImage.onerror = () => settleMapImageLoad(atlas);
      shadowAtlasImage.src = new URL('src/shadows.png', location.href).href;
    }
    if (!templateRenderOverride) markActiveMapImage(shadowAtlasImage);
    return shadowAtlasImage.complete && shadowAtlasImage.naturalWidth ? shadowAtlasImage : null;
  }
  function variantLimitForPiece(piece, img, row) {
    const availX = img.naturalWidth - piece.pos[0] - piece.cs[0] * row;
    const availY = img.naturalHeight - piece.pos[1] - piece.cs[1] * row;
    let limit = 1;
    if (piece.vs[0] > 0) limit = Math.floor((availX - piece.size[0]) / piece.vs[0]) + 1;
    else if (piece.vs[1] > 0) limit = Math.floor((availY - piece.size[1]) / piece.vs[1]) + 1;
    return Math.max(1, limit);
  }
  const variantAvailabilityCache = new WeakMap();
  function variantAvailabilityForPiece(piece, img, row, limit) {
    if (!(piece.vs[0] || piece.vs[1])) return null;
    let cache = variantAvailabilityCache.get(img);
    if (!cache) { cache = new Map(); variantAvailabilityCache.set(img, cache); }
    const key = `${row}|${piece.pos.join(',')}|${piece.size.join(',')}|${piece.cs.join(',')}|${piece.vs.join(',')}|${limit}`;
    if (cache.has(key)) return cache.get(key);
    let available = [];
    try {
      const probe = document.createElement('canvas'); probe.width = piece.size[0]; probe.height = piece.size[1];
      const g = probe.getContext('2d', { willReadFrequently: true });
      for (let vi = 0; vi < limit; vi++) {
        g.clearRect(0, 0, probe.width, probe.height);
        const sx = piece.pos[0] + piece.cs[0] * row + piece.vs[0] * vi, sy = piece.pos[1] + piece.cs[1] * row + piece.vs[1] * vi;
        g.drawImage(img, sx, sy, piece.size[0], piece.size[1], 0, 0, piece.size[0], piece.size[1]);
        const alpha = g.getImageData(0, 0, probe.width, probe.height).data;
        for (let i = 3; i < alpha.length; i += 4) if (alpha[i] > 0) { available.push(vi); break; }
      }
    } catch (_) { available = Array.from({ length: limit }, (_, i) => i); }
    if (!available.length) available = [0];
    cache.set(key, available);
    return available;
  }
  function entryVariantDiagnostic(entry) {
    const template = window.STARBOUND_MATERIAL_TEMPLATES?.[materialTemplateFor(entry)], img = getImage(entry);
    if (!template?.pieces || !img) return '';
    const piece = template.pieces.base || template.pieces.chunk || Object.values(template.pieces).find((p) => !p.texture); if (!piece) return '';
    const row = entryIsColorable(entry) ? state.paintColorVariant : 0, limit = variantLimitForPiece(piece, img, row);
    const available = variantAvailabilityForPiece(piece, img, row, limit);
    const previewCache = img.naturalWidth <= 16 && img.naturalHeight <= 16;
    return ` · 源图 ${img.naturalWidth}×${img.naturalHeight} · variant ${available?.length ?? limit}/${limit}${previewCache ? ' · ⚠ 旧预览缓存：请重新导入 bh-tiled' : ''}`;
  }
  function drawTemplateMaterialTiles(layer, z, bounds = null) {
    const templates = window.STARBOUND_MATERIAL_TEMPLATES; if (!templates) return;
    if (templateSpriteCacheMap !== state.map) { clearTemplateSpriteCache(); templateSpriteCacheMap = state.map; }
    const w = layer.width || state.map.width, h = layer.height || state.map.height, data = layer.data;
    const x0 = bounds ? Math.max(0, bounds.x0) : 0, y0 = bounds ? Math.max(0, bounds.y0) : 0;
    const x1 = bounds ? Math.min(w, bounds.x1) : w, y1 = bounds ? Math.min(h, bounds.y1) : h;
    const tileW = (templateRenderOverride ? templateRenderOverride.tilewidth : state.map.tilewidth) * z, tileH = (templateRenderOverride ? templateRenderOverride.tileheight : state.map.tileheight) * z, sx = tileW / 8, sy = tileH / 8;
    // OSB v0.1.14 TilePainter sorts cells in a terrain layer by QuadZLevel:
    // zLevel<<32 | materialId<<16 | hue<<8 | colorVariant. Stable sort preserves scan order on ties.
    const drawItems = [];
    let layerMatchCache = null;
    if (!templateRenderOverride) { layerMatchCache = templateMatchCache.get(layer); if (!layerMatchCache) { layerMatchCache = new Map(); templateMatchCache.set(layer, layerMatchCache); } }
    const neighborCache = new Map();
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const gid = data[y * w + x]; if (!gid) continue;
      const f = findEntry(gid); if (!f?.entry || f.ts.kind !== 'materials' || isSurfaceEntry(f.entry) || isMarkerEntry(f.ts, f.entry)) continue;
      const key = materialTemplateFor(f.entry); if (!key) continue;
      const template = templates[key]; if (!template) continue;
      const img = getImage(f.entry); if (!templateRenderOverride) markActiveMapImage(img);
      const ci = y * w + x; let cachedMatch = layerMatchCache ? layerMatchCache.get(ci) : null, hits;
      if (cachedMatch && cachedMatch.gid === gid) hits = cachedMatch.hits;
      else { hits = []; templateMatchList(template, template.matches?.main || [], f.entry, layer, w, h, x, y, hits, neighborCache); if (layerMatchCache) layerMatchCache.set(ci, { gid, hits }); }
      if (!hits.length || !img?.complete) continue;
      const storedColorVariant = layerColorVariantAt(layer, x, y);
      const row = entryIsColorable(f.entry) ? (storedColorVariant ?? (templateRenderOverride ? templateRenderOverride.materialColorRow : state.materialColorRow)) : 0;
      const mz = materialRenderInfoForEntry(f.entry);
      drawItems.push({ x, y, f, template, img, hits, row, zKey: mz.z * 4294967296 + mz.id * 65536 + row });
    }
    drawItems.sort((a, b) => a.zKey - b.zKey);
    const layerAlpha = (layer.opacity ?? 1) * ((state.renderExporting || templateRenderOverride || layer.name === state.activeLayer) ? 1 : 0.74);
    ctx.save(); ctx.globalAlpha = layerAlpha;
    const snapDest = tileW >= 8, destScale = snapDest ? ctx.getTransform().a : 1;
    const snapDestStartAt = (v, scale) => snapDest ? Math.floor(v * scale) / scale : v, snapDestEndAt = (v, scale) => snapDest ? Math.ceil(v * scale) / scale : v;
    const cacheable = !window.__DUNGEON_DISABLE_TEMPLATE_SPRITE_CACHE && !templateRenderOverride && destScale === 1 && Number.isInteger(tileW) && Number.isInteger(tileH);
    const gpuEligible = !window.__DUNGEON_DISABLE_GPU_RENDER && !templateRenderOverride && !state.renderExporting && !window.__DUNGEON_DISABLE_TEMPLATE_SPRITE_CACHE && Number.isInteger(tileW) && Number.isInteger(tileH) && ctx.canvas === viewportCanvas && largeViewportTransform && window.StarboundGpuTiles?.draw;
    const buildTileSprite = (it, variant, alpha, spriteScale) => {
      const { template, img, hits, row } = it, records = []; let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const hit of hits) {
        const piece = template.pieces?.[hit.name]; if (!piece) continue;
        let source = img;
        if (piece.texture) { if (!/shadows\.png$/i.test(piece.texture)) continue; source = getShadowAtlasImage(); if (!source) return null; }
        const variantLimit = variantLimitForPiece(piece, source, row), availableVariants = variantAvailabilityForPiece(piece, source, row, variantLimit);
        let pieceVariant = variant % variantLimit; if (availableVariants) pieceVariant = availableVariants[pieceVariant % availableVariants.length];
        const srcX = piece.pos[0] + piece.cs[0] * row + piece.vs[0] * pieceVariant, srcY = piece.pos[1] + piece.cs[1] * row + piece.vs[1] * pieceVariant;
        const dx1 = snapDestStartAt(hit.offset[0] * sx, spriteScale), dx2 = snapDestEndAt((hit.offset[0] + piece.size[0]) * sx, spriteScale);
        const dy1 = snapDestStartAt(tileH - (hit.offset[1] + piece.size[1]) * sy, spriteScale), dy2 = snapDestEndAt(tileH - hit.offset[1] * sy, spriteScale);
        if (!(dx2 > dx1 && dy2 > dy1)) continue;
        records.push({ source, srcX, srcY, sw: piece.size[0], sh: piece.size[1], dx1, dy1, dx2, dy2 });
        minX = Math.min(minX, dx1); minY = Math.min(minY, dy1); maxX = Math.max(maxX, dx2); maxY = Math.max(maxY, dy2);
      }
      if (!records.length) return null;
      const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.ceil(maxX - minX)); canvas.height = Math.max(1, Math.ceil(maxY - minY));
      const g = canvas.getContext('2d'); if (!g) return null; g.imageSmoothingEnabled = false; g.globalAlpha = alpha;
      for (const r of records) g.drawImage(r.source, r.srcX, r.srcY, r.sw, r.sh, r.dx1 - minX, r.dy1 - minY, r.dx2 - r.dx1, r.dy2 - r.dy1);
      return { canvas, ox: minX, oy: minY, tileW, tileH };
    };
    const getTemplateSprite = (it, variant, gpuCss = false) => {
      const { f, row } = it;
      const cssGpu = gpuCss && destScale !== 1, spriteScale = cssGpu ? 1 : destScale;
      const hitKey = it.hits.map((hit) => hit.name + '@' + hit.offset.join(',')).join('+');
      const cacheKey = `${cssGpu ? 'gpu:' : ''}${f.entry.gid}|${row}|${variant}|${materialTemplateFor(f.entry)}|${tileW}x${tileH}|${layerAlpha.toFixed(4)}|${hitKey}`;
      let sprite = templateSpriteCache.get(cacheKey);
      if (sprite === undefined) {
        sprite = buildTileSprite(it, variant, layerAlpha, spriteScale);
        if (templateSpriteCache.size >= 4096) clearTemplateSpriteCache();
        templateSpriteCache.set(cacheKey, sprite);
      }
      return sprite;
    };
    // Large-map preview only: draw the already-composited template tiles with one WebGL2 instance
    // batch. Canvas2D remains the reference renderer and the only export path. Any unsupported
    // tile parameter, missing image or WebGL failure drops through to the original per-piece path.
    const gpuAllowed = gpuEligible;
    if (gpuAllowed && drawItems.length) {
      const instances = []; let gpuOk = true;
      for (const it of drawItems) {
        if (layerHueAt(layer, it.x, it.y) !== null) { gpuOk = false; break; }
        const variant = typeof layer.variantIndexAt === 'function' ? layer.variantIndexAt(it.x, it.y, entryVariantCount(it.f.entry)) : tileVariantIndex(it.x, it.y, layer.name, entryVariantCount(it.f.entry));
        const sprite = getTemplateSprite(it, variant, true);
        if (!sprite) { gpuOk = false; break; }
        instances.push({ canvas: sprite.canvas, x: it.x * tileW + sprite.ox, y: it.y * tileH + sprite.oy, w: sprite.canvas.width, h: sprite.canvas.height });
      }
      if (gpuOk && instances.length) {
        const sprites = []; for (const sprite of templateSpriteCache.values()) if (sprite?.canvas && sprite.tileW === tileW && sprite.tileH === tileH) sprites.push(sprite.canvas);
        const gpuCanvas = window.StarboundGpuTiles.draw({ instances, sprites, width: viewportCanvas.width, height: viewportCanvas.height, dpr: largeViewportTransform.a, offsetX: largeViewportTransform.e, offsetY: largeViewportTransform.f });
        if (gpuCanvas) {
          ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.drawImage(gpuCanvas, 0, 0); ctx.restore();
          ctx.restore(); return;
        }
      }
    }
    for (const it of drawItems) {
      const { x, y, f, template, img, hits, row } = it;
      const variant = typeof layer.variantIndexAt === 'function' ? layer.variantIndexAt(x, y, entryVariantCount(f.entry)) : tileVariantIndex(x, y, layer.name, entryVariantCount(f.entry));
      const tileHue = layerHueAt(layer, x, y);
      const sprite = cacheable && tileHue === null ? getTemplateSprite(it, variant) : null;
      if (sprite) {
        // The offscreen tile already contains the layer alpha and the exact snapped piece bounds.
        ctx.globalAlpha = 1; ctx.drawImage(sprite.canvas, x * tileW + sprite.ox, y * tileH + sprite.oy);
      } else {
        ctx.globalAlpha = layerAlpha; if (tileHue !== null) ctx.filter = `hue-rotate(${tileHue}deg)`;
        for (const hit of hits) {
          const piece = template.pieces?.[hit.name]; if (!piece) continue;
          let source = img;
          if (piece.texture) {
            if (!/shadows\.png$/i.test(piece.texture)) continue;
            source = getShadowAtlasImage(); if (!templateRenderOverride) markActiveMapImage(source); if (!source) continue;
          }
          const variantLimit = variantLimitForPiece(piece, source, row), availableVariants = variantAvailabilityForPiece(piece, source, row, variantLimit);
          let pieceVariant = variant % variantLimit;
          if (availableVariants) pieceVariant = availableVariants[pieceVariant % availableVariants.length];
          const srcX = piece.pos[0] + piece.cs[0] * row + piece.vs[0] * pieceVariant, srcY = piece.pos[1] + piece.cs[1] * row + piece.vs[1] * pieceVariant;
          const dx1 = snapDestStartAt(x * tileW + hit.offset[0] * sx, destScale), dy1 = snapDestStartAt((y + 1) * tileH - (hit.offset[1] + piece.size[1]) * sy, destScale);
          const dx2 = snapDestEndAt(x * tileW + (hit.offset[0] + piece.size[0]) * sx, destScale), dy2 = snapDestEndAt((y + 1) * tileH - hit.offset[1] * sy, destScale);
          ctx.drawImage(source, srcX, srcY, piece.size[0], piece.size[1], dx1, dy1, dx2 - dx1, dy2 - dy1);
        }
        ctx.filter = 'none';
      }
    }
    ctx.restore();
  }
  // 原版 multiColored 材质支持 9 个颜色 variant；以下 stride 来自对应 template 的 colorStride。
  function materialColorOffset(template, row) {
    const stride = { classic: [0, 24], girder: [0, 10], pipe: [0, 48], column: [12, 0], screw: [12, 0], row: [12, 0], sloped: [0, 16], platform: [0, 8], rail: [0, 16] }[template] || [0, 0];
    return { x: stride[0] * row, y: stride[1] * row };
  }
  function previewSourceRect(entry, ts, img, variant = 0, explicitRow = null) {
    const tileW = Number(ts?.json?.tilewidth) || 16, tileH = Number(ts?.json?.tileheight) || 16;
    const template = materialTemplatePreview(entry), templateName = materialTemplateFor(entry);
    const row = explicitRow ?? (entryIsColorable(entry) ? state.paintColorVariant : 0);
    const colorOffset = materialColorOffset(templateName, row);
    const variantStride = { classic: [16, 0], row: [0, 48] }[templateName] || [0, 0];
    const variantOffset = { x: variantStride[0] * variant, y: variantStride[1] * variant };
    if (template && img.naturalWidth >= template.x + template.w + colorOffset.x + variantOffset.x && img.naturalHeight >= template.y + template.h + colorOffset.y + variantOffset.y) return { x: template.x + colorOffset.x + variantOffset.x, y: template.y + colorOffset.y + variantOffset.y, w: template.w, h: template.h };
    const w = Math.min(tileW, img.naturalWidth || tileW), h = Math.min(tileH, img.naturalHeight || tileH);
    const slopedAtlas = isSlopedMaterial(entry) && (img.naturalWidth > w || img.naturalHeight > h);
    return {
      x: slopedAtlas ? Math.max(0, Math.min(w * 2, img.naturalWidth - w)) : 0,
      y: entry.originalPath && img.naturalHeight > h * 2 ? 8 : 0,
      w,
      h
    };
  }
  function materialIconRect(entry, ts, img, rowOverride = null) {
    // 调色板图标用 classic 的 chunk（完整 16×16 方块缩略图），地图 tile 才用 base。
    const colorOffset = materialColorOffset('classic', entryIsColorable(entry) ? (rowOverride == null ? state.paintColorVariant : rowOverride) : 0);
    if (materialTemplateFor(entry) === 'classic' && img.naturalWidth >= 16 && img.naturalHeight >= 24 + colorOffset.y) return { x: colorOffset.x, y: 8 + colorOffset.y, w: 16, h: 16 };
    return previewSourceRect(entry, ts, img, 0, rowOverride);
  }
  function mapLayer(name) { return state.map.layers.find((l) => l.name === name); }
  function activeTileLayer() { const l = state.map.layers.find((x) => x.name === state.activeLayer && x.type === 'tilelayer'); return l; }
  function activeObjectLayer() { return state.map.layers.find((x) => x.name === state.activeLayer && x.type === 'objectgroup') || state.map.layers.find((x) => x.type === 'objectgroup'); }
  function normalizeLayerSelection() {
    if (!state.map || !Array.isArray(state.map.layers)) return [];
    const existing = new Set(state.map.layers.map((l) => l.name));
    let names = Array.isArray(state.layerSelection) ? state.layerSelection.filter((n) => existing.has(n)) : [];
    names = names.filter((n, i) => names.indexOf(n) === i);
    if (!existing.has(state.activeLayer)) {
      const fallback = state.map.layers.find((l) => l.type === 'tilelayer') || state.map.layers[0];
      state.activeLayer = fallback?.name || '';
    }
    if (existing.has(state.activeLayer) && !names.includes(state.activeLayer)) names.unshift(state.activeLayer);
    if (!names.length && existing.has(state.activeLayer)) names = [state.activeLayer];
    state.layerSelection = names;
    return names;
  }
  function isLayerSelected(name) { return normalizeLayerSelection().includes(name); }
  function selectedLayers() {
    const names = new Set(normalizeLayerSelection());
    return state.map.layers.filter((l) => names.has(l.name));
  }
  function selectedTileLayers() { return selectedLayers().filter((l) => l.type === 'tilelayer'); }
  function selectedObjectLayers() { return selectedLayers().filter((l) => l.type === 'objectgroup'); }
  function entryAllowedOnTileLayer(found, layer) {
    if (!found?.entry) return true;
    if (found.ts.kind === 'objects') return false;
    return isMaterialLegalForLayer(found.entry, layer.name);
  }
  function beginObjectMarquee(c, evt) {
    const layers = selectedObjectLayers(); if (!layers.length) return false;
    state.objectMarquee = {
      layers: layers.map((l) => l.name), x1: c.x, y1: c.y, x2: c.x, y2: c.y,
      mode: selectionModeForEvent(evt),
      before: state.selectedObjects.slice(), moved: false
    };
    return true;
  }
  function updateObjectMarquee(c) {
    const mq = state.objectMarquee; if (!mq) return;
    if (c.x !== mq.x1 || c.y !== mq.y1) mq.moved = true;
    mq.x2 = c.x; mq.y2 = c.y;
  }
  function commitObjectMarquee() {
    const mq = state.objectMarquee; state.objectMarquee = null; if (!mq) return;
    const x0 = Math.min(mq.x1, mq.x2), x1 = Math.max(mq.x1, mq.x2), y0 = Math.min(mq.y1, mq.y2), y1 = Math.max(mq.y1, mq.y2);
    const px0 = x0 * state.map.tilewidth, px1 = (x1 + 1) * state.map.tilewidth;
    const py0 = y0 * state.map.tileheight, py1 = (y1 + 1) * state.map.tileheight;
    const hits = [];
    for (const layer of state.map.layers) {
      if (layer.type !== 'objectgroup' || !mq.layers.includes(layer.name)) continue;
      for (const o of layer.objects) {
        if (isWireObject(o)) continue;
        const ox = Number(o.x) || 0, oy = objectTop(o), ow = Number(o.width) || state.map.tilewidth, oh = Number(o.height) || state.map.tileheight;
        if (ox < px1 && ox + ow > px0 && oy < py1 && oy + oh > py0) hits.push(o);
      }
    }
    let result;
    if (!mq.moved) {
      const hit = hits[hits.length - 1] || null;
      if (mq.mode === 'create') result = hit ? [hit] : [];
      else if (mq.mode === 'add') {
        result = mq.before.slice();
        if (hit) { if (result.includes(hit)) result = result.filter((o) => o !== hit); else result.push(hit); }
      } else if (mq.mode === 'subtract') {
        result = mq.before.filter((o) => o !== hit);
      } else {
        result = hit && mq.before.includes(hit) ? [hit] : [];
      }
    } else if (mq.mode === 'create') {
      result = hits;
    } else if (mq.mode === 'add') {
      result = mq.before.slice();
      for (const hit of hits) if (!result.includes(hit)) result.push(hit);
    } else if (mq.mode === 'subtract') {
      result = mq.before.filter((o) => !hits.includes(o));
    } else {
      result = mq.before.filter((o) => hits.includes(o));
    }
    state.selectedObjects = result;
    updateInspector();
    if (result.length) setStatus(`已选择 ${result.length} 个对象${mq.mode === 'add' ? '（已加选）' : mq.mode === 'subtract' ? '（已减选）' : mq.mode === 'intersect' ? '（交集）' : ''}；Shift 拖框加选 / Ctrl 拖框减选；Delete 删除所选`);
    else setStatus('对象选区为空。');
    render();
  }
  function toggleLayerSelection(name) {
    if (!state.map?.layers.some((l) => l.name === name)) return;
    let names = normalizeLayerSelection().slice();
    const hadFocus = state.activeLayer === name;
    if (names.includes(name)) {
      if (names.length <= 1) { setStatus('至少保留一个选中图层。'); return; }
      names = names.filter((n) => n !== name);
      state.layerSelection = names;
      if (hadFocus) state.activeLayer = state.map.layers.find((l) => names.includes(l.name))?.name || names[0];
    } else {
      state.layerSelection = [...names, name];
    }
    normalizeLayerSelection();
    state.selectedObject = null;
    renderAll();
    setStatus(`选中图层 (${state.layerSelection.length})：${state.layerSelection.join('、')}；主层：${state.activeLayer}（Shift+单击继续多选）`);
  }
  function tileCount(ts) { return Number(ts.tilecount || (ts.columns && ts.tileheight ? 0 : 0)) || 0; }

  function propsToObject(props) {
    if (Array.isArray(props)) return Object.fromEntries(props.map((p) => [p.name, p.value]));
    return props && typeof props === 'object' ? { ...props } : {};
  }
  function entryLabel(id, properties, tile) {
    const p = propsToObject(properties || tile?.properties);
    const named = [p.object, p.objectName, p.name, p['//name'], p.label, p.shortdescription, p['//shortdescription'], p.materialName, p.material, tile?.type]
      .find((x) => typeof x === 'string' && x.trim() && x.trim() !== 'true' && x.trim() !== 'false');
    if (named) return named.trim();
    const raw = String(tile?.image || tile?.imagePath || '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '').replace(/^\d+[_-]/, '');
    if (raw) return raw.replace(/[_-]+/g, ' ');
    return `tile ${id}`;
  }
  function parseTileset(json, path) {
    const ts = { json, path: path || json.name || 'tileset.json', name: json.name || baseName(path), firstgid: 0, entries: [], kind: 'materials', source: path || '' };
    const entries = new Map();
    const putEntry = (id, tile, properties) => {
      const previous = entries.get(id) || { id };
      const mergedProperties = {
        ...(previous.properties || {}),
        ...propsToObject(properties || tile?.properties)
      };
      entries.set(id, { ...previous, ...(tile || {}), id, properties: mergedProperties });
    };
    if (json.tileproperties) Object.entries(json.tileproperties).forEach(([id, p]) => putEntry(Number(id), null, p));
    if (Array.isArray(json.tiles)) json.tiles.forEach((t) => putEntry(Number(t.id), t, t.properties));
    else if (json.tiles && typeof json.tiles === 'object') Object.entries(json.tiles).forEach(([id, t]) => putEntry(Number(id), t || {}, t?.properties));
    let maxId = -1;
    entries.forEach((_, id) => { maxId = Math.max(maxId, id); });
    const count = Math.max(tileCount(json), maxId + 1, entries.size ? maxId + 1 : 0);
    if (count > 0 && count < 10000) for (let id = 0; id < count; id++) if (!entries.has(id)) entries.set(id, { id, properties: {} });
    ts.entries = [...entries.values()].sort((a, b) => a.id - b.id).map((e) => {
      const imagePath = e.image ? joinPath(dirname(path), e.image) : (json.image ? joinPath(dirname(path), json.image) : '');
      return { ...e, properties: propsToObject(e.properties), label: entryLabel(e.id, e.properties, e), imagePath, previewPath: findPalettePreview(e.id, imagePath) };
    });
    const hinted = `${path || ''} ${json.name || ''}`.toLowerCase();
    // tileproperties 不是对象图集的标志：materials/liquids/supports 也有。
    // 按 tileset 路径判断，objects-by-* 和 huge-objects 才是对象图集。
    const objectHint = /objects?[-/]|huge-objects/.test(hinted);
    ts.kind = objectHint ? 'objects' : 'materials';
    ts.entries.forEach((e) => { e.tilesetKind = ts.kind; });
    return ts;
  }
  function tilesetRange(ts) { return Math.max(ts.entries.length ? ts.entries[ts.entries.length - 1].id + 1 : 1, 1); }
  function setTilesetFirstgid(ts, firstgid) {
    ts.firstgid = Number(firstgid) || 0;
    ts.entries.forEach((e) => { e.gid = ts.firstgid + e.id; });
    entryLookupCache.clear(); invalidateBaseCache();
  }
  function assignFirstGids(preserve = false, lockedNames = null) {
    state.tilesetsRevision = (state.tilesetsRevision || 0) + 1;
    clearTemplateSpriteCache(); templateSpriteCacheMap = null;
    let gid = 1;
    const locked = lockedNames ? new Set([...lockedNames].map((x) => String(x).toLowerCase())) : null;
    const isLocked = (ts) => locked && (locked.has(normalizePath(ts.path)) || locked.has(baseName(ts.path).toLowerCase()));
    if (locked) state.tilesets.forEach((ts) => {
      if (isLocked(ts) && Number(ts.firstgid)) {
        setTilesetFirstgid(ts, ts.firstgid);
        gid = Math.max(gid, ts.firstgid + tilesetRange(ts));
      }
    });
    state.tilesets.forEach((ts) => {
      const keep = locked ? isLocked(ts) && Number(ts.firstgid) : (preserve && Number(ts.firstgid));
      if (!keep) ts.firstgid = gid;
      setTilesetFirstgid(ts, ts.firstgid);
      gid = Math.max(gid, ts.firstgid + tilesetRange(ts));
    });
  }
  function rebuildMapGidRangesFromMap() {
    // Rebuild map-local gid ownership after loadProject (projectObject stores state.map.tilesets).
    const decls = (state.map?.tilesets || []).map((t) => Number(t.firstgid) || 0).filter((n) => n > 0).sort((a, b) => a - b);
    const out = [];
    decls.forEach((firstgid, i) => {
      const ts = state.tilesets.find((t) => Number(t.firstgid) === firstgid);
      if (ts) out.push({ firstgid, nextFirstgid: i + 1 < decls.length ? decls[i + 1] : Infinity, ts, source: ts.source || ts.path });
    });
    state.mapGidRanges = out;
    entryLookupCache.clear();
  }
  function findEntry(gid) {
    const id = normalizeGid(gid);
    // ShipViewer shares this template-drawing resolver, but its material gids belong to the
    // global material catalog. A map-local table from a previously opened dungeon map must
    // never capture ship material gids after switching dungeon -> ship.
    const shipViewerOpen = !!window.__shipViewerOpen;
    const lookupScope = shipViewerOpen ? 'ship:catalog' : 'map:local';
    if (state._entryLookupScope !== lookupScope) { entryLookupCache.clear(); state._entryLookupScope = lookupScope; }
    const cachedFound = entryLookupCache.get(id); if (cachedFound !== undefined) return cachedFound;
    let found = null;
    const ranges = state.mapGidRanges;
    if (!shipViewerOpen && Array.isArray(ranges) && ranges.length) {
      for (const r of ranges) {
        if (id < r.firstgid || id >= r.nextFirstgid) continue;
        const entry = r.ts.entries.find((e) => e.gid === id);
        found = entry ? { ts: r.ts, entry } : null;
        entryLookupCache.set(id, found);
        return found; // gid is owned by this map's declaration: never fall back to another same-named tileset
      }
    }
    for (const ts of state.tilesets) {
      const upper = Number.isFinite(ts.gidLimit) ? ts.gidLimit : ts.firstgid + (ts.entries.length ? ts.entries[ts.entries.length - 1].id + 1 : 1);
      if (id < ts.firstgid || id >= upper) continue;
      const entry = ts.entries.find((e) => e.gid === id);
      if (entry) { found = { ts, entry }; break; }
    }
    entryLookupCache.set(id, found);
    return found;
  }
  function normalizeGid(gid) { return (Number(gid) >>> 0) & 0x1fffffff; }
  function gidFlags(gid) { const raw = Number(gid) >>> 0; return { h: !!(raw & 0x80000000), v: !!(raw & 0x40000000), d: !!(raw & 0x20000000) }; }
  function selectedEntry() { if (!state.selected) return null; return findEntry(state.selected.gid); }
  function colorGroupForImage(img, rect = null) {
    const srcW = Math.max(1, rect ? rect.w : img.naturalWidth || img.width), srcH = Math.max(1, rect ? rect.h : img.naturalHeight || img.height);
    const maxSide = 32, w = Math.max(1, Math.min(maxSide, srcW)), h = Math.max(1, Math.min(maxSide, srcH));
    const sample = document.createElement('canvas'); sample.width = w; sample.height = h; const sx = sample.getContext('2d'); sx.drawImage(img, rect ? rect.x : 0, rect ? rect.y : 0, srcW, srcH, 0, 0, w, h);
    const pixels = sx.getImageData(0, 0, w, h).data; let r = 0, g = 0, b = 0, count = 0;
    for (let i = 0; i < pixels.length; i += 4) { if (pixels[i + 3] < 35) continue; r += pixels[i]; g += pixels[i + 1]; b += pixels[i + 2]; count++; }
    if (!count) return '透明'; r /= count; g /= count; b /= count;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), light = max / 255, spread = max - min;
    if (max < 45) return '黑色'; if (min > 215) return '白色'; if (spread < 22) return light < .35 ? '深灰' : light > .75 ? '浅灰' : '灰色';
    let hue; if (max === r) hue = ((g - b) / spread) % 6; else if (max === g) hue = (b - r) / spread + 2; else hue = (r - g) / spread + 4; hue = Math.round(hue * 60); if (hue < 0) hue += 360;
    if (hue < 15 || hue >= 345) return '红色'; if (hue < 40) return light < .55 ? '棕色' : '橙色'; if (hue < 70) return '黄色'; if (hue < 165) return '绿色'; if (hue < 205) return '青色'; if (hue < 260) return '蓝色'; if (hue < 315) return '紫色'; return '红色';
  }
  function analyzeEntryColor(entry, img) {
    if (entry.colorGroup || !img?.naturalWidth) return;
    // Color-group sampling is only used by the material palette. Object sprites never need it.
    if (entry.tilesetKind !== 'materials') return;
    try {
      let rect = null;
      if (img.naturalWidth > 64 || img.naturalHeight > 64) {
        if (entry.tilesetKind !== 'materials') return;
        let ts = entry.gid != null ? findEntry(entry.gid)?.ts : null;
        if (!ts) ts = state.tilesets.find((set) => set.entries.includes(entry)) || null;
        if (materialTemplateFor(entry) === 'classic' && img.naturalWidth >= 16 && img.naturalHeight >= 24) rect = { x: 0, y: 8, w: 16, h: 16 };
        else if (ts) rect = previewSourceRect(entry, ts, img, 0, 0);
        if (!rect || !rect.w || !rect.h) return;
      }
      entry.colorGroup = colorGroupForImage(img, rect);
      scheduleColorGroupRefresh();
    } catch (_) { entry.colorGroup = '未分析'; }
  }
  let resolvedImageCache = new WeakMap();
  function getImage(entry) {
    if (!entry) return null;
    const cachedImage = resolvedImageCache.get(entry);
    if (cachedImage !== undefined) return cachedImage.value;
    const memo = (value) => { resolvedImageCache.set(entry, { value }); return value; };
    const originalMaterial = entry.tilesetKind === 'materials' ? findOriginalMaterialImage(entry.imagePath) : '';
    const modMaterial = entry.tilesetKind === 'materials' ? modMaterialImageFor(entry) : '';
    const modObject = entry.tilesetKind === 'objects' ? modObjectImageFor(entry) : '';
    if (!entry?.imagePath && !entry?.previewPath && !originalMaterial && !modMaterial && !modObject) return memo(null);
    const builtin = builtinPreview(entry);
    if (builtin && entry.tilesetKind !== 'materials' && !originalMaterial && !modMaterial && !modObject) {
      const builtinKey = `builtin:${baseName(entry.imagePath)}`;
      if (state.imageCache.has(builtinKey)) return memo(state.imageCache.get(builtinKey));
      const img = new Image(); img.onload = () => {
        entry.naturalWidth = img.naturalWidth; entry.naturalHeight = img.naturalHeight; entry.missingImage = false;
        analyzeEntryColor(entry, img); state.imageCache.set(builtinKey, img);
        settleMapImageLoad(img);
      };
      img.onerror = () => settleMapImageLoad(img);
      img.src = builtin; state.imageCache.set(builtinKey, img); entry.builtinPreview = true; return memo(img);
    }
    const packedSloped = isSlopedMaterial(entry) ? findPackedMaterialImage(entry.imagePath) : '';
    const templateSource = materialTemplateSource(entry);
    const preferred = originalMaterial || modMaterial || modObject || packedSloped || templateSource || (isSlopedMaterial(entry) ? entry.imagePath : (entry.previewPath || entry.imagePath)), key = normalizePath(preferred);
    if (state.imageCache.has(key)) return memo(state.imageCache.get(key));
    let f = state.fileMap.get(key) || findRegisteredFile(key) || findRegisteredFile(preferred);
    if (!f && entry.previewPath && key !== normalizePath(entry.previewPath)) { const fallbackKey = normalizePath(entry.previewPath); f = state.fileMap.get(fallbackKey); if (f) { entry.displayPath = fallbackKey; } }
    if (!f) { entry.missingImage = true; state.imageCache.set(key, null); return memo(null); }
    if ((originalMaterial || modMaterial) && key === normalizePath(originalMaterial || modMaterial)) entry.originalPath = key;
    if (modObject && key === normalizePath(modObject)) entry.modSourcePath = key;
    entry.missingImage = false;
    const img = new Image(); img.onload = () => {
      entry.naturalWidth = img.naturalWidth; entry.naturalHeight = img.naturalHeight; analyzeEntryColor(entry, img);
      state.imageCache.set(key, img);
      settleMapImageLoad(img);
    };
    img.onerror = () => settleMapImageLoad(img);
    img.src = URL.createObjectURL(f); state.imageCache.set(key, img); return memo(img);
  }

  function resetMap() {
    if (!confirmDungeonReplace('新建地图')) { setStatus('已取消新建地图；当前未保存的编辑仍然保留。'); return false; }
    lastImportedMapFile = null; state.mapGidRanges = []; entryLookupCache.clear();
    const w = Math.max(1, Number(els.width.value) || 64), h = Math.max(1, Number(els.height.value) || 40), tw = Math.max(1, Number(els.tileWidth.value) || 8), th = Math.max(1, Number(els.tileHeight.value) || 8);
    state.map = defaultMap(w, h, tw, th); state.selectedObject = null; state.inspectedTile = null; state.tileSelection = null; state.selectionMove = null; state.shiftLine = null; state.lastBrushCell = null; state.nextObjectId = 1; state.activeLayer = 'back'; state.layerSelection = ['back']; state.viewPan = { x: 0, y: 0 }; resetHistory();
    renderAll(); fitCanvas(); setStatus(`新建地图 ${w}×${h}，Tile ${tw}×${th}`);
  }
  function syncInputs() {
    els.width.value = state.map.width; els.height.value = state.map.height; els.tileWidth.value = state.map.tilewidth; els.tileHeight.value = state.map.tileheight;
  }
  function applyMapSize() {
    const old = state.map; const w = Math.max(1, Number(els.width.value) || old.width), h = Math.max(1, Number(els.height.value) || old.height);
    state.map.width = w; state.map.height = h; state.map.tilewidth = Math.max(1, Number(els.tileWidth.value) || old.tilewidth); state.map.tileheight = Math.max(1, Number(els.tileHeight.value) || old.tileheight);
    state.map.layers.forEach((l) => { if (l.type === 'tilelayer') { const oldW = l.width, oldH = l.height, oldHues = l.hueShifts, oldColors = l.colorVariants, d = Array(w * h).fill(0), hues = Array(w * h).fill(null), colors = Array(w * h).fill(null); for (let y = 0; y < Math.min(h, oldH); y++) for (let x = 0; x < Math.min(w, oldW); x++) { d[y * w + x] = l.data[y * oldW + x] || 0; if (Array.isArray(oldHues)) hues[y * w + x] = oldHues[y * oldW + x] ?? null; if (Array.isArray(oldColors)) colors[y * w + x] = oldColors[y * oldW + x] ?? null; } l.data = d; l.width = w; l.height = h; l.hueShifts = hues; l.colorVariants = colors; } });
    recordHistory(); render(); setStatus(`已调整地图尺寸为 ${w}×${h}`);
  }
  function layerButton(name, active) { const b = document.createElement('button'); b.textContent = name; b.className = `layer-select${active ? ' active' : ''}${isLayerSelected(name) ? ' selected' : ''}`; b.title = '单击：只选这个图层；按住 Shift 单击：多选/取消多选图层'; b.onclick = (e) => { if (e.shiftKey) { toggleLayerSelection(name); return; } state.activeLayer = name; state.layerSelection = [name]; state.selectedObject = null; renderAll(); }; return b; }
  function deleteLayer(layer) {
    if (!layer || state.map.layers.length <= 1) { setStatus('至少保留一个图层，不能删除最后一个图层。'); return; }
    if (['back', 'front', 'objects'].includes(layer.name)) { setStatus('back / front / objects 是固定核心图层，不能删除；额外图层可以删除。'); return; }
    if (!window.confirm(`删除图层“${layer.name}”？删除后可以用 Ctrl+Z 撤销。`)) return;
    const index = state.map.layers.indexOf(layer); if (index < 0) return;
    state.map.layers.splice(index, 1);
    if (state.activeLayer === layer.name) {
      const next = state.map.layers[Math.min(index, state.map.layers.length - 1)] || state.map.layers[0];
      state.activeLayer = next?.name || '';
    }
    state.layerSelection = (state.layerSelection || []).filter((name) => name !== layer.name);
    normalizeLayerSelection();
    state.selectedObject = null; state.tileSelection = null; state.selectionMove = null; state.inspectedTile = null; state.shiftLine = null; state.lastBrushCell = null;
    recordHistory(); updateInspector(); renderAll();
    setStatus(`已删除图层 ${layer.name}；Ctrl+Z 可撤销`);
  }
  function renderLayers() {
    normalizeLayerSelection();
    [els.layers, els.layersRight].filter(Boolean).forEach((target) => {
      target.innerHTML = '';
      state.map.layers.forEach((l) => {
        const row = document.createElement('div'); row.className = 'layer-row';
        const select = layerButton(l.name, l.name === state.activeLayer);
        select.title = '单击：只选这个图层；按住 Shift 单击：多选/取消多选图层；右键：删除额外图层';
        select.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); deleteLayer(l); });
        const opacity = document.createElement('input'); opacity.className = 'layer-opacity'; opacity.type = 'range'; opacity.min = '0'; opacity.max = '1'; opacity.step = '0.05'; opacity.value = l.opacity ?? 1; opacity.title = '图层透明度';
        opacity.oninput = () => { l.opacity = Number(opacity.value); render(); }; opacity.onchange = recordHistory;
        const visible = l.visible !== false;
        const sw = document.createElement('button'); sw.type = 'button'; sw.className = `layer-switch ${visible ? 'on' : 'off'}`; sw.textContent = visible ? '显示' : '隐藏'; sw.setAttribute('aria-pressed', String(visible));
        sw.title = visible ? `点击隐藏图层 ${l.name}（不用拉透明度，快速预览）` : `点击显示图层 ${l.name}`;
        sw.onclick = (e) => { e.stopPropagation(); l.visible = !visible; recordHistory(); renderLayers(); render(); };
        row.append(select, opacity, sw); target.appendChild(row);
      });
    });
  }
  function renderTilesetButtons() {
    els.tilesetList.innerHTML = '';
    const select = document.createElement('select');
    select.className = 'tileset-select';
    const all = document.createElement('option'); all.value = 'all'; all.textContent = `全部 Tileset (${state.tilesets.length})`; select.appendChild(all);
    state.tilesets.forEach((ts, i) => { const option = document.createElement('option'); option.value = String(i); option.textContent = `${ts.kind === 'objects' ? '对象' : '方块'} · ${ts.name}`; option.title = ts.path; select.appendChild(option); });
    select.value = String(state.selectedTileset);
    select.onchange = () => { state.selectedTileset = select.value === 'all' ? 'all' : Number(select.value); renderPalette(); };
    els.tilesetList.appendChild(select);
  }
  function activateLayerForPalette(ts, entry) {
    const active = state.map.layers.find((l) => l.name === state.activeLayer);
    if (active?.type === 'objectgroup' && ts.kind !== 'objects' && isMarkerEntry(ts, entry)) return false;
    if (ts.kind === 'objects') {
      if (active?.type !== 'objectgroup') {
        const target = selectedObjectLayers()[0] || state.map.layers.find((l) => l.type === 'objectgroup' && l.name === 'objects') || state.map.layers.find((l) => l.type === 'objectgroup');
        if (target) { state.activeLayer = target.name; normalizeLayerSelection(); setStatus(`已切换到对象图层 ${target.name}`); return true; }
      }
      return false;
    }
    const legalBack = !entry || isMaterialLegalForLayer(entry, 'back');
    const back = state.map.layers.find((l) => l.type === 'tilelayer' && l.name === 'back');
    const front = state.map.layers.find((l) => l.type === 'tilelayer' && l.name === 'front');
    if (active?.type === 'tilelayer' && (!entry || isMaterialLegalForLayer(entry, active.name))) return false;
    let target = selectedTileLayers().find((layer) => !entry || isMaterialLegalForLayer(entry, layer.name)) || null;
    if (!target) target = legalBack ? (back || front) : (front || back);
    if (target && target.name !== state.activeLayer) { state.activeLayer = target.name; normalizeLayerSelection(); setStatus(`已切换到${legalBack ? '可以放这个材质' : '原版允许这个材质的'}方块图层 ${target.name}`); return true; }
    return false;
  }
  const paletteHaystackCache = new WeakMap();
  let paletteLazyObserver = null;
  let paletteRenderLimit = 2500;
  let paletteLimitSignature = '';
  function paletteEntryHaystack(ts, e) {
    let hay = paletteHaystackCache.get(e);
    if (hay === undefined) { hay = `${ts.name} ${e.label} ${e.id} ${JSON.stringify(e.properties)}`.toLowerCase(); paletteHaystackCache.set(e, hay); }
    return hay;
  }
  function syncPaletteSelection() {
    const gid = state.selected?.gid == null ? '' : String(state.selected.gid);
    document.querySelectorAll('.palette-item').forEach((item) => item.classList.toggle('selected', !!gid && item.dataset.gid === gid));
  }
  function ensureMarkerVisibility() {
    if (els.showMarkers && !state.showMarkers) { state.showMarkers = true; els.showMarkers.checked = true; }
  }
  const RECENT_BLOCKS_STORAGE_KEY = 'starboundDungeonSketcher.recentBlocks';
  let recentBlockKeys = [];
  try { const stored = JSON.parse(localStorage.getItem(RECENT_BLOCKS_STORAGE_KEY) || '[]'); if (Array.isArray(stored)) recentBlockKeys = stored.filter((key) => typeof key === 'string').slice(0, 10); } catch (_) {}
  function recentBlockKey(ts, e) { return `${normalizePath(ts.path || ts.name || '')}#${e.id}`; }
  function resolveRecentBlock(key) {
    const split = key.lastIndexOf('#'); if (split < 0) return null;
    const path = key.slice(0, split), id = Number(key.slice(split + 1));
    const ts = state.tilesets.find((item) => normalizePath(item.path || item.name || '') === path);
    if (!ts || (ts.kind !== 'materials' && ts.kind !== 'objects')) return null;
    const e = ts.entries.find((item) => item.id === id); if (!e || isMarkerEntry(ts, e)) return null;
    return { ts, ti: state.tilesets.indexOf(ts), e, key };
  }
  function rememberRecentBlock(ts, e) {
    const key = recentBlockKey(ts, e);
    recentBlockKeys = [key, ...recentBlockKeys.filter((item) => item !== key)].slice(0, 10);
    try { localStorage.setItem(RECENT_BLOCKS_STORAGE_KEY, JSON.stringify(recentBlockKeys)); } catch (_) {}
    renderRecentBlocks();
  }
  function renderRecentBlocks() {
    const box = $('recentBlocks'), list = $('recentBlockList'); if (!box || !list) return;
    const resolved = []; for (const key of recentBlockKeys) { const found = resolveRecentBlock(key); if (found) resolved.push(found); if (resolved.length >= 10) break; }
    if (!resolved.length) { box.hidden = true; list.replaceChildren(); return; }
    box.hidden = false;
    const fragment = document.createDocumentFragment();
    for (const found of resolved) {
      const b = document.createElement('button'); b.type = 'button';
      b.className = `recent-block-item${state.selected?.gid === found.e.gid ? ' selected' : ''}`;
      b.title = `最近使用：${found.ts.name} / ${found.e.label} / GID ${found.e.gid}`;
      const img = getImage(found.e), sw = document.createElement('img'); sw.className = 'palette-swatch'; sw.alt = '';
      sw.src = img ? entryPreviewUrl(found.e, found.ts, img) : makeSwatch(found.ts.kind, found.e.id, !!found.e.missingImage);
      const label = document.createElement('span'); label.className = 'recent-block-label'; label.textContent = found.e.label;
      b.append(sw, label); b.onclick = () => chooseRecentBlock(found); fragment.appendChild(b);
    }
    list.replaceChildren(fragment);
  }
  function chooseRecentBlock(found) {
    const targetMode = found.ts.kind === 'objects' ? 'objects' : 'materials';
    if (state.paletteMode !== targetMode) {
      state.paletteMode = targetMode;
      document.querySelectorAll('.palette-tab').forEach((button) => button.classList.toggle('active', button.dataset.palette === targetMode));
      renderPalette();
    }
    selectPaletteEntry(found.ts, found.ti, found.e);
  }
  function selectPaletteEntry(ts, ti, e) {
    const markerEntry = isMarkerEntry(ts, e);
    state.selected = { gid: e.gid, tsIndex: ti, entry: e };
    if (!markerEntry && (ts.kind === 'materials' || ts.kind === 'objects')) rememberRecentBlock(ts, e);
    if (markerEntry || !(state.activeTool === 'fill' && ts.kind === 'materials')) state.activeTool = 'paint';
    const layerChanged = activateLayerForPalette(ts, e);
    document.querySelectorAll('.tool').forEach((x) => x.classList.toggle('active', x.dataset.tool === state.activeTool));
    syncToolOptionsVisibility();
    if (markerEntry) ensureMarkerVisibility();
    renderLayers();
    if (layerChanged) renderPalette(); else syncPaletteSelection();
    updateSelectedPreview();
    render();
    if (markerEntry) {
      const active = state.map.layers.find((l) => l.name === state.activeLayer);
      if (isClearBrushEntry(e) && state.activeLayer !== 'air') setStatus(`已选择标记「${e.label}」：Air 会清空前景+背景，只能在 air 层放置；当前层「${state.activeLayer}」禁止放置。`);
      else setStatus(active?.type === 'objectgroup' ? `已选择标记「${e.label}」：点击对象层「${active.name}」放置，不会覆盖方块。` : `已选择标记「${e.label}」：点击 back/front 会占用该格；想保留方块请切到对象层（如 anchors etc）再放。`);
    }
  }
  function renderPalette() {
    const markerGuideBtn = $('markerGuideBtn'); if (markerGuideBtn) markerGuideBtn.hidden = state.paletteMode !== 'markers';
    if (paletteLazyObserver) { paletteLazyObserver.disconnect(); paletteLazyObserver = null; }
    refreshColorGroups();
    renderRecentBlocks();
    const backActive = state.activeLayer === 'back' && !!state.map?.layers.find((l) => l.type === 'tilelayer' && l.name === 'back');
    if (backActive && els.paletteClassifierLabel) els.paletteClassifierLabel.textContent = '按颜色筛选方块 · back 仅显示可放背景的材质';
    const q = els.paletteSearch.value.toLowerCase().trim();
    const list = [];
    state.tilesets.forEach((ts, ti) => {
      if (state.selectedTileset !== 'all' && state.selectedTileset !== ti) return;
      const markerMode = state.paletteMode === 'markers', modMode = state.paletteMode === 'mod';
      if (!markerMode && !modMode && state.paletteMode !== 'all' && state.paletteMode !== ts.kind) return;
      ts.entries.forEach((e) => {
        const invalid = e.properties?.invalid === 'true' || String(e.label).toLowerCase() === 'invalid';
        if (invalid && !q.includes('invalid')) return;
        if (modMode && !ts.isMod && !e.isMod) return;
        if (backActive && ts.kind === 'materials' && !isMaterialLegalForLayer(e, 'back')) return;
        const marker = isMarkerEntry(ts, e);
        if (state.paletteMode === 'materials' && marker) return;
        if (markerMode ? !marker : (marker && !isSurfaceEntry(e) && !state.showMarkers)) return;
        if (state.paletteMode === 'materials' && state.colorGroup !== 'all' && !marker) {
          if (state.colorGroup === 'colorable') { if (!entryIsColorable(e)) return; }
          else if ((e.colorGroup || '未分析') !== state.colorGroup) return;
        }
        if (state.paletteMode === 'objects' && state.objectGroup !== 'all' && objectGroupForTileset(ts) !== state.objectGroup) return;
        if (state.paletteMode === 'markers' && state.markerGroup !== 'all' && markerGroupFor(ts, e) !== state.markerGroup) return;
        if (!q || paletteEntryHaystack(ts, e).includes(q)) list.push({ ts, ti, e });
      });
    });
    if (!list.length) {
      const emptyPager = $('palettePager'); if (emptyPager) emptyPager.hidden = true;
      if (state.paletteMode === 'mod') {
        const hasMod = state.tilesets.some((ts) => ts.modGenerated);
        els.palette.innerHTML = `<div class="muted">${hasMod ? '没有匹配资源。' : '还没有 Mod 条目：请点击顶部“检测 Mod”，选择含 tiles/materials 和 objects 的 Mod 根目录（如 BlackHoleTest）；检测结果会在下次打开时自动恢复。'}</div>`;
      } else els.palette.innerHTML = '<div class="muted">没有匹配资源。请导入 tileset JSON。</div>';
      return;
    }
    const limitSignature = JSON.stringify([state.paletteMode, state.colorGroup, state.objectGroup, state.markerGroup, state.selectedTileset, state.activeLayer, state.showMarkers, els.paletteSearch.value, state.tilesets.length]);
    if (limitSignature !== paletteLimitSignature) { paletteLimitSignature = limitSignature; paletteRenderLimit = 2500; }
    const shownLimit = Math.min(paletteRenderLimit, list.length);
    const fragment = document.createDocumentFragment();
    const useLazyImages = list.length > 500 && typeof IntersectionObserver === 'function';
    const lazyItems = [];
    list.slice(0, shownLimit).forEach(({ ts, ti, e }, index) => {
      const lazy = useLazyImages && ts.kind === 'objects' && index >= 56;
      const img = lazy ? null : getImage(e);
      const b = document.createElement('button');
      b.className = `palette-item ${ts.kind === 'objects' ? 'object' : ''}${/huge-objects/i.test(`${ts.name || ''} ${ts.path || ''}`) ? ' huge' : ''}${e.missingImage ? ' missing' : ''}`;
      if (isAirMarkerEntry(e)) b.classList.add('air-marker');
      b.dataset.gid = String(e.gid); if (state.selected?.gid === e.gid) b.classList.add('selected');
      b.title = `${ts.name} / ${e.label} / gid ${e.gid}${ts.kind === 'objects' ? ` / ${objectMetaSummary(e)}` : ''}`;
      const sw = document.createElement('img'); sw.className = 'palette-swatch';
      const lab = document.createElement('span'); lab.className = 'palette-label'; lab.textContent = e.missingImage ? `⚠ ${e.label}` : e.label;
      if (img) sw.src = entryPreviewUrl(e, ts, img);
      else if (lazy) {
        sw.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
        b._loadPaletteImage = () => { const loaded = getImage(e); if (loaded) sw.src = entryPreviewUrl(e, ts, loaded); else sw.src = makeSwatch(ts.kind, e.id, !!e.missingImage); if (e.missingImage) { b.classList.add('missing'); lab.textContent = `⚠ ${e.label}`; } };
        lazyItems.push(b);
      } else sw.src = makeSwatch(ts.kind, e.id, !!e.missingImage);
      b.append(sw, lab);
      b.onclick = () => selectPaletteEntry(ts, ti, e);
      fragment.appendChild(b);
    });
    els.palette.replaceChildren(fragment);
    if (lazyItems.length) {
      paletteLazyObserver = new IntersectionObserver((entries, observer) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const target = entry.target;
          if (typeof target._loadPaletteImage === 'function') { const load = target._loadPaletteImage; target._loadPaletteImage = null; load(); }
          observer.unobserve(target);
        }
      }, { root: els.palette, rootMargin: '280px 0px' });
      lazyItems.forEach((item) => paletteLazyObserver.observe(item));
    }
    updateSelectedPreview();
    const pager = $('palettePager'), pagerCount = $('palettePagerCount');
    if (pager) {
      pager.hidden = list.length <= shownLimit;
      if (pagerCount) pagerCount.textContent = `已显示 ${shownLimit} / 共 ${list.length} 项`;
    }
  }
  function entryHelp(ts, entry) {
    const p = entry?.properties || {};
    const description = String(p['//description'] || p.description || '').trim();
    const notes = [];
    const add = (text) => { if (text) notes.push(text); };
    if (p.clear === 'true') add('空气标记：用于清空/明确保留空气格，World Gen 会按 clear 处理；它不是把 GID 清成 0 的同一种数据。\n地图上统一显示为淡绿色区域，连成一片时只画整块外轮廓。');
    else if (p.surface !== undefined) add('Surface 地表标记：告诉世界生成器在这里生成当前生态的默认地表/顶部地形；工具里统一显示为黄色，不是固定贴图。');
    else if (p.connector) add('连接口标记：颜色相同的连接口才能把两个 dungeon part 拼起来；通常放在房间入口/出口的边缘，不要当作普通地板。');
    else if (p.playerstart !== undefined) add('玩家起点：进入这个地牢时玩家的出生/落点锚点；一般放在入口或指定起始房间。');
    else if (p.worldGenMustContainAir !== undefined) add('世界生成条件：要求该格必须是空气，否则世界生成会重试或失败。');
    else if (p.worldGenMustContainSolid !== undefined) add('世界生成条件：要求该格必须有实体方块，否则世界生成会重试或失败。');
    else if (p.worldGenMustContainLiquid !== undefined) add('世界生成条件：要求该格必须有海洋液体，用于校验海岸/水域条件。');
    else if (p.worldGenMustNotContainLiquid !== undefined) add('世界生成条件：要求该格不能有海洋液体。');
    else if (p.biomeitems !== undefined) add('Biome Item：要求世界生成器在该格生成一个生态物品。');
    else if (p.biometree !== undefined) add('Biome Tree：要求世界生成器在该格生成一棵生态树。');
    else if (String(p.material || '').startsWith('metamaterial:')) add(`不可见材质边界：${description || '用于阻挡玩家或保持结构，不显示为普通墙。'}`);
    else if (p.dungeonid !== undefined) add('地牢区域标记：用于区域/重力等 dungeon 逻辑，不是实体方块。');
    else if (p.liquid) add('液体条目：可在 back/front 图层上像方块一样绘制；是否能被运行时识别为液体，需经过 Tiled 到 .dungeon 的转换验证。');
    else if (p.invalid === 'true') add('无效占位条目：调色板默认隐藏，不要使用。');
    else if (isMarkerEntry(ts, entry)) add('地图编辑标记：主要供原版地牢生成器读取，不一定在游戏里可见；选择后用画笔在方块图层点击。');
    else if (ts.kind === 'objects') add('对象：先在图层列表选择对象图层，再点击画布放置；对象位置按 Tiled 的左下角锚点处理。');
    else add('方块：选择 back 或 front 图层后，用画笔、直线或油漆桶绘制。');
    if (description) add(`原始说明：${description}`);
    add('若标记类条目在画布上不可见：勾选左侧“显示其他地图标记”（Air / Magic Pink 等）。');
    return notes.join('\n');
  }
  function updateSelectedPreview() {
    if (!els.selectedPreview) return;
    const found = selectedEntry();
    if (!found?.entry) { els.selectedPreview.removeAttribute('src'); els.selectedPreviewLabel.textContent = '未选择资源'; els.selectedPreviewMeta.textContent = '选择一个方块或对象查看预览'; if (els.selectedPreviewHelp) els.selectedPreviewHelp.textContent = '选择一个资源查看用途说明。'; return; }
    const img = getImage(found.entry); if (img) els.selectedPreview.src = entryPreviewUrl(found.entry, found.ts, img); else els.selectedPreview.src = makeSwatch(found.ts.kind, found.entry.id, !!found.entry.missingImage);
    els.selectedPreviewLabel.textContent = found.entry.missingImage ? `⚠ ${found.entry.label}` : found.entry.label;
    els.selectedPreviewMeta.textContent = `${found.ts.name} · GID ${found.entry.gid}${entryVariantDiagnostic(found.entry)}`;
    if (els.selectedPreviewHelp) els.selectedPreviewHelp.textContent = entryHelp(found.ts, found.entry);
  }
  function syncToolOptionsVisibility() {
    const brushSizeField = document.getElementById('brushSizeField');
    if (brushSizeField) brushSizeField.hidden = !['paint', 'erase', 'line', 'rect', 'fill'].includes(state.activeTool);
    if (els.fillModeField) els.fillModeField.hidden = state.activeTool !== 'fill';
    const selectionModeField = document.getElementById('selectionModeField');
    if (selectionModeField) selectionModeField.hidden = state.activeTool !== 'select';
    const selectionModeSelect = document.getElementById('selectionMode');
    if (selectionModeSelect) selectionModeSelect.value = state.selectionMode || 'create';
  }
  const selectionModeControl = document.getElementById('selectionMode');
  if (selectionModeControl) selectionModeControl.onchange = () => {
    state.selectionMode = ['create', 'add', 'subtract', 'intersect'].includes(selectionModeControl.value) ? selectionModeControl.value : 'create';
    const labels = { create: '新建选区', add: '加选', subtract: '减选', intersect: '交集' };
    setStatus(`选区模式：${labels[state.selectionMode]}（Shift 临时加选，Ctrl 临时减选）`);
  };
  const COLOR_GROUP_ORDER = ['红色', '橙色', '黄色', '绿色', '青色', '蓝色', '紫色', '棕色', '黑色', '白色', '深灰', '浅灰', '灰色', '透明', '未分析'];
  const COLOR_GROUP_COLORS = {
    '红色': '#cf4e55', '橙色': '#dd8245', '黄色': '#d6bd45', '绿色': '#5ba967',
    '青色': '#45b8ad', '蓝色': '#4b93df', '紫色': '#9c6fca', '棕色': '#996847',
    '黑色': '#181a1d', '白色': '#f0f2f4', '深灰': '#454c56', '浅灰': '#aeb6c1',
    '灰色': '#747d89', '透明': '#66717d', '未分析': '#8c7aa5'
  };
  const OBJECT_GROUP_TYPES = {
    '家具 / 容器': ['container', 'storage', 'light', 'loungeable'],
    '制作 / 功能': ['crafting', 'trap', 'wire', 'railpoint', 'seed', 'teleportmarker']
  };
  const OBJECT_GROUP_CATEGORIES = {
    '家具 / 容器': ['decorative', 'furniture', 'pretty', 'light', 'pot', 'breakable', 'door', 'storage'],
    '制作 / 功能': ['crafting', 'trap', 'wire', 'railpoint', 'seed', 'teleportmarker']
  };
  function objectGroupForTileset(ts) {
    const source = normalizePath(`${ts?.name || ''} ${ts?.path || ''}`).toLowerCase();
    if (source.includes('huge-objects')) return '大型对象';
    const match = source.match(/objects-by-(type|category|race|colonytag)\/([^/.\s]+)/);
    if (!match) return '其他对象';
    const kind = match[1], category = match[2];
    if (category === 'light') return '光源';
    if (kind === 'type' || kind === 'category') {
      const groups = kind === 'type' ? OBJECT_GROUP_TYPES : OBJECT_GROUP_CATEGORIES;
      return Object.keys(groups).find((label) => groups[label].includes(category)) || '其他对象';
    }
    return '种族 / 标签';
  }
  function markerGroupFor(ts, e) {
    const p = e?.properties || {};
    if (p.surface !== undefined) return 'Surface 地表';
    if (p.clear === 'true') return 'Air 空气';
    if (p.clear === 'false' || String(e?.label || '').toLowerCase().includes('magic pink')) return 'Magic Pink 背景保留';
    if (p.connector) return '连接口';
    if (p.playerstart !== undefined) return 'Player Start';
    if (p.worldGenMustContainAir !== undefined || p.worldGenMustContainSolid !== undefined || p.worldGenMustContainLiquid !== undefined || p.worldGenMustNotContainLiquid !== undefined) return 'World Gen 条件';
    if (p.biomeitems !== undefined || p.biometree !== undefined) return 'Biome 放置';
    if (String(p.material || '').startsWith('metamaterial:')) return '不可见边界';
    if (p.dungeonid !== undefined) return '区域 / 重力';
    return '其他标记';
  }
  function scheduleColorGroupRefresh() {
    if (state.paletteMode !== 'materials' || !els.colorGroup) return;
    clearTimeout(colorGroupRefreshTimer);
    colorGroupRefreshTimer = setTimeout(() => { colorGroupRefreshTimer = 0; if (state.paletteMode === 'materials') refreshColorGroups(); }, 140);
  }
  function refreshColorGroups() {
    if (!els.colorGroup) return;
    const mode = state.paletteMode;
    const counts = new Map();
    if (mode === 'materials') {
      state.tilesets.forEach((ts) => { if (ts.kind !== 'materials') return; ts.entries.forEach((e) => { const invalid = e.properties?.invalid === 'true' || String(e.label).toLowerCase() === 'invalid'; if (invalid || isMarkerEntry(ts, e)) return; if (state.activeLayer === 'back' && !isMaterialLegalForLayer(e, 'back')) return; const img = getImage(e); if (img?.complete && !e.colorGroup) analyzeEntryColor(e, img); const group = e.colorGroup || '未分析'; counts.set(group, (counts.get(group) || 0) + 1); if (entryIsColorable(e)) counts.set('colorable', (counts.get('colorable') || 0) + 1); }); });
    } else if (mode === 'objects') {
      state.tilesets.forEach((ts) => { if (ts.kind !== 'objects') return; ts.entries.forEach((e) => { if (e.properties?.invalid === 'true') return; const group = objectGroupForTileset(ts); counts.set(group, (counts.get(group) || 0) + 1); }); });
    } else if (mode === 'markers') {
      state.tilesets.forEach((ts) => ts.entries.forEach((e) => { if (e.properties?.invalid === 'true' || !isMarkerEntry(ts, e)) return; const group = markerGroupFor(ts, e); counts.set(group, (counts.get(group) || 0) + 1); }));
    }
    const stateKey = mode === 'materials' ? 'colorGroup' : mode === 'objects' ? 'objectGroup' : 'markerGroup';
    if (!counts.has(state[stateKey])) state[stateKey] = 'all';
    if (els.paletteClassifierLabel) els.paletteClassifierLabel.textContent = mode === 'materials' ? '按颜色筛选方块' : mode === 'objects' ? '按对象类别筛选' : mode === 'markers' ? '按标记用途筛选' : mode === 'mod' ? 'Mod 方块与对象（不分类）' : '全部资源（不分类）';
    els.colorGroup.replaceChildren();
    if (!counts.size) return;
    const total = [...counts.entries()].filter(([key]) => key !== 'colorable').reduce((sum, [, value]) => sum + value, 0);
    const groups = mode === 'materials' ? [...COLOR_GROUP_ORDER, ...counts.keys()].filter((group, index, list) => list.indexOf(group) === index) : [...counts.keys()];
    const fragment = document.createDocumentFragment();
    const palette = ['#4b93df', '#5ba967', '#d6bd45', '#9c6fca', '#dd8245', '#45b8ad', '#cf4e55', '#996847'];
    const addChip = (value, label, count, color) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `color-chip${state[stateKey] === value ? ' active' : ''}`;
      chip.dataset.colorGroup = value;
      chip.title = value === '未分析'
        ? `未分析 · ${count} 项 · 未能从缩略图自动判定平均颜色（大模板图集、图片尚未加载或 Mod 生成条目）；不是一种方块类型。`
        : `${label}${count != null ? ` · ${count} 项` : ''}`;
      const dot = document.createElement('span');
      dot.className = 'color-chip-dot';
      dot.style.background = color;
      const text = document.createElement('span');
      text.className = 'color-chip-label';
      text.textContent = count == null ? label : `${label} ${count}`;
      chip.append(dot, text);
      fragment.appendChild(chip);
    };
    addChip('all', mode === 'materials' ? '全部颜色' : '全部分类', total, 'conic-gradient(#d66 0 14%, #db3 14% 28%, #8c6 28% 42%, #4bc 42% 56%, #58f 56% 70%, #b6c 70% 86%, #d66 86%)');
    groups.forEach((group, index) => {
      if (!counts.has(group)) return;
      addChip(group, group === 'colorable' ? '可染色' : group, counts.get(group), group === 'colorable' ? '#c58cff' : COLOR_GROUP_COLORS[group] || palette[index % palette.length]);
    });
    els.colorGroup.replaceChildren(fragment);
  }
  function isMarkerEntry(ts, e) {
    if (e && typeof e === 'object') { const cached = markerEntryCache.get(e); if (cached !== undefined) return cached; }
    const source = `${ts?.name || ''} ${ts?.path || ''}`.toLowerCase();
    if (source.includes('miscellaneous')) { if (e && typeof e === 'object') markerEntryCache.set(e, true); return true; }
    const p = e?.properties || {};
    const result = p.clear === 'true' || p.surface !== undefined || p.allowOverdrawing === 'true' || p.magicPink === 'true' || String(e?.label || '').toLowerCase().includes('magic pink');
    if (e && typeof e === 'object') markerEntryCache.set(e, result);
    return result;
  }
  function isSurfaceEntry(e) {
    if (e && typeof e === 'object') { const cached = surfaceEntryCache.get(e); if (cached !== undefined) return cached; }
    const p = e?.properties || {};
    const result = p.surface !== undefined || /^surface$/i.test(String(e?.label || '').trim());
    if (e && typeof e === 'object') surfaceEntryCache.set(e, result);
    return result;
  }
  function makeSwatch(kind, id, missing = false) { const c = document.createElement('canvas'); c.width = 16; c.height = 16; const x = c.getContext('2d'); const hue = (id * 47) % 360; x.fillStyle = missing ? '#5a2631' : (kind === 'objects' ? `hsl(${(hue + 260) % 360} 45% 48%)` : `hsl(${hue} 35% 42%)`); x.fillRect(0, 0, 16, 16); x.strokeStyle = missing ? '#ff8794' : '#ffffff55'; x.strokeRect(0, 0, 16, 16); if (missing) { x.beginPath(); x.moveTo(2, 2); x.lineTo(14, 14); x.moveTo(14, 2); x.lineTo(2, 14); x.stroke(); } return c.toDataURL(); }
  function entryPreviewUrl(entry, ts, img) {
    const tileW = Number(ts?.json?.tilewidth) || 16, tileH = Number(ts?.json?.tileheight) || 16;
    const specialCrop = (isSlopedMaterial(entry) || entry.originalPath || materialTemplateFor(entry)) && (img.naturalWidth > tileW || img.naturalHeight > tileH);
    if ((!specialCrop && entry.previewPath) || ts.kind !== 'materials' || (img.naturalWidth <= tileW && img.naturalHeight <= tileH)) return img.src;
    if (entry.previewDataUrl) return entry.previewDataUrl;
    const rect = materialIconRect(entry, ts, img), c = document.createElement('canvas'); c.width = rect.w; c.height = rect.h; c.getContext('2d').drawImage(img, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h); entry.previewDataUrl = c.toDataURL(); return entry.previewDataUrl;
  }
  function renderTilesetInfo() { els.tilesetInfo.innerHTML = state.tilesets.length ? state.tilesets.map((t) => `<div><b>${escapeHtml(t.name)}</b> · ${t.entries.length} 项 · ${t.kind}<br><small>${escapeHtml(t.path)}</small></div>`).join('<hr>') : '没有导入资源。可以直接选择 `bh-tiled/assets/tilesets` 目录。'; }
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  const FORCE_RENDER_MAX_DIM = 8192, FORCE_RENDER_MAX_AREA = 32 * 1024 * 1024;
  function resizeCanvas() {
    const z = Number(els.zoom.value), w = state.map.width * state.map.tilewidth, h = state.map.height * state.map.tileheight;
    const cssW = w * z, cssH = h * z;
    let scale = Math.min(1, (state.forceFullRender ? FORCE_RENDER_MAX_DIM : 2048) / Math.max(cssW, cssH));
    if (state.forceFullRender) scale = Math.min(scale, Math.sqrt(FORCE_RENDER_MAX_AREA / (cssW * cssH)));
    const pixelW = Math.max(1, Math.floor(cssW * scale)), pixelH = Math.max(1, Math.floor(cssH * scale));
    if (els.canvas.width !== pixelW) els.canvas.width = pixelW;
    if (els.canvas.height !== pixelH) els.canvas.height = pixelH;
    ctx.imageSmoothingEnabled = false;
    els.canvas.style.width = `${cssW}px`; els.canvas.style.height = `${cssH}px`; applyViewPan();
    els.zoomValue.textContent = `${z}x`;
  }
  function fitCanvas() {
    if (!state.map) return;
    const availableW = Math.max(120, els.wrap.clientWidth - 48), availableH = Math.max(120, els.wrap.clientHeight - 48);
    const raw = Math.min(availableW / (state.map.width * state.map.tilewidth), availableH / (state.map.height * state.map.tileheight));
    const z = Math.max(0.5, Math.min(4, Math.floor(raw * 4) / 4));
    els.zoom.value = String(z || 0.5); state.viewPan = { x: 0, y: 0 }; els.wrap.scrollLeft = 0; els.wrap.scrollTop = 0; render();
  }
  function zoomAtPoint(evt, direction) {
    if (!state.map) return;
    const oldZoom = Number(els.zoom.value), rect = els.canvas.getBoundingClientRect(), worldX = (evt.clientX - rect.left) / oldZoom, worldY = (evt.clientY - rect.top) / oldZoom;
    const next = Math.round(Math.max(0.5, Math.min(8, oldZoom * (direction > 0 ? 1.25 : 0.8))) * 4) / 4;
    if (next === oldZoom) return;
    els.zoom.value = String(next);
    resizeCanvas();
    const resizedRect = els.canvas.getBoundingClientRect();
    state.viewPan.x += evt.clientX - (resizedRect.left + worldX * next);
    state.viewPan.y += evt.clientY - (resizedRect.top + worldY * next);
    clampViewPan(); applyViewPan(); scheduleZoomRender();
  }
  function drawImageWithFlip(img, x, y, w, h, flipH, flipV) {
    if (!img?.complete) return;
    ctx.save();
    if (flipH || flipV) { ctx.translate(x + (flipH ? w : 0), y + (flipV ? h : 0)); ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1); ctx.drawImage(img, 0, 0, w, h); }
    else ctx.drawImage(img, x, y, w, h);
    ctx.restore();
  }
  function drawTile(gid, x, y, z, layerName = state.activeLayer) {
    const found = findEntry(gid); if (!found?.entry) return;
    const e = found.entry, w = state.map.tilewidth * z, h = state.map.tileheight * z, flags = gidFlags(gid);
    const cellX = Math.floor(x / w), cellY = Math.floor(y / h);
    const variant = found.ts.kind === 'materials' ? tileVariantIndex(cellX, cellY, layerName, entryVariantCount(e)) : 0;
    if (isSurfaceEntry(e)) { ctx.save(); ctx.fillStyle = '#d8b64e'; ctx.fillRect(x, y, w, h); ctx.restore(); return; }
    const marker = isMarkerEntry(found.ts, e);
    if (marker && !state.showMarkers) return;
    if (marker && isAirMarkerEntry(e)) return;
    const img = getImage(e);
    if (img && img.complete) {
      if (!(found.ts.kind === 'materials' && !marker && hasGenericTemplate(e))) {
        ctx.save();
        const tileHue = layerHueAt(mapLayer(layerName), cellX, cellY);
        if (tileHue !== null) ctx.filter = `hue-rotate(${tileHue}deg)`;
        if (marker) ctx.globalAlpha *= 0.24;
        if (flags.h || flags.v) { ctx.translate(x + (flags.h ? w : 0), y + (flags.v ? h : 0)); ctx.scale(flags.h ? -1 : 1, flags.v ? -1 : 1); x = 0; y = 0; }
        if (found.ts.kind === 'materials' && (img.naturalWidth > (Number(found.ts.json?.tilewidth) || 16) || img.naturalHeight > (Number(found.ts.json?.tileheight) || 16))) { const rect = previewSourceRect(e, found.ts, img, variant, 0); ctx.drawImage(img, rect.x, rect.y, rect.w, rect.h, x, y, w, h); } else ctx.drawImage(img, x, y, w, h);
        ctx.restore();
      }
    } else {
      const hue = (e.id * 47) % 360; ctx.fillStyle = e.missingImage ? '#5a2631' : (found.ts.kind === 'objects' ? `hsl(${(hue + 260) % 360} 40% 46%)` : `hsl(${hue} 30% 38%)`); ctx.fillRect(x, y, w, h);
      if (e.missingImage) { ctx.strokeStyle = '#a85a67'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1)); }
    }
  }
  function isAirMarkerEntry(entry) { return entry?.properties?.clear === 'true'; }
  function tileCellIsSolid(layer, x, y) {
    if (!layer || !Array.isArray(layer.data) || x < 0 || y < 0) return false;
    const w = layer.width || state.map.width, h = layer.height || state.map.height;
    if (x >= w || y >= h) return false;
    const gid = layer.data[y * w + x]; if (!gid) return false;
    const found = findEntry(gid);
    return !(found?.entry && isAirMarkerEntry(found.entry));
  }
  function tileCellBlocksObject(layer, x, y) {
    if (!layer || !Array.isArray(layer.data) || x < 0 || y < 0) return false;
    const w = layer.width || state.map.width, h = layer.height || state.map.height;
    if (x >= w || y >= h) return false;
    const gid = layer.data[y * w + x]; if (!gid) return false;
    const found = findEntry(gid);
    if (!found?.entry) return true;
    if (isAirMarkerEntry(found.entry)) return false;
    return !['platform', 'none'].includes(materialCollisionKindFor(found.entry));
  }
  function visibleCellBounds(z) {
    const wr = els.wrap.getBoundingClientRect(), cr = els.canvas.getBoundingClientRect();
    const tw = state.map.tilewidth * z, th = state.map.tileheight * z;
    if (!(tw > 0 && th > 0) || cr.width <= 0 || cr.height <= 0) return null;
    const x0 = Math.max(0, Math.floor((wr.left - cr.left) / tw) - 1);
    const y0 = Math.max(0, Math.floor((wr.top - cr.top) / th) - 1);
    const x1 = Math.min(state.map.width, Math.ceil((wr.right - cr.left) / tw) + 1);
    const y1 = Math.min(state.map.height, Math.ceil((wr.bottom - cr.top) / th) + 1);
    return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
  }
  function drawAirMarkerOutlines(z, bounds = null) {
    const tileW = state.map.tilewidth * z, tileH = state.map.tileheight * z;
    const airGids = new Set();
    for (const ts of state.tilesets) if (ts.kind === 'materials') for (const e of ts.entries) if (isMarkerEntry(ts, e) && isAirMarkerEntry(e)) airGids.add(e.gid);
    if (!airGids.size) return;
    const x0 = bounds ? bounds.x0 : 0, y0 = bounds ? bounds.y0 : 0;
    const x1 = bounds ? bounds.x1 : state.map.width, y1 = bounds ? bounds.y1 : state.map.height;
    const worldToPixel = ctx.getTransform().a;
    for (const layer of state.map.layers) {
      if (layer.visible === false || (layer.type !== 'tilelayer' && layer.type !== 'objectgroup')) continue;
      const w = state.map.width, h = state.map.height;
      const bx0 = Math.max(0, x0 - 1), by0 = Math.max(0, y0 - 1), bx1 = Math.min(w, x1 + 1), by1 = Math.min(h, y1 + 1), bw = bx1 - bx0, bh = by1 - by0;
      if (bw <= 0 || bh <= 0) continue;
      const mask = new Uint8Array(bw * bh); let any = false;
      if (layer.type === 'tilelayer') {
        const data = layer.data;
        for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) { const gid = data[y * w + x]; if (gid && airGids.has(normalizeGid(gid))) { mask[(y - by0) * bw + (x - bx0)] = 1; any = true; } }
      } else {
        for (const o of layer.objects || []) {
          if (o.gid == null || !airGids.has(normalizeGid(o.gid))) continue;
          const ox = Math.floor((Number(o.x) || 0) / state.map.tilewidth);
          const oy = Math.floor(objectTop(o) / state.map.tileheight);
          const ow = Math.ceil((Number(o.width) || state.map.tilewidth) / state.map.tilewidth);
          const oh = Math.ceil((Number(o.height) || state.map.tileheight) / state.map.tileheight);
          for (let y = Math.max(by0, oy); y < Math.min(by1, oy + oh); y++) for (let x = Math.max(bx0, ox); x < Math.min(bx1, ox + ow); x++) {
            mask[(y - by0) * bw + (x - bx0)] = 1; any = true;
          }
        }
      }
      if (!any) continue;
      const isAir = (x, y) => x >= bx0 && x < bx1 && y >= by0 && y < by1 && mask[(y - by0) * bw + (x - bx0)];
      const alpha = (layer.opacity ?? 1) * ((state.renderExporting || layer.name === state.activeLayer) ? 1 : 0.74);
      ctx.save(); ctx.globalAlpha = alpha;
      ctx.fillStyle = 'rgba(77, 222, 134, 0.08)';
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (isAir(x, y)) ctx.fillRect(x * tileW, y * tileH, tileW, tileH);
      ctx.beginPath();
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        if (!isAir(x, y)) continue;
        const left = x * tileW, top = y * tileH, right = left + tileW, bottom = top + tileH;
        if (!isAir(x, y - 1)) { ctx.moveTo(left, top); ctx.lineTo(right, top); }
        if (!isAir(x, y + 1)) { ctx.moveTo(left, bottom); ctx.lineTo(right, bottom); }
        if (!isAir(x - 1, y)) { ctx.moveTo(left, top); ctx.lineTo(left, bottom); }
        if (!isAir(x + 1, y)) { ctx.moveTo(right, top); ctx.lineTo(right, bottom); }
      }
      ctx.strokeStyle = 'rgba(94, 238, 153, 0.96)'; ctx.lineWidth = 2 / worldToPixel; ctx.lineCap = 'square'; ctx.stroke();
      ctx.restore();
    }
  }  function objectDrawRect(o, f, z) {
    const ow = Number(o.width) || state.map.tilewidth, oh = Number(o.height) || state.map.tileheight;
    const x0 = Number(o.x) || 0, bottom = Number(o.y) || 0;
    const e = f?.entry, img = e ? getImage(e) : null;
    if (e && img && img.complete && img.naturalWidth) {
      // OSB: object pos = getPos(tmx) - getImagePosition(properties); sprite drawable is then
      // translated by +orientation.imagePosition, which cancels the imagePosition shift.
      // Net: sprite bottom-left is the Tiled tile object x / y (Tiled y = bottom edge).
      const nw = img.naturalWidth, nh = img.naturalHeight;
      return { x: x0 * z, y: (bottom - nh) * z, w: nw * z, h: nh * z };
    }
    return { x: x0 * z, y: objectTop(o) * z, w: ow * z, h: oh * z };
  }
  function drawObjectLayerBase(layer, z) {
    const tw = state.map.tilewidth * z, th = state.map.tileheight * z;
    for (const o of layer.objects) { if (isWireObject(o)) continue;
      const f = findEntry(o.gid);
      if (f && isMarkerEntry(f.ts, f.entry) && !state.showMarkers) continue;
      const img = f?.entry ? getImage(f.entry) : null;
      markActiveMapImage(img);
      const r = objectDrawRect(o, f, z);
      ctx.globalAlpha = (layer.opacity ?? 1) * ((state.renderExporting || layer.name === state.activeLayer) ? 1 : 0.74);
      if (img && img.complete) { const flags = gidFlags(o.gid); drawImageWithFlip(img, r.x, r.y, r.w, r.h, flags.h, flags.v); }
      ctx.globalAlpha = 1;
    }
  }
  function drawObjectLayerObject(layer, o, z, preFound) {
    if (isWireObject(o)) return;
    const tw = state.map.tilewidth * z, th = state.map.tileheight * z;
    const f = preFound !== undefined ? preFound : findEntry(o.gid);
    if (f && isMarkerEntry(f.ts, f.entry) && !state.showMarkers) return;
    const img = f?.entry ? getImage(f.entry) : null;
    markActiveMapImage(img);
    const r = objectDrawRect(o, f, z);
    ctx.globalAlpha = (layer.opacity ?? 1) * ((state.renderExporting || layer.name === state.activeLayer) ? 1 : 0.74);
    if (img && img.complete) { const flags = gidFlags(o.gid); drawImageWithFlip(img, r.x, r.y, r.w, r.h, flags.h, flags.v); }
    ctx.globalAlpha = 1;
  }
  function tileLayerGamePhase(layer) {
    const n = String(layer?.name || '').trim().toLowerCase();
    if (n === 'back' || n === 'background') return 2; // RenderLayerBackgroundTile
    if (n === 'front' || n === 'foreground') return 18; // RenderLayerForegroundTile
    return null;
  }
  function drawTileLayerGamePass(layer, z, bounds) {
    const w = layer.width || state.map.width, tw = state.map.tilewidth * z, th = state.map.tileheight * z;
    const x0 = Math.max(0, bounds.x0), y0 = Math.max(0, bounds.y0), x1 = Math.min(w, bounds.x1), y1 = Math.min(layer.height || state.map.height, bounds.y1);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const gid = layer.data[y * w + x];
      if (gid) { ctx.globalAlpha = (layer.opacity ?? 1) * ((state.renderExporting || layer.name === state.activeLayer) ? 1 : 0.74); drawTile(gid, x * tw, y * th, z, layer.name); ctx.globalAlpha = 1; }
    }
    drawTemplateMaterialTiles(layer, z, { x0, y0, x1, y1 });
  }
  function drawMapContentLegacy(z, bounds) {
    state.map.layers.filter((l) => l.type === 'tilelayer' && l.visible !== false).forEach((l) => drawTileLayerGamePass(l, z, bounds));
    state.map.layers.filter((l) => l.type === 'objectgroup' && l.visible !== false).forEach((l) => drawObjectLayerBase(l, z));
  }
  // Default dungeon preview: OSB pass order. back tiles -> objects by EntityRenderLayer -> front tiles.
  // Editing layers stay exactly the same; only draw order changes. Unknown extra tilelayers keep legacy order.
  // Same-layer object tie order: OSB DungeonGeneratorWriter::flush() sorts m_objects
  // by `pos.y + pos.x / 1000.0` ascending, then calls placeObject / addEntity in that order.
  // It is NOT Tiled JSON object order and NOT the render layer value.
  // TMXObject::forEachTile (ObjectKind::Tile) computes tile pos = getPos(tmx) - getImagePosition(properties):
  // getPos = floor((tmx.x,tmx.y)/8); sb y = map.height - pos.y.
  function dungeonObjectGenerationSortKey(o, f) {
    const ip = objectImagePosition(f.entry, objectVolumeFor(f.entry));
    const gx = Math.trunc(Number(o.x || 0) / 8) - Math.trunc((Number(ip[0]) || 0) / 8);
    const gy = Math.trunc(Number(o.y || 0) / 8) + Math.trunc((Number(ip[1]) || 0) / 8);
    const sbY = state.map.height - gy;
    return sbY + gx / 1000;
  }
  function drawMapContentInGameOrder(z, bounds) {
    const tiles = state.map.layers.filter((l) => l.type === 'tilelayer' && l.visible !== false);
    if (!tiles.length || tiles.some((l) => tileLayerGamePhase(l) === null)) { drawMapContentLegacy(z, bounds); return; }
    const items = []; let seq = 0;
    for (const l of tiles) items.push({ key: tileLayerGamePhase(l) * ENTITY_RENDER_LAYER_SHIFT, kind: 0, seq: seq++, layer: l, genKey: 0 });
    for (const l of state.map.layers) {
      if (l.type !== 'objectgroup' || l.visible === false || !Array.isArray(l.objects)) continue;
      for (const o of l.objects) {
        if (isWireObject(o)) continue;
        const f = findEntry(o.gid); if (!f?.entry) continue;
        const key = isMarkerEntry(f.ts, f.entry) ? 1e15 : objectRenderLayerForEntry(f.entry);
        items.push({ key, kind: 1, seq: seq++, layer: l, o, f, genKey: dungeonObjectGenerationSortKey(o, f) });
      }
    }
    items.sort((a, b) => (a.key - b.key) || (a.kind - b.kind) || (a.genKey - b.genKey) || (a.seq - b.seq));
    if (window.DUNGEON_TRACE_ORDER) window.__dungeonLastOrder = { z, bounds, items: items.map((it) => it.kind === 0 ? { kind: 'tile', layer: it.layer.name, key: it.key } : { kind: 'object', layer: it.layer.name, name: String((it.f.entry.properties || {}).object || (it.f.entry.properties || {})['//name'] || ''), key: it.key }) };
    for (const it of items) {
      if (it.kind === 0) drawTileLayerGamePass(it.layer, z, bounds);
      else drawObjectLayerObject(it.layer, it.o, z, it.f);
    }
  }
  function drawObjectBoundsOverlay(z) {
    const selectedSet = new Set(state.selectedObjects);
    if (!state.showObjectBounds && !selectedSet.size) return;
    const tw = state.map.tilewidth * z, th = state.map.tileheight * z;
    for (const layer of state.map.layers) {
      if (layer.type !== 'objectgroup' || layer.visible === false) continue;
      for (const o of layer.objects) { if (isWireObject(o)) continue;
        const isSelected = selectedSet.has(o);
        if (!state.showObjectBounds && !isSelected) continue;
        const x = (o.x || 0) * z, y = objectTop(o) * z, w = (o.width || state.map.tilewidth) * z, h = (o.height || state.map.tileheight) * z;
        const f = findEntry(o.gid);
        if (f && isMarkerEntry(f.ts, f.entry) && !state.showMarkers) continue;
        const img = f?.entry ? getImage(f.entry) : null;
        markActiveMapImage(img);
        if (!(img && img.complete)) { ctx.fillStyle = layer.name === state.activeLayer ? '#dd7ff099' : '#8f6aad55'; ctx.fillRect(x, y, w || tw, h || th); }
        ctx.strokeStyle = isSelected ? '#fff' : '#dfb5ff';
        ctx.lineWidth = isSelected ? 2 : 1;
        ctx.strokeRect(x, y, w || tw, h || th);
        const label = o.name || o.type || f?.entry?.label || (o.gid != null ? `gid ${o.gid}` : `object ${o.id ?? ''}`);
        ctx.fillStyle = '#fff'; ctx.font = `${Math.max(9, 10 * z / 2)}px sans-serif`;
        ctx.fillText(label, x + 2, y + Math.min(h || th, 14));
      }
    }
  }
  function syncLightPreviewControls() {
    if (els.showLightPreview) els.showLightPreview.checked = !!state.showLightPreview;
    if (els.lightPreviewTime) {
      els.lightPreviewTime.value = state.lightPreviewTime === 'day' ? 'day' : 'night';
      els.lightPreviewTime.disabled = !state.showLightPreview;
    }
    if (els.forceFullRender) els.forceFullRender.checked = !!state.forceFullRender;
  }
  function objectLightForEntry(entry) {
    const p = entry?.properties || {};
    const name = String(p.object || p['//name'] || entry?.label || '').replace(/_orientation\d+$/i, '').toLowerCase();
    return objectLightByName.get(name) || null;
  }
  // Shared render-lighting.js handles only the generic glow/beam math. Dungeon supplies its own
  // source projection from Tiled image coordinates to game tilePosition + orientation lightPosition.
  function collectDungeonLights(z) {
    const L = window.StarboundLightPreview; if (!L) return [];
    const lights = [];
    for (const layer of state.map.layers) {
      if (layer.type !== 'objectgroup' || layer.visible === false) continue;
      for (const o of layer.objects || []) {
        if (o.gid == null || isWireObject(o)) continue;
        const found = findEntry(o.gid); if (!found?.entry || isMarkerEntry(found.ts, found.entry)) continue;
        const p = found.entry.properties || {};
        const name = String(p.object || p['//name'] || found.entry.label || '').replace(/_orientation\d+$/i, '').toLowerCase();
        const prof = L.profile(name), info = objectLightForEntry(found.entry);
        const c = prof?.c || info?.c; if (!c || info?.off) continue;
        let vol = null, raw = null, idx = 0;
        try { vol = objectVolumeFor(found.entry); raw = objectVolumeCandidates(found.entry); } catch (_) {}
        if (vol && raw) { const list = window.STARBOUND_OBJECT_VOLUMES?.[volKeyForName(name)] || null; if (Array.isArray(list)) idx = Math.max(0, list.indexOf(vol)); }
        const ois = Array.isArray(prof?.ois) ? prof.ois : [];
        const pose = ois[idx] || ois[0] || [0, 0, 0];
        const [lx, ly, beamAngle] = pose;
        const ip = vol ? objectImagePosition(found.entry, vol) : [0, 0];
        // TMXObject::forEachTile: tilePosition = tmx/8 - imagePosition/8, world-y = map.height - gy.
        // Object::lightSources: position + lightPosition + centerOfTile(0.5,0.5). Back to Tiled y-down:
        const gx = Math.trunc((Number(o.x) || 0) / 8) - Math.trunc((Number(ip[0]) || 0) / 8);
        const gy = Math.trunc((Number(o.y) || 0) / 8) + Math.trunc((Number(ip[1]) || 0) / 8);
        lights.push({ x: (gx + lx + 0.5) * state.map.tilewidth * z, y: (gy - ly - 0.5) * state.map.tileheight * z, color: c, point: !!prof?.point, pointBeam: prof?.pointBeam || 0, beamAmbience: prof?.beamAmbience || 0, beamAngle });
      }
    }
    return lights;
  }
  function volKeyForName(name) {
    const table = window.STARBOUND_OBJECT_VOLUMES || {};
    if (table[name]) return name;
    return Object.keys(table).find((k) => k.toLowerCase() === name) || name;
  }
  function drawLightPreview(z) {
    if (!state.showLightPreview) return;
    const tw = state.map.tilewidth * z, th = state.map.tileheight * z;
    const drawW = state.map.width * tw, drawH = state.map.height * th;
    window.StarboundLightPreview?.draw(ctx, { lights: collectDungeonLights(z), tileW: tw, tileH: th, time: state.lightPreviewTime, bounds: { x: 0, y: 0, w: drawW, h: drawH }, yAxisUp: true });
  }
  function renderBaseRegion(rect, z) {
    if (!rect || !baseCacheKey) return;
    const w = state.map.width, h = state.map.height;
    let x0 = Math.max(0, rect.x0), y0 = Math.max(0, rect.y0), x1 = Math.min(w, rect.x1), y1 = Math.min(h, rect.y1);
    if (largeViewportTransform) { const v = visibleCellBounds(z); if (!v) return; x0 = Math.max(x0, v.x0); y0 = Math.max(y0, v.y0); x1 = Math.min(x1, v.x1); y1 = Math.min(y1, v.y1); }
    if (x1 <= x0 || y1 <= y0) return;
    const tw = state.map.tilewidth * z, th = state.map.tileheight * z, drawW = w * tw, drawH = h * th;
    const mx0 = Math.max(0, x0 - 2), my0 = Math.max(0, y0 - 2), mx1 = Math.min(w, x1 + 2), my1 = Math.min(h, y1 + 2);
    const displayCtx = ctx; ctx = baseCtx; baseCtx.imageSmoothingEnabled = false;
    try {
      ctx.save();
    if (largeViewportTransform) ctx.setTransform(largeViewportTransform.a, 0, 0, largeViewportTransform.a, largeViewportTransform.e, largeViewportTransform.f);
      else ctx.setTransform(baseCanvas.width / drawW, 0, 0, baseCanvas.height / drawH, 0, 0);
      ctx.beginPath(); ctx.rect(x0 * tw, y0 * th, (x1 - x0) * tw, (y1 - y0) * th); ctx.clip();
      ctx.fillStyle = '#0f1724'; ctx.fillRect(x0 * tw, y0 * th, (x1 - x0) * tw, (y1 - y0) * th);
      drawMapContentInGameOrder(z, { x0: mx0, y0: my0, x1: mx1, y1: my1 });
      ctx.restore();
    } finally { ctx = displayCtx; }
  }
  function prepareLargeViewport() {
    const ww = Math.max(1, els.wrap.clientWidth), wh = Math.max(1, els.wrap.clientHeight);
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const bw = Math.max(1, Math.round(ww * dpr)), bh = Math.max(1, Math.round(wh * dpr));
    if (viewportCanvas.width !== bw) viewportCanvas.width = bw;
    if (viewportCanvas.height !== bh) viewportCanvas.height = bh;
    viewportCanvas.style.width = `${ww}px`; viewportCanvas.style.height = `${wh}px`;
    viewportCanvas.style.transform = 'none';
    viewportCanvas.classList.add('active'); els.canvas.style.opacity = '0';
    viewportCtx.imageSmoothingEnabled = false;
    const wr = els.wrap.getBoundingClientRect(), cr = els.canvas.getBoundingClientRect();
    const ox = cr.left - wr.left + els.canvas.clientLeft, oy = cr.top - wr.top + els.canvas.clientTop;
    const ex = Math.round(ox * dpr), ey = Math.round(oy * dpr);
    viewportCtx.setTransform(dpr, 0, 0, dpr, ex, ey);
    largeViewportTransform = { a: dpr, e: ex, f: ey };
  }
  function hideLargeViewport() { viewportCanvas.classList.remove('active'); viewportCanvas.style.transform = 'none'; els.canvas.style.opacity = ''; largeViewportTransform = null; }
  function shouldUseViewport(z) {
    if (!state.map || state.forceFullRender) return false;
    const cssW = state.map.width * state.map.tilewidth * z, cssH = state.map.height * state.map.tileheight * z;
    return state.map.width * state.map.height > 180000 || cssW > 2048 || cssH > 2048;
  }
  // ===== 接线模式（wire mode） =====
  const wireDefsLower = new Map(Object.entries(window.STARBOUND_OBJECT_WIRES || {}).map(([k, v]) => [k.toLowerCase(), v]));
  function isWireObject(o) { return !!o && Array.isArray(o.polyline); }
  function allWireObjects() {
    const out = [];
    for (const l of state.map.layers) { if (l.type !== 'objectgroup' || l.visible === false) continue; for (const o of l.objects || []) if (isWireObject(o)) out.push(o); }
    return out;
  }
  function objectWireDefinition(entry) {
    const p = entry?.properties || {};
    const name = String(p.object || p['//name'] || entry?.label || '').replace(/_orientation\d+$/i, '').toLowerCase();
    return wireDefsLower.get(name) || null;
  }
  function objectWireNodesFor(o) {
    if (!o || o.gid == null) return [];
    const found = findEntry(o.gid); if (!found || found.ts.kind !== 'objects' || isMarkerEntry(found.ts, found.entry)) return [];
    const def = objectWireDefinition(found.entry); if (!def) return [];
    const im = objectImagePosition(found.entry, objectVolumeFor(found.entry));
    const tw = state.map.tilewidth || 8, th = state.map.tileheight || 8;
    const bx = Math.trunc((Number(o.x) || 0) / tw) - Math.trunc((Number(im[0]) || 0) / tw);
    const by = Math.trunc((Number(o.y) || 0) / th) + Math.trunc((Number(im[1]) || 0) / th) - 1;
    const out = [];
    for (const [dir, list] of [['in', def.in || []], ['out', def.out || []]]) {
      for (let i = 0; i < list.length; i++) { const n = list[i]; if (!Array.isArray(n)) continue; out.push({ x: bx + Number(n[0]), y: by - Number(n[1]), dir, index: i, object: o }); }
    }
    return out;
  }
  function allWireNodes() {
    const out = [];
    for (const layer of state.map.layers) { if (layer.type !== 'objectgroup' || layer.visible === false) continue; for (const o of layer.objects || []) { if (isWireObject(o) || o.gid == null) continue; for (const n of objectWireNodesFor(o)) out.push(n); } }
    return out;
  }
  function wireTilePoints(o) {
    const tw = state.map.tilewidth || 8, th = state.map.tileheight || 8;
    return (o.polyline || []).map((p) => ({ x: Math.floor(((Number(o.x) || 0) + Number(p.x || 0)) / tw), y: Math.floor(((Number(o.y) || 0) + Number(p.y || 0)) / th) }));
  }
  function wireAtCell(x, y) { for (const w of allWireObjects()) if (wireTilePoints(w).some((p) => p.x === x && p.y === y)) return w; return null; }
  function drawWireOverlay(z) {
    const tw = state.map.tilewidth * z, th = state.map.tileheight * z;
    ctx.save();
    for (const layer of state.map.layers) {
      if (layer.type !== 'objectgroup' || layer.visible === false) continue;
      for (const o of layer.objects || []) {
        if (!isWireObject(o) || !Array.isArray(o.polyline) || o.polyline.length < 2) continue;
        ctx.save(); ctx.strokeStyle = o === state.selectedWire ? '#ffe36e' : '#e1a53a'; ctx.lineWidth = o === state.selectedWire ? 3 : 2; ctx.globalAlpha = .95; ctx.beginPath();
        o.polyline.forEach((p, i) => { const X = ((Number(o.x) || 0) + Number(p.x || 0)) * z, Y = ((Number(o.y) || 0) + Number(p.y || 0)) * z; if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y); });
        ctx.stroke(); ctx.restore();
      }
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const n of allWireNodes()) {
      const cx = (n.x + .5) * tw, cy = (n.y + .5) * th;
      if (cx < -tw || cy < -th || cx > state.map.width * tw + tw || cy > state.map.height * th + th) continue;
      const pending = state.wirePending && state.wirePending.x === n.x && state.wirePending.y === n.y && state.wirePending.dir === n.dir && state.wirePending.index === n.index;
      const r = Math.max(2.5, Math.min(tw, th) * .3);
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = pending ? '#fff36b' : (n.dir === 'out' ? '#ff9b3d' : '#41bdff'); ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = pending ? '#ffffff' : '#071019'; ctx.stroke();
      ctx.fillStyle = '#06101a'; ctx.font = `700 ${Math.max(6, Math.min(tw, th) * .72)}px monospace`; ctx.fillText(n.dir === 'out' ? 'O' : 'I', cx, cy + .2);
    }
    if (state.wirePending && state.wireHover) {
      ctx.strokeStyle = '#fff36b'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.beginPath();
      ctx.moveTo((state.wirePending.x + .5) * tw, (state.wirePending.y + .5) * th); ctx.lineTo((state.wireHover.x + .5) * tw, (state.wireHover.y + .5) * th); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.restore();
  }
  function createWireBetween(from, to) {
    const aKey = `${from.x},${from.y}`, bKey = `${to.x},${to.y}`;
    for (const w of allWireObjects()) {
      const pts = wireTilePoints(w); if (!pts.length) continue;
      const a = `${pts[0].x},${pts[0].y}`, b = `${pts[pts.length - 1].x},${pts[pts.length - 1].y}`;
      if ((a === aKey && b === bKey) || (a === bKey && b === aKey)) { state.wirePending = null; state.selectedWire = w; render(); setStatus('这条接线已经存在，已选中它；按 Delete 可删除。'); return; }
    }
    let layer = state.map.layers.find((l) => l.type === 'objectgroup' && l.name === 'wires');
    if (!layer) { const id = Math.max(0, ...state.map.layers.map((l) => Number(l.id) || 0)) + 1; layer = { id, name: 'wires', type: 'objectgroup', color: '#e1a53a', draworder: 'topdown', objects: [], opacity: 1, visible: true, x: 0, y: 0 }; state.map.layers.push(layer); }
    if (layer.visible === false) layer.visible = true;
    const tw = state.map.tilewidth || 8, th = state.map.tileheight || 8;
    const wireId = state.nextObjectId++;
    // OpenStarbound TMXObject marks real wire polylines with wire="_polylineWire<objectId>" and
    // local="true"; Tiled::Tile turns that property into a WireBrush. A plain polyline is drawn
    // by Tiled but ignored by the dungeon generator.
    const wire = { id: wireId, name: '', type: '', x: from.x * tw, y: from.y * th, width: 0, height: 0, rotation: 0, visible: true, properties: { wire: `_polylineWire${wireId}`, local: 'true' }, propertytypes: { wire: 'string', local: 'string' }, polyline: [{ x: 0, y: 0 }, { x: (to.x - from.x) * tw, y: (to.y - from.y) * th }] };
    (layer.objects ||= []).push(wire); state.wirePending = null; state.selectedWire = wire;
    recordHistory(); renderLayers(); render();
    setStatus(`已连接输出 (${from.x},${from.y}) → 输入 (${to.x},${to.y})（Tiled polyline，wire 自动分组）。Delete 可删除，Ctrl+Z 可撤销。`);
  }
  function handleWireModeCanvasMouseDown(e) {
    if (e.button === 2) { if (state.wirePending) { state.wirePending = null; setStatus('已取消待接线。'); } else { state.selectedWire = null; setStatus('接线模式：点橙色输出节点(O)，再点蓝色输入节点(I)。'); } render(); return; }
    if (e.button !== 0) return;
    const c = cellAt(e); state.hoverCell = c; if (!inMapCell(c)) return;
    const nodes = allWireNodes().filter((n) => n.x === c.x && n.y === c.y);
    const outs = nodes.filter((n) => n.dir === 'out'), ins = nodes.filter((n) => n.dir === 'in');
    if (state.wirePending) {
      if (ins.length) { createWireBetween(state.wirePending, ins[0]); return; }
      if (outs.length) { state.wirePending = outs[0]; state.selectedWire = null; render(); setStatus(`已改选输出节点 O${outs[0].index} (${c.x},${c.y})；请再点一个蓝色输入节点。`); return; }
      setStatus('接线模式：请点一个蓝色输入节点（I），或右键/Esc 取消。'); return;
    }
    if (outs.length) { state.wirePending = outs[0]; state.selectedWire = null; render(); setStatus(`已选输出节点 O${outs[0].index} (${c.x},${c.y})；请再点一个蓝色输入节点。`); return; }
    if (ins.length) { const w = wireAtCell(c.x, c.y); if (w) { state.selectedWire = w; render(); setStatus('已选中这条接线；按 Delete 删除。'); return; } setStatus('接线模式：请先点橙色输出节点（O），再点输入节点。'); return; }
    const w = wireAtCell(c.x, c.y); if (w) { state.selectedWire = w; render(); setStatus('已选中这条接线；按 Delete 删除。'); return; }
    state.selectedWire = null; render(); setStatus('这里没有 wire 节点；请点对象的橙色 O / 蓝色 I 节点。');
  }
  function deleteSelectedWire() {
    if (!state.selectedWire) { setStatus('请先选中一条接线（点它的输入节点或线）。'); return; }
    let layer = null; for (const l of state.map.layers) if (l.type === 'objectgroup' && (l.objects || []).includes(state.selectedWire)) { layer = l; break; }
    if (!layer) { state.selectedWire = null; return; }
    layer.objects = layer.objects.filter((o) => o !== state.selectedWire); state.selectedWire = null; recordHistory(); render(); setStatus('已删除接线；Ctrl+Z 可撤销。');
  }
  function handleWireModeKeydown(e, editing) {
    if (e.key === 'Escape') { e.preventDefault(); if (state.wirePending) { state.wirePending = null; setStatus('已取消待接线。'); render(); } else exitWireMode(); return; }
    if (!editing && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); deleteSelectedWire(); return; }
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); if (state.historyIndex > state.wireHistoryBase) { undo(); state.selectedWire = null; state.wirePending = null; setStatus('已撤销接线（Ctrl+Z）。'); } else setStatus('接线模式中没有可撤销的接线；进入前的编辑不会被撤销。'); return; }
      if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); setStatus('接线模式中不支持重做；请退出后再重做。'); return; }
    }
  }
  function enterWireMode() {
    if (state.wireMode) return;
    if (state.painting) finishCanvasStroke();
    state.wireMode = true; state.wirePending = null; state.wireHover = null; state.selectedWire = null; state.wireHistoryBase = state.historyIndex;
    state.selectedObject = null; state.tileSelection = null; state.selectionMove = null; state.shiftLine = null; state.strokeStart = null; state.strokeEnd = null; state.painting = false; state.selecting = false;
    const list = [...document.querySelectorAll('button,input,textarea,select')].filter((el) => el.id !== 'wireModeBtn');
    state.wireDisabled = list.map((el) => [el, el.disabled]); list.forEach((el) => { el.disabled = true; });
    document.body.classList.add('wire-mode'); $('wireModeBtn').classList.add('wire-on'); $('wireModeBtn').textContent = '退出接线模式'; $('wireModeBtn').blur();
    invalidateBaseCache(); render();
    setStatus('接线模式（硬模态）：点橙色 O 输出节点 → 蓝色 I 输入节点；Esc/右键取消待连线；Delete 删除选中接线；Ctrl+Z 撤销接线；Esc 无待连线时退出。');
  }
  function exitWireMode() {
    if (!state.wireMode) return;
    state.wireMode = false; state.wirePending = null; state.wireHover = null; state.selectedWire = null; state.wireHistoryBase = 0;
    for (const [el, was] of state.wireDisabled || []) el.disabled = was; state.wireDisabled = null;
    document.body.classList.remove('wire-mode'); $('wireModeBtn').classList.remove('wire-on'); $('wireModeBtn').textContent = '接线模式';
    updateHistoryButtons(); invalidateBaseCache(); render();
    setStatus('已退出接线模式，恢复普通编辑（进入前的工具/图层保持不变）。');
  }
  function render() {
    if (!state.map) return;
    resizeCanvas();
    const z = Number(els.zoom.value), largeMode = shouldUseViewport(z);
    if (largeMode) {
      prepareLargeViewport();
      const mainCtx = ctx; ctx = viewportCtx;
      try { renderMapFrame(z, true); } finally { ctx = mainCtx; }
      if (state.painting && !viewportSettling) armViewportSettleRefresh();
    } else { hideLargeViewport(); renderMapFrame(z, false); }
  }
  function renderMapFrame(z, largeMode) {
    activeMapImages = new Set();
    pendingMapImages = new Set();
    clearTimeout(mapImageFallbackTimer); mapImageFallbackTimer = 0;
    if (!templateRenderOverride && state.map.layers.some((l) => l.type === 'tilelayer' && l.name === 'back' && l.visible !== false)) getShadowAtlasImage();
    ctx.imageSmoothingEnabled = false; if (baseCtx) baseCtx.imageSmoothingEnabled = false;
    const tw = state.map.tilewidth * z, th = state.map.tileheight * z;
    const drawW = state.map.width * tw, drawH = state.map.height * th;
    const outCanvas = ctx.canvas;
    const view = largeMode ? visibleCellBounds(z) : null;
    const viewKey = largeMode ? (view ? `${view.x0},${view.y0},${view.x1},${view.y1}` : 'none') : '';
    const layerKey = state.map.layers.map((l) => `${l.type}:${l.visible === false ? 0 : 1}:${l.opacity ?? 1}:${l.width || 0}:${l.height || 0}:${l.data?.length || 0}:${l.objects?.length || 0}`).join('|');
    const cacheKey = `${outCanvas.width}x${outCanvas.height}|${z}|${state.activeLayer}|${state.showMarkers ? 1 : 0}|${layerKey}|${largeMode ? viewKey : 'small'}`;
    const cacheHit = cacheKey === baseCacheKey && baseCanvas.width === outCanvas.width && baseCanvas.height === outCanvas.height;
    if (largeMode) ctx.setTransform(largeViewportTransform.a, 0, 0, largeViewportTransform.a, largeViewportTransform.e, largeViewportTransform.f);
    else ctx.setTransform(els.canvas.width / drawW, 0, 0, els.canvas.height / drawH, 0, 0);
    if (cacheHit && pendingBaseRegion) { const region = pendingBaseRegion; pendingBaseRegion = null; renderBaseRegion(region, z); }
    if (cacheHit) {
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, outCanvas.width, outCanvas.height); ctx.drawImage(baseCanvas, 0, 0); ctx.restore();
    } else {
      pendingBaseRegion = null;
      if (largeMode) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, outCanvas.width, outCanvas.height); ctx.restore(); }
      ctx.clearRect(0, 0, drawW, drawH); ctx.fillStyle = '#0f1724'; ctx.fillRect(0, 0, drawW, drawH);
      const bx0 = view ? view.x0 : 0, by0 = view ? view.y0 : 0, bx1 = view ? view.x1 : state.map.width, by1 = view ? view.y1 : state.map.height;
      drawMapContentInGameOrder(z, { x0: bx0, y0: by0, x1: bx1, y1: by1 });
      baseCanvas.width = outCanvas.width; baseCanvas.height = outCanvas.height;
      baseCtx.imageSmoothingEnabled = false; baseCtx.setTransform(1, 0, 0, 1, 0, 0);
      baseCtx.clearRect(0, 0, baseCanvas.width, baseCanvas.height); baseCtx.drawImage(outCanvas, 0, 0);
      baseCacheKey = cacheKey;
    }
    drawLightPreview(z);
    if (state.showMarkers) { const airBounds = visibleCellBounds(z); if (airBounds) drawAirMarkerOutlines(z, airBounds); }
    drawObjectBoundsOverlay(z);
    if (state.shiftPreview && selectedTileLayers().length) {
      const sp = state.shiftPreview, previewGid = state.selected?.gid || 0;
      const spCells = [...new Map(shapeCells(sp.from, sp.to, 'line').flatMap((c) => symmetryPoints(c)).map((c) => [`${c.x},${c.y}`, c])).values()];
      ctx.save(); ctx.globalAlpha = 0.38; spCells.forEach((c) => { if (previewGid) drawTile(previewGid, c.x * tw, c.y * th, z); else { ctx.fillStyle = '#7cc7ff'; ctx.fillRect(c.x * tw, c.y * th, tw, th); } }); ctx.restore();
    }
    if (state.strokeStart && state.strokeEnd && (state.activeTool === 'line' || state.activeTool === 'rect' || state.shiftLine) && selectedTileLayers().length) {
      ctx.globalAlpha = 0.55; const previewGid = state.strokeErase ? 0 : (state.selected?.gid || 0);
      const previewKind = state.shiftLine ? 'line' : state.activeTool;
      const previewCells = [...new Map(shapeCells(state.strokeStart, state.strokeEnd, previewKind).flatMap((c) => symmetryPoints(c)).map((c) => [`${c.x},${c.y}`, c])).values()];
      previewCells.forEach((c) => { if (previewGid) drawTile(previewGid, c.x * tw, c.y * th, z); else { ctx.fillStyle = '#ef6f7899'; ctx.fillRect(c.x * tw, c.y * th, tw, th); } }); ctx.globalAlpha = 1;
    }
    if (els.showGrid.checked) { ctx.strokeStyle = '#ffffff1c'; ctx.lineWidth = 1; for (let x = 0; x <= state.map.width; x++) { ctx.beginPath(); ctx.moveTo(x * tw + .5, 0); ctx.lineTo(x * tw + .5, drawH); ctx.stroke(); } for (let y = 0; y <= state.map.height; y++) { ctx.beginPath(); ctx.moveTo(0, y * th + .5); ctx.lineTo(drawW, y * th + .5); ctx.stroke(); } }
    if (els.showCoords.checked && z >= 1.5) {
      ctx.fillStyle = '#ffffff88';
      ctx.font = `${Math.max(7, Math.min(11, 5 * z))}px monospace`;
      const step = z >= 3 ? 2 : 4;
      for (let y = 0; y < state.map.height; y += step) for (let x = 0; x < state.map.width; x += step) {
        ctx.fillText(`${x},${y}`, x * tw + 2, y * th + Math.min(th - 2, 10));
      }
    }
    if (state.selectionMove) {
      const m = state.selectionMove, dx = m.offset.x, dy = m.offset.y, W = state.map.width, H = state.map.height;
      ctx.save(); ctx.globalAlpha = 0.55;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m.mask[y * W + x]) {
        const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        for (const piece of m.layers) { const gid = piece.data[y * W + x]; if (gid) drawTile(gid, nx * tw, ny * th, z); }
      }
      ctx.restore();
    }
    drawObjectPlacementPreview(z);
    const selection = selectionBounds();
    if (selection && selection.layers.some((selLayer) => selLayer.visible !== false)) {
      const W = state.map.width, H = state.map.height, sm = selection.mask;
      const selHas = (x, y) => x >= 0 && y >= 0 && x < W && y < H && sm[y * W + x];
      ctx.save();
      ctx.fillStyle = '#4b9fff2e';
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (sm[y * W + x]) ctx.fillRect(x * tw, y * th, tw, th);
      ctx.beginPath();
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (sm[y * W + x]) {
        const left = x * tw, top = y * th, right = left + tw, bottom = top + th;
        if (!selHas(x, y - 1)) { ctx.moveTo(left, top); ctx.lineTo(right, top); }
        if (!selHas(x, y + 1)) { ctx.moveTo(left, bottom); ctx.lineTo(right, bottom); }
        if (!selHas(x - 1, y)) { ctx.moveTo(left, top); ctx.lineTo(left, bottom); }
        if (!selHas(x + 1, y)) { ctx.moveTo(right, top); ctx.lineTo(right, bottom); }
      }
      ctx.strokeStyle = '#7fd2ff'; ctx.lineWidth = 2; ctx.setLineDash([5, 3]); ctx.stroke();
      ctx.restore();
    }
    if (state.tileMarquee) {
      const mq = state.tileMarquee, mx = Math.min(mq.x1, mq.x2), my = Math.min(mq.y1, mq.y2), mw = Math.abs(mq.x2 - mq.x1) + 1, mh = Math.abs(mq.y2 - mq.y1) + 1;
      ctx.save();
      ctx.fillStyle = mq.mode === 'subtract' ? '#ff7b7b18' : mq.mode === 'add' ? '#5be48c18' : mq.mode === 'intersect' ? '#b686ff18' : '#ffd16618';
      ctx.strokeStyle = mq.mode === 'subtract' ? '#ff9b9b' : mq.mode === 'add' ? '#7ff0ad' : mq.mode === 'intersect' ? '#c8a6ff' : '#ffd166';
      ctx.lineWidth = 2; ctx.setLineDash([5, 3]);
      ctx.fillRect(mx * tw, my * th, mw * tw, mh * th);
      ctx.strokeRect(mx * tw + 1, my * th + 1, Math.max(1, mw * tw - 2), Math.max(1, mh * th - 2));
      ctx.restore();
    }
    if (state.objectMarquee) {
      const mq = state.objectMarquee, mx = Math.min(mq.x1, mq.x2), my = Math.min(mq.y1, mq.y2), mw = Math.abs(mq.x2 - mq.x1) + 1, mh = Math.abs(mq.y2 - mq.y1) + 1;
      ctx.save();
      ctx.fillStyle = mq.mode === 'subtract' ? '#ff7b7b22' : mq.mode === 'add' ? '#5be48c22' : '#ffd16622';
      ctx.strokeStyle = mq.mode === 'subtract' ? '#ff9b9b' : mq.mode === 'add' ? '#7ff0ad' : '#ffd166';
      ctx.lineWidth = 2; ctx.setLineDash([5, 3]);
      ctx.fillRect(mx * tw, my * th, mw * tw, mh * th);
      ctx.strokeRect(mx * tw + 1, my * th + 1, Math.max(1, mw * tw - 2), Math.max(1, mh * th - 2));
      ctx.restore();
    }
    if (state.inspectedTile) {
      const layer = state.map.layers.find((l) => l.type === 'tilelayer' && l.name === state.inspectedTile.layer);
      if (layer && layer.visible !== false) {
        ctx.save(); ctx.strokeStyle = '#8be9ff'; ctx.lineWidth = 2;
        ctx.strokeRect(state.inspectedTile.x * tw + 1, state.inspectedTile.y * th + 1, Math.max(1, tw - 2), Math.max(1, th - 2));
        ctx.restore();
      }
    }
    if (state.showSymmetryAxes && (state.symmetryX || state.symmetryY)) {
      const cx = drawW / 2, cy = drawH / 2;
      ctx.save(); ctx.globalAlpha = 1; ctx.lineWidth = 2; ctx.setLineDash([7, 4]); ctx.font = `${Math.max(9, Math.min(13, 5 * z))}px sans-serif`;
      if (state.symmetryX) { ctx.strokeStyle = '#ffcf6e'; ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, drawH); ctx.stroke(); ctx.fillStyle = '#ffe1a3'; ctx.fillText('左右对称轴', cx + 4, 14); }
      if (state.symmetryY) { ctx.strokeStyle = '#76d4ff'; ctx.beginPath(); ctx.moveTo(0, cy); ctx.lineTo(drawW, cy); ctx.stroke(); ctx.fillStyle = '#b8e9ff'; ctx.fillText('上下对称轴', 4, Math.max(12, cy - 4)); }
      ctx.restore();
    }
    if (state.renderExportRect) drawDungeonRenderExportOverlay(z);
    if (state.wireMode) drawWireOverlay(z);
    els.hint.hidden = state.tilesets.length > 0 || state.map.layers.some((l) => l.type === 'tilelayer' && l.data.some(Boolean));
  }
  function renderAll() { invalidateBaseCache(); invalidateObjectOccupancy(); renderLayers(); renderTilesetButtons(); renderPalette(); renderTilesetInfo(); render(); updateInspector(); }

  function cellAt(evt) { const r = els.canvas.getBoundingClientRect(), z = Number(els.zoom.value); return { x: Math.floor((evt.clientX - r.left) / (state.map.tilewidth * z)), y: Math.floor((evt.clientY - r.top) / (state.map.tileheight * z)) }; }
  function inMapCell(c) { return c && c.x >= 0 && c.y >= 0 && c.x < state.map.width && c.y < state.map.height; }
  function clampMapCell(c) { return { x: Math.max(0, Math.min(state.map.width - 1, c.x)), y: Math.max(0, Math.min(state.map.height - 1, c.y)) }; }
  function shapeCells(a, b, kind) {
    if (!inMapCell(a) || !inMapCell(b)) return [];
    const cells = [];
    if (kind === 'rect') {
      for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) cells.push({ x, y });
      return cells;
    }
    let x = a.x, y = a.y, dx = Math.abs(b.x - a.x), sx = a.x < b.x ? 1 : -1, dy = -Math.abs(b.y - a.y), sy = a.y < b.y ? 1 : -1, error = dx + dy;
    while (true) { cells.push({ x, y }); if (x === b.x && y === b.y) break; const e2 = 2 * error; if (e2 >= dy) { error += dy; x += sx; } if (e2 <= dx) { error += dx; y += sy; } }
    return cells.filter(inMapCell);
  }
  function symmetryPoints(c) {
    const points = [{ x: c.x, y: c.y }];
    if (state.symmetryX) points.push({ x: state.map.width - 1 - c.x, y: c.y });
    if (state.symmetryY) points.push({ x: c.x, y: state.map.height - 1 - c.y });
    if (state.symmetryX && state.symmetryY) points.push({ x: state.map.width - 1 - c.x, y: state.map.height - 1 - c.y });
    const seen = new Set();
    return points.filter((p) => { const key = `${p.x},${p.y}`; if (seen.has(key)) return false; seen.add(key); return true; }).filter(inMapCell);
  }
  function paintCells(layer, cells, value) {
    if (layer.name === 'back' && value && selectedMaterialIsIllegalBack()) { const f = selectedEntry(); setStatus(isLiquidMaterialEntry(f.entry) ? '液体不能画在 back 背景层；请切换到 front。' : '这个材质在原版 .material 中设置了 foregroundOnly: true，不能画在 back 背景层；请切换到 front。'); return; }
    const blocked = layer.name === 'front' && value ? getObjectOccupiedCells() : null;
    const written = new Set(); let skipped = 0;
    for (const cell of cells) for (const sym of symmetryPoints(cell)) {
      const key = `${sym.x},${sym.y}`; if (written.has(key)) continue;
      if (blocked?.has(key)) { skipped++; continue; }
      written.add(key);
      writeTileValue(layer, sym.x, sym.y, value);
    }
    if (skipped) setStatus(`跳过 ${skipped} 格：不能把 front 前景方块画在已有对象的占用格上（back 背景墙仍可画）。`);
  }
  function floodFill(layer, start, value, region = null, blocked = null) {
    const old = layer.data[start.y * layer.width + start.x];
    const splitColor = old === value && old !== 0, startColor = splitColor ? tileFillColor(layer, start.x, start.y) : null;
    const queue = [start], visited = new Set();
    while (queue.length) {
      const c = queue.pop(), key = `${c.x},${c.y}`; if (visited.has(key) || !inMapCell(c)) continue; visited.add(key);
      if (blocked?.has(key) || (region && !selectionHasCell(region, c.x, c.y))) continue;
      const index = c.y * layer.width + c.x; if (layer.data[index] !== old) continue;
      if (splitColor && tileFillColor(layer, c.x, c.y) !== startColor) continue;
      writeTileValue(layer, c.x, c.y, value);
      queue.push({ x: c.x - 1, y: c.y }, { x: c.x + 1, y: c.y }, { x: c.x, y: c.y - 1 }, { x: c.x, y: c.y + 1 });
    }
  }
  function fillAt(layer, c, value, blocked = null) {
    const mode = state.fillMode || 'connected';
    const activeSelection = selectionBounds();
    const selection = activeSelection && activeSelection.layers.some((selLayer) => selLayer.name === layer.name) ? activeSelection : null;
    const index = c.y * layer.width + c.x;
    const old = layer.data[index];
    const recolorSameGid = old === value && old !== 0;
    const targetColor = value && entryIsColorable(selectedEntry()?.entry) ? state.paintColorVariant : null;
    const sameTarget = old === value && (old === 0 || tileFillColor(layer, c.x, c.y) === targetColor);
    const sourceColor = recolorSameGid ? tileFillColor(layer, c.x, c.y) : null;
    if (mode === 'selection') {
      if (!selection) { setStatus('填充模式“选区”需要先在当前方块图层拖出一个选区。'); return; }
      if (!selectionHasCell(selection, c.x, c.y)) { setStatus('请点击选区内部；当前只会填充选区范围。'); return; }
      for (let y = selection.y; y < selection.y + selection.h; y++) for (let x = selection.x; x < selection.x + selection.w; x++) if (selectionHasCell(selection, x, y) && !blocked?.has(`${x},${y}`)) writeTileValue(layer, x, y, value);
      setStatus(`已按选区填充 ${selection.w}×${selection.h} 格`); return;
    }
    if (mode === 'layer') {
      for (let y = 0; y < layer.height; y++) for (let x = 0; x < layer.width; x++) if (!blocked?.has(`${x},${y}`)) writeTileValue(layer, x, y, value);
      setStatus(`已填充整个 ${layer.name} 图层（${layer.width}×${layer.height} 格）`); return;
    }
    if (mode === 'all') {
      if (selection && !selectionHasCell(selection, c.x, c.y)) { setStatus('当前有选区：全部同块填充只会修改选区内部。'); return; }
      if (sameTarget) { setStatus('该位置已经是当前目标方块和颜色。'); return; }
      const x0 = selection ? selection.x : 0, y0 = selection ? selection.y : 0;
      const x1 = selection ? selection.x + selection.w : layer.width, y1 = selection ? selection.y + selection.h : layer.height;
      let count = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if ((!selection || selectionHasCell(selection, x, y)) && !blocked?.has(`${x},${y}`) && layer.data[y * layer.width + x] === old && (!recolorSameGid || tileFillColor(layer, x, y) === sourceColor)) { writeTileValue(layer, x, y, value); count++; }
      setStatus(`已替换 ${count} 个同块区域${selection ? '（限选区内）' : '（整层）'}`); return;
    }
    if (selection && !selectionHasCell(selection, c.x, c.y)) { setStatus('当前有选区：连续同块填充只会修改选区内部。'); return; }
    if (sameTarget) { setStatus('该位置已经是当前目标方块和颜色。'); return; }
    floodFill(layer, c, value, selection, blocked);
    setStatus(selection ? `已在选区内连续填充 ${value ? '当前方块' : '空格'}` : `已连续填充 ${value ? '当前方块' : '空格'}`);
  }
  function fillWithSymmetry(layer, c, value) {
    if (layer.name === 'back' && value && selectedMaterialIsIllegalBack()) { const f = selectedEntry(); setStatus(isLiquidMaterialEntry(f.entry) ? '液体不能画在 back 背景层；请切换到 front。' : '这个材质在原版 .material 中设置了 foregroundOnly: true，不能画在 back 背景层；请切换到 front。'); return; }
    const blocked = layer.name === 'front' && value ? getObjectOccupiedCells() : null;
    const points = (state.fillMode || 'connected') === 'connected' ? symmetryPoints(c) : [c];
    points.forEach((point) => fillAt(layer, point, value, blocked));
  }
  function pickTileAt(c) {
    const layer = activeTileLayer(); if (!layer || !inMapCell(c)) return;
    const rawGid = layer.data[c.y * layer.width + c.x] || 0, gid = normalizeGid(rawGid), found = gid ? findEntry(gid) : null;
    if (!found?.entry) { setStatus('这个格子没有可识别的方块。'); return; }
    state.selected = { gid, tsIndex: state.tilesets.indexOf(found.ts), entry: found.entry }; if (found.ts.kind === 'materials' && !isMarkerEntry(found.ts, found.entry)) rememberRecentBlock(found.ts, found.entry); state.activeTool = 'paint'; syncToolOptionsVisibility();
    if (state.paletteMode !== 'materials') { state.paletteMode = 'materials'; document.querySelectorAll('.palette-tab').forEach((button) => button.classList.toggle('active', button.dataset.palette === 'materials')); }
    document.querySelectorAll('.tool').forEach((x) => x.classList.toggle('active', x.dataset.tool === 'paint')); renderPalette(); setStatus(`已取色 ${found.entry.label}`);
  }
  function pickObjectAt(c) {
    const layer = activeObjectLayer(); if (!layer || !inMapCell(c)) return;
    const hit = [...layer.objects].reverse().find((o) => pointInObject(c, o));
    if (!hit) { setStatus('这个位置没有可吸取的对象。'); return; }
    const found = hit.gid != null ? findEntry(hit.gid) : null;
    if (!found?.entry || found.ts.kind !== 'objects') { state.selectedObject = hit; updateInspector(); setStatus('这个对象没有可吸取的普通对象条目。'); return; }
    state.selected = { gid: normalizeGid(hit.gid), tsIndex: state.tilesets.indexOf(found.ts), entry: found.entry };
    state.selectedObject = hit;
    rememberRecentBlock(found.ts, found.entry);
    state.activeTool = 'paint';
    if (state.paletteMode !== 'objects') { state.paletteMode = 'objects'; document.querySelectorAll('.palette-tab').forEach((button) => button.classList.toggle('active', button.dataset.palette === 'objects')); }
    document.querySelectorAll('.tool').forEach((x) => x.classList.toggle('active', x.dataset.tool === 'paint'));
    syncToolOptionsVisibility(); renderPalette(); updateInspector(); scheduleHoverRender();
    setStatus(`已吸取对象 ${found.entry.label}`);
  }
  function inspectTileAt(c) {
    const layer = activeTileLayer(); if (!layer || !inMapCell(c)) return;
    const raw = (layer.data[c.y * layer.width + c.x] || 0) >>> 0, gid = normalizeGid(raw), found = gid ? findEntry(gid) : null;
    state.inspectedTile = { layer: layer.name, x: c.x, y: c.y };
    const box = els.tileInspector; if (!box) return;
    const rows = [];
    const add = (label, value) => { rows.push([label, String(value)]); };
    add('图层', layer.name); add('格子', `x ${c.x}, y ${c.y}`);
    if (!gid) {
      add('状态', '空格（GID 0）');
      setStatus(`检查：${layer.name} (${c.x}, ${c.y}) 是空格`);
    } else {
      add('原始 GID', `0x${raw.toString(16)} (${raw})`);
      add('归一化 GID', gid);
      const flags = gidFlags(raw), flagText = [flags.h ? 'H' : '', flags.v ? 'V' : '', flags.d ? 'D' : ''].filter(Boolean).join(' / ') || '无';
      add('翻转标记', flagText);
      if (!found) add('Tileset', '没有匹配的 Tileset / tile');
      else {
        const e = found.entry, p = e.properties || {};
        add('Tileset', `${found.ts.name || '未命名'} · ${baseName(found.ts.path || '')}`);
        add('tile ID', `${e.id} · entry gid ${e.gid}`);
        add('名称', e.label || '未命名');
        let display = '正常';
        if (isSurfaceEntry(e)) display = 'Surface 地图标记 → 统一黄色';
        else if (isMarkerEntry(found.ts, e)) display = '本地图标记 → 默认隐藏';
        else if (p.invalid === 'true') display = 'invalid → 调色板隐藏';
        add('显示状态', display);
        const img = getImage(e);
        add('贴图状态', !img ? '图像缺失 → 当前显示占位块' : img.complete ? '已加载' : '加载中');
        if (e.image || e.imagePath) add('图片', e.image || e.imagePath);
        if (Object.keys(p).length) { const json = JSON.stringify(p); add('属性', json.length > 800 ? `${json.slice(0, 800)}…` : json); }
      }
      setStatus(`检查：${layer.name} (${c.x}, ${c.y}) GID ${gid} · ${found?.entry?.label || '无匹配条目'}`);
    }
    box.classList.remove('tile-inspector-empty');
    box.replaceChildren(...rows.flatMap(([label, value]) => {
      const row = document.createElement('div'); row.className = 'tile-info-row';
      const key = document.createElement('b'); key.textContent = label;
      const val = document.createElement('span'); val.textContent = value;
      row.append(key, val); return [row];
    }));
  }
  function tileSelectionLayers(sel = state.tileSelection) {
    if (!sel || !state.map) return [];
    const names = Array.isArray(sel.layers) && sel.layers.length ? sel.layers : (sel.layer ? [sel.layer] : []);
    return state.map.layers.filter((l) => l.type === 'tilelayer' && names.includes(l.name));
  }
  function tileSelectionMask(sel = state.tileSelection) {
    if (!sel || !state.map) return null;
    const w = state.map.width, h = state.map.height;
    if (sel.mask && sel.mask.length === w * h) return sel.mask;
    const mask = new Uint8Array(w * h);
    if (sel.x1 != null) {
      const x0 = Math.max(0, Math.min(sel.x1, sel.x2)), x1 = Math.min(w - 1, Math.max(sel.x1, sel.x2));
      const y0 = Math.max(0, Math.min(sel.y1, sel.y2)), y1 = Math.min(h - 1, Math.max(sel.y1, sel.y2));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) mask[y * w + x] = 1;
    }
    sel.mask = mask;
    return mask;
  }
  function tileMaskBounds(mask) {
    const w = state.map.width, h = state.map.height;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) {
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }
  function selectionBounds() {
    const s = state.tileSelection; if (!s || !state.map) return null;
    const layers = tileSelectionLayers(s); if (!layers.length) return null;
    const layer = layers.find((l) => l.name === s.layer) || layers[0];
    const mask = tileSelectionMask(s), bb = tileMaskBounds(mask); if (!bb) return null;
    return { layer, layers, mask, x: bb.x, y: bb.y, w: bb.w, h: bb.h };
  }
  function selectionHasCell(selection, x, y) {
    if (!selection?.mask || x < 0 || y < 0 || x >= state.map.width || y >= state.map.height) return false;
    return !!selection.mask[y * state.map.width + x];
  }
  function setTileSelectionMask(mask, layers, primaryName) {
    const ls = layers.filter((l) => l && l.type === 'tilelayer');
    const bb = tileMaskBounds(mask);
    if (!ls.length || !bb) { state.tileSelection = null; return null; }
    const layer = ls.find((l) => l.name === primaryName) || ls[0];
    state.tileSelection = { layer: layer.name, layers: ls.map((l) => l.name), mask, x: bb.x, y: bb.y, w: bb.w, h: bb.h, x1: bb.x, y1: bb.y, x2: bb.x + bb.w - 1, y2: bb.y + bb.h - 1 };
    return state.tileSelection;
  }
  function selectionModeForEvent(evt) {
    return evt.shiftKey ? 'add' : ((evt.ctrlKey || evt.metaKey) ? 'subtract' : (state.selectionMode || 'create'));
  }
  function tileRectMask(x1, y1, x2, y2) {
    const w = state.map.width, h = state.map.height, mask = new Uint8Array(w * h);
    const xa = Math.max(0, Math.min(x1, x2)), xb = Math.min(w - 1, Math.max(x1, x2));
    const ya = Math.max(0, Math.min(y1, y2)), yb = Math.min(h - 1, Math.max(y1, y2));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) mask[y * w + x] = 1;
    return mask;
  }
  function combineTileMasks(base, rect, mode) {
    const out = new Uint8Array(base.length);
    for (let i = 0; i < out.length; i++) {
      if (mode === 'create') out[i] = rect[i];
      else if (mode === 'add') out[i] = base[i] || rect[i] ? 1 : 0;
      else if (mode === 'subtract') out[i] = base[i] && !rect[i] ? 1 : 0;
      else if (mode === 'intersect') out[i] = base[i] && rect[i] ? 1 : 0;
    }
    return out;
  }
  function beginTileMarquee(c, evt) {
    const tiles = selectedTileLayers(); if (!tiles.length) return false;
    const mode = selectionModeForEvent(evt), w = state.map.width, h = state.map.height;
    const current = selectionBounds();
    const base = (mode === 'add' || mode === 'subtract' || mode === 'intersect') && current?.mask ? current.mask.slice() : new Uint8Array(w * h);
    state.tileMarquee = { layers: tiles.map((l) => l.name), primary: activeTileLayer()?.name || tiles[0].name, x1: c.x, y1: c.y, x2: c.x, y2: c.y, mode, baseMask: base, moved: false };
    updateTileMarquee(c);
    return true;
  }
  function updateTileMarquee(c) {
    const mq = state.tileMarquee; if (!mq) return;
    if (c.x !== mq.x1 || c.y !== mq.y1) mq.moved = true;
    mq.x2 = c.x; mq.y2 = c.y;
    const mask = combineTileMasks(mq.baseMask, tileRectMask(mq.x1, mq.y1, c.x, c.y), mq.mode);
    const layers = state.map.layers.filter((l) => l.type === 'tilelayer' && mq.layers.includes(l.name));
    setTileSelectionMask(mask, layers, mq.primary);
  }
  function commitTileMarquee() {
    const mq = state.tileMarquee; state.tileMarquee = null; if (!mq) return;
    const b = selectionBounds();
    const modeLabel = { create: '新建', add: '加选', subtract: '减选', intersect: '交集' }[mq.mode] || '新建';
    if (b) setStatus(`已${modeLabel}选区：${b.layers.length > 1 ? b.layers.map((l) => l.name).join('、') : b.layer.name} 图层 ${b.w}×${b.h} 格；拖动选区可移动（可移出画幅），Delete 清除，Ctrl+C 复制，Ctrl+V 粘贴`);
    else setStatus(`选区为空（${modeLabel}）。`);
  }
  function selectionRows(b, layer = b.layer) {
    const rows = [];
    for (let y = b.y; y < b.y + b.h; y++) rows.push(layer.data.slice(y * layer.width + b.x, y * layer.width + b.x + b.w));
    return rows;
  }
  function beginSelectionMove(c, b) {
    const mask = b.mask.slice();
    state.selectionMove = {
      layer: b.layer.name, layers: b.layers.map((layer) => ({ name: layer.name, data: layer.data.slice() })), mask,
      bounds: { x: b.x, y: b.y, w: b.w, h: b.h }, start: { x: c.x, y: c.y }, offset: { x: 0, y: 0 }
    };
  }
  function commitSelectionMove() {
    const m = state.selectionMove; state.selectionMove = null; if (!m) return;
    const dx = m.offset.x, dy = m.offset.y; if (!dx && !dy) return;
    const w = state.map.width, h = state.map.height, moved = [], movedMask = new Uint8Array(w * h);
    invalidateBaseCache();
    for (const piece of m.layers) {
      const layer = state.map.layers.find((l) => l.type === 'tilelayer' && l.name === piece.name); if (!layer) continue;
      for (let i = 0; i < w * h; i++) if (m.mask[i]) layer.data[i] = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m.mask[y * w + x]) {
        const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        layer.data[ny * w + nx] = piece.data[y * w + x]; movedMask[ny * w + nx] = 1;
      }
      moved.push(layer.name);
    }
    if (!moved.length) return;
    const layers = state.map.layers.filter((l) => l.type === 'tilelayer' && moved.includes(l.name));
    if (!setTileSelectionMask(movedMask, layers, m.layer)) setStatus(`已把选区移出画幅：在图幅内的部分已移出，Ctrl+Z 可撤销`);
    else setStatus(`已移动选区 ${m.bounds.w}×${m.bounds.h} → 偏移 (${dx}, ${dy}) · ${moved.length} 个图层 · Ctrl+Z 可撤销`);
  }
  function selectAllTiles() {
    const ls = selectedTileLayers(); if (!ls.length) return;
    const l = ls[0];
    setTileSelectionMask(new Uint8Array(l.width * l.height).fill(1), ls, l.name); state.selecting = false;
    setStatus(`已选择全部 ${ls.map((layer) => layer.name).join('、')} 图层：${l.width}×${l.height} 格`); render();
  }
  function clearSelectionTiles() {
    const b = selectionBounds(); if (!b) return;
    const w = state.map.width, h = state.map.height; let count = 0;
    for (const layer of b.layers) for (let i = 0; i < w * h; i++) if (b.mask[i]) { layer.data[i] = 0; count++; }
    recordHistory(); setStatus(`已清除选区 ${count} 格（${b.layers.length} 个图层：${b.layers.map((l) => l.name).join('、')}）`); render();
  }
  function copySelection() {
    const b = selectionBounds(); if (!b) return;
    const mask = new Uint8Array(b.w * b.h), W = state.map.width;
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) mask[y * b.w + x] = b.mask[(b.y + y) * W + b.x + x];
    state.clipboardTiles = { w: b.w, h: b.h, mask, layers: b.layers.map((layer) => ({ name: layer.name, rows: selectionRows(b, layer) })) };
    setStatus(`已复制选区 ${b.w}×${b.h}（${b.layers.map((l) => l.name).join('、')} 图层）→ Ctrl+V 粘贴到鼠标位置`);
  }
  function pasteSelection() {
    const clip = state.clipboardTiles, targets = selectedTileLayers(); if (!clip || !targets.length) return;
    const c = state.hoverCell || { x: 0, y: 0 };
    const clipLayers = Array.isArray(clip.layers) ? clip.layers : null;
    const pasted = [];
    for (const l of targets) {
      let rows = null;
      if (clipLayers) {
        const same = clipLayers.find((piece) => piece.name === l.name);
        if (same) rows = same.rows;
        else if (clipLayers.length === 1) rows = clipLayers[0].rows;
      } else if (clip.rows) rows = clip.rows;
      if (!rows) continue;
      for (let y = 0; y < clip.h; y++) for (let x = 0; x < clip.w; x++) {
        const tx = c.x + x, ty = c.y + y;
        if (clip.mask && !clip.mask[y * clip.w + x]) continue;
        if (tx >= 0 && ty >= 0 && tx < l.width && ty < l.height) l.data[ty * l.width + tx] = rows[y][x];
      }
      pasted.push(l.name);
    }
    if (!pasted.length) { setStatus('剪贴板中的图层与当前选中图层不匹配，未粘贴。'); return; }
    recordHistory(); setStatus(`已粘贴 ${clip.w}×${clip.h} 到 ${pasted.join('、')}（${c.x}, ${c.y}）`); render();
  }
  function applyShape(kind = state.activeTool) {
    const layers = selectedTileLayers(); if (!layers.length || !state.strokeStart || !state.strokeEnd) return;
    const found = selectedEntry();
    const value = state.strokeErase ? 0 : (state.selected?.gid || 0);
    const cells = shapeCells(state.strokeStart, state.strokeEnd, kind); if (!cells.length) return;
    let wrote = 0;
    for (const layer of layers) {
      if (value && !entryAllowedOnTileLayer(found, layer)) continue;
      paintCells(layer, cells, value); wrote++;
    }
    if (wrote) state.lastPaintPoint = { x: state.strokeEnd.x, y: state.strokeEnd.y };
    if (!wrote && value) setStatus(found?.ts.kind === 'objects' ? '对象只能放在对象图层，不会画到方块层。' : '选中的方块图层都不允许这个材质（back 不允许液体或 foregroundOnly 材质）。');
  }
  function paintBrush(layer, c, value) {
    const size = Math.max(1, Number(els.brushSize?.value) || 1), startX = c.x - Math.floor(size / 2), startY = c.y - Math.floor(size / 2), cells = [];
    for (let y = startY; y < startY + size; y++) for (let x = startX; x < startX + size; x++) if (x >= 0 && y >= 0 && x < layer.width && y < layer.height) cells.push({ x, y });
    paintCells(layer, cells, value);
    state.lastPaintPoint = { x: c.x, y: c.y };
  }
  function snapDungeonLineTarget(from, to) {
    const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy); if (!length) return { x: to.x, y: to.y };
    const at = (r) => Math.atan(r) * 180 / Math.PI; let base = [0, 45];
    if (length > 16) base = [0, at(1 / 6), at(1 / 3), at(1 / 2), 33.75, 45, 56.25, 63.4349488, 71.5650512, 80.5376778];
    else if (length > 10) base = [0, at(1 / 3), at(1 / 2), 45, 63.4349488, 71.5650512];
    else if (length > 4) base = [0, at(1 / 2), 45, 63.4349488];
    const vals = base.slice(), osv = base.slice(); for (const k of [1, -1, -2]) vals.push(...osv.map((v) => v + k * 90));
    const angle = Math.atan2(dy, dx) * 180 / Math.PI; let best = vals[0], bd = Infinity;
    for (const v of vals) { const d = Math.abs(((angle - v + 180) % 360 + 360) % 360 - 180); if (d < bd) { bd = d; best = v; } }
    const rad = best * Math.PI / 180; return { x: Math.round(from.x + Math.cos(rad) * length), y: Math.round(from.y + Math.sin(rad) * length) };
  }
  function eraseMultiLayersAt(c) {
    let objectsRemoved = 0;
    for (const layer of selectedLayers()) {
      if (layer.type === 'tilelayer') { paintBrush(layer, c, 0); continue; }
      if (layer.type !== 'objectgroup') continue;
      const hit = [...layer.objects].reverse().find((o) => pointInObject(c, o));
      if (!hit) continue;
      layer.objects = layer.objects.filter((o) => o !== hit);
      objectsRemoved++;
      if (state.selectedObjects.includes(hit)) state.selectedObjects = state.selectedObjects.filter((o) => o !== hit);
    }
    if (objectsRemoved) updateInspector();
  }
  function placeMarkerMulti(c) {
    const found = selectedEntry(), entry = found?.entry; if (!entry) return;
    const layers = selectedObjectLayers();
    if (!layers.length) { setStatus('标记只能放在对象图层：当前多选中没有 objectgroup。'); return; }
    const gid = normalizeGid(entry.gid), w = state.map.tilewidth, h = state.map.tileheight, x = c.x * w, y = (c.y + 1) * h;
    let placed = 0, duplicates = 0, blocked = [];
    for (const l of layers) {
      if (isClearBrushEntry(entry) && l.name !== 'air') { blocked.push(l.name); continue; }
      const duplicate = l.objects.find((o) => o.gid != null && normalizeGid(o.gid) === gid && Number(o.x) === x && Number(o.y) === y && Number(o.width) === w && Number(o.height) === h);
      if (duplicate) { state.selectedObject = duplicate; duplicates++; continue; }
      const o = { id: state.nextObjectId++, gid, name: entry.label || '', type: '', x, y, width: w, height: h, rotation: 0, visible: true, properties: {} };
      l.objects.push(o); state.selectedObject = o; placed++;
    }
    updateInspector();
    if (placed) setStatus(`已在 ${placed} 个对象层放置标记 ${entry.label || ''}${duplicates ? `；${duplicates} 个层已有` : ''}${blocked.length ? `；Air 不允许放在 ${blocked.join('、')}` : ''}`);
    else if (duplicates) setStatus(`这里已经有 ${entry.label || '这个'} 标记了。`);
    else if (blocked.length) setStatus(`Air 会清空前景+背景，只能在 air 层放；已跳过 ${blocked.join('、')}。`);
  }
  function placeObjectMulti(c) {
    const e = selectedEntry()?.entry; if (!e) return;
    const layers = selectedObjectLayers();
    if (!layers.length) { setStatus('对象只能放在对象图层：当前多选中没有 objectgroup。'); return; }
    let placed = 0, first = null, reasons = [];
    for (const l of layers) {
      const info = placementAt(c, e, l);
      if (!info.ok) { reasons.push(`${l.name}: ${info.reason}`); continue; }
      const gid = (normalizeGid(e.gid) | (state.objectFlipH ? 0x80000000 : 0)) >>> 0;
      const o = { id: state.nextObjectId++, gid, name: e.label, type: '', x: info.x, y: state.map.tileheight * c.y + state.map.tileheight, width: info.w, height: info.h, rotation: 0, visible: true, properties: { ...e.properties } };
      l.objects.push(o); placed++; if (!first) first = o;
    }
    if (first) state.selectedObject = first;
    updateInspector();
    if (!placed) setStatus(`不能放置 ${e.label || '对象'}：${reasons[0] || '没有可用的对象图层'}`);
    else setStatus(`已在 ${placed} 个对象图层放置 ${e.label || '对象'}${reasons.length ? `；跳过 ${reasons.length} 个（${reasons[0]}）` : ''}`);
  }
  function paintAtMulti(c, evt, erase) {
    const found = selectedEntry(), entry = found?.entry;
    const isObjectEntry = found?.ts.kind === 'objects';
    const isMarker = !!entry && isMarkerEntry(found.ts, entry);
    const tiles = selectedTileLayers(), objects = selectedObjectLayers();

    if (state.activeTool === 'eyedropper') { if (activeTileLayer()) pickTileAt(c); else pickObjectAt(c); scheduleHoverRender(); return; }
    if (state.activeTool === 'inspect' || evt.altKey) { if (activeTileLayer()) inspectTileAt(c); scheduleHoverRender(); return; }
    if (state.activeTool === 'select') {
            if (!state.selecting) {
        const b = selectionBounds();
        const mode = selectionModeForEvent(evt);
        const inside = mode === 'create' && b && tiles.length && b.layers.some((layer) => isLayerSelected(layer.name)) && selectionHasCell(b, c.x, c.y);
        if (inside) { beginSelectionMove(c, b); state.selecting = true; scheduleHoverRender(); return; }
        state.selectionMove = null;
        if (tiles.length) beginTileMarquee(c, evt); else state.tileSelection = null;
        if (objects.length) beginObjectMarquee(c, evt);
        state.selecting = true; scheduleHoverRender(); return;
      }
      if (state.selectionMove) {
        state.selectionMove.offset.x = c.x - state.selectionMove.start.x;
        state.selectionMove.offset.y = c.y - state.selectionMove.start.y;
        scheduleHoverRender(); return;
      }
      if (state.tileMarquee) updateTileMarquee(c);
      if (state.objectMarquee) updateObjectMarquee(c);
      scheduleHoverRender(); return;
    }
    if (state.activeTool === 'fill') {
      if (!state.filledThisStroke) {
        const value = (erase || state.fillErase) ? 0 : (state.selected?.gid || 0);
        if (isObjectEntry) setStatus('对象只能用画笔工具放置，不能用油漆桶。');
        else {
          const targets = tiles.filter((layer) => entryAllowedOnTileLayer(found, layer));
          if (!targets.length) setStatus('当前多选中的方块图层都不允许这个材质（back 不允许液体或 foregroundOnly 材质）。');
          else for (const layer of targets) fillWithSymmetry(layer, c, value);
        }
        state.filledThisStroke = true;
      }
      scheduleHoverRender(); return;
    }
    if (state.activeTool === 'line' || state.activeTool === 'rect') {
      if (isObjectEntry) { setStatus('对象只能用画笔工具放置，不能用直线/矩形工具。'); return; }
      state.strokeEnd = c; state.strokeErase = erase; scheduleHoverRender(); return;
    }
    if (state.activeTool === 'paint' || state.activeTool === 'erase') {
      if (evt.shiftKey) {
        const from = state.lastPaintPoint || c; const target = (evt.ctrlKey || evt.metaKey) ? snapDungeonLineTarget(from, c) : c;
        state.strokeStart = { x: from.x, y: from.y }; state.strokeEnd = target; state.strokeErase = erase;
        applyShape('line'); state.lastBrushCell = target; scheduleHoverRender(); return;
      }
      if (erase) { eraseMultiLayersAt(c); state.lastBrushCell = c; scheduleHoverRender(); return; }
      if (isObjectEntry) { placeObjectMulti(c); return; }
      if (isMarker) { placeMarkerMulti(c); return; }
      const targets = tiles.filter((layer) => entryAllowedOnTileLayer(found, layer));
      if (!targets.length) { setStatus(found?.ts.kind === 'objects' ? '对象只能放在对象图层：当前多选中没有 objectgroup。' : '当前多选中的方块图层都不允许这个材质（back 不允许液体或 foregroundOnly 材质）。'); return; }
      const value = state.selected?.gid || 0;
      const brushCells = state.lastBrushCell ? shapeCells(state.lastBrushCell, c, 'line') : [c];
      for (const layer of targets) brushCells.forEach((cell) => paintBrush(layer, cell, value));
      state.lastBrushCell = c;
      scheduleHoverRender(); return;
    }
    scheduleHoverRender();
  }
  function paintAt(evt) {
    let c = cellAt(evt);
    if (!inMapCell(c)) {
      if (!(state.painting && state.activeTool === 'select' && state.selecting && (selectedTileLayers().length || state.objectMarquee))) return;
      if (!state.selectionMove) c = clampMapCell(c);
    }
    els.cursorInfo.textContent = `x ${c.x}, y ${c.y}`;
    const erase = state.activeTool === 'erase';
    if (selectedLayers().length > 1) { paintAtMulti(c, evt, erase); return; }
    if (state.activeLayer === 'objects' || activeObjectLayer()?.name === state.activeLayer) {
      if (state.activeTool === 'eyedropper') { pickObjectAt(c); return; }
      if (state.activeTool === 'select') {
        if (!state.selecting) { state.tileSelection = null; state.selectionMove = null; beginObjectMarquee(c, evt); state.selecting = true; }
        else if (state.objectMarquee) updateObjectMarquee(c);
        scheduleHoverRender(); return;
      }
      const selectedFound = selectedEntry();
      const selectedIsObject = selectedFound?.ts.kind === 'objects';
      const selectedIsMarker = !!selectedFound?.entry && isMarkerEntry(selectedFound.ts, selectedFound.entry);
      if (state.selected?.entry && !selectedIsObject && !selectedIsMarker && ['paint', 'fill', 'line', 'rect'].includes(state.activeTool)) { setStatus('当前是对象图层，请先选择 back / front 画方块；选择方块时工具会自动切回方块图层。'); return; }
      if (erase) { const l = activeObjectLayer(); const hit = [...l.objects].reverse().find((o) => pointInObject(c, o)); if (hit) { l.objects = l.objects.filter((o) => o !== hit); state.selectedObjects = state.selectedObjects.filter((o) => o !== hit); } }
      else if (state.selected?.entry && selectedIsObject && state.activeTool === 'paint') { placeObject(c); }
      else if (state.selected?.entry && selectedIsMarker && state.activeTool === 'paint') { placeMarkerObject(c); }
      else { const l = activeObjectLayer(); state.selectedObject = [...l.objects].reverse().find((o) => pointInObject(c, o)) || null; }
      updateInspector(); scheduleHoverRender(); return;
    }
    const l = activeTileLayer(); if (!l) return;
    if (state.selected?.entry && selectedEntry()?.ts.kind === 'objects' && ['paint', 'fill', 'line', 'rect'].includes(state.activeTool)) {
      setStatus('对象只能放在对象图层：请先在右侧图层列表选择 objects 图层。'); return;
    }
    if (state.activeTool === 'paint' || state.activeTool === 'erase') {
      if (evt.shiftKey) {
        const from = state.lastPaintPoint || c; const target = (evt.ctrlKey || evt.metaKey) ? snapDungeonLineTarget(from, c) : c;
        state.strokeStart = { x: from.x, y: from.y }; state.strokeEnd = target; state.strokeErase = erase;
        applyShape('line'); state.lastBrushCell = target; scheduleHoverRender(); return;
      }
    }
    if (state.activeTool === 'inspect' || evt.altKey) { inspectTileAt(c); scheduleHoverRender(); return; }
    if (state.activeTool === 'select') {
            if (!state.selecting) {
        const b = selectionBounds();
        const mode = selectionModeForEvent(evt);
        const inside = mode === 'create' && b && b.layers.some((layer) => layer.name === state.activeLayer) && selectionHasCell(b, c.x, c.y);
        if (inside) beginSelectionMove(c, b);
        else { state.selectionMove = null; beginTileMarquee(c, evt); }
        state.selecting = true; scheduleHoverRender(); return;
      }
      if (state.selectionMove) {
        state.selectionMove.offset.x = c.x - state.selectionMove.start.x;
        state.selectionMove.offset.y = c.y - state.selectionMove.start.y;
        scheduleHoverRender(); return;
      }
      if (state.tileMarquee) updateTileMarquee(c);
      state.selecting = true; scheduleHoverRender(); return;
    }
    if (state.activeTool === 'eyedropper') { pickTileAt(c); scheduleHoverRender(); return; }
    if (state.activeTool === 'fill') { if (!state.filledThisStroke) { fillWithSymmetry(l, c, (erase || state.fillErase) ? 0 : (state.selected?.gid || 0)); state.filledThisStroke = true; } scheduleHoverRender(); return; }
    if (state.activeTool === 'line' || state.activeTool === 'rect') { state.strokeEnd = c; state.strokeErase = erase; scheduleHoverRender(); return; }
    if (state.activeTool === 'paint' || state.activeTool === 'erase') {
      const value = erase ? 0 : (state.selected?.gid || 0);
      const brushCells = state.lastBrushCell ? shapeCells(state.lastBrushCell, c, 'line') : [c];
      brushCells.forEach((cell) => paintBrush(l, cell, value));
      state.lastBrushCell = c;
      scheduleHoverRender();
    }
  }
  function objectTop(o) {
    const h = Number(o?.height) || state.map.tileheight || 0;
    return o?.gid != null ? (Number(o.y) || 0) - h : (Number(o.y) || 0);
  }
  function pointInObject(c, o) { const x = c.x * state.map.tilewidth, y = c.y * state.map.tileheight, top = objectTop(o), h = o.height || state.map.tileheight; return x >= (o.x || 0) && x <= (o.x || 0) + (o.width || state.map.tilewidth) && y >= top && y <= top + h; }
  function objectSizeForPlacement(entry) {
    const img = getImage(entry);
    return {
      w: Math.max(state.map.tilewidth, Math.round(entry.naturalWidth || img?.naturalWidth || state.map.tilewidth)),
      h: Math.max(state.map.tileheight, Math.round(entry.naturalHeight || img?.naturalHeight || state.map.tileheight))
    };
  }
  function objectVolumeCandidates(entry) {
  const volumes = window.STARBOUND_OBJECT_VOLUMES || {};
  const p = entry?.properties || {};
  const name = String(p.object || p['//name'] || entry?.label || '').replace(/_orientation\d+$/i, '');
  const key = volumes[name] ? name : Object.keys(volumes).find((k) => k.toLowerCase() === name.toLowerCase());
  const list = key ? volumes[key] : null;
  if (!Array.isArray(list) || !list.length) return [];
  const want = p.tilesetDirection === 'left' ? 'left' : 'right';
  return [...list.filter((v) => v.direction === want), ...list.filter((v) => v.direction !== want)];
}
function objectVolumeFor(entry) { return objectVolumeCandidates(entry)[0] || null; }
function objectImagePosition(entry, volume) {
    const p = entry?.properties || {};
    const x = p.imagePositionX !== undefined ? Number(p.imagePositionX) : NaN;
    const y = p.imagePositionY !== undefined ? Number(p.imagePositionY) : NaN;
    return [Number.isFinite(x) ? x : (Number(volume?.imagePosition?.[0]) || 0), Number.isFinite(y) ? y : (Number(volume?.imagePosition?.[1]) || 0)];
  }
  function objectMetaSummary(entry) {
    const v = objectVolumeFor(entry); if (!v) return '原版数据未录入（使用 Tiled 范围）';
    const anchors = Array.isArray(v.anchors) ? v.anchors : [];
    const backgroundAnchors = Array.isArray(v.bgAnchors) ? v.bgAnchors : [];
    let placement = '无锚点';
    if (anchors.includes('background') || backgroundAnchors.length) placement = v.collision === 'platform' ? '壁挂 / 背景墙挂件（带平台碰撞）' : '壁挂 / 背景墙挂件（需背景墙）';
    else if (anchors.includes('bottom') && v.collision === 'platform') placement = '落地 · 可承托（上面可以放东西）';
    else if (anchors.includes('bottom')) placement = '落地 · 不承托';
    else if (anchors.includes('top')) placement = '顶部 / 悬挂';
    else if (anchors.includes('left') || anchors.includes('right')) placement = '侧向安装';
    const collision = v.collision || 'none';
    const cells = v.cells?.length ? ` · 碰撞格 ${v.cells.length}${v.cellsSource === 'spaceScan' ? '（spaceScan 自动扫描）' : '（collisionSpaces）'}` : '';
    return `${placement}｜anchors [${anchors.join(', ') || '无'}]${backgroundAnchors.length ? ` · bgAnchors ${backgroundAnchors.length}` : ''} · collision ${collision}${cells}`;
  }
  function collisionCellsAt(entry, x, bottom, flipH = false, flipV = false, w = 0, h = 0, volume = objectVolumeFor(entry)) {
    if (!volume?.cells?.length) return null;
    if (!w || !h) { const size = objectSizeForPlacement(entry); w = w || size.w; h = h || size.h; }
    const [px, py] = objectImagePosition(entry, volume);
    const originX = x - px, originY = bottom + (py || 0), tw = state.map.tilewidth, th = state.map.tileheight, top = bottom - h;
    return volume.cells.map(([cx, cy]) => {
      let cellX = originX + cx * tw, cellY = originY - (cy + 1) * th;
      if (flipH) cellX = 2 * x + w - cellX - tw;
      if (flipV) cellY = top + bottom - cellY - th;
      return { x: cellX, y: cellY };
    });
  }
  function objectSpacesAt(entry, x, bottom, flipH = false, flipV = false, w = 0, h = 0, volume = objectVolumeFor(entry)) {
    if (!volume?.spaces?.length) return null;
    if (!w || !h) { const size = objectSizeForPlacement(entry); w = w || size.w; h = h || size.h; }
    const [px, py] = objectImagePosition(entry, volume);
    const originX = x - px, originY = bottom + (py || 0), tw = state.map.tilewidth, th = state.map.tileheight, top = bottom - h;
    return volume.spaces.map(([cx, cy]) => {
      let cellX = originX + cx * tw, cellY = originY - (cy + 1) * th;
      if (flipH) cellX = 2 * x + w - cellX - tw;
      if (flipV) cellY = top + bottom - cellY - th;
      return { x: Math.round(cellX / tw), y: Math.round(cellY / th) };
    });
  }
  function anchorValidityAt(entry, x, bottom, flipH, flipV, w, h, volume = objectVolumeFor(entry)) {
    if (!volume) return '';
    const anchors = Array.isArray(volume.anchors) ? volume.anchors : [];
    const spaces = objectSpacesAt(entry, x, bottom, flipH, flipV, w, h, volume); if (!spaces?.length) return '';
    const checks = [];
    const minX = Math.min(...spaces.map((s) => s.x)), maxX = Math.max(...spaces.map((s) => s.x));
    const minY = Math.min(...spaces.map((s) => s.y)), maxY = Math.max(...spaces.map((s) => s.y));
    let hasTop = anchors.includes('top'), hasBottom = anchors.includes('bottom'), hasLeft = anchors.includes('left'), hasRight = anchors.includes('right');
    if (flipH) [hasLeft, hasRight] = [hasRight, hasLeft];
    if (flipV) [hasTop, hasBottom] = [hasBottom, hasTop];
    if (anchors.includes('background')) for (const s of spaces) checks.push({ kind: 'bg', x: s.x, y: s.y });
    if (hasBottom) for (const s of spaces) if (s.y === maxY) checks.push({ kind: 'fg', x: s.x, y: s.y + 1 });
    if (hasTop) for (const s of spaces) if (s.y === minY) checks.push({ kind: 'fg', x: s.x, y: s.y - 1 });
    if (hasLeft) for (const s of spaces) if (s.x === minX) checks.push({ kind: 'fg', x: s.x - 1, y: s.y });
    if (hasRight) for (const s of spaces) if (s.x === maxX) checks.push({ kind: 'fg', x: s.x + 1, y: s.y });
    const [imageX, imageY] = objectImagePosition(entry, volume);
    const originCellX = Math.floor((x - imageX) / state.map.tilewidth);
    const originCellY = Math.floor((bottom + imageY) / state.map.tileheight);
    const top = bottom - h;
    const explicitAnchorCell = (ax, ay) => {
      let cellX = originCellX + ax, cellY = originCellY - ay - 1;
      if (flipH) cellX = Math.floor((2 * x + w - (originCellX * state.map.tilewidth + ax * state.map.tilewidth) - state.map.tilewidth) / state.map.tilewidth);
      if (flipV) cellY = Math.floor((top + bottom - cellY * state.map.tileheight - state.map.tileheight) / state.map.tileheight);
      return { x: cellX, y: cellY };
    };
    for (const [ax, ay] of (volume.bgAnchors || [])) checks.push({ kind: 'bg', ...explicitAnchorCell(ax, ay) });
    for (const [ax, ay] of (volume.fgAnchors || [])) checks.push({ kind: 'fg', ...explicitAnchorCell(ax, ay) });
    if (!checks.length) return '';
    const fgSet = new Set();
    const front = state.map.layers.find((l) => l.type === 'tilelayer' && l.name === 'front');
    if (front) { const fw = front.width || state.map.width, fh = front.height || state.map.height; for (let i = 0; i < fw * fh; i++) if (tileCellIsSolid(front, i % fw, Math.floor(i / fw))) fgSet.add(`${i % fw},${Math.floor(i / fw)}`); }
    for (const l of state.map.layers) if (l.type === 'objectgroup') for (const o of l.objects) {
      if (o.gid == null) continue;
      const found = findEntry(o.gid); if (!found || isMarkerEntry(found.ts, found.entry)) continue;
      const meta = objectVolumeFor(found.entry); if (!meta || !['solid', 'platform'].includes(meta.collision)) continue;
      const flags = gidFlags(o.gid), ow = o.width || state.map.tilewidth, oh = o.height || state.map.tileheight;
      for (const cell of collisionCellsAt(found.entry, o.x || 0, o.y || 0, flags.h, flags.v, ow, oh) || []) fgSet.add(`${Math.round(cell.x / state.map.tilewidth)},${Math.round(cell.y / state.map.tileheight)}`);
    }
    const back = state.map.layers.find((l) => l.type === 'tilelayer' && l.name === 'back');
    const valid = (c) => c.kind === 'bg' ? tileCellIsSolid(back, c.x, c.y) : fgSet.has(`${c.x},${c.y}`);
    const ok = volume.anchorAny ? checks.some(valid) : checks.every(valid);
    if (ok) return '';
    const badBg = checks.filter((c) => c.kind === 'bg' && !valid(c)).length;
    const badFg = checks.filter((c) => c.kind === 'fg' && !valid(c)).length;
    const parts = [];
    if (badBg) parts.push(`背后缺少背景墙：${badBg} 个格需要在 back 图层有背景墙`);
    if (badFg) {
      const cellText = checks.filter((c) => c.kind === 'fg' && !valid(c)).map((c) => `(${c.x},${c.y})`);
      parts.push(`缺少原版前景锚点：${badFg} 个格需要 front 方块或 solid/platform 对象（${cellText.slice(0, 6).join('、')}${cellText.length > 6 ? ' …' : ''}）`);
    }
    return parts.join('；') || '原版 anchors 锚点条件不满足';
  }
  function getObjectOccupiedCells() {
    if (objectOccupancyCache) return objectOccupancyCache;
    const occupied = new Set();
    for (const layer of state.map.layers) if (layer.type === 'objectgroup') for (const o of layer.objects) {
      if (o.gid == null) continue;
      const found = findEntry(o.gid); if (!found || isMarkerEntry(found.ts, found.entry)) continue;
      const flags = gidFlags(o.gid), ow = o.width || state.map.tilewidth, oh = o.height || state.map.tileheight;
      for (const s of objectSpacesAt(found.entry, o.x || 0, o.y || 0, flags.h, flags.v, ow, oh) || []) occupied.add(`${s.x},${s.y}`);
    }
    objectOccupancyCache = occupied; return occupied;
  }
  function rectanglesOverlap(a, b) { return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y; }
  function placementAt(c, entry, layer = activeObjectLayer()) {
  const size = objectSizeForPlacement(entry);
  const x = c.x * state.map.tilewidth, bottom = (c.y + 1) * state.map.tileheight, y = bottom - size.h;
  const mapW = state.map.width * state.map.tilewidth, mapH = state.map.height * state.map.tileheight;
  if (x < 0 || y < 0 || x + size.w > mapW || bottom > mapH) return { ok: false, reason: '超出地图边界（对象太大或没有完整落在地图内）', x, y, w: size.w, h: size.h };
  const candidates = objectVolumeCandidates(entry);
  if (!candidates.length) return { ok: true, reason: '可放置（对象原版数据未录入，使用 Tiled 占地检查）', x, y, w: size.w, h: size.h };
  const oldObjects = [];
  for (const occLayer of state.map.layers) {
    if (occLayer.type !== 'objectgroup') continue;
    for (const o of occLayer.objects) {
      if (o.gid == null) continue;
      const found = findEntry(o.gid); if (!found || isMarkerEntry(found.ts, found.entry)) continue;
      const oldMeta = objectVolumeFor(found.entry);
      const oldFlags = gidFlags(o.gid), ow = o.width || state.map.tilewidth, oh = o.height || state.map.tileheight;
      oldObjects.push({ found, o, oldMeta, ow, oh, label: o.name || o.id,
        spaces: objectSpacesAt(found.entry, o.x || 0, o.y || 0, oldFlags.h, oldFlags.v, ow, oh, oldMeta),
        cells: collisionCellsAt(found.entry, o.x || 0, o.y || 0, oldFlags.h, oldFlags.v, ow, oh, oldMeta) });
    }
  }
  const frontLayer = state.map.layers.find((l) => l.type === 'tilelayer' && l.name === 'front');
  let firstReason = '';
  for (let ci = 0; ci < candidates.length; ci++) {
    const newMeta = candidates[ci];
    let reason = '';
    const newCells = collisionCellsAt(entry, x, bottom, state.objectFlipH, false, size.w, size.h, newMeta);
    const newSpaces = objectSpacesAt(entry, x, bottom, state.objectFlipH, false, size.w, size.h, newMeta);
    if (!reason && newCells?.some((cell) => cell.x < 0 || cell.y < 0 || cell.x + state.map.tilewidth > mapW || cell.y + state.map.tileheight > mapH)) reason = '原版碰撞体积超出地图边界';
    if (!reason && newSpaces?.some((cell) => cell.x < 0 || cell.y < 0 || cell.x >= state.map.width || cell.y >= state.map.height)) reason = '原版占用格（spaces）超出地图边界';
    if (!reason && newSpaces?.length && frontLayer && newSpaces.some((cell) => tileCellBlocksObject(frontLayer, cell.x, cell.y))) reason = '与前景方块（front 图层）重叠';
    if (!reason) {
      outer: for (const old of oldObjects) {
        if (old.oldMeta) {
          if (newSpaces && old.spaces) {
            const occupied = new Set(newSpaces.map((s) => `${s.x},${s.y}`));
            if (old.spaces.some((s) => occupied.has(`${s.x},${s.y}`))) { reason = `与对象 ${old.label} 的占用范围（spaces）重叠`; break outer; }
            continue;
          }
          const hit = (newCells || []).some((a) => (old.cells || []).some((b) => rectanglesOverlap({ ...a, w: state.map.tilewidth, h: state.map.tileheight }, { ...b, w: state.map.tilewidth, h: state.map.tileheight })));
          if (hit) { reason = `与对象 ${old.label} 的原版碰撞体积重叠`; break outer; }
          continue;
        }
        const ot = objectTop(old.o);
        if (rectanglesOverlap({ x, y, w: size.w, h: size.h }, { x: old.o.x || 0, y: ot, w: old.ow, h: old.oh })) { reason = `与对象 ${old.label} 的占地范围重叠（对象原版数据未录入，使用 Tiled 范围）`; break outer; }
      }
    }
    if (!reason) { const anchorReason = anchorValidityAt(entry, x, bottom, state.objectFlipH, false, size.w, size.h, newMeta); if (anchorReason) reason = anchorReason; }
    if (!reason) return { ok: true, reason: '可放置（已按原版 anchors / 碰撞 / spaceScan 数据检查）', x, y, w: size.w, h: size.h, orientationCandidate: ci, orientationDirection: newMeta?.direction === 'left' || newMeta?.direction === 'right' ? newMeta.direction : '' };
    if (!firstReason) firstReason = reason;
  }
  return { ok: false, reason: firstReason || '原版 orientation 均不满足放置条件', x, y, w: size.w, h: size.h, orientationCandidate: -1 };
}
function drawObjectPlacementPreview(z) {
    if (state.wireMode) return;
    if (state.activeTool !== 'paint' || state.spaceDown) return;
    const layer = state.map.layers.find((l) => l.type === 'objectgroup' && l.name === state.activeLayer);
    if (!layer || !state.hoverCell || !inMapCell(state.hoverCell)) return;
    const found = selectedEntry();
    const markerEntry = !!found?.entry && isMarkerEntry(found.ts, found.entry);
    if (!found || (found.ts.kind !== 'objects' && !markerEntry)) return;
    const info = markerEntry
      ? { ok: true, reason: '', x: state.hoverCell.x * state.map.tilewidth, y: state.hoverCell.y * state.map.tileheight, w: state.map.tilewidth, h: state.map.tileheight }
      : placementAt(state.hoverCell, found.entry, layer);
    const x = info.x * z, y = info.y * z, w = info.w * z, h = info.h * z;
    const img = getImage(found.entry);
    ctx.save();
    if (img && img.complete) { ctx.globalAlpha = 0.62; drawImageWithFlip(img, x, y, w, h, state.objectFlipH, false); ctx.globalAlpha = 1; }
    ctx.fillStyle = info.ok ? 'rgba(45, 210, 125, 0.28)' : 'rgba(255, 70, 70, 0.36)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = info.ok ? '#43e394' : '#ff6b6b'; ctx.lineWidth = 2; ctx.setLineDash([6, 3]);
    ctx.strokeRect(x + 1, y + 1, Math.max(1, w - 2), Math.max(1, h - 2)); ctx.setLineDash([]);
    const label = info.ok ? '可放置' : `不能放置：${info.reason}`;
    ctx.font = `${Math.max(10, Math.min(14, 5 * z))}px sans-serif`;
    const labelW = ctx.measureText(label).width + 10, labelX = Math.max(4, Math.min(state.map.width * state.map.tilewidth * z - labelW - 4, x + 4));
    ctx.fillStyle = 'rgba(18, 21, 27, 0.88)'; ctx.fillRect(labelX, Math.max(4, y + 4), labelW, 20);
    ctx.fillStyle = info.ok ? '#78f0b3' : '#ff9b9b'; ctx.fillText(label, labelX + 5, Math.max(18, y + 19));
    ctx.restore();
  }
  function placeMarkerObject(c) {
    const l = activeObjectLayer(), found = selectedEntry(); if (!l || !found?.entry) return;
    if (isClearBrushEntry(found.entry) && l.name !== 'air') {
      setStatus(`Air 会清空前景+背景，不能在“${l.name}”层画；请切换到“air”层再放。`);
      return;
    }
    const gid = normalizeGid(found.entry.gid);
    const w = state.map.tilewidth, h = state.map.tileheight, x = c.x * w, y = (c.y + 1) * h;
    const duplicate = l.objects.find((o) => o.gid != null && normalizeGid(o.gid) === gid && Number(o.x) === x && Number(o.y) === y && Number(o.width) === w && Number(o.height) === h);
    if (duplicate) { state.selectedObject = duplicate; setStatus(`这里已经有 ${found.entry.label || '这个'} 标记了。`); return; }
    const o = { id: state.nextObjectId++, gid, name: found.entry.label || '', type: '', x, y, width: w, height: h, rotation: 0, visible: true, properties: {} };
    l.objects.push(o); state.selectedObject = o; updateInspector(); setStatus(`已放置标记 ${found.entry.label || ''}（对象层 ${l.name}）；不会覆盖方块。`);
  }
  function placeObject(c) {
    const l = activeObjectLayer(); const e = selectedEntry()?.entry; if (!l || !e) return;
    const info = placementAt(c, e, l);
    if (!info.ok) { setStatus(`不能放置 ${e.label || '对象'}：${info.reason}`); return; }
    const gid = (normalizeGid(e.gid) | (state.objectFlipH ? 0x80000000 : 0)) >>> 0;
    const properties = { ...e.properties };
    // Tiled has no orientationIndex field. The legal orientation selected by placementAt is
    // persisted through the same tilesetDirection property OpenStarbound reads into ObjectBrush.
    if (info.orientationDirection) properties.tilesetDirection = info.orientationDirection;
    const o = { id: state.nextObjectId++, gid, name: e.label, type: '', x: info.x, y: state.map.tileheight * c.y + state.map.tileheight, width: info.w, height: info.h, rotation: 0, visible: true, properties };
    l.objects.push(o); state.selectedObject = o; updateInspector(); setStatus(`已放置 ${e.label || '对象'}：${Math.ceil(info.w / state.map.tilewidth)}×${Math.ceil(info.h / state.map.tileheight)} 格`);
  }
  function deleteSelectedObject() {
    const objects = state.selectedObjects.slice(); if (!objects.length) return;
    let removed = 0;
    for (const layer of state.map.layers) {
      if (layer.type !== 'objectgroup' || !Array.isArray(layer.objects)) continue;
      const before = layer.objects.length;
      layer.objects = layer.objects.filter((item) => !objects.includes(item));
      removed += before - layer.objects.length;
    }
    if (!removed) return;
    state.selectedObject = null;
    recordHistory(); updateInspector(); render();
    setStatus(objects.length === 1 ? `已删除对象 ${objects[0].name || `object ${objects[0].id}`}；Ctrl+Z 可撤销` : `已删除 ${removed} 个对象；Ctrl+Z 可撤销`);
  }

  function toggleSelectedObjectFlip() {
    const o = state.selectedObject; if (!o || o.gid == null) { setStatus('先选中一个地图对象，再使用翻转按钮。'); return; }
    o.gid = ((Number(o.gid) >>> 0) ^ 0x80000000) >>> 0;
    recordHistory(); updateInspector(); render();
    setStatus(`左右翻转：${o.name || `object ${o.id}`}（Ctrl+Z 可撤销）`);
  }
  function fitSelectedObjectToImage() {
    const o = state.selectedObject; if (!o) { setStatus('先选择一个对象，再按图片尺寸。'); return; }
    const found = o.gid != null ? findEntry(o.gid) : null; if (!found?.entry) { setStatus('这个辅助对象没有对应的图片。'); return; }
    const img = getImage(found.entry);
    const w = Math.round(found.entry.naturalWidth || img?.naturalWidth || 0), h = Math.round(found.entry.naturalHeight || img?.naturalHeight || 0);
    if (!w || !h) { setStatus('对象图片还没加载完成，请稍后再试。'); return; }
    o.width = Math.max(state.map.tilewidth, w); o.height = Math.max(state.map.tileheight, h);
    if (o.gid != null) o.y = Number(o.y) || o.y;
    recordHistory(); updateInspector(); render();
    setStatus(`已按图片尺寸设为 ${o.width}×${o.height}px（${Math.ceil(o.width / state.map.tilewidth)}×${Math.ceil(o.height / state.map.tileheight)} 格）`);
  }
  function parsedObjectParameters(o) {
    const raw = propsToObject(o?.properties).parameters;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
    if (typeof raw === 'string' && raw.trim()) { try { const value = JSON.parse(raw); return value && typeof value === 'object' && !Array.isArray(value) ? value : null; } catch (_) { return null; } }
    return {};
  }
  function treasurePoolForObject(o) {
    const params = parsedObjectParameters(o); if (!params) return '';
    const pools = params.treasurePools; return Array.isArray(pools) ? String(pools[0] || '') : '';
  }
  function objectIsContainer(entry) {
  const p = entry?.properties || {};
  const name = String(p.object || p['//name'] || entry?.label || '').replace(/_orientation\d+$/i, '').toLowerCase();
  return (window.STARBOUND_CONTAINER_OBJECTS || []).some((n) => String(n).toLowerCase() === name);
}
function objectHasTreasurePoolParam(o) {
  const params = parsedObjectParameters(o);
  return !!params && Object.prototype.hasOwnProperty.call(params, 'treasurePools');
}
function syncObjectTreasurePoolControls(o) {
  if (!els.objectTreasurePool) return;
  const isContainer = objectIsContainer(o);
  els.objectTreasurePool.disabled = !isContainer;
  els.objectTreasurePool.value = treasurePoolForObject(o);
  const hintEl = $('objectTreasureHint');
  if (hintEl) {
    hintEl.classList.toggle('warn', !isContainer);
    hintEl.textContent = isContainer ? 'container 专用：写入本对象的 properties.parameters.treasurePools，游戏加载时按池填充。' : '当前对象不是 container（如灯/家具/开关）：原版不会读取这里的 treasurePools，写了也不会生成战利品。';
  }
  const clearBtn = $('clearObjectTreasurePoolBtn');
  if (clearBtn) clearBtn.hidden = !objectHasTreasurePoolParam(o);
}
function clearSelectedObjectTreasurePool() {
  const o = state.selectedObject; if (!o) return;
  const params = parsedObjectParameters(o);
  if (!params) { setStatus('Parameters 不是合法 JSON，不能清除战利品池；请先修正 Parameters。'); return; }
  if (!Object.prototype.hasOwnProperty.call(params, 'treasurePools')) { setStatus('当前对象没有 treasurePools 参数。'); syncObjectTreasurePoolControls(o); return; }
  delete params.treasurePools;
  const p = { ...propsToObject(o.properties) };
  if (Object.keys(params).length) p.parameters = JSON.stringify(params); else delete p.parameters;
  o.properties = p;
  recordHistory(); updateInspector(); render();
  setStatus('已清除该对象的战利品池参数（treasurePools）。');
}
function setSelectedObjectTreasurePool() {
  const o = state.selectedObject; if (!o) return;
  if (!objectIsContainer(o)) { setStatus('当前对象不是 container，战利品池不会生效；未写入参数。'); syncObjectTreasurePoolControls(o); return; }
  const params = parsedObjectParameters(o);
    if (!params) { setStatus('Parameters 不是合法 JSON，不能直接设置战利品池；请先修正 Parameters。'); els.objectTreasurePool.value = treasurePoolForObject(o); return; }
    const pool = els.objectTreasurePool.value.trim();
    if (pool) params.treasurePools = [pool]; else delete params.treasurePools;
    const p = { ...propsToObject(o.properties) };
    if (Object.keys(params).length) p.parameters = JSON.stringify(params); else delete p.parameters;
    o.properties = p;
    recordHistory(); updateInspector(); render();
    const known = new Set(window.STARBOUND_TREASURE_POOLS || []);
    setStatus(pool ? `已设置战利品池 ${pool}（写入 properties.parameters.treasurePools，容器加载时按池填充）${known.has(pool) ? '' : '；注意：该名称不在原版池列表，请确认拼写或是否来自 Mod'}。` : '已清空战利品池（该对象恢复为空容器）。');
  }  function applyObjectAdvancedProperties() {
    const o = state.selectedObject;
    if (!o) { setStatus('先选中一个对象，再应用高级 properties JSON。'); return; }
    const ta = document.getElementById('objectAdvancedProperties'); if (!ta) return;
    let parsed;
    try { parsed = JSON.parse(ta.value.trim() || '{}'); }
    catch (err) { setStatus(`高级 properties JSON 解析失败：${err.message || err}`); ta.focus(); return; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { setStatus('高级 properties 必须是一个 JSON object（{...}）。'); ta.focus(); return; }
    o.properties = parsed;
    recordHistory(); updateInspector(); render();
    setStatus('已应用高级 properties JSON（Ctrl+Z 可撤销）。');
  }
  function addStagehandObject() {
    const l = activeObjectLayer(); if (!l) { setStatus('没有对象图层，无法新建 Stagehand。'); return; }
    const tw = state.map.tilewidth || 16, th = state.map.tileheight || 16;
    const x = Math.floor(state.map.width / 2) * tw, y = Math.floor(state.map.height / 2) * th;
    const o = { id: state.nextObjectId++, name: 'Stagehand', type: '', x, y, width: tw, height: th, rotation: 0, visible: true, properties: { stagehand: 'questlocation', parameters: '{}' } };
    l.objects.push(o); state.selectedObject = o;
    const adv = document.getElementById('objectAdvancedDetails'); if (adv) adv.open = true;
    recordHistory(); updateInspector(); render();
    setStatus('已新建 Stagehand（无 gid，位于地图中心）：在“高级模式 · 原始 properties JSON”里改 stagehand 类型和 parameters；用 X/Y/宽度/高度 调整范围。');
  }
  function applyObjectFullJson() {
    const o = state.selectedObject;
    if (!o) { setStatus('先选中一个对象，再应用完整对象 JSON。'); return; }
    const ta = document.getElementById('objectFullJson'); if (!ta) return;
    let parsed;
    try { parsed = JSON.parse(ta.value.trim() || '{}'); }
    catch (err) { setStatus(`完整对象 JSON 解析失败：${err.message || err}`); ta.focus(); return; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { setStatus('完整对象 JSON 必须是一个 object（{...}）。'); ta.focus(); return; }
    if (Array.isArray(parsed.layers) || Array.isArray(parsed.objects)) { setStatus('这不是单个对象：请粘贴一个 object 实例，而不是地图或图层数组。'); ta.focus(); return; }
    if (parsed.gid === null) delete parsed.gid;
    for (const k of ['x', 'y']) { if (!Number.isFinite(Number(parsed[k]))) { setStatus(`完整对象 JSON 的 ${k} 必须是数字。`); ta.focus(); return; } parsed[k] = Number(parsed[k]); }
    for (const k of ['width', 'height']) {
      if (parsed[k] == null) parsed[k] = k === 'width' ? state.map.tilewidth : state.map.tileheight;
      else { const n = Number(parsed[k]); if (!Number.isFinite(n) || n <= 0) { setStatus(`完整对象 JSON 的 ${k} 必须是大于 0 的数字。`); ta.focus(); return; } parsed[k] = n; }
    }
    if (parsed.gid != null && parsed.gid !== '') { const g = Number(parsed.gid); if (!Number.isFinite(g) || g < 0) { setStatus('完整对象 JSON 的 gid 必须是非负整数，或不写 gid（辅助/Stagehand 对象）。'); ta.focus(); return; } parsed.gid = g >>> 0; }
    else if (parsed.gid === '') delete parsed.gid;
    if (parsed.id == null || parsed.id === '') parsed.id = state.nextObjectId++;
    else { const id = Number(parsed.id); if (!Number.isFinite(id)) { setStatus('完整对象 JSON 的 id 必须是数字。'); ta.focus(); return; } parsed.id = id; }
    const layer = state.map.layers.find((l) => l.type === 'objectgroup' && (l.objects || []).includes(o));
    if (!layer) { setStatus('找不到当前对象所在的图层。'); return; }
    for (const ll of state.map.layers) for (const x of (ll.objects || [])) if (x !== o && x.id != null && Number(x.id) === Number(parsed.id)) { setStatus(`对象 id ${parsed.id} 已存在；请换一个不重复的 id。`); ta.focus(); return; }
    const idx = layer.objects.indexOf(o); if (idx >= 0) layer.objects[idx] = parsed;
    state.selectedObject = parsed; syncNextObjectId();
    recordHistory(); updateInspector(); render();
    let msg = '已应用完整对象 JSON（只替换了当前这个对象；Ctrl+Z 可撤销）。';
    if (parsed.gid != null && !findEntry(parsed.gid)) msg += ' ⚠ 这个 gid 未匹配任何已加载 Tileset tile，可能无法显示/放置。';
    setStatus(msg);
  }
  function updateInspector() { const o = state.selectedObject; els.inspectorEmpty.hidden = !!o; els.inspectorForm.hidden = !o; if (!o) { const advText = document.getElementById('objectAdvancedProperties'); if (advText) advText.value = ''; const fullText = document.getElementById('objectFullJson'); if (fullText) fullText.value = ''; return; } els.objectName.value = o.name || ''; els.objectX.value = o.x || 0; els.objectY.value = objectTop(o); els.objectW.value = o.width || state.map.tilewidth; els.objectH.value = o.height || state.map.tileheight; els.objectType.value = o.type || ''; const p = propsToObject(o.properties); els.objectNpc.value = p.npc || ''; els.objectTypeName.value = p.typeName || ''; els.objectMonster.value = p.monster || ''; els.objectParameters.value = typeof p.parameters === 'string' ? p.parameters : (p.parameters ? JSON.stringify(p.parameters, null, 2) : ''); const advText = document.getElementById('objectAdvancedProperties'); if (advText) advText.value = JSON.stringify(p, null, 2); const fullText = document.getElementById('objectFullJson'); if (fullText) fullText.value = JSON.stringify(o, null, 2); syncObjectTreasurePoolControls(o); const metaEl = document.getElementById('objectOriginalMeta'); if (metaEl) { const found = o.gid != null ? findEntry(o.gid) : null; metaEl.textContent = `原版：${found ? objectMetaSummary(found.entry) : '辅助对象（NPC / 标记等）'}`; if (found && o.gid != null) { const gf = gidFlags(o.gid); if (gf.v || gf.d) metaEl.textContent += '；⚠ 原版对象不支持上下/对角翻转，此 GID 可能无法加载'; } } }
  function updateSelectedObject() { const o = state.selectedObject; if (!o) return; o.name = els.objectName.value; o.x = Number(els.objectX.value) || 0; const top = Number(els.objectY.value) || 0; o.width = Number(els.objectW.value) || state.map.tilewidth; o.height = Number(els.objectH.value) || state.map.tileheight; o.y = o.gid != null ? top + o.height : top; o.type = els.objectType.value; const p = { ...propsToObject(o.properties) }; ['npc', 'typeName', 'monster', 'parameters'].forEach((k) => delete p[k]); if (els.objectNpc.value) p.npc = els.objectNpc.value; if (els.objectTypeName.value) p.typeName = els.objectTypeName.value; if (els.objectMonster.value) p.monster = els.objectMonster.value; if (els.objectParameters.value) p.parameters = els.objectParameters.value; o.properties = p; syncObjectTreasurePoolControls(o); recordHistory(); render(); }

  function stripLooseJsonComments(text) { return String(text).replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''); }
  async function readFile(file) {
    const text = await file.text();
    try { return JSON.parse(text); } catch (first) {
      try { const fn = window.ShipObjectArtLive && window.ShipObjectArtLive.parseSbJson; if (fn) return fn(text); } catch (_) {}
      try { return JSON.parse(stripLooseJsonComments(text)); } catch (_) { throw first; }
    }
  }
  async function importModPakFiles(pakFiles) {
    if (!window.ShipModAssets) { setStatus('pak 读取器未加载。'); return; }
    setStatus(`正在读取 ${pakFiles.length} 个 mod .pak 索引…`);
    for (const f of pakFiles) { try { await window.ShipModAssets.addFile(f); } catch (e) { console.warn('mod pak failed', f.name, e); } }
    const paths = window.ShipModAssets.listPaths();
    setStatus(`正在从 .pak 取出 ${paths.length} 个条目并包装成虚拟文件…`);
    const vfiles = []; let failed = 0;
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i]; if (p.endsWith('/')) continue;
      try {
        const b = await window.ShipModAssets.readBytes(p); if (!b) { failed++; continue; }
        const nm = p.slice(p.lastIndexOf('/') + 1);
        const f = new File([b], nm, { type: /\.png$/i.test(nm) ? 'image/png' : /\.json$/i.test(nm) ? 'application/json' : 'application/octet-stream' });
        try { Object.defineProperty(f, 'relativePath', { value: p.replace(/^\//, ''), configurable: true }); } catch (_) { f.relativePath = p.replace(/^\//, ''); }
        vfiles.push(f);
      } catch (e) { failed++; }
      if ((i & 255) === 0) setStatus(`正在从 .pak 取出条目 ${i + 1}/${paths.length}…`);
    }
    setStatus(`.pak 虚拟文件 ${vfiles.length} 个${failed ? `（失败 ${failed}）` : ''}，正在交给 Mod 导入…`);
    await importModDirectory(vfiles, { activate: true, save: false });
  }

  function fileRelativePath(file) { return file?.relativePath || file?.webkitRelativePath || file?.name || ''; }
  function rebuildModAssetIndex() {
    modMaterialImages.clear(); modObjectImages.clear();
    for (const key of state.fileMap.keys()) {
      if (!key.includes('/')) continue;
      const mat = key.match(/(?:^|\/)tiles\/materials\/(?:.+\/)?([^/]+)\.png$/) || key.match(/^materials\/([^/]+)\.png$/);
      if (mat) { if (!modMaterialImages.has(mat[1])) modMaterialImages.set(mat[1], key); continue; }
      if (key.includes('/tiled/')) continue;
      const obj = key.match(/(?:^|\/)objects\/(?:.+\/)?([^/]+)\/([^/]+)\.png$/);
      if (obj && obj[1] === obj[2] && !modObjectImages.has(obj[1])) modObjectImages.set(obj[1], key);
    }
  }
  function modMaterialImageFor(entry) {
    const p = entry?.properties || {};
    const prop = typeof p.material === 'string' ? p.material.trim().toLowerCase() : '';
    if (prop && modMaterialImages.has(prop)) return modMaterialImages.get(prop);
    const name = baseName(entry?.imagePath || '').replace(/^\d+[_-]/, '').replace(/\.png$/i, '').toLowerCase();
    return modMaterialImages.get(name) || '';
  }
  function modObjectImageFor(entry) {
    const p = entry?.properties || {};
    const name = String(p.object || p['//name'] || entry?.label || '').replace(/_orientation\d+$/i, '').toLowerCase();
    return modObjectImages.get(name) || '';
  }
  function registerFiles(files) { state.imageCache.clear(); invalidateFileLookupCaches(); invalidateEntryMetadataCaches(); entryVariantCache = new WeakMap(); resolvedImageCache = new WeakMap(); files.forEach((f) => { const rel = normalizePath(fileRelativePath(f)); state.fileMap.set(rel, f); state.fileMap.set(normalizePath(f.name), f); }); rebuildModAssetIndex(); }
  function relativeSourceSuffix(value) { return normalizePath(value).replace(/^(?:\.\.\/)+/, ''); }
  function findRegisteredFile(value) {
    const key = normalizePath(value), suffix = relativeSourceSuffix(value);
    if (state.fileMap.has(key)) return state.fileMap.get(key);
    if (state.fileMap.has(suffix)) return state.fileMap.get(suffix);
    // Dungeon tile source paths use assets/packed/tilesets/... while the bundled bh-tiled
    // tree is bh-tiled/assets/tilesets/... . Try the tail variants before any basename fallback.
    const tails = [];
    for (const base of [suffix, suffix.replace(/^assets\//, ''), suffix.replace(/^assets\/packed\//, '')]) {
      let t = base;
      for (let i = 0; i < 3 && t; i++) { if (!tails.includes(t)) tails.push(t); t = t.replace(/^packed\//, ''); }
    }
    for (const t of tails) {
      if (state.fileMap.has(t)) return state.fileMap.get(t);
      for (const [candidate, file] of state.fileMap.entries()) if (candidate.endsWith('/' + t)) return file;
    }
    // Last resort: only accept a basename when it is unambiguous. The old direct
    // fileMap.get(basename) silently returned the last same-named tileset (e.g.
    // objects-by-colonytag/storage.json instead of objects-by-category/storage.json).
    const fileName = normalizePath(String(value || '').split(/[\\/]/).pop());
    if (!fileName) return null;
    const seen = new Set(), matches = [];
    for (const file of state.fileMap.values()) {
      if (seen.has(file)) continue; seen.add(file);
      if (normalizePath(String(file.name || '').split(/[\\/]/).pop()) === fileName) matches.push(file);
      if (matches.length > 1) return null;
    }
    return matches.length === 1 ? matches[0] : null;
  }
  function refreshEntryPreviews() { state.tilesets.forEach((ts) => ts.entries.forEach((e) => { delete e.previewDataUrl; if (!e.previewPath && e.imagePath) e.previewPath = findPalettePreview(e.id, e.imagePath); })); }
  const RESOURCE_DB_NAME = 'starbound-dungeon-sketcher';
  const RESOURCE_DB_VERSION = 1;
  function openResourceDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
      let request;
      try { request = window.indexedDB.open(RESOURCE_DB_NAME, RESOURCE_DB_VERSION); } catch (e) { reject(e); return; }
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('settings')) request.result.createObjectStore('settings'); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
    });
  }
  async function readResourceDbValue(key) {
    try {
      const db = await openResourceDb();
      const value = await new Promise((resolve, reject) => { const tx = db.transaction('settings', 'readonly'); const request = tx.objectStore('settings').get(key); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      db.close();
      return value;
    } catch (_) { return null; }
  }
  async function writeResourceDbValue(key, value) {
    try {
      const db = await openResourceDb();
      await new Promise((resolve, reject) => { const tx = db.transaction('settings', 'readwrite'); tx.objectStore('settings').put(value, key); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
      db.close();
      return true;
    } catch (_) { return false; }
  }

  async function saveResourceCache(files) {
    if (!Array.isArray(files) || !files.length) return;
    const root = (fileRelativePath(files[0]).split('/')[0] || 'resources').trim();
    const entries = [];
    for (const f of files) {
      if (!/\.(json|png|jpe?g|webp|gif)$/i.test(f.name || '')) continue;
      entries.push({
        path: fileRelativePath(f),
        name: f.name || '',
        type: f.type || '',
        data: await f.arrayBuffer()
      });
    }
    if (!entries.length) return;
    const cache = (await readResourceDbValue('resourceFiles')) || {};
    cache[root] = entries;
    const roots = Object.keys(cache).slice(-4);
    const trimmed = {};
    roots.forEach((key) => { trimmed[key] = cache[key]; });
    await writeResourceDbValue('resourceFiles', trimmed);
  }

  async function loadResourceCache() {
    const cache = await readResourceDbValue('resourceFiles');
    if (!cache || typeof cache !== 'object') return [];
    const files = [];
    for (const entries of Object.values(cache)) {
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (!entry || !entry.name || !entry.data) continue;
        try {
          const file = new File([entry.data], entry.name, { type: entry.type || '' });
          try {
            Object.defineProperty(file, 'relativePath', { value: entry.path || entry.name, configurable: true });
          } catch (_) {}
          files.push(file);
        } catch (_) {}
      }
    }
    return files;
  }
  function builtinResourceFiles() {
  const pack = window.STARBOUND_BUILTIN_RESOURCE_PACK;
  if (!pack || !Array.isArray(pack.files) || !pack.files.length) return [];
  return pack.files.map(([rel, kind, data]) => {
    const name = rel.split('/').pop();
    let content;
    if (kind === 0) content = data;
    else { const bin = atob(data); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); content = bytes; }
    const file = new File([content], name, { type: kind === 0 ? 'application/json' : 'image/png' });
    try { Object.defineProperty(file, 'relativePath', { value: rel, configurable: true }); } catch (_) {}
    return file;
  });
}
async function loadBuiltinResources(manual = false) {
  const pack = window.STARBOUND_BUILTIN_RESOURCE_PACK;
  if (!pack || !Array.isArray(pack.files) || !pack.files.length) { setStatus('未找到内置原版资源包 builtin-resources.js。'); return false; }
  try {
    const t0 = performance.now();
    const files = builtinResourceFiles();
    state.resourceDirectoryName = pack.root || 'bh-tiled';
    await importDirectory(files, false);
    setStatus(`已加载内置原版资源：${files.length} 个文件、${state.tilesets.length} 个 Tileset（${Math.round(performance.now() - t0)} ms）。无需再手动选择 bh-tiled。`);
    return true;
  } catch (err) { setStatus(`加载内置原版资源失败：${err?.message || err}`); console.error(err); return false; }
}
async function saveModCache(files) {
    const entries = [];
    for (const f of files) {
      const rel = fileRelativePath(f);
      const modTileset = /(?:^|\/)tilesets\/.+\.json$/i.test(rel);
      if (!modTileset && !/(?:^|\/)(?:tiles\/materials|objects)\//i.test(rel) && !/^(?:materials|objects)\//i.test(rel)) continue;
      if (!modTileset && !/\.(png|material|object)$/i.test(f.name || '')) continue;
      entries.push({ path: rel, name: f.name || '', type: f.type || '', data: await f.arrayBuffer() });
    }
    if (entries.length) await writeResourceDbValue('modFiles', entries);
  }
  async function loadModCache() {
    const entries = await readResourceDbValue('modFiles');
    if (!Array.isArray(entries)) return [];
    const files = [];
    for (const entry of entries) {
      if (!entry?.name || !entry.data) continue;
      try {
        const file = new File([entry.data], entry.name, { type: entry.type || '' });
        try { Object.defineProperty(file, 'relativePath', { value: entry.path || entry.name, configurable: true }); } catch (_) {}
        files.push(file);
      } catch (_) {}
    }
    return files;
  }
  async function loadResourceHandles() {
    const saved = await readResourceDbValue('resourceHandles');
    if (Array.isArray(saved) && saved.length) return saved.filter(Boolean);
    const legacy = await readResourceDbValue('resourceHandle');
    return legacy ? [legacy] : [];
  }
  async function saveResourceHandle(handle) {
    try {
      const old = state.resourceHandles.length ? state.resourceHandles : await loadResourceHandles();
      const handles = [...old.filter((x) => x && x.name !== handle.name), handle].slice(-4);
      state.resourceHandles = handles;
      state.resourceHandle = handle;
      return await writeResourceDbValue('resourceHandles', handles) && await writeResourceDbValue('resourceHandle', handle);
    } catch (_) { return false; }
  }
  function saveResourceDirectoryLabel(label) {
    const value = String(label || '').trim();
    if (!value) return;
    state.resourceDirectoryNames = [...state.resourceDirectoryNames.filter((x) => x !== value), value].slice(-4);
    state.resourceDirectoryName = value;
    try {
      localStorage.setItem('starboundDungeonSketcher.resourceDirectories', JSON.stringify(state.resourceDirectoryNames));
      localStorage.setItem('starboundDungeonSketcher.resourceDirectory', value);
    } catch (_) {}
  }
  function loadResourceDirectoryLabels() {
    try {
      const saved = JSON.parse(localStorage.getItem('starboundDungeonSketcher.resourceDirectories') || '[]');
      if (Array.isArray(saved) && saved.length) return saved.filter(Boolean);
      const legacy = localStorage.getItem('starboundDungeonSketcher.resourceDirectory') || '';
      return legacy ? [legacy] : [];
    } catch (_) { return []; }
  }
  function setRestoreDirectoryButton(label, canRestore = true) {
    if (!els.restoreDirBtn) return;
    const labels = Array.isArray(label) ? label.filter(Boolean) : String(label || '').trim() ? [String(label).trim()] : [];
    const text = labels.length > 1 ? `${labels[labels.length - 1]} 等 ${labels.length} 个目录` : labels[0] || '';
    els.restoreDirBtn.disabled = !canRestore;
    els.restoreDirBtn.textContent = text ? `恢复已记住资源（${text}）` : '恢复已记住资源';
    els.restoreDirBtn.title = labels.length ? `已记住资源目录：${labels.join('、')}` : '恢复已选择的资源目录';
  }
  async function collectDirectoryFiles(handle, prefix = handle.name, out = []) {
    for await (const [name, entry] of handle.entries()) {
      const relativePath = prefix ? `${prefix}/${name}` : name;
      if (entry.kind === 'directory') await collectDirectoryFiles(entry, relativePath, out);
      else if (entry.kind === 'file') {
        const file = await entry.getFile();
        try { Object.defineProperty(file, 'relativePath', { value: relativePath, configurable: true }); } catch (_) { file.relativePath = relativePath; }
        out.push(file);
      }
    }
    return out;
  }
  async function restoreResourceDirectory(allowPrompt = true) {
    let handles = state.resourceHandles.length ? state.resourceHandles : await loadResourceHandles();
    handles = handles.filter(Boolean);
    state.resourceHandles = handles;
    if (!handles.length) {
      const labels = state.resourceDirectoryNames.length ? state.resourceDirectoryNames : loadResourceDirectoryLabels();
      setRestoreDirectoryButton(labels, !!labels.length);
      if (labels.length) { setStatus(`浏览器没有保存目录权限，请重新选择“${labels.join('、')}”。`); $('directoryInput').click(); }
      else setStatus('还没有记住资源目录，请先点击“导入资源目录”。');
      return false;
    }
    const labels = handles.map((h) => h.name).filter(Boolean);
    state.resourceDirectoryNames = [...new Set([...state.resourceDirectoryNames, ...labels])].slice(-4);
    state.resourceDirectoryName = labels[labels.length - 1] || state.resourceDirectoryName;
    setRestoreDirectoryButton(state.resourceDirectoryNames, true);
    let restored = 0;
    const failed = [];
    for (const handle of handles) {
      try {
        state.resourceHandle = handle;
        state.resourceDirectoryName = handle.name || state.resourceDirectoryName;
        let permission = typeof handle.queryPermission === 'function' ? await handle.queryPermission({ mode: 'read' }) : 'granted';
        if (permission !== 'granted' && allowPrompt && typeof handle.requestPermission === 'function') permission = await handle.requestPermission({ mode: 'read' });
        if (permission !== 'granted') { failed.push(handle.name || '未命名目录'); continue; }
        setStatus(`正在恢复资源目录“${state.resourceDirectoryName}”…`);
        const files = await collectDirectoryFiles(handle);
        if (!files.length) { failed.push(handle.name || '空目录'); continue; }
        await importDirectory(files);
        restored++;
      } catch (e) { failed.push(`${handle.name || '目录'}：${e.message || e}`); }
    }
    if (restored) setStatus(`已恢复 ${restored} 个资源目录${failed.length ? `，${failed.length} 个目录需要重新授权` : ''}。`);
    else setStatus(`没有恢复资源目录${failed.length ? `，请重新授权“${failed.join('、')}”` : ''}。`);
    return restored > 0;
  }
  async function chooseResourceDirectory() {
    if (typeof window.showDirectoryPicker !== 'function') { $('directoryInput').click(); return; }
    try {
      const handle = await window.showDirectoryPicker({ id: 'starbound-dungeon-sketcher-resources', mode: 'read' });
      state.resourceHandle = handle;
      state.resourceDirectoryName = handle.name || '';
      saveResourceDirectoryLabel(state.resourceDirectoryName);
      const stored = await saveResourceHandle(handle);
      setRestoreDirectoryButton(state.resourceDirectoryName, true);
      if (!stored) setStatus('已选择资源目录，但当前浏览器无法持久化目录权限。');
      await restoreResourceDirectory(true);
    } catch (e) {
      if (e?.name !== 'AbortError') { setStatus(`选择资源目录失败：${e.message || e}`); $('directoryInput').click(); }
    }
  }
  async function loadSavedDirectoryState() {
    state.resourceDirectoryNames = loadResourceDirectoryLabels();
    state.resourceDirectoryName = state.resourceDirectoryNames[state.resourceDirectoryNames.length - 1] || '';
    if (state.resourceDirectoryNames.length) setRestoreDirectoryButton(state.resourceDirectoryNames, true);
    const cachedFiles = await loadResourceCache();
    if (cachedFiles.length) {
      state.fileMap.clear();
      await importDirectory(cachedFiles, false);
      setStatus(`已自动加载上次资源缓存（${cachedFiles.length} 个文件）。`);
    } else if (window.STARBOUND_BUILTIN_RESOURCE_PACK) {
      await loadBuiltinResources(false);
    }
    const cachedModFiles = await loadModCache();
    if (cachedModFiles.length) {
      // Old builds persisted mod files here (including partial/corrupted imports). That stale partial
      // cache made object sprites show but tilesets missing. We no longer restore it; clear it once.
      await writeResourceDbValue('modFiles', []);
      setStatus('检测到旧版 Mod 缓存（可能残缺，会导致方块渲染异常），已清除。请重新点「检测 Mod」或「导入 Mod .pak」。');
      console.warn('[dungeon] cleared legacy modFiles cache entries:', cachedModFiles.length);
    }
    state.resourceHandles = await loadResourceHandles();
    if (!state.resourceHandles.length) return;
    state.resourceHandle = state.resourceHandles[state.resourceHandles.length - 1];
    const permissions = await Promise.all(state.resourceHandles.map(async (handle) => {
      try { return typeof handle.queryPermission !== 'function' || await handle.queryPermission({ mode: 'read' }); } catch (_) { return false; }
    }));
    if (permissions.some(Boolean)) await restoreResourceDirectory(false);
  }
  function resetEntryImageFields() {
    invalidateEntryMetadataCaches();
    state.tilesets.forEach((ts) => ts.entries.forEach((e) => {
      delete e.naturalWidth; delete e.naturalHeight; delete e.previewDataUrl; delete e.originalPath; delete e.modSourcePath; delete e.builtinPreview; delete e.colorGroup; e.missingImage = false;
    }));
  }
  function nextAvailableGid() {
    let gid = 1;
    for (const ts of state.tilesets) gid = Math.max(gid, (Number(ts.firstgid) || 0) + tilesetRange(ts));
    return gid;
  }
  async function registerModSyntheticTilesets(list) {
    state.tilesets = state.tilesets.filter((ts) => !ts.modGenerated && !ts.modTileset);
    for (const f of list) {
      const rel = normalizePath(fileRelativePath(f));
      if (!/\.json$/i.test(f.name || '') || !/(?:^|\/)tilesets\//i.test(rel)) continue;
      try {
        const j = await readFile(f);
        if (!j || !j.tilewidth || !(j.tileproperties || j.tiles || j.tilecount)) continue;
        const ts = parseTileset(j, rel);
        ts.isMod = true; ts.modTileset = true;
        state.tilesets.push(ts);
      } catch (_) {}
    }
    assignFirstGids(true);
    state.selectedTileset = 'all'; entryLookupCache.clear();
    for (const ts of state.tilesets) for (const e of ts.entries) {
      const isMod = ts.kind === 'materials' ? !!modMaterialImageFor(e) : ts.kind === 'objects' ? !!modObjectImageFor(e) : false;
      if (isMod) e.isMod = true; else delete e.isMod;
    }
    const representedMaterials = new Set(), representedObjects = new Set();
    for (const ts of state.tilesets) for (const e of ts.entries) {
      if (ts.kind === 'materials') { const key = modMaterialImageFor(e); if (key) representedMaterials.add(key); }
      else if (ts.kind === 'objects') { const key = modObjectImageFor(e); if (key) representedObjects.add(key); }
    }
    const materialFiles = new Map();
    for (const f of list) {
      const rel = normalizePath(fileRelativePath(f));
      const m = rel.match(/(?:^tiles\/materials\/|^materials\/|\/tiles\/materials\/)([^/]+)\.material$/);
      if (m && modMaterialImages.has(m[1])) materialFiles.set(m[1], modMaterialImages.get(m[1]));
    }
    const materialEntries = [];
    for (const [name, key] of materialFiles) {
      if (representedMaterials.has(key)) continue;
      materialEntries.push({ id: materialEntries.length, label: name, image: key, imagePath: key, previewPath: '', properties: { material: name, '//name': name }, tilesetKind: 'materials', isMod: true, colorGroup: '未分析' });
    }
    if (materialEntries.length) {
      const ts = { name: 'Mod 方块', path: 'mod://materials', kind: 'materials', json: { tilewidth: 16, tileheight: 16, tilecount: materialEntries.length }, entries: materialEntries, firstgid: nextAvailableGid(), isMod: true, modGenerated: true };
      materialEntries.forEach((e, i) => { e.id = i; e.gid = ts.firstgid + i; }); state.tilesets.push(ts);
    }
    const objectEntries = [];
    for (const [name, key] of modObjectImages) {
      if (representedObjects.has(key)) continue;
      objectEntries.push({ id: objectEntries.length, label: name, image: key, imagePath: key, previewPath: '', properties: { object: name, '//name': name }, tilesetKind: 'objects', isMod: true });
    }
    if (objectEntries.length) {
      const ts = { name: 'Mod 对象', path: 'mod://objects', kind: 'objects', json: { tilewidth: 16, tileheight: 16, tilecount: objectEntries.length }, entries: objectEntries, firstgid: nextAvailableGid(), isMod: true, modGenerated: true };
      objectEntries.forEach((e, i) => { e.id = i; e.gid = ts.firstgid + i; }); state.tilesets.push(ts);
    }
    entryLookupCache.clear();
  }
  function modDirectorySignature(list) {
    let h = 2166136261 >>> 0;
    for (const f of list) { const s = `${fileRelativePath(f)}|${f.size || 0}|${f.lastModified || 0}`; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; }
    return list.length + ':' + h;
  }
  async function importModDirectory(files, options = {}) {
    const list = [...files]; if (!list.length) return;
    if (options.activate !== false) {
      const sig = modDirectorySignature(list);
      if (importedModDirectorySignatures.has(sig)) { setStatus('这个 Mod 目录已经导入过（文件列表未变），跳过重复扫描。'); return; }
      importedModDirectorySignatures.add(sig);
    }
    registerFiles(list);
    for (const f of list) if (/\.material$/i.test(f.name || '')) {
      try {
        const text = await f.text(), materialName = text.match(/"materialName"\s*:\s*"([^"]+)"/)?.[1];
        if (materialName) {
          const normalizedName = materialName.toLowerCase();
          if (/"foregroundOnly"\s*:\s*true/.test(text)) foregroundOnlyMaterials.add(normalizedName); else foregroundOnlyMaterials.delete(normalizedName);
          if (/"multiColored"\s*:\s*true/.test(text)) colorableMaterials.add(normalizedName); else colorableMaterials.delete(normalizedName);
          const variants = text.match(/"variants"\s*:\s*(\d+)/);
          if (variants) modMaterialVariants.set(normalizedName, Number(variants[1]));
        }
      } catch (_) {}
    }
    entryVariantCache = new WeakMap();
    await registerModSyntheticTilesets(list);
    resetEntryImageFields(); invalidateBaseCache(); invalidateObjectOccupancy();
    if (options.activate !== false) {
      state.paletteMode = 'mod'; state.colorGroup = 'all'; state.objectGroup = 'all';
      document.querySelectorAll('.palette-tab').forEach((x) => x.classList.toggle('active', x.dataset.palette === 'mod'));
    }
    renderAll();
    if (options.save !== false) await saveModCache(list);
    let matchedMaterials = 0, matchedObjects = 0;
    for (const ts of state.tilesets) for (const e of ts.entries) {
      if (ts.kind === 'materials' && modMaterialImageFor(e)) matchedMaterials++;
      else if (ts.kind === 'objects' && modObjectImageFor(e)) matchedObjects++;
    }
    if (!matchedMaterials && !matchedObjects) setStatus(`Mod 目录没有识别到条目：当前识别 ${modMaterialImages.size} 个材质贴图、${modObjectImages.size} 个对象贴图。请选择包含 tiles/materials 和 objects 的 Mod 根目录（如 BlackHoleTest），不要只选其他子目录。`);
    else setStatus(`Mod 目录已扫描：识别 ${modMaterialImages.size} 个材质贴图、${modObjectImages.size} 个对象贴图；已加入 Mod 分类：${matchedMaterials} 个材质、${matchedObjects} 个对象（同时保留在原有分类）。`);
    if (options.activate !== false && lastImportedMapFile) {
      const ok = typeof confirm === 'function' ? confirm('Mod 资源已导入。要重新打开当前地图以重新绑定 tileset GID 吗？\n这会丢弃当前未保存的编辑、选区和撤销记录。') : false;
      if (ok) { setStatus('Mod 已导入，正在重新打开当前地图以重新绑定 tileset GID…'); await importMap(lastImportedMapFile, { force: true }); }
      else setStatus('Mod 已导入，但没有重新打开地图。tileset GID 可能仍是旧映射；请点「打开地图」重新打开当前地图。');
    }
  }
  async function importDirectory(files, saveCache = true) { registerFiles([...files]); const candidates = [...files].filter((f) => f.name.toLowerCase().endsWith('.json')); let added = 0; for (const f of candidates) { try { const j = await readFile(f); if (j.tilewidth && (j.tiles || j.tileproperties || j.tilecount || j.image || j.columns)) { addTileset(parseTileset(j, fileRelativePath(f))); added++; } } catch (_) {} } refreshEntryPreviews(); assignFirstGids(true); renderAll(); if (saveCache) await saveResourceCache(files); setStatus(`资源目录已扫描。导入 ${added} 个 Tileset，文件 ${files.length} 个。`); }
  async function importTilesets(files) { registerFiles([...files]); let added = 0; for (const f of files) { try { const j = await readFile(f); if (j.tilewidth) { addTileset(parseTileset(j, fileRelativePath(f))); added++; } } catch (e) { setStatus(`读取 ${f.name} 失败：${e.message}`); } } refreshEntryPreviews(); assignFirstGids(true); renderAll(); setStatus(`已导入 ${added} 个 Tileset。`); }
  function addTileset(ts) {
    const incomingBase = baseName(ts.path).toLowerCase();
    const index = state.tilesets.findIndex((x) => normalizePath(x.path) === normalizePath(ts.path) || (Number(ts.firstgid) && baseName(x.path).toLowerCase() === incomingBase && x.name === ts.name));
    if (index < 0) state.tilesets.push(ts);
    else if (Number(ts.firstgid)) state.tilesets[index] = ts;
    entryLookupCache.clear(); invalidateBaseCache();
  }
  function base64Bytes(value) {
    const clean = String(value || '').replace(/\s/g, '');
    const raw = atob(clean);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  }
  async function inflateTileBytes(bytes, compression) {
    const format = compression === 'gzip' ? 'gzip' : compression === 'zlib' ? 'deflate' : compression === 'none' ? null : compression;
    if (!format) return bytes;
    if (typeof DecompressionStream !== 'function') throw new Error(`浏览器不支持 ${compression} 压缩地图数据`);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function decodeTileLayerData(layer) {
    const width = Math.max(0, Number(layer.width || state.map?.width) || 0), height = Math.max(0, Number(layer.height || state.map?.height) || 0), expected = width * height;
    if (Array.isArray(layer.data)) return layer.data.map((v) => Number(v) >>> 0);
    if (typeof layer.data !== 'string') return Array(expected).fill(0);
    if (layer.encoding === 'csv') { const values = layer.data.split(/[,\s]+/).filter(Boolean).map((v) => Number(v) >>> 0); return values.slice(0, expected).concat(Array(Math.max(0, expected - values.length)).fill(0)); }
    if (layer.encoding !== 'base64') return Array(expected).fill(0);
    const bytes = await inflateTileBytes(base64Bytes(layer.data), layer.compression);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), data = Array(expected).fill(0), count = Math.min(expected, Math.floor(bytes.byteLength / 4));
    for (let i = 0; i < count; i++) data[i] = view.getUint32(i * 4, true) >>> 0;
    return data;
  }
  async function importMap(file, options = {}) {
    if (!file) return false;
    if (!options.force && !confirmDungeonReplace(`打开地图“${file.name}”`)) { setStatus('已取消打开地图；当前未保存的编辑仍然保留。'); return false; }
    return importMapUnchecked(file);
  }
  async function importMapUnchecked(file) {
    registerFiles([file]);
    try {
      if (file) { setStatus(`正在打开 ${file.name}…`); await new Promise((resolve) => setTimeout(resolve, 30)); }
      const j = await readFile(file);
      if (!Array.isArray(j.layers)) {
        const part = (j.parts || []).map((p) => p.def).find((d) => Array.isArray(d) && d[0] === 'tmx' && typeof d[1] === 'string');
        if (part) setStatus(`这是 .dungeon 包装文件，不是 Tiled 地图本身。请改打开同目录的 ${part[1]}（包装文件里 parts.def 指向它）。`);
        else if (Array.isArray(j.parts)) setStatus('这是老式 .dungeon 地牢（parts 是 image 拼图，不是 Tiled tmx），当前编辑器只支持 Tiled 地图，暂时打不开这种格式。');
        else setStatus('这个 JSON 不是 Tiled 地图（没有 layers）。请选择真正的 Tiled 地图 JSON，并确认不是 .dungeon 包装文件。');
        return;
      }
      lastImportedMapFile = file; // keep File so a later mod import can re-resolve tileset firstgids
      const layers = [];
      for (const l of (j.layers || [])) {
        const copy = { ...l };
        if (l.type === 'tilelayer') copy.data = await decodeTileLayerData(l);
        else if (l.objects) copy.objects = l.objects.map((o) => ({ ...o, properties: propsToObject(o.properties) }));
        layers.push(copy);
      }
      state.map = { ...j, layers }; state.inspectedTile = null; state.tileSelection = null; state.selectionMove = null; state.shiftLine = null; state.lastBrushCell = null;
      state.map.width ||= Number(j.width) || 64; state.map.height ||= Number(j.height) || 40; state.map.tilewidth ||= 8; state.map.tileheight ||= 8;
      state.viewPan = { x: 0, y: 0 }; state.map.layers.forEach((l, i) => { l.id ||= i + 1; }); normalizeAirLayer(state.map); syncNextObjectId(); syncInputs();
      const imported = [], resolved = [];
      const unresolvedTilesets = [];
      for (const t of j.tilesets || []) {
        let source = t.source, tsj = t, target = null;
        if (source) {
          const p = joinPath(dirname(fileRelativePath(file)), source), sf = findRegisteredFile(p) || findRegisteredFile(source);
          if (sf) { try { tsj = await readFile(sf); source = fileRelativePath(sf) || source; } catch (_) {} }
        }
        if (tsj.tilewidth) { const ts = parseTileset(tsj, source || `${baseName(file.name)}#tileset`); setTilesetFirstgid(ts, t.firstgid); imported.push(ts); target = ts; }
        else if (source) {
          target = state.tilesets.find((x) => normalizePath(x.path) === normalizePath(source));
          if (!target) {
            // basename fallback is ONLY safe when unique. Multiple matches = the old bug
            // (objects-by-category/storage.json vs objects-by-colonytag/storage.json).
            const byBase = state.tilesets.filter((x) => baseName(x.path).toLowerCase() === baseName(source).toLowerCase());
            if (byBase.length === 1) target = byBase[0];
            else if (byBase.length > 1) {
              unresolvedTilesets.push({ source, candidates: byBase.map((x) => x.path) });
              console.warn('[map import] ambiguous tileset source basename, not guessing:', source, byBase.map((x) => x.path));
            } else {
              unresolvedTilesets.push({ source, candidates: [] });
            }
          }
          if (target) setTilesetFirstgid(target, t.firstgid);
        }
        if (target) resolved.push({ target, firstgid: Number(t.firstgid) || 0 });
      }
      const importedPaths = new Set(imported.map((ts) => normalizePath(ts.path)));
      state.tilesets = state.tilesets.filter((ts) => !importedPaths.has(normalizePath(ts.path)));
      for (const ts of imported) state.tilesets.push(ts);
      entryLookupCache.clear(); invalidateBaseCache();
      state.tilesets.forEach((ts) => { delete ts.gidLimit; });
      resolved.forEach(({ target, firstgid }, index) => { const next = Number(resolved[index + 1]?.firstgid); target.gidLimit = next > firstgid ? next : Infinity; });
      entryLookupCache.clear();
      const lockedPaths = new Set(resolved.map(({ target }) => normalizePath(target.path)));
      assignFirstGids(true, lockedPaths);
      // Map-local TMXTilesets equivalent: gid ranges come ONLY from this map's declared tilesets.
      // state.tilesets remains the global palette catalog; it must never decide a map gid's meaning.
      const _rangeByFirst = resolved.slice().sort((a, b) => a.firstgid - b.firstgid);
      state.mapGidRanges = _rangeByFirst.map((r, i) => ({
        firstgid: r.target.firstgid,
        nextFirstgid: i + 1 < _rangeByFirst.length ? _rangeByFirst[i + 1].firstgid : Infinity,
        ts: r.target,
        source: r.target.source || r.target.path
      })).filter((r) => r.nextFirstgid > r.firstgid);
      for (let ri = 1; ri < state.mapGidRanges.length; ri++) if (state.mapGidRanges[ri].firstgid < state.mapGidRanges[ri - 1].nextFirstgid) console.warn('[map import] overlapping map gid ranges', state.mapGidRanges[ri - 1], state.mapGidRanges[ri]);
      entryLookupCache.clear();
      if ((state.map.width || 0) * (state.map.height || 0) > 200000) { setStatus(`已读取 ${file.name}，正在首次渲染 ${state.map.width}×${state.map.height} 大图，请稍候…`); await new Promise((resolve) => setTimeout(resolve, 30)); }
      resetHistory(); state.activeLayer = state.map.layers.find((l) => l.type === 'tilelayer')?.name || 'back'; state.layerSelection = [state.activeLayer];
      if (mapHasMarkerEntries()) state.showMarkers = true;
      if (els.showMarkers) els.showMarkers.checked = state.showMarkers;
      invalidateBaseCache(); invalidateObjectOccupancy(); renderLayers(); renderTilesetButtons(); renderPalette(); renderTilesetInfo(); updateInspector(); fitCanvas();
      state.lastTilesetWarnings = unresolvedTilesets;
  if (unresolvedTilesets.length) console.warn('[map import] unresolved tileset sources:', unresolvedTilesets);
  setStatus(`已打开地图 ${file.name}。图层 ${state.map.layers.length} 个，Tileset ${imported.length || (j.tilesets || []).length} 个。${unresolvedTilesets.length ? ` ⚠ ${unresolvedTilesets.length} 个 tileset source 未解析/歧义` : ''}`);
    } catch (e) { setStatus(`地图读取失败：${e.message}`); }
  }

  function previewEntryCanonicalGid(entry) {
    if (!entry || !/\/tiled\/palette\//i.test(String(entry.imagePath || ''))) return 0;
    const name = materialNameForEntry(entry); if (!name) return 0;
    for (const ts of state.tilesets) {
      if (!/\/tilesets\/packed\/materials\.json$/i.test(normalizePath(ts.path || ''))) continue;
      const hit = ts.entries.find((e) => !/\/tiled\/palette\//i.test(String(e.imagePath || '')) && materialNameForEntry(e) === name);
      if (hit) return hit.gid;
    }
    return 0;
  }
  function exportMapObject() {
    const out = JSON.parse(JSON.stringify(state.map));
    // Migrate earlier editor-made wire polylines that lacked the game's wire brush properties.
    let legacyWireSeq = 0;
    for (const l of out.layers) if (l.type === 'objectgroup') for (const o of l.objects || []) if (Array.isArray(o.polyline) && o.polyline.length >= 2) {
      o.properties ||= {}; o.propertytypes ||= {};
      if (!o.properties.wire) o.properties.wire = `_polylineWire${o.id ?? 'legacy' + (++legacyWireSeq)}`;
      if (o.properties.local === undefined) o.properties.local = 'true';
      if (!o.propertytypes.wire) o.propertytypes.wire = 'string';
      if (!o.propertytypes.local) o.propertytypes.local = 'string';
    }
    out.tilesets = state.tilesets.map((t) => els.embedTilesets.checked ? ({ firstgid: t.firstgid, ...t.json }) : ({ firstgid: t.firstgid, source: t.source || t.path }));
    for (const l of out.layers) if (l.type === 'tilelayer') for (let i = 0; i < l.data.length; i++) {
      const raw = l.data[i]; if (!raw) continue;
      const found = findEntry(raw); if (!found?.entry) continue;
      const canonical = previewEntryCanonicalGid(found.entry);
      if (canonical) l.data[i] = (((Number(raw) >>> 0) & 0xE0000000) | canonical) >>> 0;
    }
    let nextObjectId = 1;
    for (const l of out.layers) for (const o of l.objects || []) nextObjectId = Math.max(nextObjectId, Number(o.id) || 0);
    nextObjectId += 1;
    const colorObjects = [];
    for (const layer of state.map.layers) {
      if (layer.type !== 'tilelayer' || !Array.isArray(layer.hueShifts)) continue;
      const side = layer.name === 'back' ? 'back' : layer.name === 'front' ? 'front' : null; if (!side) continue;
      const w = layer.width || out.width, h = layer.height || out.height;
      for (let y = 0; y < h; y++) {
        let x = 0;
        while (x < w) {
          const i = y * w + x, hue = layer.hueShifts[i], gid = layer.data?.[i];
          const found = gid ? findEntry(gid) : null;
          if (typeof hue !== 'number' || !found?.entry || !entryIsColorable(found.entry)) { x++; continue; }
          const material = materialNameForEntry(found.entry); if (!material) { x++; continue; }
          let end = x + 1;
          while (end < w) {
            const j = y * w + end, nextFound = layer.data[j] ? findEntry(layer.data[j]) : null;
            if (layer.hueShifts[j] !== hue || !nextFound?.entry || materialNameForEntry(nextFound.entry) !== material) break;
            end++;
          }
          const properties = { allowOverdrawing: 'true', [side]: material, hueshift: String(hue) };
          colorObjects.push({ height: out.tileheight, id: nextObjectId++, name: '', properties, propertytypes: { allowOverdrawing: 'string', [side]: 'string', hueshift: 'string' }, rotation: 0, type: '', visible: true, width: (end - x) * out.tilewidth, x: x * out.tilewidth, y: y * out.tileheight });
          x = end;
        }
      }
    }
    const variantObjects = [];
    for (const layer of state.map.layers) {
      if (layer.type !== 'tilelayer' || !Array.isArray(layer.colorVariants)) continue;
      const side = layer.name === 'back' ? 'back' : layer.name === 'front' ? 'front' : null; if (!side) continue;
      const w = layer.width || out.width, h = layer.height || out.height;
      for (let y = 0; y < h; y++) {
        let x = 0;
        while (x < w) {
          const i = y * w + x, variant = layer.colorVariants[i], gid = layer.data?.[i];
          const found = gid ? findEntry(gid) : null;
          if (typeof variant !== 'number' || variant <= 0 || !found?.entry || !entryIsColorable(found.entry)) { x++; continue; }
          const material = materialNameForEntry(found.entry); if (!material) { x++; continue; }
          let end = x + 1;
          while (end < w) {
            const j = y * w + end, nextFound = layer.data[j] ? findEntry(layer.data[j]) : null;
            if (layer.colorVariants[j] !== variant || !nextFound?.entry || materialNameForEntry(nextFound.entry) !== material) break;
            end++;
          }
          const properties = { allowOverdrawing: 'true', [side]: material, colorVariant: String(variant) };
          variantObjects.push({ height: out.tileheight, id: nextObjectId++, name: '', properties, propertytypes: { allowOverdrawing: 'string', [side]: 'string', colorVariant: 'string' }, rotation: 0, type: '', visible: true, width: (end - x) * out.tilewidth, x: x * out.tilewidth, y: y * out.tileheight });
          x = end;
        }
      }
    }
    for (const l of out.layers) if (l.type === 'tilelayer') { delete l.hueShifts; delete l.colorVariants; }
    if (colorObjects.length || variantObjects.length) {
      let mods = out.layers.find((l) => l.type === 'objectgroup' && l.name === 'mods');
      if (!mods) { mods = { color: '#5555ff', draworder: 'topdown', name: 'mods', objects: [], opacity: 1, type: 'objectgroup', visible: true, x: 0, y: 0 }; const afterTiles = out.layers.reduce((index, l, i) => l.type === 'tilelayer' ? i + 1 : index, 0); out.layers.splice(afterTiles, 0, mods); }
      mods.objects = [...(mods.objects || []), ...colorObjects, ...variantObjects];
    }
    const usedTilesets = new Set();
    for (const l of out.layers) {
      if (l.type === 'tilelayer') for (const raw of l.data) { const found = raw ? findEntry(raw) : null; if (found?.ts) usedTilesets.add(found.ts); }
      else if (l.type === 'objectgroup') for (const o of l.objects || []) { const found = o.gid ? findEntry(o.gid) : null; if (found?.ts) usedTilesets.add(found.ts); }
    }
    out.tilesets = state.tilesets.filter((t) => usedTilesets.has(t)).map((t) => els.embedTilesets.checked ? ({ firstgid: t.firstgid, ...t.json }) : ({ firstgid: t.firstgid, source: t.source || t.path }));
    delete out.nextlayerid; delete out.nextobjectid;
    return out;
  }
  function download(name, content) { const blob = new Blob([content], { type: 'application/json;charset=utf-8' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
  function cleanName(v, fallback) { const x = String(v || '').trim(); return x || fallback; }
  function doExportMap() { const name = cleanName(els.mapName.value, 'dungeon.json').endsWith('.json') ? cleanName(els.mapName.value, 'dungeon.json') : `${cleanName(els.mapName.value, 'dungeon')}.json`; download(name, JSON.stringify(exportMapObject(), null, 2)); setStatus(`已导出 ${name}。外部 Tileset 路径按导入时的相对路径保留。`); }
  function doExportDungeon() { const mapName = cleanName(els.mapName.value, 'dungeon.json').endsWith('.json') ? cleanName(els.mapName.value, 'dungeon.json') : `${cleanName(els.mapName.value, 'dungeon')}.json`; const name = cleanName(els.dungeonName.value, 'dungeon.dungeon').endsWith('.dungeon') ? cleanName(els.dungeonName.value, 'dungeon.dungeon') : `${cleanName(els.dungeonName.value, 'dungeon')}.dungeon`; const stem = name.replace(/\.dungeon$/i, ''); const anchor = cleanName(els.anchorName.value, 'entrance'); const gravity = Math.max(0, Number(els.dungeonGravity?.value) || 80); const maxRadius = Math.max(1, Number(els.dungeonMaxRadius?.value) || 100); const d = { metadata: { name: stem, species: 'generic', rules: [], anchor: [anchor], gravity, maxRadius, maxParts: 1, protected: !!els.protectedMap.checked }, parts: [{ name: anchor, rules: [['maxSpawnCount', [1]]], def: ['tmx', mapName] }] }; download(name, JSON.stringify(d, null, 2)); setStatus(`已导出 ${name}。请把它和地图 JSON 放在同一微型地牢目录。`); }
  // ===== Transparent render export (dungeon) =====
  function drawDungeonRenderExportOverlay(z) {
    const r = state.renderExportRect; if (!r) return;
    const tw = state.map.tilewidth * z, th = state.map.tileheight * z;
    window.StarboundRenderExport?.drawSelection(ctx, r, tw, th, 0, 0, `导出区域 ${r.w}×${r.h} 格`);
  }
  function startDungeonRenderExport() {
    if (state.wireMode) exitWireMode();
    if (state.painting) finishCanvasStroke();
    state.renderExportMode = true; state.renderExportStart = null; state.renderExportRect = null; state.tileMarquee = null; state.objectMarquee = null; state.shiftPreview = null;
    document.body.classList.add('render-export-mode'); render();
    setStatus('导出渲染图：在画布上拖框选择要导出的矩形范围（只渲染当前可见地图图层；透明底；Esc 取消）。');
  }
  function cancelDungeonRenderExportSelection(silent = false) {
    state.renderExportMode = false; state.renderExportStart = null; state.renderExportRect = null;
    document.body.classList.remove('render-export-mode'); render();
    if (!silent) setStatus('已取消导出渲染图。');
  }
  async function renderDungeonExportCanvas(rect, scale, options = {}) {
    const mult = Math.max(1, Number(scale) || 1), tileW = state.map.tilewidth, tileH = state.map.tileheight;
    const w = Math.round(rect.w * tileW * mult), h = Math.round(rect.h * tileH * mult), err = window.StarboundRenderExport?.validateSize(w, h); if (err) throw new Error(err);
    const out = document.createElement('canvas'); out.width = w; out.height = h;
    const ec = out.getContext('2d'); if (!ec) throw new Error('浏览器无法创建导出画布'); ec.imageSmoothingEnabled = false; ec.clearRect(0, 0, w, h);
    const oldCtx = ctx, oldExporting = state.renderExporting; ctx = ec; state.renderExporting = true;
    try {
      ec.save(); ec.translate(-rect.x0 * tileW * mult, -rect.y0 * tileH * mult);
      // Reuse the exact game-order renderer. state.renderExporting disables editor-only active-layer
      // dimming and drawMapContentInGameOrder already skips hidden layers. No dark backdrop is painted.
      drawMapContentInGameOrder(mult, { x0: rect.x0, y0: rect.y0, x1: rect.x1 + 1, y1: rect.y1 + 1 });
      ec.restore();
    } finally { ctx = oldCtx; state.renderExporting = oldExporting; }
    if (options.lights) {
      const z = mult, tilePx = tileW * z, tilePy = tileH * z, all = collectDungeonLights(z);
      const lights = all.map((l) => ({ ...l, x: l.x - rect.x0 * tilePx, y: l.y - rect.y0 * tilePy }));
      window.StarboundLightPreview?.applyToCanvas(out, { lights, tileW: tilePx, tileH: tilePy, time: options.lightTime === 'day' ? 'day' : 'night', yAxisUp: true });
    }
    return out;
  }
  function dungeonRenderExportBaseName() { return cleanName(els.mapName.value, 'dungeon').replace(/\.json$/i, '') || 'dungeon'; }
  function openDungeonRenderExportDialog(rect) {
    window.StarboundRenderExport.openDialog({
      title: '导出地牢渲染图', intro: '透明底 RGBA PNG：按当前可见地图图层重新渲染所选区域（隐藏层不导出，图层透明度保留；不应用编辑时的非活动层变暗）。网格、坐标、选框和接线叠层不会写入图片；可勾选“叠加光源效果”把夜间/白天灯光合成到有画面的像素上，透明区域保持透明。',
      supportsLights: true, defaultLights: false, defaultLightTime: state.lightPreviewTime === 'day' ? 'day' : 'night',
      tileW: state.map.tilewidth, tileH: state.map.tileheight, rect, defaultScale: 2, scales: [1, 2, 4],
      render: (scale, size, options) => renderDungeonExportCanvas(rect, scale, options),
      fileName: (scale, canvas, options) => `${dungeonRenderExportBaseName()}-render-${canvas.width}x${canvas.height}@${scale}x${options?.lights ? '-lit' : ''}.png`,
      onExported: (info) => { cancelDungeonRenderExportSelection(true); setStatus(`已导出地牢渲染图 ${info.name}（${info.width}×${info.height} px，透明底 PNG，${(info.bytes / 1024).toFixed(1)} KB）。`); },
      onCancel: () => cancelDungeonRenderExportSelection(true),
      onReselect: () => startDungeonRenderExport()
    });
  }
  let pendingGuidedExport = null;
  function collectDungeonGuide() {
    const markers = { solid: 0, airConstraint: 0, surface: 0, air: 0, connector: 0, playerStart: 0, liquidConstraint: 0, area: 0 };
    const exportTilesets = new Set();
    let blockCells = 0, objectCount = 0, modBrushCount = 0;
    const addMarkerProps = (p) => {
      if (p.worldGenMustContainSolid !== undefined) markers.solid++;
      if (p.worldGenMustContainAir !== undefined) markers.airConstraint++;
      if (p.surface !== undefined) markers.surface++;
      if (p.clear === 'true') markers.air++;
      if (p.connector) markers.connector++;
      if (p.playerstart !== undefined) markers.playerStart++;
      if (p.worldGenMustContainLiquid !== undefined) markers.liquidConstraint++;
      if (p.dungeonid !== undefined) markers.area++;
    };
    for (const layer of state.map.layers) {
      if (layer.type === 'tilelayer' && Array.isArray(layer.data)) {
        for (const raw of layer.data) {
          if (!raw) continue;
          const found = findEntry(raw); if (!found?.entry) continue;
          const p = found.entry.properties || {};
          if (p.invalid === 'true') continue;
          addMarkerProps(p);
          if (!isMarkerEntry(found.ts, found.entry)) blockCells++;
          const canonical = previewEntryCanonicalGid(found.entry);
          const exp = canonical ? findEntry(canonical) : found;
          if (exp?.ts) exportTilesets.add(exp.ts);
        }
      } else if (layer.type === 'objectgroup' && Array.isArray(layer.objects)) {
        for (const o of layer.objects) {
          if (o.gid) {
            const found = findEntry(o.gid);
            const isMarker = !!found?.entry && isMarkerEntry(found.ts, found.entry);
            if (found?.ts) exportTilesets.add(found.ts);
            if (isMarker) addMarkerProps(found.entry.properties || {}); else objectCount++;
          } else if (layer.name === 'mods') modBrushCount++;
        }
      }
    }
    const issues = [];
    const blocker = (title, text) => issues.push({ level: 'blocker', title, text });
    const warn = (title, text) => issues.push({ level: 'warn', title, text });
    const tip = (title, text) => issues.push({ level: 'tip', title, text });
    if (Number(state.map.tilewidth) !== 8 || Number(state.map.tileheight) !== 8) blocker('地图 Tile 尺寸不是 8×8', `OpenStarbound 的 TMX 地牢要求地图 Tile 宽高都是 8×8，当前是 ${state.map.tilewidth}×${state.map.tileheight}。请把左侧地图设置的 Tile 宽/高改回 8，再点“应用尺寸”。`);
    if (!blockCells && !objectCount) blocker('地图是空的', '地图里没有任何可导出的方块或对象。请至少画一些方块（back / front）或放置对象。');
    if (els.embedTilesets?.checked) blocker('“将 Tileset 嵌入地图 JSON”不适合游戏导出', 'OpenStarbound 的 TMX 解析器只接受外部 Tileset，遇到嵌入 Tileset 会报 “Tiled map has embedded tileset …” 并加载失败。请取消勾选左侧“将 Tileset 嵌入地图 JSON”，再重新导出。');
    const synthetic = [...exportTilesets].filter((t) => t.modGenerated);
    if (synthetic.length) blocker('Mod 分类里有临时 Tileset，游戏加载不了', `有 ${synthetic.length} 个 Mod 分类使用的 Tileset 只是编辑器临时调色板（mod://materials 或 mod://objects），游戏里并不存在。请给 Mod 补一个真实的 Tileset JSON（放在 Mod 的 tilesets/custom/ 下，带 tilewidth、tilecount、tileproperties，例如 BlackHoleTest 已有 tilesets/custom/bh_piezoadamas_material.json），再重新点“检测 Mod”。`);
    const nonGame = [...exportTilesets].filter((t) => !t.modGenerated && !t.modTileset && !/\/tilesets\/packed\//i.test(normalizePath(t.path || t.source || '')));
    if (nonGame.length) blocker('使用了游戏资产里没有的 Tileset', `这些 Tileset 的来源不是游戏内建 /tilesets/packed/，也不是本次通过“检测 Mod”加载的真实 Mod Tileset：${nonGame.map((t) => t.name || t.path).join('、')}。请确认对应 tileset JSON 已安装到 Mod 的 tilesets/ 目录，或改用原版材质。`);
    if (!markers.solid || !markers.airConstraint) {
      const missing = [];
      if (!markers.solid) missing.push('World Gen Must Contain Solid');
      if (!markers.airConstraint) missing.push('World Gen Must Contain Air Background');
      warn('缺少 World Gen 放置条件（可选）', `未找到：${missing.join('、')}。\n它们不是硬性要求：没有它们地图仍能加载，/placedungeon 也能强制放置；只有想让 part 自然生成时按地形筛选/锚定位置，才添加这些约束。没有约束时，群系自然生成可能放不下这份地牢。\n补法：切到右侧“标记”调色板，在需要落地的地方放 World Gen Must Contain Solid，在需要背景为空的地方放 World Gen Must Contain Air Background；常见做法是两种都放。`);
    }
    if (!markers.surface) warn('没有 Surface 地表标记', '没找到 Surface 地表标记。想让地牢的接触面贴合星球地表时，在接触位置放 Surface；只是悬空展示可以忽略。');
    if (!markers.air) warn('没有 Air 清除标记', '没找到 Air 清除标记。Air 会清掉不需要的原版石块或背景；没有它，地牢内部和边缘的空隙可能保留原地形，造成堵死或看起来缺块。');
    if (!markers.connector && !markers.playerStart) warn('没有 Player Start 或连接口（可选）', '没找到 Player Start，也没有连接口标记。两者都不是普通地牢必须项：Player Start 只是可选覆盖玩家出生/复活点（常放任务地牢）；连接口只在多 part 拼接时用来按同色/方向匹配挂接。单 part 或 /placedungeon 强制放置可以两者都没有。');
    if (!objectCount) tip('没有放置对象', '地图里没有箱子、灯、装饰、NPC 等对象；可以导出，但进入后可能只有空结构。可以放一些灯或箱子让地牢有内容和可见度。');
    const order = { blocker: 0, warn: 1, tip: 2 };
    issues.sort((a, b) => order[a.level] - order[b.level]);
    return { issues, markers, blockCells, objectCount, modBrushCount, exportTilesets };
  }
  function renderExportGuide(check) {
    const blockers = check.issues.filter((i) => i.level === 'blocker');
    const warns = check.issues.filter((i) => i.level === 'warn');
    $('exportGuideTitle').textContent = blockers.length ? `导出前检查：有 ${blockers.length} 个问题可能让游戏加载失败` : warns.length ? '导出前检查：地牢还缺少这些标记' : check.issues.length ? '导出前检查：还有这些建议' : '导出前检查通过';
    $('exportGuideIntro').textContent = blockers.length ? '下面标红的项目会让这份地图无法在游戏里加载，建议先修好。标黄的项目不影响 /placedungeon 强制放置，但群系自然生成或进入后的地牢体验可能缺少关键内容。仍要导出可以点右下角按钮。' : '下面标黄的是常见地牢标记提醒。只做展示或 /placedungeon 强制放置可以忽略；要做自然生成、可进入的完整地牢，建议按提示补上。仍要导出可以点右下角按钮。';
    const summary = $('exportGuideSummary'); summary.replaceChildren();
    const addStat = (label, value) => { const item = document.createElement('span'); item.className = 'guide-stat'; const b = document.createElement('b'); b.textContent = String(value); item.append(b, document.createTextNode(label)); summary.appendChild(item); };
    addStat(' 格结构方块', check.blockCells); addStat(' 个对象', check.objectCount); addStat(' 个染色 / mods 笔刷', check.modBrushCount); addStat(' 个将导出的 Tileset', check.exportTilesets.size);
    const list = $('exportGuideIssues'); list.replaceChildren();
    const levelNames = { blocker: '会导致加载失败', warn: '建议补上', tip: '提示' };
    for (const issue of check.issues) {
      const card = document.createElement('article'); card.className = `guide-issue ${issue.level}`;
      const label = document.createElement('div'); label.className = 'guide-level'; label.textContent = levelNames[issue.level] || issue.level;
      const title = document.createElement('h3'); title.textContent = issue.title;
      const text = document.createElement('p'); text.textContent = issue.text;
      card.append(label, title, text); list.appendChild(card);
    }
    const markerList = $('exportGuideMarkers'); markerList.replaceChildren();
    const rows = [['World Gen 实体条件', check.markers.solid], ['World Gen 空气条件', check.markers.airConstraint], ['Surface 地表', check.markers.surface], ['Air 清除', check.markers.air], ['连接口', check.markers.connector], ['Player Start', check.markers.playerStart]];
    for (const [label, count] of rows) { const chip = document.createElement('span'); chip.className = `guide-marker-chip${count ? ' present' : ''}`; const b = document.createElement('b'); b.textContent = String(count); chip.append(`${label} `, b); markerList.appendChild(chip); }
    $('exportGuideConfirm').textContent = blockers.length ? '仍然导出（不推荐）' : '仍然导出';
  }
  function closeExportGuide() { $('exportGuideBackdrop').hidden = true; }
  function cancelGuidedExport() { pendingGuidedExport = null; closeExportGuide(); setStatus('已取消导出。请按检查窗口的提示补标记，或再次点击导出后选择“仍然导出”。'); }
  function confirmGuidedExport() { const kind = pendingGuidedExport; pendingGuidedExport = null; closeExportGuide(); if (kind === 'map') doExportMap(); else if (kind === 'dungeon') doExportDungeon(); }
  function requestGuidedExport(kind) {
    const check = collectDungeonGuide();
    if (!check.issues.length) { if (kind === 'map') doExportMap(); else doExportDungeon(); return; }
    pendingGuidedExport = kind; renderExportGuide(check);
    $('exportGuideBackdrop').hidden = false; $('exportGuideDialog').scrollTop = 0;
    $('exportGuideCancel').focus();
  }
  function exportMap() { requestGuidedExport('map'); }
  function exportDungeon() { requestGuidedExport('dungeon'); }
  function mapHasMarkerEntries() { const gids = new Set(); for (const ts of state.tilesets) for (const e of ts.entries) if (e.gid != null && isMarkerEntry(ts, e)) gids.add(normalizeGid(e.gid)); if (!gids.size) return false; for (const layer of state.map?.layers || []) { if (layer.type === 'tilelayer') { for (const raw of layer.data || []) if (raw && gids.has(normalizeGid(raw))) return true; } else if (layer.type === 'objectgroup') { for (const o of layer.objects || []) if (o.gid && gids.has(normalizeGid(o.gid))) return true; } } return false; }  function projectObject() { return { format: 'starbound-dungeon-sketcher', version: 1, map: state.map, tilesets: state.tilesets.map((t) => ({ path: t.path, name: t.name, kind: t.kind, firstgid: t.firstgid, json: t.json })), settings: { mapName: els.mapName.value, dungeonName: els.dungeonName.value, anchor: els.anchorName.value, gravity: els.dungeonGravity?.value, maxRadius: els.dungeonMaxRadius?.value, protected: els.protectedMap.checked, embedTilesets: els.embedTilesets.checked, showMarkers: state.showMarkers, showGrid: els.showGrid.checked, showCoords: els.showCoords.checked, showObjectBounds: !!els.showObjectBounds?.checked, showSymmetryAxes: state.showSymmetryAxes, showLightPreview: state.showLightPreview, lightPreviewTime: state.lightPreviewTime, forceFullRender: state.forceFullRender } }; }
  function saveProject() { download('dungeon-sketcher-project.json', JSON.stringify(projectObject(), null, 2)); markDungeonClean(); setStatus('工程已保存。资源图片仍按原始相对路径读取。'); }
  async function loadProject(file, options = {}) {
    if (!file) return false;
    if (!options.force && !confirmDungeonReplace(`打开工程“${file.name}”`)) { setStatus('已取消打开工程；当前未保存的编辑仍然保留。'); return false; }
    return loadProjectUnchecked(file);
  }
  async function loadProjectUnchecked(file) { lastImportedMapFile = null; try { const p = await readFile(file); state.map = p.map; state.mapGidRanges = []; entryLookupCache.clear(); normalizeAirLayer(state.map); state.activeLayer = state.map.layers.find((l) => l.type === 'tilelayer')?.name || state.map.layers[0]?.name || ''; state.layerSelection = [state.activeLayer]; state.inspectedTile = null; state.tileSelection = null; state.selectionMove = null; state.shiftLine = null; state.lastBrushCell = null; syncNextObjectId(); state.viewPan = { x: 0, y: 0 }; state.tilesets = (p.tilesets || []).map((t) => { const ts = parseTileset(t.json, t.path); ts.firstgid = Number(t.firstgid) || 0; return ts; }); if (p.settings) { els.mapName.value = p.settings.mapName || els.mapName.value; els.dungeonName.value = p.settings.dungeonName || els.dungeonName.value; els.anchorName.value = p.settings.anchor || els.anchorName.value; if (els.dungeonGravity && p.settings.gravity != null) els.dungeonGravity.value = p.settings.gravity; if (els.dungeonMaxRadius && p.settings.maxRadius != null) els.dungeonMaxRadius.value = p.settings.maxRadius; els.protectedMap.checked = !!p.settings.protected; els.embedTilesets.checked = !!p.settings.embedTilesets; if (p.settings.showGrid != null) els.showGrid.checked = !!p.settings.showGrid; if (p.settings.showCoords != null) els.showCoords.checked = !!p.settings.showCoords; if (p.settings.showObjectBounds != null) { state.showObjectBounds = !!p.settings.showObjectBounds; if (els.showObjectBounds) els.showObjectBounds.checked = state.showObjectBounds; } if (p.settings.showSymmetryAxes != null) { state.showSymmetryAxes = !!p.settings.showSymmetryAxes; if (els.showSymmetryAxes) els.showSymmetryAxes.checked = state.showSymmetryAxes; } } if (p.settings && typeof p.settings.showLightPreview === 'boolean') state.showLightPreview = p.settings.showLightPreview; if (p.settings && (p.settings.lightPreviewTime === 'day' || p.settings.lightPreviewTime === 'night')) state.lightPreviewTime = p.settings.lightPreviewTime; if (p.settings && typeof p.settings.forceFullRender === 'boolean') state.forceFullRender = p.settings.forceFullRender; syncLightPreviewControls(); syncInputs(); assignFirstGids(true); rebuildMapGidRangesFromMap(); if (p.settings && p.settings.showMarkers != null) { state.showMarkers = !!p.settings.showMarkers; if (els.showMarkers) els.showMarkers.checked = state.showMarkers; } else { state.showMarkers = mapHasMarkerEntries(); if (els.showMarkers) els.showMarkers.checked = state.showMarkers; } resetHistory(); renderAll(); fitCanvas(); setStatus('工程已打开。若要显示原始图片，请再次导入对应资源目录。'); } catch (e) { setStatus(`工程读取失败：${e.message}`); } }

  async function loadOfficialMarkerExample(key) {
    const example = window.OFFICIAL_MARKER_EXAMPLES?.[key];
    if (!example?.map) { setStatus('没有找到官方示例数据，请刷新页面重试。'); return; }
    if (!window.confirm(`将载入 ${example.fileName} 官方示例。当前画布会被替换，未保存的更改会丢失；要检查当前地图请先保存工程。\n\n继续吗？`)) return;
    $('markerGuideBackdrop').hidden = true;
    try {
      await importMap(new File([JSON.stringify(example.map)], example.fileName, { type: 'application/json' }), { force: true });
      state.paletteMode = 'markers';
      document.querySelectorAll('.palette-tab').forEach((b) => b.classList.toggle('active', b.dataset.palette === 'markers'));
      state.showMarkers = true; if (els.showMarkers) els.showMarkers.checked = true;
      const objectLayer = state.map.layers.find((l) => l.type === 'objectgroup' && /anchors/i.test(l.name)) || state.map.layers.find((l) => l.type === 'objectgroup');
      if (objectLayer) { state.activeLayer = objectLayer.name; state.layerSelection = [objectLayer.name]; }
      renderAll(); fitCanvas();
      setStatus(`已载入官方示例 ${example.fileName}。已打开标记显示；右侧图层选在 ${state.activeLayer}，可从“标记”调色板点具体标记。`);
    } catch (err) { setStatus(`载入官方示例失败：${err.message || err}`); }
  }
  $('wireModeBtn').onclick = () => state.wireMode ? exitWireMode() : enterWireMode(); $('newMapBtn').onclick = () => resetMap(); $('undoBtn').onclick = undo; $('redoBtn').onclick = redo; $('applyMapBtn').onclick = applyMapSize; $('importDirBtn').onclick = chooseResourceDirectory; $('importModBtn').onclick = () => $('modInput').click(); $('importTilesetsBtn').onclick = () => $('tilesetInput').click(); $('importMapBtn').onclick = () => $('mapInput').click(); $('saveProjectBtn').onclick = saveProject; $('loadProjectBtn').onclick = () => $('projectInput').click(); $('exportMapBtn').onclick = exportMap; $('exportDungeonBtn').onclick = exportDungeon; $('exportRenderBtn').onclick = startDungeonRenderExport;
  const dungeonPanelToggleBtn = $('dungeonPanelToggleBtn');
  const dungeonRightSidebar = $('dungeonRightSidebar');
  const syncDungeonPanelInert = (open) => {
    if (!dungeonRightSidebar) return;
    if (window.matchMedia('(max-width: 800px)').matches && !open) dungeonRightSidebar.setAttribute('inert', '');
    else dungeonRightSidebar.removeAttribute('inert');
  };
  const setDungeonPanelOpen = (open) => {
    const next = !!open;
    document.body.classList.toggle('right-panel-open', next);
    syncDungeonPanelInert(next);
    if (dungeonPanelToggleBtn) {
      dungeonPanelToggleBtn.setAttribute('aria-expanded', String(next));
      dungeonPanelToggleBtn.textContent = next ? '隐藏面板' : '显示面板';
    }
  };
  if (dungeonPanelToggleBtn) dungeonPanelToggleBtn.onclick = () => setDungeonPanelOpen(!document.body.classList.contains('right-panel-open'));
  window.DungeonUI = { setRightPanelOpen: setDungeonPanelOpen };
  setDungeonPanelOpen(false);
  window.addEventListener('resize', () => syncDungeonPanelInert(document.body.classList.contains('right-panel-open')));
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !document.body.classList.contains('right-panel-open')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    setDungeonPanelOpen(false); dungeonPanelToggleBtn?.focus();
  });
  $('exportGuideCancel').onclick = cancelGuidedExport; $('exportGuideConfirm').onclick = confirmGuidedExport; $('exportGuideClose').onclick = cancelGuidedExport;
  $('exportGuideBackdrop').addEventListener('click', (event) => { if (event.target === $('exportGuideBackdrop')) cancelGuidedExport(); });
  $('markerGuideBtn').onclick = () => { $('markerGuideBackdrop').hidden = false; $('markerGuideDialog').scrollTop = 0; $('markerGuideClose').focus(); };
  const closeMarkerGuide = () => { $('markerGuideBackdrop').hidden = true; };
  $('markerGuideClose').onclick = closeMarkerGuide; $('markerGuideCloseBottom').onclick = closeMarkerGuide;
  $('markerGuideBackdrop').addEventListener('click', (event) => { if (event.target === $('markerGuideBackdrop')) closeMarkerGuide(); });
  $('logMenuBtn').onclick = () => { $('logBackdrop').hidden = false; $('logDialog').scrollTop = 0; $('logClose').focus(); };
  const closeLogDialog = () => { $('logBackdrop').hidden = true; };
  $('logClose').onclick = closeLogDialog; $('logCloseBottom').onclick = closeLogDialog;
  $('logBackdrop').addEventListener('click', (event) => { if (event.target === $('logBackdrop')) closeLogDialog(); });
  document.querySelectorAll('[data-load-official]').forEach((button) => { button.onclick = () => loadOfficialMarkerExample(button.dataset.loadOfficial); });
  $('directoryInput').onchange = (e) => { const files = [...(e.target.files || [])]; if (files.length) { const root = fileRelativePath(files[0]).split('/')[0] || files[0].name; state.resourceDirectoryName = root; saveResourceDirectoryLabel(root); setRestoreDirectoryButton(root, true); } importDirectory(files); };
  $('modInput').onchange = async (e) => { const files = [...(e.target.files || [])]; e.target.value = ''; if (files.length) await importModDirectory(files, { save: false }); };
$('importModPakBtn').onclick = () => $('modPakInput').click();
$('modPakInput').onchange = async (e) => { const files = [...(e.target.files || [])]; e.target.value = ''; if (files.length) await importModPakFiles(files); };
  $('tilesetInput').onchange = (e) => importTilesets(e.target.files); $('mapInput').onchange = (e) => { const f = e.target.files?.[0]; e.target.value = ''; importMap(f); }; $('projectInput').onchange = (e) => { const f = e.target.files?.[0]; e.target.value = ''; loadProject(f); };
  const addObjectLayer = () => { setStatus('新地图默认带 back / front / objects / anchors etc / air 五层；Air 只能画在 air 层。旧地图加载时会自动把 Air 迁到 air 层。'); };
  $('addLayerBtn').onclick = addObjectLayer; $('addLayerBtnRight').onclick = addObjectLayer;
  $('fitCanvasBtn').onclick = fitCanvas;
  $('toggleGridBtn').onclick = () => { els.showGrid.checked = !els.showGrid.checked; render(); };
  document.querySelectorAll('.canvas-action').forEach((button) => { button.onclick = () => { if (button.dataset.action === 'fit') fitCanvas(); if (button.dataset.action === 'grid') { els.showGrid.checked = !els.showGrid.checked; render(); } }; });
  document.querySelectorAll('.tool').forEach((b) => b.onclick = () => { if (state.shiftLine?.awaitingSecond) { state.shiftLine = null; state.strokeStart = null; state.strokeEnd = null; } state.activeTool = b.dataset.tool; document.querySelectorAll('.tool').forEach((x) => x.classList.toggle('active', x === b)); syncToolOptionsVisibility(); });
  document.querySelectorAll('.palette-tab').forEach((b) => b.onclick = () => { state.paletteMode = b.dataset.palette; document.querySelectorAll('.palette-tab').forEach((x) => x.classList.toggle('active', x === b)); if (state.paletteMode === 'markers') { ensureMarkerVisibility(); setStatus('已显示标记。先在标记调色板点一个具体标记，再在画布点击；选已有对象层（如 anchors etc）可作为对象放置，不覆盖方块。'); render(); } renderPalette(); });
  const clearRecentBtn = $('clearRecentBlocks'); if (clearRecentBtn) clearRecentBtn.onclick = () => { recentBlockKeys = []; try { localStorage.removeItem(RECENT_BLOCKS_STORAGE_KEY); } catch (_) {} renderRecentBlocks(); };
  const paletteShowMoreBtn = $('paletteShowMore'); if (paletteShowMoreBtn) paletteShowMoreBtn.onclick = () => { paletteRenderLimit = Math.min(Number.MAX_SAFE_INTEGER, paletteRenderLimit + 2500); renderPalette(); };
  const paletteShowAllBtn = $('paletteShowAll'); if (paletteShowAllBtn) paletteShowAllBtn.onclick = () => { paletteRenderLimit = Number.MAX_SAFE_INTEGER; renderPalette(); setStatus(`已显示全部 ${els.palette.children.length} 项`); };
  let paletteSearchTimer = 0; els.paletteSearch.oninput = () => { clearTimeout(paletteSearchTimer); paletteSearchTimer = setTimeout(() => { paletteSearchTimer = 0; renderPalette(); }, 110); }; els.colorGroup.onclick = (event) => { const chip = event.target.closest('[data-color-group]'); if (!chip) return; const key = state.paletteMode === 'materials' ? 'colorGroup' : state.paletteMode === 'objects' ? 'objectGroup' : state.paletteMode === 'markers' ? 'markerGroup' : null; if (!key) return; state[key] = chip.dataset.colorGroup; renderPalette(); }; els.zoom.oninput = scheduleZoomRender; els.brushSize.oninput = () => { els.brushSizeValue.textContent = els.brushSize.value; }; if (els.fillMode) els.fillMode.onclick = (event) => { const button = event.target.closest('[data-fill-mode]'); if (!button) return; state.fillMode = button.dataset.fillMode; els.fillMode.querySelectorAll('.fill-mode-btn').forEach((item) => item.classList.toggle('active', item === button)); setStatus(`填充模式：${button.title}`); }; if (els.fillErase) els.fillErase.onchange = () => { state.fillErase = els.fillErase.checked; setStatus(state.fillErase ? '油漆桶擦除：已勾选（左键按当前模式填成空气）' : '油漆桶擦除：已关闭'); }; if (els.symmetryX) els.symmetryX.onchange = () => { state.symmetryX = els.symmetryX.checked; render(); }; if (els.symmetryY) els.symmetryY.onchange = () => { state.symmetryY = els.symmetryY.checked; render(); }; if (els.showSymmetryAxes) els.showSymmetryAxes.onchange = () => { state.showSymmetryAxes = els.showSymmetryAxes.checked; render(); }; if (els.objectFlipH) els.objectFlipH.onchange = () => { state.objectFlipH = els.objectFlipH.checked; render(); }; if (els.paintColorName) els.paintColorName.textContent = '默认颜色';
  const paintColorNames = ['默认颜色', '红', '蓝', '绿', '黄', '橙', '粉', '黑', '白'];
  document.querySelectorAll('.paint-color-btn').forEach((button) => {
    button.onclick = () => {
      state.paintColorVariant = Number(button.dataset.variant) || 0;
      document.querySelectorAll('.paint-color-btn').forEach((b) => b.classList.toggle('active', b === button));
      if (els.paintColorName) els.paintColorName.textContent = paintColorNames[state.paintColorVariant] || '默认颜色';
      setStatus(`原版染色：${paintColorNames[state.paintColorVariant] || '默认颜色'}（colorVariant ${state.paintColorVariant}）`);
      state.tilesets.forEach((ts) => ts.entries.forEach((e) => { delete e.previewDataUrl; }));
      renderPalette(); updateSelectedPreview();
    };
  });
  els.showGrid.onchange = render; els.showCoords.onchange = render; if (els.showMarkers) els.showMarkers.onchange = () => { state.showMarkers = els.showMarkers.checked; render(); }; if (els.showObjectBounds) els.showObjectBounds.onchange = () => { state.showObjectBounds = els.showObjectBounds.checked; render(); };
  if (els.showLightPreview) els.showLightPreview.onchange = () => { state.showLightPreview = els.showLightPreview.checked; syncLightPreviewControls(); render(); setStatus(state.showLightPreview ? `光源预览已开启：${state.lightPreviewTime === 'day' ? '白天' : '夜晚'}（按原版 lightColor 近似，仅预览、不导出）` : '光源预览已关闭。'); };
  if (els.lightPreviewTime) els.lightPreviewTime.onchange = () => { state.lightPreviewTime = els.lightPreviewTime.value === 'day' ? 'day' : 'night'; if (state.showLightPreview) { render(); setStatus(`光源预览：${state.lightPreviewTime === 'day' ? '白天' : '夜晚'}（按原版 lightColor 近似，仅预览、不导出）`); } };
  if (els.forceFullRender) els.forceFullRender.onchange = () => { state.forceFullRender = els.forceFullRender.checked; invalidateBaseCache(); render(); if (state.forceFullRender) { const c = els.canvas, approxMb = Math.round(c.width * c.height * 4 / 1048576); setStatus(`已开启强制整图渲染：${c.width}×${c.height}px，主画布约 ${approxMb} MB（不含底图缓存）；大地图/高缩放会更慢、更耗内存。`); } else setStatus('已关闭强制整图渲染，恢复大图视口裁剪。'); };
  syncLightPreviewControls();
  els.canvas.onmousedown = (e) => { e.preventDefault(); clearTimeout(viewportSettleTimer); viewportSettleTimer = 0; if (e.button === 1 || (e.button === 0 && state.spaceDown)) { state.panning = true; state.panStart = { x: e.clientX, y: e.clientY, left: state.viewPan.x, top: state.viewPan.y }; document.body.classList.add('is-panning'); return; } if (state.renderExportMode) { if (e.button !== 0) return; const c = clampMapCell(cellAt(e)); state.renderExportStart = c; state.renderExportRect = window.StarboundRenderExport.cellRect(c, c, { w: state.map.width, h: state.map.height }); scheduleHoverRender(); return; } if (state.wireMode) { handleWireModeCanvasMouseDown(e); return; } if (e.button !== 0) return; state.painting = true; state.lastBrushCell = null; state.strokeEditedCells = new Set(); const downCell = cellAt(e); if (state.shiftLine?.awaitingSecond) state.strokeEnd = downCell; else { state.strokeStart = downCell; state.strokeEnd = downCell; } state.strokeErase = state.shiftLine ? !!state.shiftLine.erase : (state.activeTool === 'erase'); state.filledThisStroke = false; beginHistoryStroke(); paintAt(e); };
  els.canvas.onpointerdown = (e) => {
    const panGesture = e.button === 1 || (e.button === 0 && state.spaceDown);
    if (!panGesture) { if (e.button === 2) { e.preventDefault(); return; } if (e.button === 0) { try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch (_) {} } return; }
    e.preventDefault(); state.panning = true; state.panStart = { x: e.clientX, y: e.clientY, left: state.viewPan.x, top: state.viewPan.y }; e.currentTarget.setPointerCapture?.(e.pointerId); document.body.classList.add('is-panning');
  };
  els.canvas.onpointermove = (e) => { if (!state.panning || !state.panStart) return; state.viewPan.x = state.panStart.left + (e.clientX - state.panStart.x); state.viewPan.y = state.panStart.top + (e.clientY - state.panStart.y); clampViewPan(); applyViewPan(); if (viewportCanvas.classList.contains('active')) viewportCanvas.style.transform = `translate(${state.viewPan.x - state.panStart.left}px, ${state.viewPan.y - state.panStart.top}px)`; };
  els.canvas.onpointerup = (e) => { if (state.panning) { state.panning = false; state.panReleased = true; state.panStart = null; e.currentTarget.releasePointerCapture?.(e.pointerId); document.body.classList.remove('is-panning'); scheduleHoverRender(); } };
  els.canvas.onmousemove = (e) => { if (state.panning) return; const c = cellAt(e); state.hoverCell = c; els.cursorInfo.textContent = `x ${c.x}, y ${c.y}`; if (state.renderExportMode) { if (state.renderExportStart) { state.renderExportRect = window.StarboundRenderExport.cellRect(state.renderExportStart, clampMapCell(c), { w: state.map.width, h: state.map.height }); } scheduleHoverRender(); return; } if (state.wireMode) { state.wireHover = inMapCell(c) ? c : null; scheduleHoverRender(); return; } state.shiftPreview = null; if (state.painting) paintAt(e); else if (state.shiftLine) { if (inMapCell(c)) { state.strokeEnd = c; scheduleHoverRender(); } } else if (e.shiftKey && state.lastPaintPoint && inMapCell(c) && (state.activeTool === 'paint' || state.activeTool === 'erase')) { const target = (e.ctrlKey || e.metaKey) ? snapDungeonLineTarget(state.lastPaintPoint, c) : c; state.shiftPreview = { from: state.lastPaintPoint, to: target }; scheduleHoverRender(); } else if (hoverNeedsRender()) scheduleHoverRender(); };
  window.addEventListener('mousemove', (e) => {
    if (state.panning || !state.painting || !state.selecting || state.activeTool !== 'select' || els.canvas.contains(e.target)) return;
    paintAt(e);
  }, true);
  els.canvas.onmouseleave = () => { state.hoverCell = null; if (state.wireMode) state.wireHover = null; scheduleHoverRender(); };
  els.wrap.addEventListener('scroll', () => scheduleHoverRender(), { passive: true });
  window.addEventListener('resize', () => { clampViewPan(); applyViewPan(); scheduleHoverRender(); });
  els.canvas.onwheel = null;
  window.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    if (els.wrap.contains(e.target)) { e.preventDefault(); e.stopPropagation(); zoomAtPoint(e, e.deltaY < 0 ? 1 : -1); return; }
    if (document.body.contains(e.target)) e.preventDefault();
  }, { passive: false });
  function armViewportSettleRefresh() {
    if (!largeViewportTransform) return;
    clearTimeout(viewportSettleTimer);
    viewportSettleTimer = setTimeout(() => {
      viewportSettleTimer = 0;
      if (!largeViewportTransform) return;
      viewportSettling = true;
      try { invalidateBaseCache(); render(); } finally { viewportSettling = false; }
    }, 120);
  }
  function finishCanvasStroke() {
    if (!state.painting) return;
    let editedCount = state.painting ? (state.strokeEditedCells?.size || 0) : 0; 
    if (state.painting && state.activeTool === 'select') {
      state.selecting = false;
      if (state.selectionMove) commitSelectionMove();
      else {
        const hadTileMarquee = !!state.tileMarquee, hadObjectMarquee = !!state.objectMarquee;
        if (hadTileMarquee) commitTileMarquee();
        if (hadObjectMarquee) commitObjectMarquee();
        if (!hadTileMarquee && !hadObjectMarquee) { const b = selectionBounds(); if (b) setStatus(`已选择 ${b.layers.length > 1 ? b.layers.map((l) => l.name).join('、') : b.layer.name} 图层 ${b.w}×${b.h} 格；拖动选区可移动，Delete 清除，Ctrl+C 复制，Ctrl+V 粘贴`); }
      }
    }
    if (state.painting && state.shiftLine) { applyShape('line'); state.shiftLine = null; }
    if (state.painting && (state.activeTool === 'line' || state.activeTool === 'rect')) applyShape(); editedCount = state.strokeEditedCells?.size || editedCount;
    state.selecting = false; state.shiftLine = null; state.lastBrushCell = null; state.painting = false; state.strokeStart = null; state.strokeEnd = null; state.filledThisStroke = false; endHistoryStroke(!!(state.strokeEditedCells?.size)); if (!(state.strokeEditedCells?.size)) invalidateBaseCache(); render();
    if (editedCount) setStatus(`本次笔画写入 ${editedCount} 格`);
    state.strokeEditedCells = new Set();
    if (largeViewportTransform) armViewportSettleRefresh();
  }
  window.onmouseup = () => {
    if (state.renderExportMode && state.renderExportStart) { const rect = state.renderExportRect || window.StarboundRenderExport.cellRect(state.renderExportStart, state.renderExportStart, { w: state.map.width, h: state.map.height }); state.renderExportStart = null; state.renderExportRect = rect; render(); openDungeonRenderExportDialog(rect); return; }
    if (state.panning || state.panReleased) { state.panning = false; state.panReleased = false; state.panStart = null; document.body.classList.remove('is-panning'); return; }
    finishCanvasStroke();
  };
  window.addEventListener('pointerup', () => { if (state.painting) finishCanvasStroke(); }, true);
  window.addEventListener('pointercancel', () => { if (state.painting) finishCanvasStroke(); }, true);
  window.addEventListener('blur', () => { if (state.painting) finishCanvasStroke(); });
  els.canvas.oncontextmenu = (e) => { e.preventDefault(); if (state.renderExportMode) { cancelDungeonRenderExportSelection(); return; } if (state.wireMode) { if (state.wirePending) { state.wirePending = null; setStatus('已取消待接线。'); } else { state.selectedWire = null; setStatus('接线模式：点橙色输出节点(O)，再点蓝色输入节点(I)。'); } render(); return; } };
  [els.objectName, els.objectX, els.objectY, els.objectW, els.objectH, els.objectType, els.objectNpc, els.objectTypeName, els.objectMonster, els.objectParameters].forEach((e) => e.onchange = updateSelectedObject);
  $('applyObjectAdvancedBtn').onclick = applyObjectAdvancedProperties; $('addStagehandBtn').onclick = addStagehandObject; $('objectAdvancedProperties').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); applyObjectAdvancedProperties(); } }); $('applyObjectFullJsonBtn').onclick = applyObjectFullJson; $('objectFullJson').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); applyObjectFullJson(); } });
  if (els.objectTreasurePool) els.objectTreasurePool.onchange = setSelectedObjectTreasurePool;
  const clearTreasurePoolBtn = $('clearObjectTreasurePoolBtn'); if (clearTreasurePoolBtn) clearTreasurePoolBtn.onclick = clearSelectedObjectTreasurePool;
  const treasurePoolOptions = $('treasurePoolOptions'); if (treasurePoolOptions) for (const name of window.STARBOUND_TREASURE_POOLS || []) { const option = document.createElement('option'); option.value = name; treasurePoolOptions.appendChild(option); } $('deleteObjectBtn').onclick = deleteSelectedObject; $('fitObjectToImageBtn').onclick = fitSelectedObjectToImage; $('flipObjectHBtn').onclick = toggleSelectedObjectFlip;
  document.addEventListener('click', (e) => {
    if (!state.wireMode) return;
    if (e.target.closest?.('#wireModeBtn')) return;
    if (els.canvas && els.canvas.contains(e.target)) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    setStatus('接线模式中：请先退出接线模式（按钮或 Esc），再使用其它编辑。');
  }, true);
  window.addEventListener('keydown', (e) => {
    if (window.ShipViewer?.isOpen()) return;
    if (window.StarboundRenderExport?.isOpen()) { if (e.key === 'Escape') { e.preventDefault(); window.StarboundRenderExport.cancelDialog(); } return; }
    if (state.renderExportMode) { if (e.key === 'Escape') { e.preventDefault(); cancelDungeonRenderExportSelection(); } return; }
    const editing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
    if (e.code === 'Space' && !editing) { state.spaceDown = true; document.body.classList.add('pan-mode'); e.preventDefault(); return; }
    if (state.wireMode) { handleWireModeKeydown(e, editing); return; }
    if (!editing && (e.key === 'Delete' || e.key === 'Backspace')) {
      if (state.selectedObject) { e.preventDefault(); deleteSelectedObject(); return; }
      if (state.tileSelection) { e.preventDefault(); clearSelectionTiles(); return; }
    }
    if (!editing && e.key === 'Escape') { state.tileSelection = null; state.selectionMove = null; state.shiftLine = null; state.strokeStart = null; state.strokeEnd = null; state.lastBrushCell = null; state.selecting = false; render(); return; }
    if (!(e.ctrlKey || e.metaKey) || editing) return;
    const key = e.key.toLowerCase();
    if (['+', '=', '-', '_', '0'].includes(key)) { e.preventDefault(); return; }
    if (key === 'z' && e.shiftKey) { e.preventDefault(); redo(); }
    else if (key === 'z') { e.preventDefault(); undo(); }
    else if (key === 'y') { e.preventDefault(); redo(); }
    else if (key === 'c' && state.tileSelection) { e.preventDefault(); copySelection(); }
    else if (key === 'v' && state.clipboardTiles) { e.preventDefault(); pasteSelection(); }
    else if (key === 'a' && selectedTileLayers().length) { e.preventDefault(); selectAllTiles(); }
  });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') { state.spaceDown = false; document.body.classList.remove('pan-mode'); } });
  // Read-only shipworld display bridge: hand a small original-material preview canvas to ShipViewer.
  let shipMaterialPreviewLookup = null;
  function shipMaterialPreviewLookupNow() {
    if (shipMaterialPreviewLookup && shipMaterialPreviewLookup.revision === (state.tilesetsRevision || 0)) return shipMaterialPreviewLookup;
    const byName = new Map();
    for (const ts of state.tilesets) {
      if (ts.kind !== 'materials') continue;
      for (const entry of ts.entries) {
        const name = materialNameForEntry(entry);
        if (!name || byName.has(name)) continue;
        if (!entry.imagePath && !entry.properties?.material) continue;
        byName.set(name, { ts, entry });
      }
    }
    shipMaterialPreviewLookup = { revision: state.tilesetsRevision || 0, byName };
    return shipMaterialPreviewLookup;
  }
  function shipMaterialCanvas(name, colorRow = 0) {
    const hit = shipMaterialPreviewLookupNow().byName.get(String(name || '').toLowerCase());
    if (!hit) return Promise.resolve(null);
    let img;
    try { img = getImage(hit.entry); } catch (_) { img = null; }
    if (!img) return Promise.resolve(null);
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return; settled = true;
        try {
          if (!img.complete || !img.naturalWidth && !img.naturalHeight) { resolve(null); return; }
          const row = Math.max(0, Number(colorRow) || 0);
          const rect = materialTemplateFor(hit.entry) === 'classic'
            ? materialIconRect(hit.entry, hit.ts, img, row)
            : previewSourceRect(hit.entry, hit.ts, img, 0, row);
          if (!rect || !rect.w || !rect.h) { resolve(null); return; }
          const c = document.createElement('canvas'); c.width = rect.w; c.height = rect.h;
          c.getContext('2d').drawImage(img, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
          resolve(c);
        } catch (_) { resolve(null); }
      };
      if (img.complete) finish();
      else {
        img.addEventListener('load', finish, { once: true });
        img.addEventListener('error', () => { if (!settled) { settled = true; resolve(null); } }, { once: true });
        setTimeout(finish, 5000);
      }
    });
  }
  function shipMaterialGid(name) {
    const hit = shipMaterialPreviewLookupNow().byName.get(String(name || '').toLowerCase());
    return hit ? hit.entry.gid : 0;
  }
  function shipDrawTemplateLayer(layer, z, bounds, targetCtx, frontLayer) {
    if (!layer || !targetCtx) return false;
    const oldCtx = ctx; ctx = targetCtx; const oldShadowFront = templateShadowFrontOverride, oldOverride = templateRenderOverride;
    templateRenderOverride = { tilewidth: 8, tileheight: 8, materialColorRow: 0 };
    if (layer.name === 'back') templateShadowFrontOverride = frontLayer || null;
    const prevFilter = targetCtx.filter;
    try { drawTemplateMaterialTiles(layer, z, bounds); return true; }
    finally { ctx = oldCtx; targetCtx.filter = prevFilter; templateShadowFrontOverride = oldShadowFront; templateRenderOverride = oldOverride; }
  }
  window.ShipWorldTextures = { materialCanvas: shipMaterialCanvas, materialGid: shipMaterialGid, drawTemplateLayer: shipDrawTemplateLayer, invalidateMaterialPreviewLookup: () => { shipMaterialPreviewLookup = null; } };
  state.map = defaultMap(); syncInputs(); syncToolOptionsVisibility(); resetHistory(); renderAll(); fitCanvas(); window.__dungeonBootReady = loadSavedDirectoryState().catch((err) => { console.warn('initial resource load failed', err); return false; }).finally(() => { window.__dungeonBootDone = true; });
  
  // ---- Ship-mode state isolation (no dungeon pollution) ----
  let shipTilesetIsolation = null, lastShipTilesetIsolation = null;
  function beginShipTilesetIsolation() {
    if (shipTilesetIsolation) return;
    const tsets = state.tilesets, cat = window.ShipMaterialCatalog, T = window.STARBOUND_MATERIAL_TEMPLATES || {};
    shipTilesetIsolation = {
      tilesets: tsets,
      meta: tsets.map((ts) => ({ ts, firstgid: ts.firstgid, entries: ts.entries, gids: (ts.entries || []).map((e) => e.gid), isMods: (ts.entries || []).map((e) => !!e.isMod) })),
      selectedTileset: state.selectedTileset,
      fileKeys: new Set(state.fileMap.keys()), fileEntries: [...state.fileMap],
      catalog: cat && cat.snapshot ? cat.snapshot() : null,
      templateKeys: new Set(Object.keys(T)),
      fgOnly: new Set(foregroundOnlyMaterials), colorable: new Set(colorableMaterials), variants: new Map(modMaterialVariants)
    };
    lastShipTilesetIsolation = shipTilesetIsolation;
  }
  function endShipTilesetIsolation() {
    const snap = shipTilesetIsolation || lastShipTilesetIsolation; if (!snap) return false;
    state.tilesets = snap.tilesets;
    for (const m of snap.meta) { m.ts.firstgid = m.firstgid; m.ts.entries = m.entries; (m.ts.entries || []).forEach((e, i) => { e.gid = m.gids[i]; if (m.isMods[i]) e.isMod = true; else delete e.isMod; }); }
    state.selectedTileset = snap.selectedTileset;
    state.fileMap.clear(); for (const [k, v] of snap.fileEntries) state.fileMap.set(k, v);
    const cat = window.ShipMaterialCatalog; if (snap.catalog && cat && cat.restore) cat.restore(snap.catalog);
    const T = window.STARBOUND_MATERIAL_TEMPLATES; if (T) for (const k of Object.keys(T)) if (!snap.templateKeys.has(k)) delete T[k];
    foregroundOnlyMaterials.clear(); for (const x of snap.fgOnly) foregroundOnlyMaterials.add(x);
    colorableMaterials.clear(); for (const x of snap.colorable) colorableMaterials.add(x);
    modMaterialVariants.clear(); for (const [k, v] of snap.variants) modMaterialVariants.set(k, v);
    try { rebuildModAssetIndex(); } catch (_) {}
    state.imageCache.clear(); invalidateFileLookupCaches(); invalidateEntryMetadataCaches();
    entryVariantCache = new WeakMap(); resolvedImageCache = new WeakMap(); entryLookupCache.clear(); invalidateBaseCache(); invalidateObjectOccupancy();
    shipTilesetIsolation = null;
    try { renderAll(); } catch (_) {}
    return true;
  }

  window.addEventListener('beforeunload', (e) => { if (hasUnsavedDungeonChanges()) { e.preventDefault(); e.returnValue = ''; } });
window.DungeonDebug = { getState: () => state, getEls: () => els, isDirty: hasUnsavedDungeonChanges, getRenderDebug: () => ({ mainSmooth: ctx?.imageSmoothingEnabled, baseSmooth: baseCtx?.imageSmoothingEnabled, viewportSmooth: viewportCtx?.imageSmoothingEnabled, largeViewportTransform, viewPan: { ...state.viewPan } }), render: () => render(), objectRenderLayerForEntry, parseEntityRenderLayerValue, tileLayerGamePhase, invalidateBaseCache, importModDirectory, materialTemplateFor, templateMatchList, entryVariantCount, materialDefinitionFor, getImage, findEntry };

  Object.assign(window.DungeonDebug, { objectSizeForPlacement, objectVolumeCandidates, objectSpacesAt, collisionCellsAt, materialCollisionKindFor, tileCellIsSolid, objectImagePosition, renderDungeonExportCanvas, startDungeonRenderExport, cancelDungeonRenderExportSelection, openDungeonRenderExportDialog, exportMapObject, createWireBetween, collectDungeonLights, getWireNodes: allWireNodes, getWireObjects: allWireObjects, deleteSelectedWire, getGpuRenderStats: () => window.StarboundGpuTiles?.stats?.() || null, clearTemplateRenderCaches: () => { clearTemplateSpriteCache(); templateMatchCache = new WeakMap(); } });
  window.DungeonDebug.beginShipTilesetIsolation = beginShipTilesetIsolation;
  window.DungeonDebug.endShipTilesetIsolation = endShipTilesetIsolation;
})();
