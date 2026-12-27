// Pure ship light-source projection/occlusion math (no DOM). Preview/export provide coordinate mappers.
(function (global) {
  'use strict';
  function collect(ship, showObjects, profileFn, project) {
    if (!ship || !showObjects || typeof profileFn !== 'function') return [];
    const lights = [], H = ship.height;
    for (const e of ship.entities || []) {
      if (e.type !== 'ObjectEntity' || !e.name || !Number.isFinite(Number(e.x)) || !Number.isFinite(Number(e.y))) continue;
      const prof = profileFn(e.name); if (!prof) continue;
      const ois = Array.isArray(prof.ois) ? prof.ois : [], oi = Number(e.orientationIndex);
      const pose = ois[Number.isInteger(oi) && oi >= 0 && oi < ois.length ? oi : 0] || [0, 0, 0];
      const wx = Number(e.x) + pose[0] + 0.5, wy = Number(e.y) + pose[1] + 0.5;
      let beamLimit = Infinity;
      if (prof.point && prof.pointBeam > 0.0001) {
        // Fast preview/export occlusion: first blocking tile along world-space beam direction.
        const a = Number(pose[2] || 0) * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a), sx = wx, sy = wy;
        const maxTiles = Math.min(56, 10 + 24 * Math.max(prof.c[0], prof.c[1], prof.c[2]) / 255 + 2);
        for (let d = 0.65; d <= maxTiles; d += 0.25) {
          const tx = Math.floor(sx + dx * d), ty = Math.floor(sy + dy * d);
          let blocked = tx < 0 || ty < 0 || tx >= ship.width || ty >= ship.height;
          if (!blocked) { const cv = ship.collision ? ship.collision[ty * ship.width + tx] : 1; blocked = cv === 0 || cv >= 3; }
          if (blocked) { beamLimit = d; break; }
        }
      }
      lights.push({ x: project.x(wx), y: project.y(wy), color: prof.c, point: !!prof.point, pointBeam: prof.pointBeam || 0, beamAmbience: prof.beamAmbience || 0, beamAngle: pose[2] || 0, beamLimit });
    }
    return lights;
  }
  const api = Object.freeze({ collect }); global.ShipLightProjector = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
