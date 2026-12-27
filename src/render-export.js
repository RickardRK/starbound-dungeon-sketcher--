// Shared UI/helpers for transparent PNG render export. Dungeon and ship each provide their own
// renderer through the callback passed to openRenderExportDialog.
(function () {
  'use strict';
  const MAX_SIDE = 16384, MAX_PIXELS = 48000000;
  let session = null, busy = false;
  const $ = (id) => document.getElementById(id);
  function clampInt(v, lo, hi) { return Math.max(lo, Math.min(hi, Math.round(Number(v) || 0))); }
  function cellRect(a, b, bounds) {
    const w = Math.max(1, Number(bounds?.w) || 0), h = Math.max(1, Number(bounds?.h) || 0);
    const x1 = clampInt(a.x, 0, w - 1), y1 = clampInt(a.y, 0, h - 1), x2 = clampInt(b.x, 0, w - 1), y2 = clampInt(b.y, 0, h - 1);
    return { x0: Math.min(x1, x2), y0: Math.min(y1, y2), x1: Math.max(x1, x2), y1: Math.max(y1, y2), w: Math.abs(x2 - x1) + 1, h: Math.abs(y2 - y1) + 1 };
  }
  function outputSize(rect, tileW, tileH, scale) {
    return { w: Math.max(1, Math.round(rect.w * (Number(tileW) || 8) * scale)), h: Math.max(1, Math.round(rect.h * (Number(tileH) || 8) * scale)) };
  }
  function validateSize(w, h) {
    if (!(w > 0 && h > 0)) return '导出尺寸无效。';
    if (w > MAX_SIDE || h > MAX_SIDE) return `导出尺寸 ${w}×${h} 超过单边上限 ${MAX_SIDE} px，请降低倍率或缩小框选。`;
    if (w * h > MAX_PIXELS) return `导出尺寸 ${w}×${h} 约 ${(w * h / 1e4).toFixed(0)} 万像素，超过安全上限 ${(MAX_PIXELS / 1e4).toFixed(0)} 万像素，请降低倍率或缩小框选。`;
    return '';
  }
  function drawSelection(ctx, rect, tileW, tileH, originX = 0, originY = 0, label = '') {
    const x = originX + rect.x0 * tileW, y = originY + rect.y0 * tileH, w = rect.w * tileW, h = rect.h * tileH;
    ctx.save();
    ctx.fillStyle = 'rgba(72, 205, 255, 0.16)'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#63dcff'; ctx.lineWidth = 2; ctx.setLineDash([7, 4]); ctx.strokeRect(x + 1, y + 1, Math.max(1, w - 2), Math.max(1, h - 2)); ctx.setLineDash([]);
    if (label) {
      ctx.font = '600 12px "Segoe UI", sans-serif'; const tw = ctx.measureText(label).width + 12;
      const lx = Math.max(originX + 2, Math.min(originX + 100000, x + 5)), ly = Math.max(originY + 4, y + 5);
      ctx.fillStyle = 'rgba(7, 19, 28, 0.9)'; ctx.fillRect(lx, ly, tw, 22); ctx.fillStyle = '#b7efff'; ctx.fillText(label, lx + 6, ly + 15);
    }
    ctx.restore();
  }
  function canvasToBlob(canvas) {
    return new Promise((resolve, reject) => { try { canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('浏览器无法编码该尺寸的 PNG（内存不足）')), 'image/png'); } catch (e) { reject(e); } });
  }
  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 3000);
  }
  function currentScale() { return Math.max(1, Number($('renderExportScale')?.value) || 1); }
  function updateDialog() {
    if (!session) return;
    const scale = currentScale();
    const size = outputSize(session.rect, session.tileW, session.tileH, scale);
    const err = validateSize(size.w, size.h);
    const dims = $('renderExportDims'); if (dims) dims.textContent = `${session.rect.w} × ${session.rect.h} 格（x ${session.rect.x0}–${session.rect.x1}, y ${session.rect.y0}–${session.rect.y1}） → ${size.w} × ${size.h} px`;
    const lit = !!session.supportsLights && !!$('renderExportLights')?.checked;
    const status = $('renderExportStatus'); if (status) status.textContent = err || `透明底 PNG · ${scale}× 像素倍率 · 只包含当前可见图层的画面，不包含网格、选框、碰撞/结构诊断叠层${lit ? ` · 已叠加光源（${$('renderExportLightTime')?.value === 'day' ? '白天' : '夜晚'}，仅作用于有画面的像素）` : ''}。`;
    const btn = $('renderExportConfirm'); if (btn) { btn.disabled = busy || !!err; btn.textContent = busy ? '渲染中…' : '导出 PNG'; }
  }
  function openDialog(opts) {
    session = opts;
    busy = false;
    const title = $('renderExportTitle'), intro = $('renderExportIntro'), sel = $('renderExportScale'), backdrop = $('renderExportBackdrop');
    if (title) title.textContent = opts.title || '导出渲染图';
    if (intro) intro.textContent = opts.intro || '';
    const lightRow = $('renderExportLightRow'), lightCb = $('renderExportLights'), lightTime = $('renderExportLightTime');
    if (lightRow) lightRow.hidden = !opts.supportsLights;
    if (lightCb) lightCb.checked = !!opts.supportsLights && opts.defaultLights !== false;
    if (lightTime) lightTime.value = opts.defaultLightTime === 'day' ? 'day' : 'night';
    if (sel) {
      const scales = Array.isArray(opts.scales) && opts.scales.length ? opts.scales : [1, 2, 4];
      sel.replaceChildren();
      for (const s of scales) { const o = document.createElement('option'); o.value = String(s); o.textContent = `${s}×（${s === 1 ? '原始像素' : s + ' 倍像素'}）`; sel.appendChild(o); }
      let preferred = Number(opts.defaultScale) || 1;
      if (!scales.includes(preferred)) preferred = scales[0];
      const prefSize = outputSize(opts.rect, opts.tileW, opts.tileH, preferred);
      if (validateSize(prefSize.w, prefSize.h)) preferred = scales[0];
      sel.value = String(preferred);
    }
    if (backdrop) backdrop.hidden = false;
    updateDialog();
  }
  function closeDialog() { const b = $('renderExportBackdrop'); if (b) b.hidden = true; session = null; busy = false; }
  function cancelDialog() { const s = session; closeDialog(); try { s?.onCancel?.(); } catch (_) {} }
  function reselectDialog() { const s = session; closeDialog(); try { s?.onReselect?.(); } catch (_) {} }
  async function confirmDialog() {
    if (!session || busy) return false;
    const s = session, scale = currentScale(), size = outputSize(s.rect, s.tileW, s.tileH, scale), err = validateSize(size.w, size.h);
    if (err) { updateDialog(); return false; }
    busy = true; updateDialog();
    const status = $('renderExportStatus'); if (status) status.textContent = '正在渲染透明底画布…';
    try {
      // Yield once so the dialog paints the busy state before heavy synchronous canvas work.
      await new Promise((r) => setTimeout(r, 30));
      const options = { lights: !!s.supportsLights && !!$('renderExportLights')?.checked, lightTime: $('renderExportLightTime')?.value === 'day' ? 'day' : 'night' };
      const canvas = await s.render(scale, size, options);
      if (!(canvas instanceof HTMLCanvasElement) || !canvas.width || !canvas.height) throw new Error('渲染器没有返回有效画布。');
      if (status) status.textContent = '正在编码 PNG…';
      await new Promise((r) => setTimeout(r, 0));
      const blob = await canvasToBlob(canvas), name = typeof s.fileName === 'function' ? s.fileName(scale, canvas, options) : (s.fileName || 'render.png');
      downloadBlob(blob, name);
      closeDialog();
      try { s.onExported?.({ scale, width: canvas.width, height: canvas.height, name, bytes: blob.size }); } catch (_) {}
      return true;
    } catch (e) {
      busy = false;
      if (status) status.textContent = `导出失败：${e?.message || e}`;
      updateDialog();
      return false;
    }
  }
  document.addEventListener('DOMContentLoaded', () => {
    $('renderExportScale')?.addEventListener('change', updateDialog);
    $('renderExportLights')?.addEventListener('change', updateDialog);
    $('renderExportLightTime')?.addEventListener('change', updateDialog);
    $('renderExportConfirm')?.addEventListener('click', confirmDialog);
    $('renderExportCancel')?.addEventListener('click', cancelDialog);
    $('renderExportClose')?.addEventListener('click', cancelDialog);
    $('renderExportReselect')?.addEventListener('click', reselectDialog);
    $('renderExportBackdrop')?.addEventListener('click', (e) => { if (e.target === $('renderExportBackdrop')) cancelDialog(); });
  });
  window.StarboundRenderExport = { MAX_SIDE, MAX_PIXELS, cellRect, outputSize, validateSize, drawSelection, canvasToBlob, downloadBlob, openDialog, closeDialog, cancelDialog, reselectDialog, confirmDialog, isOpen: () => !!session, getSession: () => session, updateDialog };
})();
