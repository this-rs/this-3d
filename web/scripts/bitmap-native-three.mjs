// Independent same-GLB diagnostic: native export is required; no images are reconstructed.
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {openStage} from './support/stage.mjs';
import {limitsOf} from '../examples/same-picture/witness.mjs';
import {validateSchedule,names,views} from './bitmap-native-three-schedule.mjs';
const [input, output, engine='blink']=process.argv.slice(2);
if (!input || !output || !['blink','gecko','webkit'].includes(engine)) throw Error('usage: node scripts/bitmap-native-three.mjs native.json result.json [blink|gecko|webkit]');
const sha=b=>createHash('sha256').update(b).digest('hex');
const bytes=readFileSync(input), d=JSON.parse(bytes), {width:w,height:h}=d, n=w*h;
const check=(condition,message)=>{if(!condition)throw Error(message);};
validateSchedule(d);
const ids=new Set(d.fixtures.map(x=>x.id));
const assets=d.fixtures.map(x=>{
  check(Array.isArray(x.bytes)&&x.bytes.every(b=>Number.isInteger(b)&&b>=0&&b<=255),'invalid GLB bytes');
  const buf=Buffer.from(x.bytes);
  check(sha(buf)===x.sha256,'asset hash');
  return {id:x.id,sha256:x.sha256,glb:buf.toString('base64')};
});
const rgb=f=>Array.from({length:3*n},(_,k)=>f.rgba[4*Math.floor(k/3)+k%3]);
const byteArray=(a,len)=>Array.isArray(a)&&a.length===len&&a.every(v=>Number.isInteger(v)&&v>=0&&v<=255);
const validGuides=f=>f.ids.length===n&&f.depth.length===n&&f.ids.every(v=>v===0||v===1)&&f.depth.every(Number.isFinite);
const erode=mask=>mask.map((v,i)=>{
  if(!v)return false;
  const x=i%w,y=Math.floor(i/w);
  if(x<2||y<2||x>=w-2||y>=h-2)return false;
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)if(!mask[i+dy*w+dx])return false;
  return true;
});
const linear=x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;};
const stat=a=>{
  check(a.length>0,'empty comparison mask');
  const s=a.toSorted((a,b)=>a-b);
  return {count:s.length,mean:s.reduce((a,b)=>a+b,0)/s.length,median:s[Math.floor(s.length/2)],p95:s[Math.ceil(.95*s.length)-1],max:s.at(-1)};
};
const delta=(a,b,mask,fn=x=>x)=>stat(mask.flatMap((v,i)=>v?[0,1,2].map(c=>Math.abs(fn(a[3*i+c])-fn(b[3*i+c]))):[]));
const maskFor=(f,t)=>{
  const mask=erode(f.ids.map((v,i)=>v===1&&t.ids[i]===1));
  // Native nearest-texel boundaries are determined only by the native fixture;
  // no test result from Three is used to silently move or exclude a colour seam.
  if(f.asset.startsWith('base'))return erode(mask.map((v,i)=>v&&
    [i-1,i+1,i-w,i+w].every(j=>[0,1,2].every(c=>Math.abs(f.rgba[4*i+c]-f.rgba[4*j+c])<=1))));
  return mask;
};
const stage=await openStage(engine,{embeddedPictures:true});
const report={contract:'bitmap-native-three-witness-result/v1',inputSha256:sha(bytes),engine,nativeSamples:1,
  fixtures:assets.map(({id,sha256})=>({id,sha256})),frames:[],negative:[],qualified:false};
const failures=[];
try {
  report.browser=stage.version;report.three=await stage.call('three');
  await stage.call('assets',assets);
  for(const f of d.frames){
    check(ids.has(f.asset)&&f.scene.nodes.length===1&&f.scene.nodes[0].asset===f.asset&&!f.scene.nodes[0].material,'scene mismatch');
    check(sha(f.sceneText)===f.sceneSha256&&JSON.stringify(JSON.parse(f.sceneText))===JSON.stringify(f.scene),'native scene hash');
    check(byteArray(f.rgba,4*n)&&validGuides(f),'native buffers');
    const t=await stage.call('mount',f.scene,w,h,{light:'screen',samples:1});
    const profile=await stage.call('bitmapScreenProfile');
    const guides=await stage.call('bitmapSurfaces',f.scene,w,h);
    check(!t.lost&&profile.width===w&&profile.height===h&&!profile.antialias&&profile.actualSamples===0&&byteArray(t.pixels,3*n)&&validGuides(guides),'actual raster profile/guide mismatch');
    const mask=maskFor(f,guides), native=rgb(f), edge=f.ids.map((v,i)=>(v===1||guides.ids[i]===1)&&!mask[i]);
    const both=f.ids.filter((v,i)=>v===1&&guides.ids[i]===1).length;
    const fp=f.ids.filter((v,i)=>v===0&&guides.ids[i]===1).length, fn=f.ids.filter((v,i)=>v===1&&guides.ids[i]===0).length;
    const limits=limitsOf(report.three,'bitmap-native-three','screen'), inside=delta(native,t.pixels,mask), rim=delta(native,t.pixels,edge);
    const depth=stat(mask.flatMap((v,i)=>v?[Math.abs(f.depth[i]-guides.depth[i])]:[]));
    // Existing render-contract flat-face cap: 1e-4m plus one eighth of a pixel's slope.
    const depthFailures=mask.filter((v,i)=>v&&Math.abs(f.depth[i]-guides.depth[i])>
      1e-4+Math.max(...[i-1,i+1,i-w,i+w].map(j=>Math.abs(f.depth[i]-f.depth[j])))/8).length;
    const perPixel=stat(mask.flatMap((v,i)=>v?[Math.max(...[0,1,2].map(c=>Math.abs(native[3*i+c]-t.pixels[3*i+c])))]:[]));
    const perQuadrant=f.asset.startsWith('base')&&f.view==='front'?[0,1,2,3].map(q=>{
      const m=mask.map((v,i)=>v&&((i%w>=w/2?1:0)+(Math.floor(i/w)>=h/2?2:0))===q);
      return {q,bytes:delta(native,t.pixels,m),linear:delta(native,t.pixels,m,linear)};
    }):[];
    const key=f.asset+'/'+f.view;
    // The existing screen limits are an explicit diagnostic gate, not a new relaxed asset-specific tolerance.
    const stray=edge.filter((v,i)=>v&&[0,1,2].some(c=>Math.abs(native[3*i+c]-t.pixels[3*i+c])>limits.edge)).length/n;
    if(perPixel.max>limits.strict||perPixel.median>limits.middle||depthFailures!==0||stray>limits.stray||(fp+fn)/n>limits.stray){
      failures.push(key+' colour/silhouette');
      console.error(`${key} failed. sRGB median ${perPixel.median} (limit ${limits.middle}), max ${perPixel.max} (limit ${limits.strict}), `+
        `depth failures ${depthFailures}, edge outlier fraction ${stray}, silhouette mismatch fraction ${(fp+fn)/n} (limit ${limits.stray} each).`);
    }
    // Keep every result: independently measured geometry, linear/sRGB, controls, masks and actual bytes.
    report.frames.push({key,sceneSha256:f.sceneSha256,screen:{renderer:t.renderer,version:t.version,profile,material:guides.material},
      ioU:both/(both+fp+fn),falsePositive:fp,falseNegative:fn,inside,perPixel,rim,linear:delta(native,t.pixels,mask,linear),depth,depthFailures,stray,perQuadrant,
      native,three:t.pixels,nativeIds:f.ids,threeIds:guides.ids,nativeDepth:f.depth,threeDepth:guides.depth,mask});
  }
  for(const view of views)for(const [a,b,expect] of [
    ['base','base-flat','changed'],['mr','mr-swapped','changed'],['mr','mr-r','same'],
    ['normal-minus','normal-plus','changed'],['normal-minus','normal-flat','changed']]){
    const x=report.frames.find(f=>f.key===a+'/'+view), y=report.frames.find(f=>f.key===b+'/'+view);
    const equalGeometry=x.nativeIds.every((v,i)=>v===y.nativeIds[i]&&x.nativeDepth[i]===y.nativeDepth[i]&&x.threeIds[i]===y.threeIds[i]&&x.threeDepth[i]===y.threeDepth[i]);
    const mask=x.mask.map((v,i)=>v&&y.mask[i]), native=delta(x.native,y.native,mask), three=delta(x.three,y.three,mask);
    const ok=equalGeometry&&(expect==='same'?native.max===0&&three.max===0:native.max>2&&three.max>2);
    report.negative.push({view,a,b,expect,ok,equalGeometry,native,three});
    if(!ok){
      failures.push(view+' '+a+'/'+b+' dependency control');
      console.error(`${view} ${a}/${b} expected ${expect} colour. Geometry equal ${equalGeometry}, native max delta ${native.max}, Three max delta ${three.max}.`);
    }
  }
  check(report.frames.length===names.length*views.length&&report.negative.length===5*views.length,'incomplete actual comparison');
  report.qualified=failures.length===0;report.failures=failures;
} catch(error){report.error=String(error);failures.push(report.error);report.failures=failures;}
finally{
  try { await stage.close(); } catch(error) { report.qualified=false; failures.push('closing real browser: '+String(error)); report.failures=failures; }
  writeFileSync(output,JSON.stringify(report),{flag:'wx'});
}
if(!report.qualified){
  if(report.error)console.error(report.error);
  console.error(`Bitmap witness failed with ${failures.length} failure(s) across ${report.frames.length} frames and ${report.negative.length} controls.`);
  process.exitCode=1;
}
