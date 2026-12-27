// Pure payload builders for future catalog-based entity creation.
// OSB reference: StarMonsterDatabase::readMonsterVariantFromJson reads only type/seed/uniqueParameters;
// MonsterEntity.monsterVariant is the serialized JSON string of that MonsterVariant.
(function (global) {
  'use strict';
  function buildMonsterVariant(catalog, type, seed, uniqueParameters = {}) {
    const rows = catalog?.monsters || [], lower = String(type || '').toLowerCase(), hit = rows.find((r) => r.id.toLowerCase() === lower);
    if (!hit) throw new Error(`未知原版 Monster 类型：${type}`);
    seed = Number(seed); if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) throw new Error('seed 必须是 0–4294967295 的整数');
    if (!uniqueParameters || typeof uniqueParameters !== 'object' || Array.isArray(uniqueParameters)) throw new Error('uniqueParameters 必须是 JSON 对象');
    return JSON.stringify({ type: hit.id, seed, uniqueParameters });
  }
  // Experimental disk store skeleton derived from OSB StarMonster.cpp + ActorMovementController
  // + StatusController + EffectEmitter contracts. It is NOT written into ships until validated in
  // real OSB; keeping it pure allows deterministic contract tests before any UI exposure.
  function buildMonsterData(catalog, type, seed, x, y, opts = {}) {
    x = Number(x); y = Number(y); if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) throw new Error('Monster 坐标必须是非负有限数字');
    const facing = opts.facing === 'left' ? 'left' : 'right', level = opts.monsterLevel === undefined ? 1 : Number(opts.monsterLevel);
    if (!Number.isFinite(level) || level < 0) throw new Error('monsterLevel 必须是非负数字');
    const variant = buildMonsterVariant(catalog, type, seed, opts.uniqueParameters || {});
    return {
      monsterLevel: level,
      movementState: { position: [x, y], velocity: [0, 0], rotation: 0, movingDirection: facing, facingDirection: facing, crouching: false },
      statusController: { statusProperties: {}, persistentEffectCategories: {}, ephemeralEffects: [], resourceValues: {}, resourcesLocked: {} },
      damageOnTouch: false, aggressive: false, deathParticleBurst: 'deathPoof', deathSound: 'deathPuff', activeSkillName: '',
      dropPool: { default: 'empty' }, effectEmitter: { activeSources: [] }, monsterVariant: variant, scriptStorage: {}, uniqueId: null,
      team: { type: 'enemy', team: 2 }
    };
  }
  const api = Object.freeze({ buildMonsterVariant, buildMonsterData });
  global.CreatureTemplateBuilder = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
