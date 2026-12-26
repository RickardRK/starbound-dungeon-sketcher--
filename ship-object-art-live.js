/* Live ObjectEntity art for mod objects (from selected ShipModAssets paks).
 * Port of the static orientationDrawables/imageLayers conventions needed by the viewer:
 *   orientation.imageLayers[].image -> layer; imagePosition -> ip; flipImages -> fl;
 *   replace <color> (default "default"), <frame> (static frame 0), other tags -> "default".
 * Output records are added to STARBOUND_SHIP_OBJECT_ART.objects for missing names. */
(function(root){
'use strict';
function stripJsonComments(text){
  text = String(text).replace(/^\uFEFF/, '');
  let out='', i=0, n=text.length, inStr=false, esc=false;
  while (i<n) {
    const c=text[i], d=text[i+1];
    if (inStr) { out+=c; if (esc) esc=false; else if (c==='\\') esc=true; else if (c==='"') inStr=false; i++; continue; }
    if (c==='"') { inStr=true; out+=c; i++; continue; }
    if (c==='/' && d==='/') { i+=2; while(i<n && text[i]!=='\n') i++; continue; }
    if (c==='/' && d==='*') { i+=2; while(i<n && !(text[i]==='*'&&text[i+1]==='/')) i++; i+=2; continue; }
    out+=c; i++;
  }
  // remove trailing commas outside strings
  let out2='', inS=false, es=false;
  for (let j=0;j<out.length;j++) {
    const c=out[j];
    if (inS) { out2+=c; if(es) es=false; else if(c==='\\') es=true; else if(c==='"') inS=false; continue; }
    if (c==='"') { inS=true; out2+=c; continue; }
    if (c===',') { let k=j+1; while(k<out.length && /\s/.test(out[k])) k++; if (out[k]==='}'||out[k]===']') continue; }
    out2+=c;
  }
  return out2;
}
function parseSbJson(text){ return JSON.parse(stripJsonComments(text)); }
function joinDir(objPath, p){
  if (p.startsWith('/')) return p;
  const i=objPath.lastIndexOf('/');
  return (i>=0 ? objPath.slice(0,i+1) : '/') + p;
}
function replaceTags(tpl, color, frame){
  let s = tpl.replace(/<color>/g, color).replace(/<frame>/g, String(frame));
  s = s.replace(/<[^>]+>/g, 'default');
  return s;
}
async function ensure(ship){
  const art=root.STARBOUND_SHIP_OBJECT_ART, mods=root.ShipModAssets, auto=root.ShipAutoArt;
  const stats={missingNames:0, added:0, foundDefs:0, layers:0, errors:[], missing:[]};
  if (!art || !art.objects || !mods || !auto) return stats;
  const pakSig = (mods.list ? mods.list() : []).map((p) => p.name + ':' + p.size).join('|');
  const firstPakSig = root.ShipObjectArtLive._lastPakSig === undefined;
  const modsChanged = !firstPakSig && root.ShipObjectArtLive._lastPakSig !== pakSig;
  root.ShipObjectArtLive._lastPakSig = pakSig;
  if (modsChanged) { for (const [k, v] of Object.entries(art.objects)) { if (v && v._live) delete art.objects[k]; } }
  const need=new Map();
  for (const e of ship.entities || []) {
    if (e.type!=='ObjectEntity' || !e.name) continue;
    const k=String(e.name).toLowerCase();
    if (!art.objects[k] && !need.has(k)) need.set(k, e);
  }
  stats.missingNames=need.size;
  let objectNameIndex=null;
  async function findByObjectName(name) {
    if (!objectNameIndex) {
      objectNameIndex=new Map();
      for (const p of (mods.findBySuffix('.object') || [])) {
        let t; try { t=await mods.loadText(p); } catch(_) { continue; }
        const m=t && /"objectName"\s*:\s*"([^"]+)"/i.exec(t);
        if (m) { const kk=m[1].toLowerCase(); if (!objectNameIndex.has(kk)) objectNameIndex.set(kk,p); }
      }
    }
    return objectNameIndex.get(name) || null;
  }
  for (const [k,e] of need) {
    try {
      let paths=mods.findByBasename(k+'.object') || [];
      if (!paths.length && root.STARBOUND_OBJECT_NAME_HINTS && root.STARBOUND_OBJECT_NAME_HINTS[k]) paths=[root.STARBOUND_OBJECT_NAME_HINTS[k]];
      if (!paths.length) { const byName=await findByObjectName(k); if (byName) paths=[byName]; }
      if (!paths.length) { const owner=(root.STARBOUND_OBJECT_MOD_OWNERS && root.STARBOUND_OBJECT_MOD_OWNERS[k]) || null; stats.missing.push({name:k, owner}); stats.errors.push('no .object for '+k); continue; }
      const path=paths[paths.length-1]; // later-loaded pak wins
      const desc=parseSbJson(await mods.loadText(path));
      stats.foundDefs++;
      const rawColor=(e.parameters && typeof e.parameters.color==='string') ? e.parameters.color : (typeof desc.color==='string' ? desc.color : 'default');
      const color=String(rawColor).split('?')[0] || 'default';
      const rec={o:[], rl:'Object'};
      let builtLayers=0;
      const expandOris=(src)=>{ const out=[]; for (const o of (src||[])) { if (o && o.dualImage) { out.push(Object.assign({}, o, {image: o.dualImage, flipImages: true, direction: 'left'})); out.push(Object.assign({}, o, {image: o.dualImage, direction: 'right'})); } else if (o && o.leftImage) { out.push(Object.assign({}, o, {image: o.leftImage, direction: 'left'})); out.push(Object.assign({}, o, {image: o.rightImage, direction: 'right'})); } else out.push(o); } return out; };
      const buildOris=async(src)=>{
        rec.o=[]; let bl=0, vl=0;
        for (const ori of expandOris(src)) {
          if (!ori) { rec.o.push(null); continue; }
          let arr=ori.imageLayers;
          if (!arr) arr = ori.image ? [{image: ori.image}] : [];
          const layers=[];
          for (const L of arr) {
            const tpl=(typeof L==='string' ? L : (L && L.image));
            if (!tpl) continue;
            const p=joinDir(path, replaceTags(tpl, color, 0));
            const img=await auto.getImage(p);
            let opaque=0; for (let ai=3; ai<img.data.length; ai+=4) if (img.data[ai]) { opaque=1; break; }
            vl+=opaque;
            layers.push({sx:0, sy:0, fw:img.w, fh:img.h, img:auto.toDataUrl(img)});
            bl++;
          }
          rec.o.push(layers.length ? {layers, ip:ori.imagePosition || [0,0], fl:!!ori.flipImages, dir:ori.direction || ''} : null);
        }
        return {bl,vl};
      };
      let built=await buildOris(desc.orientations || []);
      if (!built.bl || built.vl===0) {
        if (Array.isArray(desc.defaultImageConfig) && desc.defaultImageConfig.length) { const alt=await buildOris(desc.defaultImageConfig); if (alt.bl) built=alt; }
      }
      builtLayers=built.bl;
      if (builtLayers) { rec._live = true; art.objects[k]=rec; stats.added++; stats.layers+=builtLayers; }
      else stats.errors.push('no layers for '+k);
    } catch(err) { if (stats.errors.length<30) stats.errors.push(k+': '+(err&&err.message||err)); }
  }
  if (stats.errors.length) console.warn('[ShipObjectArtLive]', stats.errors.slice(0,30));
  return stats;
}
root.ShipObjectArtLive = {ensure, parseSbJson, stripJsonComments, _invalidateLiveArt: () => { const art=root.STARBOUND_SHIP_OBJECT_ART; if(!art||!art.objects) return; for (const [k,v] of Object.entries(art.objects)) if (v && v._live) delete art.objects[k]; }};
})(typeof window!=='undefined'?window:globalThis);
