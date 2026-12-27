import { createRequire } from 'node:module'; const require = createRequire(import.meta.url), P = require('../src/ship-lighting-projector.js'); let p = 0, f = 0; const check = (n, ok, d = '') => { if (ok) { p++; console.log('PASS ' + n); } else { f++; console.log('FAIL ' + n + ' :: ' + d); } };
const width = 12, height = 8, collision = new Uint8Array(width * height).fill(1); collision[1 * width + 2] = 0;
const prof = { c: [255, 200, 100], point: true, pointBeam: 0.5, beamAmbience: 0.2, ois: [[0, 0, 0], [1, 2, 90]] };
const ship = { width, height, collision, entities: [
  { type: 'ObjectEntity', name: 'lamp', x: 1, y: 1, orientationIndex: 0 },
  { type: 'ObjectEntity', name: 'angled', x: 0, y: 0, orientationIndex: 1 },
  { type: 'MonsterEntity', name: 'lamp', x: 3, y: 3 },
  { type: 'ObjectEntity', name: 'unknown', x: 2, y: 2 },
  { type: 'ObjectEntity', name: 'bad', x: NaN, y: 2 }
] };
const map = { x: (x) => x * 10 + 3, y: (y) => (height - y) * 10 + 7 }, lights = P.collect(ship, true, (n) => n === 'lamp' || n === 'angled' ? prof : null, map);
check('collects valid visible light objects only and maps coordinates', lights.length === 2 && lights[0].x === 18 && lights[0].y === 72 && lights[1].x === 18 && lights[1].y === 62, JSON.stringify(lights));
check('preserves real color/beam fields and orientation pose', lights[0].color.join() === '255,200,100' && lights[0].point === true && lights[0].pointBeam === 0.5 && lights[0].beamAmbience === 0.2 && lights[0].beamAngle === 0 && lights[1].beamAngle === 90, JSON.stringify(lights[0]));
check('beam stopped at first blocking foreground tile', lights[0].beamLimit === 0.65, JSON.stringify(lights[0]));
check('hidden object layer returns no lights', P.collect(ship, false, () => prof, map).length === 0);
check('empty/null ship safe', P.collect(null, true, () => prof, map).length === 0 && P.collect({ entities: [] }, true, () => prof, map).length === 0);
console.log(`SUMMARY ${p}/${p + f} passed; runtimeExceptions=0`); process.exit(f ? 1 : 0);
