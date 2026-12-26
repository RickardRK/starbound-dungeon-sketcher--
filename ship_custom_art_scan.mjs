// Generic shipworld custom image-directive scanner.
// Usage: node ship_custom_art_scan.mjs [shipworld] [out.json]
// Scans ALL raw entity JSON for string fields that look like Starbound image directives.
// It is intentionally ship-agnostic: no fixed object names/positions.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
globalThis.window = globalThis;
for (const f of ['ship-material-ids.js', 'shipworld.js']) vm.runInThisContext(fs.readFileSync(path.join(__dirname, f), 'utf8'));

const shipPath = process.argv[2] || 'C:\\Users\\DONG_\\Desktop\\GIC护卫舰原版化扩容改装联合突击舰加长2.25.shipworld';
const outPath = process.argv[3] || path.join(__dirname, 'ship-custom-art-candidates.json');
const bytes = fs.readFileSync(shipPath);
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
const doc = await ShipWorldLib.loadShipWorld(bytes, {deferEntities: true});
const db = new ShipWorldLib.BTreeDB5(bytes);
const DIRECTIVE_RE = /\?(?:crop|replace|multiply|scale|scalenearest|scalebilinear|scalebicubic|blendscreen|blendmult|addmask|submask|border|outline|setcolor|hueshift|brightness|saturation|fade|scanlines|flipx|flipy|flipxy)\b|[?]crop[;=]/i;

const candidates = [];
const byType = {};
const byField = {};
let total = 0;

function walk(v, emit, d, type, pathSoFar = '', depth = 0) {
  if (depth > 15) return;
  if (typeof v === 'string') {
    if (v.length > 20 && v.includes('?') && DIRECTIVE_RE.test(v)) {
      const rec = {type, name: d.name || d.monsterVariant?.type || null, x: null, y: null, field: pathSoFar, length: v.length, directive: v};
      byType[type] = (byType[type] || 0) + 1;
      const fk = type + '.' + pathSoFar.replace(/\[\d+\]/g, '[]');
      byField[fk] = (byField[fk] || 0) + 1;
      candidates.push(rec); total++;
    }
  } else if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) walk(v[i], emit, d, type, pathSoFar + '[' + i + ']', depth + 1);
  } else if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) walk(v[k], emit, d, type, pathSoFar ? pathSoFar + '.' + k : k, depth + 1);
  }
}

for (const ek of doc._entitySource.entityKeys) {
  let data;
  try { data = await ShipWorldLib.inflateZlib(db.getBytes(ek.key)); } catch { continue; }
  const r = new ShipWorldLib.Reader(data);
  let n; try { n = r.varint(); } catch { continue; }
  for (let i = 0; i < n; i++) {
    let v; try { v = ShipWorldLib.readVersionedJSON(r); } catch { break; }
    const d = v.data || {};
    const pos = d.tilePosition || d.position || d.movementState?.position ||
      d.movementController?.position || d.state?.movement?.position || null;
    const before = candidates.length;
    walk(d, null, d, v.name);
    for (let j = before; j < candidates.length; j++) {
      candidates[j].x = pos ? pos[0] : null;
      candidates[j].y = pos ? pos[1] : null;
      candidates[j].entityVersion = v.version;
    }
  }
}

const out = {
  format: 1,
  shipFile: shipPath,
  sha256,
  bytes: bytes.length,
  scanned: {entityCount: 0, entityKeys: doc._entitySource.entityKeys.length, candidates: total},
  byType, byField,
  candidates
};

// fill entity count from doc entityStats if available
out.scanned.entityCount = doc.entityStats?.total ?? null;
fs.writeFileSync(outPath, JSON.stringify(out, null, 1));

console.log('ship', path.basename(shipPath), 'sha', sha256.slice(0, 20), 'bytes', bytes.length);
console.log('candidates', total, 'byType', JSON.stringify(byType));
console.log('byField', JSON.stringify(Object.fromEntries(Object.entries(byField).sort((a, b) => b[1] - a[1]).slice(0, 20))));
console.log('saved', outPath);
process.exit(0);
