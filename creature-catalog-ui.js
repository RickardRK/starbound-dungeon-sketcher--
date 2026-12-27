// Read-only vanilla creature catalog browser. Uses metadata/real extracted static sprites only;
// intentionally cannot create shipworld entities until legal per-type templates exist.
(function (global) {
  'use strict';
  const doc = global.document; if (!doc) return;
  const LABELS = { monsters: 'Monster', npcs: 'NPC', vehicles: 'Vehicle', stagehands: 'Stagehand' };
  let root, body, tabs, search, spritesOnly, stat, more, state = { kind: 'monsters', query: '', spritesOnly: false, limit: 48 }, built = false;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function ensureDom() {
    if (built) return; built = true; root = doc.createElement('div'); root.id = 'creatureCatalogOverlay'; root.className = 'creature-catalog-overlay'; root.hidden = true;
    root.innerHTML = `<section class="creature-catalog-dialog" role="dialog" aria-modal="true" aria-label="原版生物目录"><header class="creature-catalog-head"><div><h2>原版生物目录 <small>只读预览</small></h2><p>目录来自原版解包定义。带图的 Monster 显示真实提取帧；当前只能浏览，不能据此凭空生成 shipworld 实体。</p></div><button type="button" class="creature-catalog-close" aria-label="关闭">×</button></header><div class="creature-catalog-controls"><div class="creature-catalog-tabs"></div><input type="search" placeholder="搜索 id / type / behavior / categories…" aria-label="搜索生物目录" /><label><input type="checkbox" /> 只看有真实精灵</label></div><div class="creature-catalog-stat"></div><div class="creature-catalog-grid"></div><div class="creature-catalog-foot"><button type="button" class="creature-catalog-more" hidden>显示更多</button></div></section>`;
    doc.body.appendChild(root); tabs = root.querySelector('.creature-catalog-tabs'); body = root.querySelector('.creature-catalog-grid'); search = root.querySelector('input[type="search"]'); spritesOnly = root.querySelector('input[type="checkbox"]'); stat = root.querySelector('.creature-catalog-stat'); more = root.querySelector('.creature-catalog-more');
    for (const kind of global.CreatureCatalogQuery.KINDS) { const b = doc.createElement('button'); b.type = 'button'; b.dataset.kind = kind; b.textContent = LABELS[kind]; b.onclick = () => { state.kind = kind; state.limit = 48; render(); }; tabs.appendChild(b); }
    root.querySelector('.creature-catalog-close').onclick = close; root.addEventListener('mousedown', (e) => { if (e.target === root) close(); }); root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    search.oninput = () => { state.query = search.value; state.limit = 48; render(); }; spritesOnly.onchange = () => { state.spritesOnly = spritesOnly.checked; state.limit = 48; render(); }; more.onclick = () => { state.limit += 48; render(); };
  }
  function render() {
    ensureDom(); const Q = global.CreatureCatalogQuery, all = Q.list(state.kind), rows = Q.list(state.kind, { query: state.query, withSpritesOnly: state.spritesOnly });
    for (const b of tabs.children) b.classList.toggle('active', b.dataset.kind === state.kind);
    stat.textContent = `${LABELS[state.kind]}：显示 ${Math.min(rows.length, state.limit)} / 匹配 ${rows.length} / 目录共 ${all.length} · 目录元数据不伪装为完整可写实体模板`;
    body.innerHTML = rows.slice(0, state.limit).map((r) => {
      let thumb = '<div class="creature-catalog-noimg">尚无提取精灵</div>';
      if (r.sprite) { const s = r.sprite, sc = Math.max(1, Math.min(4, Math.floor(72 / Math.max(s.fw, s.fh)))), w = s.fw * sc, h = s.fh * sc, img = s.img; thumb = `<div class="creature-catalog-thumb" style="width:${w}px;height:${h}px;background-image:url('${esc(img)}');background-size:${s.sheet.width * sc}px ${s.sheet.height * sc}px;background-position:-${s.sx * sc}px -${s.sy * sc}px"></div>`; }
      const clips = r.sprite ? global.ShipCreatureAnimation?.clipsOf(r.sprite) || [] : [], statusBadge = r.experimentalComposite ? '<span class="cc-badge">多部件静态合成（实验）</span>' : `<span class="cc-badge ${r.partial ? '' : 'ok'}">${r.partial ? '基础躯干（不含附加层）' : (r.animated ? '真实动画' : '真实静态帧')}</span>`, badges = r.sprite ? `${statusBadge}<span class="cc-badge">${clips.length} clips</span>${r.partial ? `<span class="cc-badge muted" title="未合成: ${esc(r.omittedLayers.join(', '))}">部分层</span>` : ''}` : '<span class="cc-badge muted">仅元数据</span>';
      return `<article class="creature-catalog-card"><div class="creature-catalog-art">${thumb}</div><div class="creature-catalog-meta"><h3>${esc(r.id)}</h3><div class="cc-badges">${badges}</div><p>${esc(r.kind === 'monsters' ? (r.behavior || '未标注 behavior') : (r.kind === 'stagehands' ? 'Stagehand 脚本定义' : r.baseType ? 'baseType: ' + r.baseType : '来源定义'))}</p><code title="${esc(r.sourceFile)}">${esc(r.sourceFile)}</code></div></article>`;
    }).join('') || '<div class="creature-catalog-empty">没有匹配项。</div>'; more.hidden = rows.length <= state.limit;
  }
  function open() { ensureDom(); root.hidden = false; render(); search.focus(); }
  function close() { if (root) root.hidden = true; }
  global.CreatureCatalogUI = { open, close, isOpen: () => !!root && !root.hidden, render };
  function bindButtons() { for (const id of ['shipCreatureCatalogBtn', 'dungeonCreatureCatalogBtn']) { const b = doc.getElementById(id); if (b && !b.dataset.ccBound) { b.dataset.ccBound = '1'; b.addEventListener('click', open); } } }
  doc.addEventListener('DOMContentLoaded', bindButtons);
  if (doc.readyState !== 'loading') bindButtons();
})(typeof window !== 'undefined' ? window : globalThis);
