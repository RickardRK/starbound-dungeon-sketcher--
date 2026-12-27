// Pure query layer over the vanilla creature metadata + extracted static sprite manifests.
(function (global) {
  'use strict';
  const KINDS = Object.freeze(['monsters', 'npcs', 'vehicles', 'stagehands']);
  function source(kind) { const c = global.STARBOUND_VANILLA_CREATURE_CATALOG; return c && Array.isArray(c[kind]) ? c[kind] : []; }
  function spriteFor(kind, id) { return kind === 'monsters' ? global.STARBOUND_VANILLA_MONSTER_STATIC_SPRITES?.entries?.[id] || null : null; }
  function animated(def) { return !!def?.clips && (def.clips[def.defaultClip]?.frames?.length || 0) > 1; }
  function list(kind, opts = {}) {
    if (!KINDS.includes(kind)) throw new Error(`未知目录类型 ${kind}`);
    const q = String(opts.query || '').trim().toLowerCase(), rows = [];
    for (const r of source(kind)) {
      const sp = spriteFor(kind, r.id), row = { kind, id: r.id, type: r.type || r.name || r.id, sourceFile: r.file, categories: r.categories || [], baseType: r.baseType || '', behavior: r.behavior || '', sprite: sp, hasSprite: !!sp, animated: animated(sp), partial: !!sp?.partial, omittedLayers: sp?.omittedLayers || [], experimentalComposite: !!sp?.experimentalComposite };
      if (opts.withSpritesOnly && !row.hasSprite) continue;
      if (opts.animatedOnly && !row.animated) continue;
      if (q && !`${row.id} ${row.type} ${row.baseType} ${row.behavior} ${row.categories.join(' ')}`.toLowerCase().includes(q)) continue;
      rows.push(row);
    }
    rows.sort((a, b) => a.id.localeCompare(b.id)); return rows;
  }
  function stats() {
    const out = {};
    for (const kind of KINDS) { const rows = list(kind); out[kind] = { total: rows.length, withSprite: rows.filter((r) => r.hasSprite).length, animated: rows.filter((r) => r.animated).length }; }
    return out;
  }
  const api = Object.freeze({ KINDS, list, stats });
  global.CreatureCatalogQuery = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
