/* ship-image-directives.js
 * Offline port of OpenStarbound's StarImageProcessing / StarImageScaling (C++17).
 * Pure JS, no DOM dependency. Image data uses OSB's engine order: row 0 = bottom.
 * All arithmetic intended to mirror C++ float32 (Math.fround around ops).
 * Verified against real in-game Image:process outputs (see tests in docs).
 */
(function(root){
'use strict';
const f = Math.fround;
const clampf = (v,a,b)=> v<a?a:(v>b?b:v);
const cround = x => x>=0 ? Math.floor(x+0.5) : Math.ceil(x-0.5); // std::round away from zero
function ftb(v, doClamp=true) { if(doClamp) v=clampf(v,0,1); return Math.trunc(f(v*255)); } // floatToByte: truncate
function btf(v){ return f(v*f(1/255)); }

/* ---------- Color helpers (StarColor.cpp) ---------- */
function fromHex(s) { // returns RGBA bytes
  const n=s.length, out=new Uint8Array(4);
  if(n===3||n===4){ for(let i=0;i<n;i++){ const v=parseInt(s[i],16); out[i]=(v<<4)|v; } if(n===3) out[3]=255; return out; }
  if(n===6||n===8){ for(let i=0;i<n/2;i++) out[i]=parseInt(s.substr(i*2,2),16); if(n===6) out[3]=255; return out; }
  throw new Error('bad hex color: '+s);
}
function rgbaBytesToFloats(b){ return [btf(b[0]),btf(b[1]),btf(b[2]),btf(b[3])]; }
function toRgbaBytes(c){ // Color::toRgba: RGB round(), alpha truncate
  return [Math.trunc(cround(f(c[0]*255))), Math.trunc(cround(f(c[1]*255))), Math.trunc(cround(f(c[2]*255))), Math.trunc(f(c[3]*255))];
}
function toRgbaF(c){ return [btf(c[0]),btf(c[1]),btf(c[2]),btf(c[3])]; } // Color::toRgbaF on float color? used only color f? not
function srgbToLinear(v){ const a=f(0.055); if(v<=f(0.04045)) return f(v/f(12.92)); return f(Math.pow(f(f(v+a)/f(1+a)), f(2.4))); }
function linearToSrgb(v){ const a=f(0.055); if(v<=f(0.0031308)) return f(f(12.92)*v); return f(f(f(1+a)*Math.pow(v,f(1/2.4)))-a); }
function colorLinear(c){ return [srgbToLinear(c[0]),srgbToLinear(c[1]),srgbToLinear(c[2]),c[3]]; }
function colorSRGB(c){ return [linearToSrgb(c[0]),linearToSrgb(c[1]),linearToSrgb(c[2]),c[3]]; }
function lerp1(off,f0,f1){ return f(f(f0*f(1-off))+f(f1*off)); }
function mixColorF(a,b,amount){ const t=clampf(amount,0,1); return [lerp1(t,a[0],b[0]),lerp1(t,a[1],b[1]),lerp1(t,a[2],b[2]),lerp1(t,a[3],b[3])]; }

function hsvaToColorF(h,s,v,a){ // Color::hsva
  h=clampf(h,0,1); s=clampf(s,0,1); v=clampf(v,0,1); a=clampf(a,0,1);
  if(s===0) return [v,v,v,a];
  let vh=f(h*6); if(vh===6) vh=0;
  const vi=Math.floor(vh);
  const v1=f(v*f(1-s));
  const v2=f(v*f(1-f(s*f(vh-vi))));
  const v3=f(v*f(1-f(s*f(1-f(vh-vi)))));
  let r,g,b;
  if(vi===0){r=v;g=v3;b=v1;} else if(vi===1){r=v2;g=v;b=v1;} else if(vi===2){r=v1;g=v;b=v3;}
  else if(vi===3){r=v1;g=v2;b=v;} else if(vi===4){r=v3;g=v1;b=v;} else {r=v;g=v1;b=v2;}
  return [clampf(r,0,1),clampf(g,0,1),clampf(b,0,1),a];
}
function colorToHsva(c){ // Color::toHsva
  const r=c[0],g=c[1],b=c[2];
  const vmax=Math.max(r,g,b), vmin=Math.min(r,g,b), dm=f(vmax-vmin);
  let h=0,s=0;
  if(dm!==0){
    s=f(dm/vmax);
    const dr=f(f(f(f(vmax-r)*f(1/6))+f(dm*0.5))/dm);
    const dg=f(f(f(f(vmax-g)*f(1/6))+f(dm*0.5))/dm);
    const db=f(f(f(f(vmax-b)*f(1/6))+f(dm*0.5))/dm);
    if(r===vmax) h=f(db-dg); else if(g===vmax) h=f(f(1/3)+dr-db); else h=f(f(2/3)+dg-dr);
    if(h<0) h=f(h+1); if(h>=1) h=f(h-1);
  }
  return [h,s,vmax,c[3]];
}
function hueShiftVec4B(col, hue){ // Color::hueShiftVec4B, exact expression shape
  let vr=btf(col[0]),vg=btf(col[1]),vb=btf(col[2]);
  const vmin=Math.min(vr,vg,vb), vmax=Math.max(vr,vg,vb), dm=f(vmax-vmin);
  let h=0,s=0; const v=vmax;
  if(dm!==0){
    s=f(dm/vmax);
    const vd=f(1/6), dmh=f(dm*0.5), dmi=f(1/dm);
    const dr=f(f(f(f(vmax-vr)*vd)+dmh)*dmi);
    const dg=f(f(f(f(vmax-vg)*vd)+dmh)*dmi);
    const db=f(f(f(f(vmax-vb)*vd)+dmh)*dmi);
    if(vr===vmax) h=f(db-dg); else if(vg===vmax) h=f(f(1/3)+dr-db); else h=f(f(2/3)+dg-dr);
    if(h<0) h=f(h+1); if(h>=1) h=f(h-1);
  }
  h=f(h+hue); if(h>=1) h=f(h-1);
  if(s===0){ const cc=Math.trunc(cround(f(v*255))); return [cc,cc,cc,col[3]]; }
  const vh=f(h*6); const vi=Math.floor(vh);
  const v1=f(v*f(1-s)), v2=f(v*f(1-f(s*f(vh-vi)))), v3=f(v*f(1-f(s*f(1-f(vh-vi)))));
  let r,g,b;
  if(vi===0){r=v;g=v3;b=v1;} else if(vi===1){r=v2;g=v;b=v1;} else if(vi===2){r=v1;g=v;b=v3;}
  else if(vi===3){r=v1;g=v2;b=v;} else if(vi===4){r=v3;g=v1;b=v;} else {r=v;g=v1;b=v2;}
  return [Math.trunc(cround(f(r*255))), Math.trunc(cround(f(g*255))), Math.trunc(cround(f(b*255))), col[3]];
}
function makeFadeTable(colorRgb, amount){ // FadeToColorImageOperation ctor
  const fcl=colorLinear(rgbaBytesToFloats([colorRgb[0],colorRgb[1],colorRgb[2],255]));
  const t=[new Uint8Array(256),new Uint8Array(256),new Uint8Array(256)];
  for(let i=0;i<256;i++){
    const c=colorLinear([btf(i),btf(i),btf(i),1]);
    const m=mixColorF(c,fcl,amount);
    const sr=colorSRGB(m);
    t[0][i]=Math.trunc(cround(f(sr[0]*255)));
    t[1][i]=Math.trunc(cround(f(sr[1]*255)));
    t[2][i]=Math.trunc(cround(f(sr[2]*255)));
  }
  return t;
}

/* ---------- parser ---------- */
function parseNum(x){ const v=Number(x); if(!Number.isFinite(v)) throw new Error('bad float '+x); return f(v); }
function parseOperations(params){
  const ops=[];
  for(const part of String(params).split('?')){
    if(!part.length) continue;
    ops.push(parseOne(part));
  }
  return ops;
}
function parseOne(s){
  // optimized huge 'replace' path in OSB
  if(s.startsWith('replace') && s.length>8){
    const sep=Math.min(...[s.indexOf('='),s.indexOf(';')].filter(i=>i>=0));
    if(sep>=0 && sep+1<s.length){
      const map=new Map(); const bits=s.slice(sep+1).split(/[=;]/).filter(x=>x.length);
      for(let i=0;i+1<bits.length;i+=2){ map.set(hexKey(fromHex(bits[i])), fromHex(bits[i+1])); }
      if(bits.length%2===1) map.set(hexKey(fromHex(bits[bits.length-1])), fromHex(bits[bits.length-1])); // harmless; only A
      return {op:'replace',map};
    }
  }
  const bits=s.split('=').join(';').split(';').filter(x=>x.length);
  const type=bits[0];
  switch(type){
    case 'hueshift': return {op:'hueshift', amount:f(parseNum(bits[1])/f(360))};
    case 'saturation': return {op:'saturation', amount:f(parseNum(bits[1])/f(100))};
    case 'brightness': return {op:'brightness', mult:f(f(parseNum(bits[1])/f(100))+f(1))};
    case 'fade': return {op:'fade', table:makeFadeTable(fromHex(bits[1]).slice(0,3),parseNum(bits[2]))};
    case 'scanlines': return {op:'scanlines', t1:makeFadeTable(fromHex(bits[1]).slice(0,3),parseNum(bits[2])), t2:makeFadeTable(fromHex(bits[3]).slice(0,3),parseNum(bits[4]))};
    case 'setcolor': return {op:'setcolor', color:Array.from(fromHex(bits[1]).slice(0,3))};
    case 'replace': { const map=new Map(); for(let i=1;i+1<bits.length;i+=2) map.set(hexKey(fromHex(bits[i])),fromHex(bits[i+1])); return {op:'replace',map}; }
    case 'addmask': case 'submask': return {op:(type==='addmask'?'addmask':'submask'), refs:bits[1].split('+'), ox:bits[2]==null?0:Math.trunc(Number(bits[2]))||0, oy:bits[3]==null?0:Math.trunc(Number(bits[3]))||0};
    case 'blendmult': case 'blendscreen': return {op:type, refs:bits[1].split('+'), ox:bits[2]==null?0:Math.trunc(Number(bits[2]))||0, oy:bits[3]==null?0:Math.trunc(Number(bits[3]))||0};
    case 'multiply': return {op:'multiply', color:Array.from(fromHex(bits[1]))};
    case 'border': case 'outline': return {op:type, pixels:Math.trunc(Number(bits[1])), start:Array.from(fromHex(bits[2])), end:bits[3]==null?Array.from(fromHex(bits[2])):Array.from(fromHex(bits[3]))};
    case 'scalenearest': case 'scalebilinear': case 'scalebicubic': case 'scale': {
      let sx,sy; if(bits.length===2){sx=sy=parseNum(bits[1]);}else{sx=parseNum(bits[1]);sy=parseNum(bits[2]);}
      const mode=type==='scalenearest'?'nearest':type==='scalebicubic'?'bicubic':'bilinear';
      if(sx<0||sy<0) { sx=Math.max(0,sx); sy=Math.max(0,sy); }
      return {op:'scale',mode,sx,sy};
    }
    case 'crop': { const x0=Math.trunc(Number(bits[1])), y0=Math.trunc(Number(bits[2])), x1=Math.trunc(Number(bits[3])), y1=Math.trunc(Number(bits[4])); return {op:'crop',x0,y0,x1,y1}; }
    case 'flipx': return {op:'flip',mode:0};
    case 'flipy': return {op:'flip',mode:1};
    case 'flipxy': return {op:'flip',mode:2};
    default: return {op:'null'};
  }
}
function hexKey(b){ return ((((b[0]*256+b[1])*256+b[2])*256+b[3])); }
function pixelKey(data,i){ return ((((data[i]*256+data[i+1])*256+data[i+2])*256+data[i+3])); }

/* ---------- image operations ---------- */
function getRGBA(d,w,x,y){ const i=(y*w+x)*4; return [d[i],d[i+1],d[i+2],d[i+3]]; }
function clampCoord(x,lo,hi){ return x<lo?lo:(x>hi?hi:x); }

function scaleImage(img,mode,sx,sy){
  const w=img.w,h=img.h,src=img.data;
  const dw=Math.max(1,Math.trunc(cround(f(w*sx)))), dh=Math.max(1,Math.trunc(cround(f(h*sy))));
  const dst=new Uint8Array(dw*dh*4);
  if(mode==='nearest'){
    for(let y=0;y<dh;y++)for(let x=0;x<dw;x++){
      const px=clampCoord(Math.trunc(cround(f(x/sx))),0,w-1), py=clampCoord(Math.trunc(cround(f(y/sy))),0,h-1);
      const si=(py*w+px)*4, di=(y*dw+x)*4; dst.set(src.subarray(si,si+4),di);
    }
  } else if(mode==='bilinear'){
    for(let y=0;y<dh;y++)for(let x=0;x<dw;x++){
      const pxx=f(x/sx), pyy=f(y/sy), ix=Math.floor(pxx), iy=Math.floor(pyy), fx=f(pxx-ix), fy=f(pyy-iy);
      const p00=[getRGBA(src,w,clampCoord(ix,0,w-1),clampCoord(iy,0,h-1)),getRGBA(src,w,clampCoord(ix+1,0,w-1),clampCoord(iy,0,h-1)),getRGBA(src,w,clampCoord(ix,0,w-1),clampCoord(iy+1,0,h-1)),getRGBA(src,w,clampCoord(ix+1,0,w-1),clampCoord(iy+1,0,h-1))].map(c=>c.map(btf));
      const di=(y*dw+x)*4;
      for(let c=0;c<4;c++){
        const a=lerp1(fx,p00[0][c],p00[1][c]), b=lerp1(fx,p00[2][c],p00[3][c]);
        dst[di+c]=ftb(lerp1(fy,a,b),true);
      }
    }
  } else { // bicubic
    function cubicScalar(x,f0,f1,f2,f3){ // cubic4(x,f0..f3), with f32 after each op
      let p=f(f(f1-f2)*3); p=f(p+f3); p=f(p-f0); p=f(p*x);
      let q=f(f0*2); q=f(q-f(f1*5)); q=f(q+f(f2*4)); q=f(q-f3); q=f(q+p);
      q=f(q*x); q=f(f(f2-f0)+q); q=f(q*x); q=f(q*0.5); return f(f1+q);
    }
    for(let y=0;y<dh;y++)for(let x=0;x<dw;x++){
      const pxx=f(x/sx), pyy=f(y/sy), ix=Math.floor(pxx), iy=Math.floor(pyy), fx=f(pxx-ix), fy=f(pyy-iy);
      const rows=[]; for(let j=0;j<4;j++){ const row=[]; for(let k=0;k<4;k++) row.push(getRGBA(src,w,clampCoord(ix+k,0,w-1),clampCoord(iy+j,0,h-1)).map(btf)); rows.push(row); }
      const di=(y*dw+x)*4;
      for(let c=0;c<4;c++){ const col=rows.map(r=>cubicScalar(fx,r[0][c],r[1][c],r[2][c],r[3][c])); const val=cubicScalar(fy,col[0],col[1],col[2],col[3]); dst[di+c]=clampCoord(Math.trunc(froundToInt(val)),0,255); }
    }
  }
  return {w:dw,h:dh,data:dst};
}
function froundToInt(v){ return Math.trunc(cround(v)); }

function borderOp(img, op){
  const p=op.pixels,w=img.w,h=img.h,src=img.data;
  const BW=w+p*2,BH=h+p*2,dst=new Uint8Array(BW*BH*4);
  for(let y=0;y<h;y++) dst.set(src.subarray(y*w*4,(y*w+w)*4),((y+p)*BW+p)*4);
  const sf=op.start.map(x=>f(x)), ef=op.end.map(x=>f(x));
  for(let y=0;y<BH;y++)for(let x=0;x<BW;x++){
    const di=(y*BW+x)*4, alpha=dst[di+3];
    if(alpha===0){
      let dist=Number.MAX_SAFE_INTEGER;
      outer: for(let j=-p;j<=p;j++)for(let i=-p;i<=p;i++){
        if(i+x>=p&&j+y>=p&&i+x<BW-p&&j+y<BH-p){
          const rp=getRGBA(src,w,i+x-p,j+y-p);
          if(rp[3]!==0){ const d=Math.abs(i)+Math.abs(j); if(d<dist){dist=d; if(d===1) break outer;} }
        }
      }
      if(dist!==Number.MAX_SAFE_INTEGER){
        const percent=f(f(dist-1)/f(f(2*p)-1));
        for(let c=0;c<4;c++) dst[di+c]=Math.trunc(f(f(sf[c]*f(1-percent))+f(ef[c]*percent)));
      }
    } else if(op.op==='outline') { dst[di]=dst[di+1]=dst[di+2]=dst[di+3]=0; }
  }
  return {w:BW,h:BH,data:dst};
}

function processOperations(ops,img,refs){
  let w=img.w,h=img.h,data=img.data;
  const refList=refs||{};
  for(const op of ops){
    switch(op.op){
      case 'hueshift': for(let i=0;i<data.length;i+=4) if(data[i+3]!==0){ const c=hueShiftVec4B([data[i],data[i+1],data[i+2],data[i+3]],op.amount); data[i]=c[0];data[i+1]=c[1];data[i+2]=c[2]; } break;
      case 'saturation': for(let i=0;i<data.length;i+=4) if(data[i+3]!==0){ let c=rgbaBytesToFloats([data[i],data[i+1],data[i+2],data[i+3]]); const hsv=colorToHsva(c); c=hsvaToColorF(hsv[0],clampf(f(hsv[1]+op.amount),0,1),hsv[2],hsv[3]); const b=toRgbaBytes(c); data[i]=b[0];data[i+1]=b[1];data[i+2]=b[2];data[i+3]=b[3]; } break;
      case 'brightness': for(let i=0;i<data.length;i+=4) if(data[i+3]!==0){ let c=rgbaBytesToFloats([data[i],data[i+1],data[i+2],data[i+3]]); const vmax=Math.max(c[0],c[1],c[2]); const hsv=colorToHsva(c); c=hsvaToColorF(hsv[0],hsv[1],clampf(f(vmax*op.mult),0,1),hsv[3]); const b=toRgbaBytes(c); data[i]=b[0];data[i+1]=b[1];data[i+2]=b[2];data[i+3]=b[3]; } break;
      case 'fade': for(let i=0;i<data.length;i+=4){ data[i]=op.table[0][data[i]]; data[i+1]=op.table[1][data[i+1]]; data[i+2]=op.table[2][data[i+2]]; } break;
      case 'scanlines': for(let y=0;y<h;y++){ const t=(y%2===0)?op.t1:op.t2; for(let x=0;x<w;x++){ const i=(y*w+x)*4; data[i]=t[0][data[i]]; data[i+1]=t[1][data[i+1]]; data[i+2]=t[2][data[i+2]]; } } break;
      case 'setcolor': for(let i=0;i<data.length;i+=4){ data[i]=op.color[0]; data[i+1]=op.color[1]; data[i+2]=op.color[2]; } break;
      case 'replace': for(let i=0;i<data.length;i+=4){ const v=op.map.get(pixelKey(data,i)); if(v){ data[i]=v[0];data[i+1]=v[1];data[i+2]=v[2];data[i+3]=v[3]; } } break;
      case 'addmask': case 'submask': {
        const masks=op.refs.map(n=>{ const im=refList[n]; if(!im) throw new Error('missing image reference '+n); return im; });
        for(let y=0;y<h;y++)for(let x=0;x<w;x++){ let ma=0; const px=x+op.ox,py=y+op.oy; for(const m of masks){ if(px>=0&&py>=0&&px<m.w&&py<m.h){ const a=m.data[(py*m.w+px)*4+3]; if(op.op==='addmask') { if(a>ma) ma=a; } else { if(a<ma) ma=a; } } } const i=(y*w+x)*4; if(ma<data[i+3]) data[i+3]=ma; }
        break;
      }
      case 'blendmult': case 'blendscreen': {
        const ims=op.refs.map(n=>{ const im=refList[n]; if(!im) throw new Error('missing image reference '+n); return im; });
        for(let y=0;y<h;y++)for(let x=0;x<w;x++){ const px=x+op.ox,py=y+op.oy; if(px<0||py<0) continue; const i=(y*w+x)*4; let fp=[btf(data[i]),btf(data[i+1]),btf(data[i+2]),btf(data[i+3])]; for(const m of ims){ if(px<m.w&&py<m.h){ const j=(py*m.w+px)*4; const bp=[btf(m.data[j]),btf(m.data[j+1]),btf(m.data[j+2]),btf(m.data[j+3])]; for(let c=0;c<4;c++){ if(op.op==='blendmult') fp[c]=f(fp[c]*bp[c]); else { if(bp[c]!==0) fp[c]=f(f(1)-f(f(f(1)-fp[c])*f(f(1)-bp[c]))); } } } }
           for(let c=0;c<4;c++) data[i+c]=ftb(fp[c],true);
        }
        break;
      }
      case 'multiply': for(let i=0;i<data.length;i+=4) for(let c=0;c<4;c++) data[i+c]=Math.trunc(f(data[i+c]*op.color[c])/255); break;
      case 'border': case 'outline': { const r=borderOp({w,h,data},op); w=r.w;h=r.h;data=r.data; break; }
      case 'scale': { const r=scaleImage({w,h,data},op.mode,op.sx,op.sy); w=r.w;h=r.h;data=r.data; break; }
      case 'crop': {
        const cw=op.x1-op.x0, ch=op.y1-op.y0; if(cw<0||ch<0||op.x0<0||op.y0<0||op.x1>w||op.y1>h) throw new Error('subImage out of bounds');
        const nd=new Uint8Array(cw*ch*4); for(let y=0;y<ch;y++) nd.set(data.subarray(((y+op.y0)*w+op.x0)*4,((y+op.y0)*w+op.x0+cw)*4),y*cw*4); w=cw;h=ch;data=nd; break;
      }
      case 'flip': {
        const nd=data.slice();
        if(op.mode===0||op.mode===2) for(let y=0;y<h;y++)for(let x=0;x<w;x++){ const si=(y*w+x)*4, di=(y*w+(w-1-x))*4; nd.set(data.subarray(si,si+4),di); }
        if(op.mode===1||op.mode===2){ const nd2=nd.slice(); for(let y=0;y<h;y++) nd2.set(nd.subarray(y*w*4,(y*w+w)*4),(h-1-y)*w*4); data=nd2; } else data=nd;
        break;
      }
      default: break;
    }
    if(data.length!==w*h*4) throw new Error('internal image size mismatch');
  }
  return {w,h,data};
}

/* ---------- PNG decode (exact raw bytes via DecompressionStream) ---------- */
async function decompress(parts){
  const total=parts.reduce((a,b)=>a+b.length,0); const all=new Uint8Array(total); let o=0; for(const p of parts){all.set(p,o);o+=p.length;}
  const ds=new DecompressionStream('deflate');
  const ab=await new Response(new Blob([all]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(ab);
}
async function decodePng(buf){
  const u=new Uint8Array(buf); if(!(u[0]===137&&u[1]===80&&u[2]===78&&u[3]===71)) throw new Error('not PNG');
  let p=8,w=0,h=0,bd=0,ct=0,interlace=0; const idat=[]; let pal=null,trns=null;
  const dv=new DataView(u.buffer,u.byteOffset,u.byteLength);
  while(p<u.length){ const len=dv.getUint32(p); const type=String.fromCharCode(u[p+4],u[p+5],u[p+6],u[p+7]); const d=u.subarray(p+8,p+8+len);
    if(type==='IHDR'){w=dv.getUint32(p+8);h=dv.getUint32(p+12);bd=d[8];ct=d[9];interlace=d[12];}
    else if(type==='IDAT') idat.push(d); else if(type==='PLTE') pal=d; else if(type==='tRNS') trns=d; else if(type==='IEND') break;
    p+=12+len;
  }
  if(![1,2,4,8,16].includes(bd)) throw new Error('unsupported PNG bit depth '+bd);
  const chan={0:1,2:3,3:1,4:2,6:4}[ct]; if(!chan) throw new Error('unsupported PNG color type '+ct);
  if(bd<8 && !(ct===0||ct===3)) throw new Error('low bit-depth only supported for gray/palette');
  const bytesPerSample=bd===16?2:1; const raw=await decompress(idat); const top=new Uint8Array(w*h*4); let rawPos=0,prev=null,cur=null;
  function doPass(pw,ph,dx,dy,x0,y0){
    if(pw<=0||ph<=0) return;
    if(bd<8){
      const rowBytes=Math.ceil(pw*bd/8); prev=new Uint8Array(rowBytes); cur=new Uint8Array(rowBytes);
      for(let py=0;py<ph;py++){
        const ft=raw[rawPos++]; cur.set(raw.subarray(rawPos,rawPos+rowBytes)); rawPos+=rowBytes;
        if(ft!==0) for(let i=0;i<rowBytes;i++){ const a=i>=1?cur[i-1]:0,b=prev[i],c=i>=1?prev[i-1]:0; let add=0; if(ft===1)add=a; else if(ft===2)add=b; else if(ft===3)add=(a+b)>>1; else if(ft===4){const pa=Math.abs(b-c),pb=Math.abs(a-c),pc=Math.abs(a+b-2*c);add=pa<=pb&&pa<=pc?a:(pb<=pc?b:c);} cur[i]=(cur[i]+add)&255; }
        for(let px=0;px<pw;px++){
          const x=x0+px*dx,y=y0+py*dy,di=(y*w+x)*4; const bit=px*bd, bv=cur[bit>>3], shift=8-bd-(bit&7), val=(bv>>shift)&((1<<bd)-1);
          if(ct===3){ top[di]=pal[val*3];top[di+1]=pal[val*3+1];top[di+2]=pal[val*3+2];top[di+3]=(trns&&val<trns.length)?trns[val]:255; }
          else { const g=Math.round(val*255/((1<<bd)-1)); top[di]=top[di+1]=top[di+2]=g; top[di+3]=(trns&&trns.length>=2 && val===((trns[0]<<8)|trns[1]))?0:255; }
        }
        const t=prev;prev=cur;cur=t;
      }
      return;
    }
    const bytespp=chan*bytesPerSample; prev=new Uint8Array(pw*bytespp); cur=new Uint8Array(pw*bytespp);
    for(let py=0;py<ph;py++){
      const ft=raw[rawPos++]; cur.set(raw.subarray(rawPos,rawPos+pw*bytespp)); rawPos+=pw*bytespp;
      if(ft!==0) for(let i=0;i<pw*bytespp;i++){ const a=i>=bytespp?cur[i-bytespp]:0,b=prev[i],c=i>=bytespp?prev[i-bytespp]:0; let add=0; if(ft===1)add=a; else if(ft===2)add=b; else if(ft===3)add=(a+b)>>1; else if(ft===4){const pa=Math.abs(b-c),pb=Math.abs(a-c),pc=Math.abs(a+b-2*c);add=pa<=pb&&pa<=pc?a:(pb<=pc?b:c);} cur[i]=(cur[i]+add)&255; }
      for(let px=0;px<pw;px++){
        const x=x0+px*dx,y=y0+py*dy,di=(y*w+x)*4,si=px*bytespp; const gv=k=>cur[si+k*bytesPerSample];
        if(ct===6){ top[di]=gv(0);top[di+1]=gv(1);top[di+2]=gv(2);top[di+3]=gv(3); }
        else if(ct===2){ top[di]=gv(0);top[di+1]=gv(1);top[di+2]=gv(2); let a=255; if(trns&&trns.length>=6){ const v=(k)=>bytesPerSample===2?((cur[si+k*2]<<8)|cur[si+k*2+1]):cur[si+k]; if(v(0)===((trns[0]<<8)|trns[1])&&v(1)===((trns[2]<<8)|trns[3])&&v(2)===((trns[4]<<8)|trns[5])) a=0; } top[di+3]=a; }
        else if(ct===0){ top[di]=top[di+1]=top[di+2]=gv(0); let a=255; if(trns&&trns.length>=2){ const sm=bytesPerSample===2?((cur[si]<<8)|cur[si+1]):cur[si]; if(sm===((trns[0]<<8)|trns[1])) a=0; } top[di+3]=a; }
        else if(ct===4){ top[di]=top[di+1]=top[di+2]=gv(0);top[di+3]=gv(1); }
        else if(ct===3){ const ix=gv(0); top[di]=pal[ix*3];top[di+1]=pal[ix*3+1];top[di+2]=pal[ix*3+2];top[di+3]=(trns&&ix<trns.length)?trns[ix]:255; }
      }
      const t=prev;prev=cur;cur=t;
    }
  }
  if(interlace===0) doPass(w,h,1,1,0,0);
  else { const P=[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]; for(const [x0,y0,dx,dy] of P) doPass(Math.ceil((w-x0)/dx),Math.ceil((h-y0)/dy),dx,dy,x0,y0); }
  const out=new Uint8Array(w*h*4); for(let y=0;y<h;y++) out.set(top.subarray(y*w*4,(y*w+w)*4),(h-1-y)*w*4);
  return {w,h,data:out};
}
function frameRectOf(spec, frameName){
  // returns top-down [xMin,yMin,xMax,yMax] or null; matches OSB FramesSpecification aliases/grid
  const frames={}; let aliases=spec.aliases||null;
  if(spec.frameList) for(const [k,v] of Object.entries(spec.frameList)) frames[k]=v;
  if(spec.frameGrid){ const g=spec.frameGrid; const begin=g.begin||[0,0], size=g.size, dims=g.dimensions; if(g.names){ for(let y=0;y<g.names.length;y++){ const row=g.names[y]; if(!row)continue; for(let x=0;x<row.length;x++){ if(row[x]) frames[row[x]]=[begin[0]+x*size[0],begin[1]+y*size[1],begin[0]+(x+1)*size[0],begin[1]+(y+1)*size[1]]; } } } else { let n=0; for(let y=0;y<dims[1];y++)for(let x=0;x<dims[0];x++) frames[String(n++)]=[begin[0]+x*size[0],begin[1]+y*size[1],begin[0]+(x+1)*size[0],begin[1]+(y+1)*size[1]]; } }
  let name=frameName; const seen=new Set(); while(!frames[name]&&aliases&&aliases[name]&&!seen.has(name)){seen.add(name);name=aliases[name];}
  return frames[name]||null;
}

function firstFrameRectOf(spec){
  try {
    const names=[]; if(spec.frameList) names.push(...Object.keys(spec.frameList));
    if(spec.frameGrid){ const g=spec.frameGrid; if(g.names){ for(const row of g.names) if(row) for(const n of row) if(n) names.push(n); } else names.push('0'); }
    for(const n of names){ const r=frameRectOf(spec,n); if(r) return r; }
    if(spec.aliases) for(const n of Object.keys(spec.aliases)){ const r=frameRectOf(spec,n); if(r) return r; }
  } catch(e) {}
  return null;
}
const api={parseOperations,processOperations,decodePng,frameRectOf,firstFrameRectOf,fromHex,hueShiftVec4B,makeFadeTable,scaleImage,clampf,ftb,btf};
root.ShipImageDirectives=api; if(typeof module!=='undefined'&&module.exports) module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
