/* Browser-side SBAsset6 (.pak) reader for Starbound mod / vanilla assets.
 * Uses File.slice so big workshop paks (FU ~741MB) are never loaded wholly into memory.
 * Only the index and requested PNG/frames entries are read. */
(function(root){
'use strict';
const API = root.ShipImageDirectives;
if (!API) { console.warn('ShipModAssets: ShipImageDirectives missing'); return; }
const paks = []; let nextId = 1;
function isVanillaBaselineName(name) {
  const n = String(name || '').toLowerCase().replace(/^\d+[_-]/, '');
  return n === 'packed.pak' || n === 'opensb.pak' || n === 'vanilla-packed.pak' || n === 'vanilla_packed.pak' || n === 'vanilla.pak';
}
let byBase = null;
const imageCache = new Map();
const jsonCache = new Map();
const td = new TextDecoder();
function fail(msg){ throw new Error(msg); }
function u32be(dv,p){ return dv.getUint32(p,false); }

// parse metadata map (only need to consume it) and the following file_count.
function parseMetaAndCount(b){
  let p=0;
  function need(n){ if(p+n>b.length) throw new Error('EOF metadata'); }
  function vint(){ let v=0; for(let k=0;k<10;k++){ need(1); const x=b[p++]; v=v*128+(x&127); if(!(x&128)) return v; } throw new Error('bad varint'); }
  function str(){ const n=vint(); need(n); const s=td.decode(b.subarray(p,p+n)); p+=n; return s; }
  function skip(){ need(1); const t=b[p++];
    if(t===1) return; if(t===2){ need(8); p+=8; return; } if(t===3){ need(1); p+=1; return; } if(t===4){ vint(); return; } if(t===5){ str(); return; }
    if(t===6){ const n=vint(); for(let i=0;i<n;i++) skip(); return; }
    if(t===7){ const n=vint(); for(let i=0;i<n;i++){ str(); skip(); } return; }
    throw new Error('unknown SBON dynamic type '+t);
  }
  for(let i=0;i<5;i++) need(1);
  if(td.decode(b.subarray(0,5))!=='INDEX') throw new Error('missing INDEX marker');
  p=5;
  const n=vint();
  for(let i=0;i<n;i++){ str(); skip(); }
  const fileCount=vint();
  return {p, fileCount};
}
async function addFile(file){
  if (!file || !/\.pak$/i.test(file.name)) throw new Error('not a .pak file');
  if (file.size < 24) throw new Error('file too small');
  const headbuf = await file.slice(0,16).arrayBuffer(); const hv = new Uint8Array(headbuf); const dv = new DataView(headbuf);
  if (td.decode(hv.subarray(0,8)) !== 'SBAsset6') throw new Error('not SBAsset6: '+file.name);
  const metaOff = Number(dv.getBigUint64(8,false));
  if (!Number.isSafeInteger(metaOff) || metaOff < 16 || metaOff >= file.size) throw new Error('bad metadata offset');
  let cap = Math.min(Math.max(4096, file.size - metaOff), 4*1024*1024);
  let parsed = null;
  for (let attempt=0; attempt<4; attempt++) {
    const b = new Uint8Array(await file.slice(metaOff, Math.min(file.size, metaOff + cap)).arrayBuffer());
    try { parsed = parseMetaAndCount(b); break; } catch(e) { cap *= 8; if (metaOff + cap > file.size) cap = file.size - metaOff; }
  }
  if (!parsed) throw new Error('cannot parse pak metadata: ' + file.name);
  const indexOff = metaOff + parsed.p;
  const ib = new Uint8Array(await file.slice(indexOff).arrayBuffer());
  const idv = new DataView(ib.buffer, ib.byteOffset, ib.byteLength);
  let p = 0;
  function need(n){ if(p+n>ib.length) throw new Error('EOF index'); }
  function vint(){ let v=0; for(let k=0;k<10;k++){ need(1); const x=ib[p++]; v=v*128+(x&127); if(!(x&128)) return v; } throw new Error('bad varint'); }
  function str(){ const n=vint(); need(n); const s=td.decode(ib.subarray(p,p+n)); p+=n; return s; }
  const index = new Map();
  for (let i=0;i<parsed.fileCount;i++) {
    const path = str().toLowerCase(); need(16);
    const off = Number(idv.getBigUint64(p,false)), len = Number(idv.getBigUint64(p+8,false)); p+=16;
    index.set(path, {offset:off, length:len});
  }
  const pak = {id: nextId++, name:file.name, size:file.size, file, index, entryCount:index.size};
  if (isVanillaBaselineName(pak.name)) { let at = 0; while (at < paks.length && isVanillaBaselineName(paks[at].name)) at++; paks.splice(at, 0, pak); } else paks.push(pak);
  byBase = null;
  return {name:file.name, size:file.size, entries:index.size};
}
function getPakEntry(lowerPath){
  for (let i=paks.length-1;i>=0;i--) { const e=paks[i].index.get(lowerPath); if(e) return {pak:paks[i], entry:e}; }
  return null;
}
function relMatches(lowerName){
  if (!byBase) { byBase = new Map(); for (const pk of paks) for (const k of pk.index.keys()) { const j=k.lastIndexOf('/')+1, base=k.slice(j); let a=byBase.get(base); if(!a){a=[];byBase.set(base,a);} a.push(k); } }
  return byBase.get(lowerName.toLowerCase()) || [];
}
function has(path){ const k=String(path).toLowerCase(); if (k.startsWith('/') && getPakEntry(k)) return true; return !k.startsWith('/') && relMatches(k).length>0; }
function readEntry(pk, entry){ return pk.file.slice(entry.offset, entry.offset + entry.length).arrayBuffer(); }
async function loadImage(path){
  let k = String(path).toLowerCase(); let hit = k.startsWith('/') ? getPakEntry(k) : null;
  if (!hit) { const m = relMatches(k); if (m.length === 1) hit = getPakEntry(m[0]); else if (m.length > 1) throw new Error('ambiguous relative asset '+path+' ('+m.length+' candidates)'); }
  if (!hit) return null;
  const ck = hit.pak.id + '|' + k;
  if (imageCache.has(ck)) return imageCache.get(ck);
  const pr = (async () => API.decodePng(await readEntry(hit.pak, hit.entry)))();
  imageCache.set(ck, pr);
  try { return await pr; } catch(e) { imageCache.delete(ck); throw e; }
}
async function loadJson(path){
  let k = String(path).toLowerCase(); let hit = k.startsWith('/') ? getPakEntry(k) : null;
  if (!hit) { const m = relMatches(k); if (m.length === 1) hit = getPakEntry(m[0]); }
  if (!hit) return null;
  const ck = hit.pak.id + '|' + k;
  if (jsonCache.has(ck)) return jsonCache.get(ck);
  const txt = td.decode(new Uint8Array(await readEntry(hit.pak, hit.entry)));
  const pr = JSON.parse(txt); // .frames are strict JSON
  jsonCache.set(ck, pr); return pr;
}
async function loadText(path){
  let k = String(path).toLowerCase(); let hit = k.startsWith('/') ? getPakEntry(k) : null;
  if (!hit) { const m = relMatches(k); if (m.length === 1) hit = getPakEntry(m[0]); }
  if (!hit) return null;
  return td.decode(new Uint8Array(await readEntry(hit.pak, hit.entry)));
}
async function readBytes(path){
  let k = String(path).toLowerCase(); let hit = k.startsWith('/') ? getPakEntry(k) : null;
  if (!hit) { const m = relMatches(k); if (m.length === 1) hit = getPakEntry(m[0]); else if (m.length > 1) throw new Error('ambiguous relative asset '+path); }
  if (!hit) return null;
  return new Uint8Array(await readEntry(hit.pak, hit.entry));
}
function findBySuffix(suffix){ const s=String(suffix).toLowerCase(); const set=new Set(); for(const pk of paks) for(const k of pk.index.keys()) if(k.endsWith(s)) set.add(k); return Array.from(set); }
function findByBasename(name){ return relMatches(String(name).toLowerCase()); }
function list(){ return paks.map(p => ({name:p.name,size:p.size,entries:p.entryCount})); }
function listPaths(){ const set = new Set(); for (const pk of paks) for (const k of pk.index.keys()) set.add(k); return Array.from(set); }
function clear(){ paks.length=0; byBase=null; imageCache.clear(); jsonCache.clear(); }
root.ShipModAssets = {addFile, has, loadImage, loadJson, loadText, readBytes, findByBasename, findBySuffix, list, listPaths, clear};
})(typeof window!=='undefined'?window:globalThis);
