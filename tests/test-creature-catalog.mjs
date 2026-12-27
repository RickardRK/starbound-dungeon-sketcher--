import fs from 'node:fs';
import vm from 'node:vm';
const ctx = { window: {} }; vm.createContext(ctx); vm.runInContext(fs.readFileSync(new URL('../src/vanilla-creature-catalog.js', import.meta.url), 'utf8'), ctx);
const C = ctx.window.STARBOUND_VANILLA_CREATURE_CATALOG; let passed = 0, failed = 0;
function check(name, ok, detail = '') { if (ok) { passed++; console.log('PASS ' + name); } else { failed++; console.log('FAIL ' + name + ' :: ' + detail); } }
check('catalog schema and counts', C?.schema === 'starbound-vanilla-creature-metadata/v1' && C.counts.monsters === 464 && C.counts.npcs === 309 && C.counts.vehicles === 18 && C.counts.stagehands === 32, JSON.stringify(C?.counts));
for (const k of ['monsters', 'npcs', 'vehicles', 'stagehands']) {
  const rows = C[k], ids = new Set(rows.map((r) => r.id));
  check(`${k}: unique ids and relative source paths`, ids.size === rows.length && rows.every((r) => r.id && r.file && !r.file.includes('\\') && !r.file.startsWith('/')), `${ids.size}/${rows.length}`);
}
check('monster behavior categories present', C.monsters.some((m) => m.behavior === 'monster') && C.monsters.some((m) => m.behavior === 'walkingcritter') && C.monsters.some((m) => m.behavior === 'guardian'));
check('every monster animation path resolves to an unpacked source file', C.monsters.every((m) => m.animationFile && m.animationFileExists), `${C.monsters.filter((m) => m.animationFileExists).length}/${C.monsters.length}`);
check('punchy entry links its local animation file', C.monsters.find((m) => m.id === 'punchy')?.animationFile === 'monsters/walkers/punchy/punchy.animation');
check('fishing shared root-relative animation resolves outside source folder', C.monsters.find((m) => m.id === 'fishingchuckle')?.animationFile === 'monsters/fishing/fishingmonster.animation');
check('npc entries preserve base types', C.npcs.some((n) => n.baseType) && C.npcs.every((n) => n.hasItems === true || n.hasItems === false));
check('vehicle animation links present', C.vehicles.every((v) => !!v.animation));
check('stagehand scripts preserved', C.stagehands.every((s) => Array.isArray(s.scripts)));
// Source files from which generation fell back to raw regex still need a valid id.
const fallbackCount = [...C.monsters, ...C.npcs].filter((r) => r.parsed === false).length;
check('fallback-parsed rows have recoverable ids', fallbackCount === 4 && [...C.monsters, ...C.npcs].filter((r) => r.parsed === false).every((r) => !!r.id), `fallback=${fallbackCount}`);
console.log(`SUMMARY ${passed}/${passed + failed} passed; runtimeExceptions=0`); process.exit(failed ? 1 : 0);
