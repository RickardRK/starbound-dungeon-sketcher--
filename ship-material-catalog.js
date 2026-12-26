/* Shared material catalog: one lookup API for shipviewer / dungeon / shipworld.
 * Seeded from the generated vanilla tables; live mod material imports register here. */
(function(root){
'use strict';
const names = Object.assign(Object.create(null), root.SHIP_MATERIAL_IDS || {});
const definitions = Object.assign(Object.create(null), root.STARBOUND_MATERIAL_DEFS || {});
const zLevels = Object.assign(Object.create(null), root.SHIP_MATERIAL_Z || {});
const colors = Object.assign(Object.create(null), root.SHIP_MATERIAL_COLORS || {});
const idByName = new Map();
for (const [id, name] of Object.entries(names)) { const k = String(name || '').toLowerCase(); if (k && !idByName.has(k)) idByName.set(k, Number(id)); }
function name(id) { return names[id] || ''; }
function idOf(nameValue) { return idByName.get(String(nameValue || '').toLowerCase()) || 0; }
function definition(nameValue) { return definitions[String(nameValue || '').toLowerCase()] || null; }
function z(nameValue) { return Number(zLevels[String(nameValue || '').toLowerCase()]) || 0; }
function color(id) { return colors[id] || ''; }
function register(id, nameValue, def, zValue, colorHex) {
  const lm = String(nameValue || '').toLowerCase(); if (!lm) return;
  names[id] = nameValue; idByName.set(lm, Number(id));
  if (def) definitions[lm] = def;
  zLevels[lm] = Number(zValue) || 0;
  if (colorHex) colors[id] = colorHex;
}
function snapshot() { return { names: Object.assign(Object.create(null), names), definitions: Object.assign(Object.create(null), definitions), zLevels: Object.assign(Object.create(null), zLevels), colors: Object.assign(Object.create(null), colors), idByName: new Map(idByName) }; }
function restore(snap) {
  if (!snap) return;
  for (const k of Object.keys(names)) delete names[k]; Object.assign(names, snap.names);
  for (const k of Object.keys(definitions)) delete definitions[k]; Object.assign(definitions, snap.definitions);
  for (const k of Object.keys(zLevels)) delete zLevels[k]; Object.assign(zLevels, snap.zLevels);
  for (const k of Object.keys(colors)) delete colors[k]; Object.assign(colors, snap.colors);
  idByName.clear(); for (const [k, v] of snap.idByName) idByName.set(k, v);
}
const TEMPLATE_ALIASES = {
  fuclassicnopaint: 'classicmaterialtemplate',
  advancedplatformtemplate: 'platformtemplate',
  ladderplatformtemplate: 'platformtemplate',
  advancedcolumntemplate: 'columntemplate',
  fupipetemplate: 'pipetemplate',
  arcana_altpipetemplate: 'pipetemplate',
  arcana_railtemplate: 'railtemplate',
  'thea-alliancepaneltemplate': 'classicmaterialtemplate',
  'thea-avikanfabrictemplate': 'classicmaterialtemplate',
  'thea-avikanleathertemplate': 'classicmaterialtemplate',
  'thea-avikanpurplefabrictemplate': 'classicmaterialtemplate',
  'thea-tiletemplate': 'classicmaterialtemplate',
  'thea-platingtemplate': 'pipetemplate',
  'thea-platingtemplate-noshadows': 'pipetemplate'
};
const CANONICAL_TEMPLATES = new Set(['classicmaterialtemplate','slopedmaterialtemplate','girdertemplate','pipetemplate','columntemplate','screwtemplate','rowtemplate','platformtemplate','railtemplate']);
function canonicalTemplate(templateName) {
  let k = String(templateName || '').toLowerCase().replace(/\.config$/i, '');
  if (CANONICAL_TEMPLATES.has(k)) return k;
  return TEMPLATE_ALIASES[k] || null;
}
function normalizeMatch(m) {
  if (!m || typeof m !== 'object') return m;
  const o = Object.assign({}, m);
  if (m.matchAllPoints) { o.points = m.matchAllPoints; o.join = 'all'; delete o.matchAllPoints; }
  else if (m.matchAnyPoints) { o.points = m.matchAnyPoints; o.join = 'any'; delete o.matchAnyPoints; }
  if (!o.join) o.join = 'all';
  if (Array.isArray(m.subMatches)) o.subMatches = m.subMatches.map(normalizeMatch);
  return o;
}
function normalizeTemplateConfig(raw) {
  if (!raw || typeof raw !== 'object' || !raw.pieces) return null;
  const out = { pieces: {}, rules: raw.rules || {}, ruleProperties: raw.ruleProperties || {} };
  if (raw.representativePiece !== undefined) out.representativePiece = raw.representativePiece;
  for (const [name, p] of Object.entries(raw.pieces)) {
    if (!p || typeof p !== 'object') continue;
    const q = Object.assign({}, p);
    if (p.textureSize) { q.size = p.textureSize; delete q.textureSize; }
    if (p.texturePosition) { q.pos = p.texturePosition; delete q.texturePosition; }
    if (p.colorStride) { q.cs = p.colorStride; delete q.colorStride; }
    if (p.variantStride) { q.vs = p.variantStride; delete q.variantStride; }
    if (!q.cs) q.cs = [0, 0];
    if (!q.vs) q.vs = [0, 0];
    out.pieces[name] = q;
  }
  if (Array.isArray(raw.matches)) {
    out.matches = {};
    for (const pair of raw.matches) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      out.matches[pair[0]] = (Array.isArray(pair[1]) ? pair[1] : []).map(normalizeMatch);
    }
  } else if (raw.matches) {
    out.matches = raw.matches;
  } else out.matches = {};
  return out;
}
root.ShipMaterialCatalog = { name, idOf, definition, z, color, register, snapshot, restore, canonicalTemplate, normalizeTemplateConfig };
})(typeof window !== 'undefined' ? window : globalThis);
