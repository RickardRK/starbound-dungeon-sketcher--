/* Browser-side automatic black-tech art decoder for arbitrary shipworlds.
 * Requires ship-image-directives.js (offline OSB ImageProcessing port), http(s) serving
 * (fetch cannot read file://), and shipworld document entity summaries.
 * Covers the same custom-art families the editor renders:
 *   ObjectEntity.parameters.color, MonsterEntity body.idle image, ItemDropEntity inventoryIcon.
 */
(function(root){
'use strict';
const API = root.ShipImageDirectives;
if (!API) { console.warn('ShipAutoArt: ShipImageDirectives missing'); return; }
const fullCache = new Map(), refCache = new Map();
function norm(p){ return String(p).replace(/\\/g,'/'); }
function urlFor(p){
  p = norm(p);
  if (/^(data:|blob:|https?:|reference\/)/.test(p)) return p;
  if (p.startsWith('/objects/')) return 'reference/vanilla-objects/' + p.slice('/objects/'.length);
  if (p === '/assetmissing.png') return 'reference/vanilla-objects/assetmissing.png';
  if (p.startsWith('/')) return p.slice(1);
  return p;
}
async function loadFull(p){
  p = norm(p);
  if (fullCache.has(p)) return fullCache.get(p);
  const pr = (async () => {
    const url = urlFor(p);
    try { const res = await fetch(url); if (res.ok) { const img = await API.decodePng(await res.arrayBuffer()); return {img, url}; } } catch(e) {}
    const ma = root.ShipModAssets;
    if (ma) { try { const img = await ma.loadImage(p); if (img) return {img, url:null}; } catch(e) {} }
    const bi = root.SHIP_VANILLA_SHIP_IMAGES && (root.SHIP_VANILLA_SHIP_IMAGES[p] || root.SHIP_VANILLA_SHIP_IMAGES[p.toLowerCase()]);
    if (bi) { try { const br = await fetch(bi); if (br.ok) { const img = await API.decodePng(await br.arrayBuffer()); return {img, url:null}; } } catch(e) {} }
    throw new Error('asset not found: ' + p);
  })();
  fullCache.set(p, pr);
  try { return await pr; } catch (e) { fullCache.delete(p); throw e; }
}
function cropEngine(img, rect){ // frameRect is top-down [xMin,yMin,xMax,yMax]; engine data is bottom-up
  const [x0,y0t,x1,y1t] = rect, w = x1-x0, h = y1t-y0t, ye = img.h - y1t;
  const data = new Uint8Array(w*h*4);
  for (let y=0; y<h; y++) data.set(img.data.subarray(((ye+y)*img.w+x0)*4, ((ye+y)*img.w+x0+w)*4), y*w*4);
  return {w,h,data};
}
async function getImage(name){
  name = norm(name);
  if (refCache.has(name)) return refCache.get(name);
  const ci = name.indexOf(':');
  const base = ci >= 0 ? name.slice(0,ci) : name;
  const frame = ci >= 0 ? name.slice(ci+1) : '';
  const pr = (async () => {
    const {img,url} = await loadFull(base);
    if (!frame) return img;
    const framesPath = base.replace(/\.png$/i, '.frames');
    const defFrames = framesPath.slice(0, framesPath.lastIndexOf('/')+1) + 'default.frames';
    let spec = null;
    async function tryJson(pth, urlp) { if (urlp) { try { const fr = await fetch(urlp); if (fr.ok) return await fr.json(); } catch(e) {} } if (root.ShipModAssets) { try { const x = await root.ShipModAssets.loadJson(pth); if (x) return x; } catch(e) {} } return null; }
    spec = await tryJson(framesPath, url ? url.replace(/\.png$/i, '.frames') : null);
    if (!spec) spec = await tryJson(defFrames, url ? url.replace(/[^/]+$/, 'default.frames') : null);
    if (!spec) throw new Error('missing frames for ' + name);
    let rect = API.frameRectOf(spec, frame);
    if (!rect) { const mm = /^(.*)\.0$/.exec(frame); if (mm) rect = API.frameRectOf(spec, mm[1] + '.default') || API.frameRectOf(spec, mm[1]); }
    if (!rect) rect = API.firstFrameRectOf(spec);
    if (!rect) throw new Error('no frame ' + frame + ' for ' + name);
    return cropEngine(img, rect);
  })();
  refCache.set(name, pr);
  try { return await pr; } catch(e){ refCache.delete(name); throw e; }
}
async function decodeOps(baseName, ds){
  const ops = API.parseOperations(ds);
  const refs = {};
  for (const op of ops) if (op.refs) for (const n of op.refs) if (!(n in refs)) refs[n] = await getImage(n);
  const base = await getImage(baseName);
  return API.processOperations(ops, {w:base.w, h:base.h, data:base.data.slice()}, refs);
}
function topDown(img){
  const d = new Uint8ClampedArray(img.w*img.h*4);
  for (let y=0; y<img.h; y++) d.set(img.data.subarray((img.h-1-y)*img.w*4, (img.h-y)*img.w*4), y*img.w*4);
  return d;
}
function toDataUrl(img){
  const c = document.createElement('canvas'); c.width = img.w; c.height = img.h;
  const ctx = c.getContext('2d'); const id = new ImageData(topDown(img), img.w, img.h); ctx.putImageData(id,0,0);
  return c.toDataURL('image/png');
}
function alphaOver(dst, dw, src, ox, oy){
  for (let y=0; y<src.h; y++) for (let x=0; x<src.w; x++){
    const si=(y*src.w+x)*4, dx=x+ox, dy=y+oy; if(dx<0||dy<0||dx>=dw||dy>=dst.h) continue; const di=(dy*dw+dx)*4;
    const sa=src.data[si+3]/255, da=dst.data[di+3]/255; const oa=sa+da*(1-sa); if(oa<=0) continue;
    for(let c=0;c<3;c++) dst.data[di+c]=Math.round((src.data[si+c]*sa + dst.data[di+c]*da*(1-sa))/oa);
    dst.data[di+3]=Math.round(oa*255);
  }
}
function objectArtEntry(e, art){
  if (!art || !art.objects || !e || !e.name) return null;
  const rec = art.objects[String(e.name).toLowerCase()]; if (!rec) return null;
  const idx = Number(e.orientationIndex); let o = Number.isInteger(idx) ? rec.o[idx] : null;
  if (o == null) o = rec.o.find(Boolean) || null;
  if (o && (o.layersL || o.layersR)) { const dir=String(e.direction||'').toLowerCase(); o = dir==='left' ? (o.layersL||o.layersR) : (o.layersR||o.layersL); }
  return o;
}
async function readRawEntities(lib, source){
  const db = new lib.BTreeDB5(source.bytes);
  const out=[];
  for (const ek of source.entityKeys){
    let data; try { data = await lib.inflateZlib(db.getBytes(ek.key)); } catch(e) { continue; }
    const r = new lib.Reader(data); let n; try { n = r.varint(); } catch(e) { continue; }
    for (let i=0;i<n;i++){
      let v; try { v = lib.readVersionedJSON(r); } catch(e) { break; }
      const d = v.data || {}; const pos = d.tilePosition || d.position || d.movementState?.position || d.movementController?.position || d.state?.movement?.position || null;
      out.push({type:v.name, data:d, x:pos ? pos[0] : null, y: pos ? pos[1] : null});
    }
  }
  return out;
}

async function decodeShip(doc, source){
  const lib = root.ShipWorldLib, warnings=[], stats={scanned:0, decoded:0, failed:0, byType:{}};
  if (!lib || !source) throw new Error('no raw entity source');
  const raws = await readRawEntities(lib, source); stats.scanned = raws.length;
  const art = root.STARBOUND_SHIP_OBJECT_ART; const bindings={};
  const add = (e, img, kind, extra={}) => {
    const key = e.type + '|' + String(e.name||'').toLowerCase() + '@' + e.x + ',' + e.y;
    bindings[key] = Object.assign({img:toDataUrl(img), fw:img.w, fh:img.h, kind, verified:true, verification:'offline-js-osb-port'}, extra);
    stats.decoded++; stats.byType[kind]=(stats.byType[kind]||0)+1;
  };
  for (const r of raws){
    const d = r.data, t = r.type, e = {type:t, name:d.name||'', x:r.x, y:r.y, orientationIndex:d.orientationIndex, direction:d.direction};
    try {
      if (t === 'ObjectEntity'){
        const c = d.parameters && d.parameters.color;
        if (typeof c === 'string' && c.indexOf('?') >= 0 && e.name && e.x != null){
          const oo = objectArtEntry(e, art);
          if (oo && oo.layers && oo.layers.length && oo.layers[0].img){
            const img = await decodeOps(oo.layers[0].img, c.startsWith('?') ? c : '?' + c.replace(/^[^?]*\?/, ''));
            add(e, img, 'object');
          } else { warnings.push('ObjectEntity ' + e.name + ': no base art in ship-object-art'); }
        }
      } else if (t === 'MonsterEntity'){
        const s = d.monsterVariant?.uniqueParameters?.animationCustom?.animatedParts?.parts?.body?.partStates?.body?.idle?.properties?.image;
        if (typeof s === 'string' && s.includes(':') && e.x != null){
          const ci=s.indexOf(':'); const img = await decodeOps(s.slice(0,ci), s.slice(ci+1));
const _up = d.monsterVariant?.uniqueParameters || {}; const _bp = _up.animationCustom?.animatedParts?.parts?.body?.properties || {}; const _off = Array.isArray(_bp.offset) ? _bp.offset : [0, 0]; const _sc = Number(_up.scale);
const _facing = d.movementState?.facingDirection || d.direction || '';
add(e, img, 'monster', { offsetX: Number(_off[0]) || 0, offsetY: Number(_off[1]) || 0, scale: Number.isFinite(_sc) && _sc > 0 ? _sc : 1, flip: ((_facing === 'left') !== !!d.monsterVariant?.reversed) });
        }
      } else if (t === 'ItemDropEntity'){
        const icons = d.item?.content?.parameters?.inventoryIcon;
        if (Array.isArray(icons) && icons.length && e.x != null){
          const layers=[];
          for (const ic of icons){
            const s = ic && ic.image; if (typeof s !== 'string') throw new Error('inventoryIcon missing image');
            const qi = s.indexOf('?'); const base = qi >= 0 ? s.slice(0,qi) : s; const ds = qi >= 0 ? s.slice(qi) : '';
            const img = ds ? await decodeOps(base, ds) : await getImage(base);
            const pos = Array.isArray(ic.position) ? ic.position : [0,0];
            const x = Math.round(Number(pos[0])||0), y = Math.round(Number(pos[1])||0);
            layers.push({img, x, y});
          }
          let minX=0,minY=0,maxX=0,maxY=0;
          for(const l of layers){ minX=Math.min(minX,l.x); minY=Math.min(minY,l.y); maxX=Math.max(maxX,l.x+l.img.w); maxY=Math.max(maxY,l.y+l.img.h); }
          const comp={w:maxX-minX,h:maxY-minY,data:new Uint8Array((maxX-minX)*(maxY-minY)*4)};
          for(const l of layers){ const td={w:l.img.w,h:l.img.h,data:topDown(l.img)}; alphaOver(comp,comp.w,td,l.x-minX, (maxY-(l.y+td.h))); }
          add(e, comp, 'itemdrop');
        }
      }
    } catch(err){ stats.failed++; if (warnings.length<25) warnings.push(t + ' ' + (e.name||'') + '@' + e.x + ',' + e.y + ': ' + (err && err.message || err)); }
  }
  stats.warnings = warnings;
  return {bindings, stats};
}
function walkDirectiveStrings(v, cb, path, depth){
  if (depth>16) return;
  if (typeof v === 'string') { if (v.length > 20 && v.indexOf('?') >= 0) cb(v, path); return; }
  if (Array.isArray(v)) { for(let i=0;i<v.length;i++) walkDirectiveStrings(v[i], cb, path+'['+i+']', depth+1); return; }
  if (v && typeof v === 'object') { for(const k of Object.keys(v)) walkDirectiveStrings(v[k], cb, path ? path+'.'+k : k, depth+1); }
}
async function analyzeDependencies(source){
  const lib = root.ShipWorldLib; const van = root.STARBOUND_VANILLA_ASSET_PATHS || new Set();
  if (!lib) throw new Error('no ShipWorldLib');
  const raws = await readRawEntities(lib, source);
  const missingAbs = new Map(), missingRel = new Map(); let vanillaHits = 0, directiveStrings = 0, modHits = 0;
  function addAbs(p, info){ if (!p || !van) return; if (p.indexOf('/assetmissing') >= 0 || van.has(p)) { vanillaHits++; return; } if (root.ShipModAssets && root.ShipModAssets.has(p)) { modHits++; return; } if (!missingAbs.has(p)) missingAbs.set(p, new Set()); missingAbs.get(p).add(info); }
  for (const r of raws) {
    const d = r.data, info = (r.type + ' ' + (d.name || '') + ' @' + r.x + ',' + r.y);
    walkDirectiveStrings(d, (v, path) => {
      directiveStrings++;
      const q = v.indexOf('?'); const base = v.slice(0, q).trim();
      if (base && !/\s/.test(base)) {
        const p = base.split(':')[0];
        if (p.startsWith('/')) addAbs(p, info);
        else if (/\.(?:png|frames|animation|particle|monsterpart)$/i.test(p)) { if (!missingRel.has(p)) missingRel.set(p, new Set()); missingRel.get(p).add(info); }
      }
      let ops; try { ops = API.parseOperations(v.slice(q)); } catch(e) { return; }
      for (const op of ops) if (op.refs) for (const ref of op.refs) addAbs(String(ref).split(':')[0], info);
    }, '', 0);
  }
  // relative inventory icons: if a vanilla index entry ends with /<name>, count as known vanilla; else missing
  const vanArr = Array.from(van);
  for (const [rel, infos] of Array.from(missingRel.entries())) {
    if (vanArr.some(k => k === '/' + rel || k.endsWith('/' + rel))) { missingRel.delete(rel); vanillaHits++; continue; }
    if (root.ShipModAssets && root.ShipModAssets.has(rel)) { missingRel.delete(rel); modHits++; }
  }
  // known hints from locally verified workshop probes (ship-mod-hints.js)
  const hints = [];
  for (const h of (root.STARBOUND_MOD_HINTS || [])) {
    let count = 0;
    for (const p of missingAbs.keys()) if (h.match.some(x => p.includes(x))) count++;
    for (const p of missingRel.keys()) if (h.match.some(x => p.includes(x))) count++;
    if (count) hints.push({name: h.name, workshopId: h.workshopId, path: h.path, count});
  }
  return {missingAbs: Array.from(missingAbs.keys()), missingRel: Array.from(missingRel.keys()), hints, vanillaHits, modHits, directiveStrings, entityRows: raws.length};
}
root.ShipAutoArt = {decodeShip, urlFor, getImage, toDataUrl, analyzeDependencies};
})(typeof window!=='undefined'?window:globalThis);
