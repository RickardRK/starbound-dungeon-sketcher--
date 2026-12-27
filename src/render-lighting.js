// Shared light-preview renderer for dungeon and ship modes.
// Source data: original object lightColor / lightPosition / beamAngle / pointLight /
// pointBeam / beamAmbience. This is a fast canvas preview (not a port of the full
// cellular shadow-casting lightmap): additive colored glows, directional beams and
// multiplicative-looking night dimming. Each mode owns its own projection and object list.
(function () {
  'use strict';
  const profiles = window.STARBOUND_OBJECT_LIGHT_PROFILES || {};
  const colors = window.STARBOUND_OBJECT_LIGHTS || {};
  function profile(name) {
    const key = String(name || '').replace(/_orientation\d+$/i, '').toLowerCase();
    return profiles[key] || null;
  }
  function color(name) {
    const key = String(name || '').replace(/_orientation\d+$/i, '').toLowerCase();
    return profiles[key]?.c || colors[key]?.c || null;
  }
  function rgba(c, a) { return `rgba(${Math.max(0, Math.min(255, Math.round(c[0])))}, ${Math.max(0, Math.min(255, Math.round(c[1])))}, ${Math.max(0, Math.min(255, Math.round(c[2])))}, ${Math.max(0, Math.min(1, a))})`; }

  function draw(ctx, opts) {
    const lights = Array.isArray(opts.lights) ? opts.lights : [];
    const tileW = Math.max(1, Number(opts.tileW) || 8), tileH = Math.max(1, Number(opts.tileH) || tileW);
    const night = opts.time !== 'day';
    const bounds = opts.bounds || { x: 0, y: 0, w: ctx.canvas.width, h: ctx.canvas.height };
    const yAxisUp = opts.yAxisUp !== false;
    ctx.save();
    // Darken the rendered scene first. During export this function is not called, so PNG alpha is untouched.
    ctx.globalCompositeOperation = 'source-over';
    if (opts.darken !== false) {
      ctx.fillStyle = night ? 'rgba(3, 7, 18, 0.52)' : 'rgba(255, 232, 188, 0.025)';
      ctx.fillRect(bounds.x, bounds.y, bounds.w, bounds.h);
    }
    ctx.globalCompositeOperation = 'screen';
    // Many ship fixtures contain hundreds/thousands of lights. Native lighting combines spread
    // lights with max-like saturation and only adds points additively, so naive per-light additive
    // glows blow out to flat white. Normalize each family by density; a lone dungeon light keeps 1x.
    const pointCount = lights.reduce((n, L) => n + (L && L.point && !L.off ? 1 : 0), 0);
    const spreadCount = lights.reduce((n, L) => n + (L && !L.point && !L.off ? 1 : 0), 0);
    const pointScale = Math.min(1, Math.sqrt(36 / Math.max(36, pointCount)));
    const spreadScale = Math.min(1, Math.sqrt(72 / Math.max(72, spreadCount)));
    let drawn = 0;
    for (const L of lights) {
      if (!L || L.off) continue;
      const c = L.color; if (!c || c.length < 3) continue;
      const strength = Math.max(c[0], c[1], c[2]) / 255; if (!(strength > 0.002)) continue;
      const px = L.x, py = L.y;
      const point = !!L.point;
      const beam = Math.max(0, Number(L.pointBeam) || 0);
      const ambience = Math.max(0, Math.min(1, Number(L.beamAmbience) || 0));
      // Spread lights: original spread radius is bounded by spreadMaxAir; point lights reach farther
      // but lose energy faster (pointMaxAir/pointMaxObstacle). Keep the preview readable while using
      // the real color/position and a smaller radius for spread sources.
      const radius = point ? tileW * (4 + 12 * strength) : tileW * (3.0 + 7.2 * strength);
      const density = point ? pointScale : spreadScale;
      const baseAlpha = (night ? 0.32 : 0.055) * (0.42 + 0.58 * strength) * density;
      const haloAlpha = point ? baseAlpha * (beam > 0.0001 ? 0.34 + 0.32 * ambience : 0.72) : baseAlpha;
      const grad = ctx.createRadialGradient(px, py, Math.max(0.01, radius * 0.02), px, py, radius);
      grad.addColorStop(0, rgba(c, haloAlpha));
      grad.addColorStop(0.32, rgba(c, haloAlpha * 0.58));
      grad.addColorStop(0.68, rgba(c, haloAlpha * 0.20));
      grad.addColorStop(1, rgba(c, 0));
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(px, py, radius, 0, Math.PI * 2); ctx.fill();
      drawn++;
      if (point && beam > 0.0001) {
        // Object lightSources: beamDirection = rotate((1,0), beamAngle); increasing pointBeam
        // narrows the cone via the 1 - dot(direction, beamDirection) term. World angle is CCW in a
        // y-up system; canvas y points down, so negate for normal (flipY) views.
        const halfAngle = Math.max(0.10, Math.min(1.15, Math.acos(Math.max(-1, Math.min(1, 1 - 1 / beam)))));
        let range = tileW * (10 + 24 * strength);
        if (Number.isFinite(L.beamLimit)) range = Math.min(range, Math.max(tileW * 0.35, tileW * L.beamLimit));
        const angle = yAxisUp ? -Number(L.beamAngle || 0) * Math.PI / 180 : Number(L.beamAngle || 0) * Math.PI / 180;
        const ba = (night ? 0.46 : 0.07) * (1 - ambience * 0.72) * (0.45 + 0.55 * strength) * density;
        ctx.save(); ctx.translate(px, py); ctx.rotate(angle);
        const bg = ctx.createRadialGradient(0, 0, Math.max(0.01, range * 0.01), 0, 0, range);
        bg.addColorStop(0, rgba(c, ba));
        bg.addColorStop(0.35, rgba(c, ba * 0.62));
        bg.addColorStop(0.72, rgba(c, ba * 0.24));
        bg.addColorStop(1, rgba(c, 0));
        ctx.fillStyle = bg;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, range, -halfAngle, halfAngle); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
    return { lights: drawn, night };
  }
  // Apply the same light preview to an already-rendered transparent artwork canvas.
  // OSB's renderer multiplies lightning into world drawables only; keeping empty transparent
  // pixels transparent here is the export analogue of that rule. We darken only existing alpha,
  // draw glows on a separate transparent overlay, then mask back with the original artwork alpha.
  function applyToCanvas(canvas, opts) {
    if (!canvas || !opts || !Array.isArray(opts.lights) || !opts.lights.length) return { applied: false, lights: 0 };
    const ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
    // Save exact original alpha. Canvas blend operations can round partial alpha values by ±1;
    // restore them explicitly after compositing so the transparent export keeps a bit-exact mask.
    let original = ctx.getImageData(0, 0, w, h).data, originalAlpha = new Uint8Array(w * h);
    for (let i = 0, p = 3; i < originalAlpha.length; i++, p += 4) originalAlpha[i] = original[p];
    original = null; // release the RGBA snapshot before allocating the second full ImageData
    ctx.save(); ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = opts.time === 'day' ? 'rgba(255,232,188,0.025)' : 'rgba(3,7,18,0.52)';
    ctx.fillRect(0, 0, w, h); ctx.restore();
    const overlay = document.createElement('canvas'); overlay.width = w; overlay.height = h; const octx = overlay.getContext('2d');
    const result = draw(octx, { ...opts, bounds: opts.bounds || { x: 0, y: 0, w, h }, darken: false });
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(overlay, 0, 0); ctx.restore();
    const finalImage = ctx.getImageData(0, 0, w, h), f = finalImage.data;
    for (let i = 0, p = 0; p < f.length; i++, p += 4) {
      const a = originalAlpha[i]; f[p + 3] = a;
      if (a === 0) { f[p] = 0; f[p + 1] = 0; f[p + 2] = 0; }
    }
    ctx.putImageData(finalImage, 0, 0);
    return { applied: result.lights > 0, lights: result.lights };
  }
  window.StarboundLightPreview = { profile, color, rgba, draw, applyToCanvas };
})();
