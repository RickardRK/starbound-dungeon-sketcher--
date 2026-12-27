// Pure structured-field schemas for existing non-Object ship entities (no DOM / no binary I/O).
(function (global) {
  'use strict';
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const NUM = (min, max) => ({ kind: 'number', min, max });
  const DEFS = {
    NpcEntity: [
      { key: 'aggressive', label: 'aggressive', kind: 'bool', path: ['aggressive'] },
      { key: 'damageOnTouch', label: 'damageOnTouch', kind: 'bool', path: ['damageOnTouch'] },
      { key: 'isInteractive', label: 'isInteractive', kind: 'bool', path: ['isInteractive'] },
      { key: 'disableWornArmor', label: 'disableWornArmor', kind: 'bool', path: ['disableWornArmor'] },
      { key: 'facingDirection', label: 'facingDirection', kind: 'select', path: ['movementController', 'facingDirection'], options: [['left', 'left'], ['right', 'right']] }
    ],
    StagehandEntity: [
      { key: 'scriptDelta', label: 'scriptDelta', kind: 'number', min: 0, max: 1000, int: true, path: ['scriptDelta'] },
      { key: 'groupId', label: 'groupId', kind: 'text', path: ['groupId'] },
      { key: 'minMembers', label: 'minMembers', kind: 'number', min: 0, max: 1000, int: true, path: ['minMembers'] },
      { key: 'maxMembers', label: 'maxMembers', kind: 'number', min: 0, max: 1000, int: true, path: ['maxMembers'] }
    ],
    VehicleEntity: [
      { key: 'persistent', label: 'state.persistent', kind: 'bool', path: ['state', 'persistent'] },
      { key: 'initialFacing', label: 'initialFacing', kind: 'select', numeric: true, path: ['dynamicConfig', 'initialFacing'], options: [[-1, '-1（左）'], [1, '1（右）']] }
    ],
    ItemDropEntity: [
      { key: 'eternal', label: 'eternal', kind: 'bool', path: ['eternal'] },
      { key: 'itemCount', label: 'item content.count', kind: 'number', min: 1, max: 9999, int: true, special: 'itemCount' }
    ]
  };
  function getPath(obj, path) { let v = obj; for (const k of path) { if (!v || typeof v !== 'object') return undefined; v = v[k]; } return v; }
  function setPath(obj, path, value) { let v = obj; for (let i = 0; i < path.length - 1; i++) { if (!v[path[i]] || typeof v[path[i]] !== 'object') v[path[i]] = {}; v = v[path[i]]; } v[path[path.length - 1]] = value; }
  function itemOf(data) {
    if (!data || !data.item) return null;
    try { const v = typeof data.item === 'string' ? JSON.parse(data.item) : data.item; return v && v.content ? v : null; } catch { return null; }
  }
  function definitions(type) { return DEFS[type] || []; }
  function read(data, type) {
    const out = {};
    for (const d of definitions(type)) {
      if (d.special === 'itemCount') { const it = itemOf(data); out[d.key] = it ? Number(it.content.count) || 1 : 1; continue; }
      const v = getPath(data, d.path); out[d.key] = d.kind === 'bool' ? !!v : (d.kind === 'number' || d.numeric) ? Number(v) : String(v ?? '');
    }
    return out;
  }
  function apply(data, type, values) {
    const defs = definitions(type); if (!defs.length) throw new Error(`没有 ${type} 的结构化字段定义`);
    const out = clone(data);
    for (const d of defs) {
      const raw = values[d.key], fail = (m) => { throw new Error(`${d.label} ${m}`); };
      if (d.kind === 'bool') setPath(out, d.path, !!raw);
      else if (d.kind === 'select') {
        const n = Number(raw); if (!d.options.some(([v]) => d.numeric ? Number(v) === n : String(v) === String(raw))) fail('不在允许选项内');
        setPath(out, d.path, d.numeric ? n : String(raw));
      } else if (d.kind === 'number') {
        const n = Number(raw); if (!Number.isFinite(n) || (d.int && !Number.isInteger(n)) || n < d.min || n > d.max) fail(`必须是 ${d.min}–${d.max} 的${d.int ? '整数' : '数字'}`);
        if (d.special === 'itemCount') { const it = itemOf(out); if (!it) fail('无法解析 data.item 内嵌物品'); it.content.count = n; out.item = typeof out.item === 'string' ? JSON.stringify(it) : it; }
        else setPath(out, d.path, n);
      } else if (d.kind === 'text') setPath(out, d.path, String(raw ?? '').trim());
    }
    // Stagehand membership sanity is validated only when both fields exist in this schema.
    if (type === 'StagehandEntity' && out.maxMembers !== undefined && out.minMembers !== undefined && out.maxMembers < out.minMembers) throw new Error('maxMembers 不能小于 minMembers');
    return out;
  }
  const api = Object.freeze({ definitions, read, apply });
  global.ShipCreatureStructured = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
