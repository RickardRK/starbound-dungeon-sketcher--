// WebGL2 batched drawer for pre-composed dungeon material-template tiles.
// The Canvas2D renderer remains the reference implementation and export path. This module only
// accelerates the visible template layer in the large-map viewport; callers fall back to Canvas2D
// whenever WebGL2, atlas packing or the current tile parameters are unsuitable.
(() => {
  'use strict';
  const MAX_ATLAS_SIDE = 4096;
  let canvas = null, gl = null, program = null, vao = null, cornerBuffer = null, instanceBuffer = null, atlasTexture = null;
  let uniforms = null, unavailable = false, contextLost = false, atlasReady = false;
  let atlasEntries = new Map(), atlasSources = new Map(), atlasW = 0, atlasH = 0;
  const stats = { draws: 0, atlasBuilds: 0, lastInstances: 0, lastAtlas: '0x0', unavailableReason: '' };

  function markUnavailable(reason) {
    unavailable = true; stats.unavailableReason = String(reason || 'WebGL2 unavailable');
  }
  function compile(type, source) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { markUnavailable(gl.getShaderInfoLog(shader) || 'shader compile failed'); gl.deleteShader(shader); return null; }
    return shader;
  }
  function init() {
    if (gl && !contextLost) return true;
    if (unavailable || contextLost) return false;
    try {
      canvas = document.createElement('canvas');
      gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
      if (!gl) { markUnavailable('WebGL2 context unavailable'); return false; }
      canvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); contextLost = true; atlasReady = false; atlasEntries = new Map(); atlasSources = new Map(); });
      const vs = compile(gl.VERTEX_SHADER, `#version 300 es
        layout(location = 0) in vec2 aCorner;
        layout(location = 1) in vec2 aPosition;
        layout(location = 2) in vec2 aSize;
        layout(location = 3) in vec4 aUv;
        uniform vec2 uViewport;
        out vec2 vUv;
        void main() {
          vec2 pixel = aPosition + aCorner * aSize;
          vec2 clip = pixel / uViewport * 2.0 - 1.0;
          gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
          vUv = vec2(mix(aUv.x, aUv.z, aCorner.x), mix(aUv.y, aUv.w, 1.0 - aCorner.y));
        }`);
      const fs = compile(gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float;
        uniform sampler2D uAtlas;
        in vec2 vUv;
        out vec4 outColor;
        void main() { outColor = texture(uAtlas, vUv); }`);
      if (!vs || !fs) return false;
      program = gl.createProgram(); gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
      gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { markUnavailable(gl.getProgramInfoLog(program) || 'shader link failed'); return false; }
      uniforms = { viewport: gl.getUniformLocation(program, 'uViewport'), atlas: gl.getUniformLocation(program, 'uAtlas') };
      vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      cornerBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(0, 0);
      instanceBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(1, 1);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 8); gl.vertexAttribDivisor(2, 1);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(3, 1);
      gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
      atlasTexture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, atlasTexture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      return true;
    } catch (err) { markUnavailable(err?.message || err); return false; }
  }
  function rebuildAtlas(canvases) {
    if (!init()) return false;
    const unique = new Map();
    for (const c of canvases || []) if (c && c.width > 0 && c.height > 0 && !unique.has(c)) unique.set(c, { canvas: c, w: c.width, h: c.height });
    const list = [...unique.values()].sort((a, b) => (b.h - a.h) || (b.w - a.w));
    if (!list.length) return false;
    const maxSide = Math.min(MAX_ATLAS_SIDE, Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || MAX_ATLAS_SIDE);
    const pad = 1; let x = pad, y = pad, rowH = 0, usedW = 0; const entries = new Map(), sources = new Map();
    for (const item of list) {
      if (item.w + pad * 2 > maxSide || item.h + pad * 2 > maxSide) return false;
      if (x + item.w + pad > maxSide) { x = pad; y += rowH + pad; rowH = 0; }
      if (y + item.h + pad > maxSide) return false;
      entries.set(item.canvas, { x, y, w: item.w, h: item.h }); sources.set(item.canvas, item);
      x += item.w + pad; rowH = Math.max(rowH, item.h); usedW = Math.max(usedW, x);
    }
    const w = Math.max(1, usedW), h = Math.max(1, y + rowH + pad);
    if (w > maxSide || h > maxSide) return false;
    try {
      const atlas = document.createElement('canvas'); atlas.width = w; atlas.height = h;
      const actx = atlas.getContext('2d'); if (!actx) return false;
      actx.imageSmoothingEnabled = false;
      for (const [source, rect] of entries) actx.drawImage(source, rect.x, rect.y);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, atlasTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
      atlasEntries = entries; atlasSources = sources; atlasW = w; atlasH = h; atlasReady = true;
      stats.atlasBuilds++; stats.lastAtlas = `${w}x${h}`; stats.lastInstances = 0;
      return true;
    } catch (_) { atlasReady = false; return false; }
  }
  function invalidateAtlas() { atlasReady = false; atlasEntries = new Map(); atlasSources = new Map(); }
  function draw(options) {
    if (!init() || contextLost) return null;
    const instances = Array.isArray(options?.instances) ? options.instances : [];
    if (!instances.length) return null;
    const width = Math.max(1, Math.round(Number(options.width) || 0)), height = Math.max(1, Math.round(Number(options.height) || 0));
    const dpr = Math.max(0.01, Number(options.dpr) || 1), offsetX = Number(options.offsetX) || 0, offsetY = Number(options.offsetY) || 0;
    if (canvas.width !== width) canvas.width = width; if (canvas.height !== height) canvas.height = height;
    let missing = !atlasReady;
    if (!missing) for (const item of instances) if (!atlasEntries.has(item.canvas)) { missing = true; break; }
    if (missing) {
      const sources = [];
      if (Array.isArray(options.sprites) && options.sprites.length) for (const source of options.sprites) sources.push(source);
      else for (const source of atlasSources.keys()) sources.push(source);
      for (const item of instances) sources.push(item.canvas);
      if (!rebuildAtlas(sources)) return null;
    }
    const data = new Float32Array(instances.length * 8);
    for (let i = 0; i < instances.length; i++) {
      const item = instances[i], rect = atlasEntries.get(item.canvas); if (!rect) return null;
      const at = i * 8;
      data[at] = item.x * dpr + offsetX; data[at + 1] = item.y * dpr + offsetY;
      data[at + 2] = item.w * dpr; data[at + 3] = item.h * dpr;
      data[at + 4] = rect.x / atlasW; data[at + 5] = 1 - (rect.y + rect.h) / atlasH;
      data[at + 6] = (rect.x + rect.w) / atlasW; data[at + 7] = 1 - rect.y / atlasH;
    }
    gl.viewport(0, 0, width, height);
    gl.disable(gl.SCISSOR_TEST); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.colorMask(true, true, true, true); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program); gl.uniform2f(uniforms.viewport, width, height); gl.uniform1i(uniforms.atlas, 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, atlasTexture);
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, instances.length);
    gl.bindVertexArray(null);
    stats.draws++; stats.lastInstances = instances.length; stats.lastAtlas = `${atlasW}x${atlasH}`;
    return canvas;
  }
  window.StarboundGpuTiles = {
    draw, invalidateAtlas,
    isAvailable: () => init(),
    stats: () => ({ webgl2: !!gl && !contextLost, unavailable, contextLost, atlasReady, atlasWidth: atlasW, atlasHeight: atlasH, atlasEntries: atlasEntries.size, maxAtlasSide: MAX_ATLAS_SIDE, ...stats })
  };
})();
