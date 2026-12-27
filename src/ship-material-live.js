/* Live mod material support for shipviewer (step 2): scan selected mod paks' .material
 * files for materialIds the ship uses but vanilla tables don't know; feed the existing
 * dungeon-editor importModDirectory with virtual Files (from ShipModAssets bytes);
 * fill SHIP_MATERIAL_IDS/DEFS/Z for id→name lookup. */
(function(root){
'use strict';
function virtualFile(bytes, path, type){
  const name = String(path).split('/').pop();
  const f = new File([bytes], name, {type: type || 'application/octet-stream'});
  try { Object.defineProperty(f, 'relativePath', {value: String(path).replace(/^\//, '')}); } catch(e) { try { f.relativePath = String(path).replace(/^\//, ''); } catch(_) {} }
  return f;
}
async function averageColorHex(bytes) {
  try {
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
    const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, cv.width, cv.height).data;
    let r = 0, gg = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 24) continue; r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++; }
    if (!n) return '';
    return '#' + [r, gg, b].map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('');
  } catch (_) { return ''; }
}
async function ensure(ship, opts){
  const mods = root.ShipModAssets, dbg = root.DungeonDebug, lib = root.ShipWorldLib;
  const stats = {unknownBefore:0, materialsFound:0, imported:0, layers:0, names:[], errors:[], missing:[], conflicts:[], unsupportedTemplates:[], loadedTemplates:[]};
  if (!mods || !dbg || !dbg.importModDirectory) { stats.errors.push('importModDirectory not available'); return stats; }
  let ids = ship.usedRealMaterialIds;
  if (!Array.isArray(ids)) { const st = new Set(); for (let i=0;i<ship.fg.length;i++){ if (ship.fg[i] < 65000) st.add(ship.fg[i]); if (ship.bg[i] < 65000) st.add(ship.bg[i]); } ids = Array.from(st); }
  const cat = root.ShipMaterialCatalog;
  if (!cat) { stats.errors.push('ShipMaterialCatalog not available'); return stats; }
  const pakSig = (mods.list ? mods.list() : []).map((p) => p.name + ':' + p.size).join('|');
  const firstPakSig = root.ShipMaterialLive._lastPakSig === undefined;
  const modsChanged = !firstPakSig && root.ShipMaterialLive._lastPakSig !== pakSig;
  root.ShipMaterialLive._lastPakSig = pakSig;
  const want = new Set();
  for (const id of ids) { if (!(id < 65000)) continue; const nm = cat.name(id); if (!nm || modsChanged || !root.ShipWorldTextures || !root.ShipWorldTextures.materialGid(nm)) want.add(id); }
  stats.unknownBefore = want.size;
  const missingFor = (appliedList) => { const done = new Set((appliedList || []).map(c => c.id)); const out = []; for (const id of want) if (!done.has(id)) out.push({id, name: cat.name(id) || '', owner: (root.STARBOUND_MATERIAL_MOD_OWNERS && root.STARBOUND_MATERIAL_MOD_OWNERS[String(id)]) || null}); return out; };
  stats.missing = missingFor([]);
  root.ShipMaterialLive.last = stats;
  if (!want.size) return stats;
  const paths = mods.findBySuffix('.material');
  const chosen = new Map(), candidates = new Map();
  for (const path of paths) {
    let text; try { text = await mods.loadText(path); } catch(e) { continue; }
    if (!text) continue;
    let parsed; try { parsed = root.StarboundJson.parseSbJson(text); } catch(e) { continue; }
    const id = Number(parsed.materialId); if (!Number.isInteger(id) || !want.has(id)) continue;
    const nm = parsed.materialName; if (typeof nm !== 'string' || !nm) continue;
    const cand = {id, name:nm, path, text, json:parsed};
    let arr = candidates.get(id); if (!arr) { arr = []; candidates.set(id, arr); } arr.push(cand);
    chosen.set(id, cand); // later selected pak wins for viewer display
  }
  stats.materialsFound = chosen.size;
  for (const [id, arr] of candidates) {
    if (arr.length < 2) continue;
    const names = [...new Set(arr.map(c => c.name))];
    if (names.length > 1) stats.conflicts.push({id, names, paths:arr.map(c => c.path), chosen:chosen.get(id).name, owner:(root.STARBOUND_MATERIAL_MOD_OWNERS && root.STARBOUND_MATERIAL_MOD_OWNERS[String(id)]) || null});
  }
  const files = [], applied = [];
  async function loadDynamicTemplate(tpl, key, matText) {
    const T = root.STARBOUND_MATERIAL_TEMPLATES || (root.STARBOUND_MATERIAL_TEMPLATES = {});
    if (T[key]) return true;
    let txt; try { txt = await mods.loadText(tpl); } catch(e) {}
    if (!txt) return false;
    let raw; try { const P = root.ShipObjectArtLive && root.ShipObjectArtLive.parseSbJson; raw = P ? P(txt) : JSON.parse(txt); } catch(e) { return false; }
    let norm; try { norm = cat.normalizeTemplateConfig ? cat.normalizeTemplateConfig(raw) : raw; } catch(e) { return false; }
    if (!norm || !norm.pieces) return false;
    try { const P = root.ShipObjectArtLive && root.ShipObjectArtLive.parseSbJson; const mj = P ? P(matText) : JSON.parse(matText); if (mj.renderParameters) Object.assign(norm, mj.renderParameters); } catch(e) {}
    T[key] = norm;
    if (!stats.loadedTemplates.includes(key)) stats.loadedTemplates.push(key);
    return true;
  }
  for (const c of chosen.values()) {
    const dir = c.path.slice(0, c.path.lastIndexOf('/') + 1);
    const mat = c.json, rp = mat.renderParameters && typeof mat.renderParameters === 'object' ? mat.renderParameters : mat, pick = (k) => rp[k] !== undefined ? rp[k] : mat[k];
    const texName = pick('texture');
    if (!texName) { stats.errors.push('no texture field: '+c.name); continue; }
    let texPath = texName.startsWith('/') ? texName : dir + texName;
    let texBytes; try { texBytes = await mods.readBytes(texPath); } catch(e) {}
    if (!texBytes) { stats.errors.push('missing texture: '+texPath); continue; }
    // dungeon's mod loader only recognizes tiles/materials/<name>.{material,png}; remap all mod materials there.
    const fakeBase = String(c.name).replace(/[^A-Za-z0-9_.-]/g, '_');
    files.push(virtualFile(new TextEncoder().encode(c.text), 'tiles/materials/' + fakeBase + '.material', 'text/plain'));
    files.push(virtualFile(texBytes, 'tiles/materials/' + fakeBase + '.png', 'image/png'));
    const tpl = typeof pick('renderTemplate') === 'string' ? pick('renderTemplate') : '';
    let t = tpl.split('/').pop().replace(/\.config$/i, '').toLowerCase();
    const ct = cat.canonicalTemplate ? cat.canonicalTemplate(t) : null;
    if (ct) t = ct;
    else { let ok = false; if (tpl) { try { ok = await loadDynamicTemplate(tpl, t, c.text); } catch(e) {} } if (!ok) stats.unsupportedTemplates.push(String(c.name) + ' (' + t + ')'); }
    const variants = Number(pick('variants')) || 1;
    const multiColored = pick('multiColored') === true;
    const foregroundOnly = pick('foregroundOnly') === true;
    const lightTransparent = pick('lightTransparent') === true;
    const z = Number(pick('zLevel')) || 0;
    c.def = {t, x: texName, v: variants, c: multiColored, f: foregroundOnly, l: lightTransparent};
    c.z = z;
  try { c.colorHex = await averageColorHex(texBytes); } catch (_) {}
  }
  root.ShipMaterialLive.last = stats;
  if (!files.length) { stats.missing = missingFor([]); return stats; }
  try {
    await dbg.importModDirectory(files, {activate:false, save:false});
    // importModDirectory can replace the contents of the single mod-material tileset WITHOUT changing
    // state.tilesets.length; invalidate the by-name lookup explicitly or the next ship keeps old materials.
    if (root.ShipWorldTextures && root.ShipWorldTextures.invalidateMaterialPreviewLookup) root.ShipWorldTextures.invalidateMaterialPreviewLookup();
    for (const c of chosen.values()) {
      if (!c.def) continue;
      cat.register(c.id, c.name, c.def, c.z || 0, c.colorHex || '');
      applied.push(c);
    }
    stats.imported = applied.length;
    stats.names = applied.map(c => c.id + ':' + c.name).slice(0,80);
  } catch(e) { stats.errors.push('import: ' + (e && e.message || e)); }
  stats.missing = missingFor(applied);
  root.ShipMaterialLive.last = stats;
  try { if (root.ShipViewer && typeof root.ShipViewer.isOpen === 'function' && !root.ShipViewer.isOpen() && dbg.endShipTilesetIsolation) dbg.endShipTilesetIsolation(); } catch (_) {}
  return stats;
}
root.ShipMaterialLive = {ensure};
})(typeof window!=='undefined'?window:globalThis);
