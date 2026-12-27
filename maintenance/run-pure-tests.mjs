#!/usr/bin/env node
// Fast dependency-free targeted test runner for pure modules and generated asset manifests.
// Excludes headless-browser integration suites intentionally; run those only for milestones.
import { spawnSync } from 'node:child_process'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), dir = path.join(here, '..'), testsDir = path.join(dir, 'tests');
const tests = ['test-entity-model.mjs', 'test-creature-catalog.mjs', 'test-monster-static-sprites.mjs', 'test-creature-structured.mjs', 'test-creature-catalog-query.mjs', 'test-creature-template-builder.mjs', 'test-starbound-json.mjs', 'test-ship-lighting-projector.mjs'];
let failed = 0; for (const t of tests) { const r = spawnSync(process.execPath, [path.join(testsDir, t)], { encoding: 'utf8' }); const summary = (r.stdout || '').split(/\r?\n/).find((l) => l.startsWith('SUMMARY')) || (r.stderr || '').trim().split(/\r?\n/).pop(); console.log(`${r.status === 0 ? 'PASS' : 'FAIL'} ${t} :: ${summary}`); if (r.status !== 0) { failed++; console.log(r.stdout || r.stderr || ''); } }
console.log(`PURE SUITES ${tests.length - failed}/${tests.length} passed`); process.exit(failed ? 1 : 0);
