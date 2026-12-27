import { createRequire } from 'node:module'; const require = createRequire(import.meta.url), J = require('../src/starbound-json.js'); let p = 0, f = 0; const check = (n, ok, d = '') => { if (ok) { p++; console.log('PASS ' + n); } else { f++; console.log('FAIL ' + n + ' :: ' + d); } };
const sample = '\uFEFF{\n // line comment\n "materialId": 123, /* block */\n "materialName": "hello // not comment",\n "texture": "x.png",\n "renderTemplate": "/templates/a.config",\n "variants": 4, "multiColored": true, "foregroundOnly": false, "lightTransparent": true, "zLevel": -2,\n "url": "http://example/a/*b*/",\n}';
const v = J.parseSbJson(sample);
check('parses BOM, line/block comments and trailing commas', v.materialId === 123 && v.materialName === 'hello // not comment' && v.url === 'http://example/a/*b*/' && v.variants === 4 && v.multiColored === true && v.zLevel === -2, JSON.stringify(v));
check('trailing comma detection ignores commas inside escaped strings', J.parseSbJson('{"a":"x,},]","b":[1,2,],}').b.length === 2);
check('invalid JSON still rejected', (() => { try { J.parseSbJson('{bad'); return false; } catch { return true; } })());
console.log(`SUMMARY ${p}/${p + f} passed; runtimeExceptions=0`); process.exit(f ? 1 : 0);
