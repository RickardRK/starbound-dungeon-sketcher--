// Pure ship entity field model (no DOM, no binary I/O).
// Keeps the type-specific diskStore position paths in one place so serializer, viewer and future
// vanilla creature templates cannot silently diverge.
(function (global) {
  'use strict';
  const ENTITY_TYPES = Object.freeze(['ObjectEntity', 'MonsterEntity', 'NpcEntity', 'StagehandEntity', 'VehicleEntity', 'ItemDropEntity']);
  const NON_OBJECT_TYPES = Object.freeze(['MonsterEntity', 'NpcEntity', 'StagehandEntity', 'VehicleEntity', 'ItemDropEntity']);
  const TYPE_SET = new Set(ENTITY_TYPES), NON_OBJECT_SET = new Set(NON_OBJECT_TYPES);

  function isEntityType(type) { return TYPE_SET.has(type); }
  function isNonObjectType(type) { return NON_OBJECT_SET.has(type); }

  function getPosition(data, type) {
    if (!data || typeof data !== 'object') return null;
    let p = null;
    if (type === 'ObjectEntity') p = data.tilePosition;
    else if (type === 'MonsterEntity') p = data.movementState && data.movementState.position;
    else if (type === 'NpcEntity') p = data.movementController && data.movementController.position;
    else if (type === 'VehicleEntity') p = data.state && data.state.movement && data.state.movement.position;
    else if (type === 'StagehandEntity' || type === 'ItemDropEntity') p = data.position;
    if (!Array.isArray(p) || p.length < 2) return null;
    const x = Number(p[0]), y = Number(p[1]);
    return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
  }

  // Mutates data in place. ObjectEntity.tilePosition stays integer-only; creature/drop world
  // positions are float coordinates. Monster scriptStorage.spawnPosition is kept in sync when the
  // fixture/type carries one, so respawn does not jump back to the original sample position.
  function setPosition(data, type, x, y) {
    if (!data || typeof data !== 'object') throw new Error(`${type || 'Entity'} 缺少 data`);
    x = Number(x); y = Number(y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('实体位置必须是有限数字');
    if (type === 'ObjectEntity') {
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > 65535 || y > 65535) throw new Error('tile 坐标必须是 0–65535 整数');
      data.tilePosition = [x, y]; return data;
    }
    if (!NON_OBJECT_SET.has(type)) throw new Error(`暂不支持移动 ${type || '(未知类型)'}`);
    const put = (obj, key, label) => { if (!obj || typeof obj !== 'object') throw new Error(`${type} 缺少 ${label}`); obj[key] = [x, y]; };
    if (type === 'MonsterEntity') {
      put(data.movementState, 'position', 'movementState');
      if (data.scriptStorage && Array.isArray(data.scriptStorage.spawnPosition)) data.scriptStorage.spawnPosition = [x, y];
    } else if (type === 'NpcEntity') put(data.movementController, 'position', 'movementController');
    else if (type === 'StagehandEntity') put(data, 'position', 'position');
    else if (type === 'VehicleEntity') put(data.state && data.state.movement, 'position', 'state.movement');
    else if (type === 'ItemDropEntity') put(data, 'position', 'position');
    return data;
  }

  function sectorGrid(x, y) {
    x = Number(x); y = Number(y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) return null;
    const rx = Math.floor(x / 32), ry = Math.floor(y / 32);
    if (rx > 65535 || ry > 65535) return null;
    return [rx, ry];
  }
  function sectorKeyAt(x, y) {
    const g = sectorGrid(x, y); if (!g) return null;
    return '02' + g[0].toString(16).padStart(4, '0') + g[1].toString(16).padStart(4, '0');
  }
  function sectorBytesAt(x, y) {
    const g = sectorGrid(x, y); if (!g) return null;
    return Uint8Array.of(2, (g[0] >> 8) & 255, g[0] & 255, (g[1] >> 8) & 255, g[1] & 255);
  }

  const api = Object.freeze({ ENTITY_TYPES, NON_OBJECT_TYPES, isEntityType, isNonObjectType, getPosition, setPosition, sectorGrid, sectorKeyAt, sectorBytesAt });
  global.ShipEntityModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
