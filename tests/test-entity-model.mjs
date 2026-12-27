import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const M = require('../src/ship-entity-model.js');
let passed = 0, failed = 0;
function check(name, ok, detail = '') { if (ok) { passed++; console.log('PASS ' + name); } else { failed++; console.log('FAIL ' + name + ' :: ' + detail); } }
function throws(fn) { try { fn(); return false; } catch { return true; } }

check('model exposes six supported entity types', M.ENTITY_TYPES.length === 6 && M.NON_OBJECT_TYPES.length === 5);
const samples = {
  ObjectEntity: { tilePosition: [1, 2] },
  MonsterEntity: { movementState: { position: [1, 2] }, scriptStorage: { spawnPosition: [1, 2] } },
  NpcEntity: { movementController: { position: [1, 2] } },
  StagehandEntity: { position: [1, 2] },
  VehicleEntity: { state: { movement: { position: [1, 2] } } },
  ItemDropEntity: { position: [1, 2] }
};
for (const [type, data] of Object.entries(samples)) {
  check(`${type}: read original position`, JSON.stringify(M.getPosition(data, type)) === '[1,2]');
  const tx = type === 'ObjectEntity' ? 13 : 12.5, ty = type === 'ObjectEntity' ? 64 : 64.25;
  M.setPosition(data, type, tx, ty);
  check(`${type}: set/re-read ${type === 'ObjectEntity' ? 'integer tile' : 'fractional world'} position`, JSON.stringify(M.getPosition(data, type)) === JSON.stringify([tx, ty]));
  if (type === 'MonsterEntity') check('MonsterEntity: spawnPosition synchronized', JSON.stringify(data.scriptStorage.spawnPosition) === JSON.stringify([tx, ty]));
}
check('ObjectEntity: tile position rejects fractional values', throws(() => M.setPosition(samples.ObjectEntity, 'ObjectEntity', 1.5, 2)));
check('ObjectEntity: tile position rejects >65535', throws(() => M.setPosition(samples.ObjectEntity, 'ObjectEntity', 65536, 2)));
check('unknown type rejected', throws(() => M.setPosition({}, 'AlienEntity', 1, 2)));
check('missing type-specific container rejected', throws(() => M.setPosition({}, 'NpcEntity', 1, 2)));
check('non-finite coordinate rejected', throws(() => M.setPosition(samples.NpcEntity, 'NpcEntity', NaN, 2)));
check('sectorKeyAt matches floor(x/32),floor(y/32) encoding', M.sectorKeyAt(372.7375, 989.375) === '02000b001e');
check('sectorKeyAt boundary works at exact multiples', M.sectorKeyAt(32, 64) === '0200010002');
check('sectorBytesAt is 5-byte big-endian sector key', Array.from(M.sectorBytesAt(372.7375, 989.375)).join(',') === '2,0,11,0,30');
check('sectorGrid rejects negative positions', M.sectorGrid(-0.1, 2) === null && M.sectorKeyAt(NaN, 2) === null);
console.log(`SUMMARY ${passed}/${passed + failed} passed; runtimeExceptions=0`);
process.exit(failed ? 1 : 0);
