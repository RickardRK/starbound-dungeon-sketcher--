// Pure static-frame clip sampling for extracted vanilla monster sprites (no DOM).
(function (global) {
  'use strict';
  function frameAt(def, timeMs, clipName = '') {
    if (!def || typeof def !== 'object') return null;
    const clips = def.clips && typeof def.clips === 'object' ? def.clips : null;
    const clip = clips && ((clipName && clips[clipName]) || clips[def.defaultClip] || clips.idle || Object.values(clips).find((c) => c && Array.isArray(c.frames) && c.frames.length));
    if (!clip || !Array.isArray(clip.frames) || !clip.frames.length) return { sx: Number(def.sx) || 0, sy: Number(def.sy) || 0, frame: def.frame || '', index: 0 };
    const ms = Math.max(0, Number(timeMs) || 0), frameMs = Math.max(20, Number(clip.frameMs) || 120), index = Math.floor(ms / frameMs) % clip.frames.length, f = clip.frames[index];
    return { sx: Number(f.sx) || 0, sy: Number(f.sy) || 0, frame: f.name || '', index };
  }
  function clipsOf(def) { return def && def.clips && typeof def.clips === 'object' ? Object.keys(def.clips) : []; }
  const api = Object.freeze({ frameAt, clipsOf });
  global.ShipCreatureAnimation = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
