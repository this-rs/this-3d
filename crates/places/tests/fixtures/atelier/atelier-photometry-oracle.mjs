// Independent display-transform diagnostic; no replacement renderer or generated image.
// --self-test: analyse old/new source formulas; does not execute the native shader.
// --capture <scene.json> <seen-dir>: verify actual native HDR/eye/view readback and replay current display.
// --capture-historical <scene.json> <seen-dir>: replay archived pre-shoulder output and predict the bounded curve.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const SHA=b=>createHash('sha256').update(b).digest('hex');
const clamp=(v,a=0,b=1)=>Math.min(b,Math.max(a,v));
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0), lum=v=>dot(v,[.2126,.7152,.0722]);
const mul=(v,m)=>m.map(c=>dot(v,c)), mix=(a,b,t)=>a.map((x,i)=>x*(1-t)+b[i]*t);
const wide=[[.6274,.3293,.0433],[.0691,.9195,.0113],[.0164,.0880,.8956]];
const inset=[[.856627153315983,.0951212405381588,.0482516061458583],[.137318972929847,.761241990602591,.101439036467562],[.11189821299995,.0767994186031903,.811302368396859]];
const outset=[[1.1271005818144368,-.11060664309660323,-.016493938717834573],[-.1413297634984383,1.157823702216272,-.016493938717834257],[-.14132976349843826,-.11060664309660294,1.2519364065950405]];
const output=[[1.6605,-.5876,-.0728],[-.1246,1.1329,-.0083],[-.0182,-.1006,1.1187]];
function photographicRange(c){const peak=Math.max(...c);if(peak<=1)return c;
  const stops=Math.log2(peak),high=4.026069,mapped=high*stops/(high+stops);
  return c.map(v=>v*2**(mapped-stops));
}
function agx(c,extended=false){let inc=mul(mul(c,wide),inset);if(extended)inc=photographicRange(inc);const x=inc.map(v=>clamp((Math.log2(Math.max(v,1e-10))+12.47393)/16.5));
  const curve=x.map(t=>{const t2=t*t,t4=t2*t2;return 15.5*t4*t2-40.14*t4*t+31.96*t4-6.868*t2*t+.4298*t2+.1191*t-.00232;});
  return mul(mul(curve,outset).map(v=>Math.max(v,0)**2.2),output);
}
function historic(c){const g=lum(c);return mix([g,g,g],c,1.12).map(v=>Math.max(v,0)*(Math.max(g,1e-5)/.18)**.16);}
// Bounded display-referred contrast, not RGB/photometric energy transport.
// Same mid-gray and exponent, smooth white shoulder. Compress chroma just enough to
// stay in display gamut instead of clipping it; this does not change HDR light.
function bounded(c){
  const g=clamp(lum(c)), p=.18, gamma=1.16;
  if(g===0||g===1)return [g,g,g];
  const a=g**gamma,b=(1-g)**gamma*(p/(1-p))**(gamma-1),y=a/(a+b);
  const chroma=c.map(v=>1.12*(v-lum(c)));
  let t=1;for(const d of chroma){if(d>0)t=Math.min(t,(1-y)/d);else if(d<0)t=Math.min(t,-y/d);}
  return chroma.map(d=>y+t*d);
}
const encoded=x=>{const v=clamp(x);return v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055;};
function selfTest(){
  const rows=[];for(let i=0;i<=4096;i++){
    const radiance=2**(-12+20*i/4096),a=agx([radiance,radiance,radiance]),old=historic(a),next=bounded(a);
    rows.push({radiance,agx:a,old,next});
  }
  const clips=rows.filter(r=>Math.max(...r.old)>1&&Math.max(...r.agx)<1);
  assert(clips.length>0,'old contrast must demonstrably clip already-bounded output');
  let prior=-1;for(let i=0;i<=10000;i++){const g=i/10000,a=bounded([g,g,g]);assert(a.every(v=>Number.isFinite(v)&&v>=0&&v<=1));assert(a[0]>=prior);prior=a[0];}
  assert(Math.abs(bounded([.18,.18,.18])[0]-.18)<1e-15);
  assert.deepEqual(bounded([1,1,1]),[1,1,1]);assert.deepEqual(bounded([0,0,0]),[0,0,0]);
  let tested=0;for(let r=0;r<=20;r++)for(let g=0;g<=20;g++)for(let b=0;b<=20;b++){let c=[r/20,g/20,b/20],o=bounded(c);assert(o.every(v=>Number.isFinite(v)&&v>=-1e-15&&v<=1+1e-15));tested++;}
  // Exact contrast-vs-AgX source oracle for an achromatic input. Matrices and
  // coefficients above are verbatim literals from show.wgsl; double arithmetic.
  return {kind:'analytic-display-shoulder-only',testedNeutral:10001,testedColors:tested,oldPrematureClipSamples:clips.length,
    firstPrematureClip:clips[0],lastPrematureClip:clips.at(-1),selected:[.18,.5,1,2,4,8,16].map(x=>({radiance:x,agx:agx([x,x,x]),old:historic(agx([x,x,x])),new:bounded(agx([x,x,x]))})),
    limits:'Source-level numeric oracle; not shader execution, HDR transport, calibrated camera or visible scene improvement. Current bounded contrast source, native execution requires the capture or shader witness.'};
}
function half(v){const s=v&32768?-1:1,e=(v>>10)&31,m=v&1023;return e===31?(m?NaN:s*Infinity):e===0?s*m*2**-24:s*(1+m/1024)*2**(e-15);}
function capture(scenePath,out,historical=false){
  const scene=fs.readFileSync(scenePath),doc=JSON.parse(scene),told=JSON.parse(fs.readFileSync(path.join(out,'told.json')));
  const [w,h]=[doc.width,doc.height],last=doc.views.length-1,rec=told.views[last].photometry;
  assert(rec,'actual native photometry receipt missing');assert.equal(rec.kind,'native-photograph-readback-v1');assert.equal(rec.frame,last);assert.equal(rec.sceneSHA256,SHA(scene));assert.deepEqual(told.views[last].short,[]);
  assert(/Apple.*Metal/i.test(told.name)&&!/software|swiftshader|llvmpipe/i.test(told.name));
  const part=n=>{const r=rec.parts[n],b=fs.readFileSync(path.join(out,r.file));assert.equal(b.length,r.bytes);assert.equal(SHA(b),r.sha256);return b;};
  const view=part('view'),eye=part('eye'),light=part('light'),steady=part('steady');
  assert.equal(view.length,384);assert.equal(eye.length,921632);assert.equal(steady.length,w*h*8);
  const vu=k=>view.readUInt32LE(4*k),vf=k=>view.readFloatLE(4*k),ef=k=>eye.readFloatLE(4*k);
  assert.deepEqual([vu(42),vu(43)],[w,h]);assert([6,7].includes(vu(70)));assert(!historical||vu(70)===6);assert.equal(vu(41),0);
  assert.equal(eye.readUInt32LE(16),vu(95));const gain=[ef(0),ef(1),ef(2)];assert(gain.every(v=>Number.isFinite(v)&&v>0));assert(ef(3)>0);
  assert.equal(light.length,vu(36)*vu(37)*8);assert(Number.isFinite(vf(71))&&vf(71)>0&&vf(35)>0);
  const pixels=fs.readFileSync(path.join(out,last+'.rgba'));assert.equal(pixels.length,w*h*4);
  const seen=fs.readFileSync(path.join(out,last+'.seen'));assert.equal(seen.length,12*w*h);
  const weights=f=>[(1-f)**3,4+3*f*f*(f-2),1+3*f*(1+f*(1-f)),f**3];
  function spill(u,v){let x=u*160-.5,y=v*90-.5,fx=x-Math.floor(x),fy=y-Math.floor(y),loX=Math.floor(x)-1,loY=Math.floor(y)-1;
    const wx=weights(fx),wy=weights(fy),sum=[0,0,0];for(let j=0;j<4;j++)for(let i=0;i<4;i++){const at=8+4*(14400+clamp(loY+j,0,89)*160+clamp(loX+i,0,159)),k=wx[i]*wy[j]/36;for(let c=0;c<3;c++)sum[c]+=ef(at+c)*k;}return sum;}
  function sample(i){const x=i%w,y=Math.floor(i/w),u=(x+.5)/w,v=(y+.5)/h,L=[0,1,2].map(c=>half(steady.readUInt16LE(i*8+2*c)));assert(L.every(l=>Number.isFinite(l)&&l>=0));
    const sp=spill(u,v), slant=1/(1+((u-.5)*w/vf(35))**2+((v-.5)*h/vf(35))**2);
    const exposed=mix(L,sp,.065).map((q,c)=>q*gain[c]*vf(71)*(.4+.6*slant*slant)),a=agx(exposed,vu(70)===7),o=historic(a),next=bounded(a);
    let hash=(Math.imul(x,0x9E3779B1)^Math.imul(y,0x85EBCA77)^Math.imul(vu(95),0xC2B2AE3D))>>>0;hash=Math.imul(hash^(hash>>>15),0x2C1B3C6D)>>>0;hash=(hash^(hash>>>13))>>>0;
    const chance=((hash&65535)+(hash>>>16))/65535-1;
    const display=historical?o:next, predicted=display.map(v=>clamp(Math.round(encoded(v)*255+chance),0,255)),candidate=next.map(v=>clamp(Math.round(encoded(v)*255+chance),0,255)),observed=[...pixels.subarray(i*4,i*4+3)];
    return{owner:seen.readUInt32LE(i*12),L,sp,exposed,agx:a,old:o,next,predicted,candidate,observed,error:Math.max(...predicted.map((v,c)=>Math.abs(v-observed[c])))};
  }
  // Deterministic sparse grid plus exact table/window owners, no reconstruction
  // from clipped display. Float16 readback exact; replay uses independent f64.
  let count=0,maxError=0,pastShoulder=0,agxUnderButContrastOver=0,sky=0,geometry=0,sum=0;const bad=[];
  for(let y=3;y<h;y+=8)for(let x=3;x<w;x+=8){const r=sample(y*w+x);count++;maxError=Math.max(maxError,r.error);sum+=r.error;
    if(r.error>2)bad.push([x,y,r.error]);pastShoulder+=Math.max(...r.old)>1;agxUnderButContrastOver+=Math.max(...r.agx)<1&&Math.max(...r.old)>1;sky+=r.owner===0xffffffff;geometry+=r.owner!==0xffffffff;}
  const areas={sky:{},exterior:{},table:{},other:{}};for(const bucket of Object.values(areas))Object.assign(bucket,{count:0,rawY:0,spillY:0,exposedY:0,displayWhite:0,boundedPredictedWhite:0,boundedPredictedAnyClip:0,prematureContrastClipped:0,agxUnderAllContrastOver:0,boundedMaxY:0});
  const base=path.basename(scenePath);const table=base.includes('detail')?[[290,330,490,560],[765,365,925,560]]:[[490,390,590,500],[640,420,740,520]];
  for(let y=3;y<h;y+=8)for(let x=3;x<w;x+=8){const r=sample(y*w+x);const k=r.owner===0xffffffff?'sky':r.owner===5?'exterior':table.some(([x0,y0,x1,y1])=>x>=x0&&x<x1&&y>=y0&&y<y1)?'table':'other';const b=areas[k];b.count++;b.rawY+=lum(r.L);b.spillY+=lum(r.sp);b.exposedY+=lum(r.exposed);b.displayWhite+=Math.min(...r.observed)>=254;b.boundedPredictedWhite+=Math.min(...r.candidate)>=254;b.boundedPredictedAnyClip+=Math.max(...r.candidate)>=254;b.prematureContrastClipped+=Math.max(...r.agx)<1&&Math.max(...r.old)>1;b.agxUnderAllContrastOver+=Math.max(...r.agx)<1&&Math.min(...r.old)>1;b.boundedMaxY=Math.max(b.boundedMaxY,lum(r.next));}
  for(const a of Object.values(areas))for(const k of ['rawY','spillY','exposedY'])a[k]=a.count?a[k]/a.count:null;
  const phaseGains=[];for(const i of [15,31,last])if(i<doc.views.length){const p=told.views[i].photometry;assert.equal(p.sceneSHA256,SHA(scene));assert.equal(p.frame,i);for(const n of ['eye','view']){const part=p.parts[n],raw=fs.readFileSync(path.join(out,part.file));assert.equal(raw.length,part.bytes);assert.equal(SHA(raw),part.sha256);if(n==='eye')phaseGains.push({phase:i,gain:[0,1,2].map(k=>raw.readFloatLE(k*4)),long:raw.readFloatLE(12)});}}
  const receipt={kind:'actual-native-hdr-display-replay',displayReplay:historical?'historical-unbounded':vu(70)===7?'extended-agx-bounded-odds-v1':'bounded-odds-v1',sourceSHA256:SHA(scene),frame:last,adapter:told.name,gain,long:ef(3),viewCount:vu(95),sampleCount:count,sky,geometry,maxError,meanMaxError:sum/count,pastShoulder,agxUnderButContrastOver,phaseGains,areas,bad};
  assert.equal(bad.length,0,'display replay differs beyond 2 LSB: '+JSON.stringify(receipt));return receipt;
}
const [mode,scene,folder]=process.argv.slice(2);
if(mode==='--self-test'){assert(!scene&&!folder);console.log(JSON.stringify(selfTest(),null,2));}
else if(mode==='--capture'||mode==='--capture-historical'){assert(scene&&folder);console.log(JSON.stringify(capture(scene,folder,mode==='--capture-historical'),null,2));}
else throw Error('use --self-test, --capture or --capture-historical scene.json seen-folder');
