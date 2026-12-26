// Companion experiment, never a substitution for the original bitmap parity gate.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {openStage} from './support/stage.mjs';
import {limitsOf} from '../examples/same-picture/witness.mjs';
import {names,views} from './bitmap-native-three-schedule.mjs';
import {backgrounds,sha,expectedCount,validateBackground} from './bitmap-native-three-background-schedule.mjs';

const [originalPath,probePath,output,engine='blink']=process.argv.slice(2);
if(!originalPath||!probePath||!output||!['blink','gecko','webkit'].includes(engine))throw Error('usage: node scripts/bitmap-native-three-background.mjs original-native.json background-native.json separate-result.json [blink|gecko|webkit]');
const source=readFileSync(originalPath), raw=readFileSync(probePath);
const d=JSON.parse(raw), {width:w,height:h}=d, n=w*h;
const original=validateBackground(source,d);
const assets=original.fixtures.map(row=>({id:row.id,sha256:row.sha256,glb:Buffer.from(row.bytes).toString('base64')}));
const check=(condition,message)=>{if(!condition)throw Error(message);};
const rgb=f=>Array.from({length:3*n},(_,k)=>f.rgba[4*Math.floor(k/3)+k%3]);
const byteArray=(a,len)=>Array.isArray(a)&&a.length===len&&a.every(v=>Number.isInteger(v)&&v>=0&&v<=255);
const gids=f=>Array.isArray(f.ids)&&f.ids.length===n&&Array.isArray(f.depth)&&f.depth.length===n&&f.ids.every(v=>v===0||v===1)&&f.depth.every(Number.isFinite);
const erode=mask=>mask.map((v,i)=>{
  if(!v)return false;
  const x=i%w,y=Math.floor(i/w);
  if(x<2||y<2||x>=w-2||y>=h-2)return false;
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)if(!mask[i+dy*w+dx])return false;
  return true;
});
const linear=x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;};
const stat=a=>{
  check(a.length>0,'empty comparison mask'); const s=a.toSorted((a,b)=>a-b);
  return {count:s.length,mean:s.reduce((a,b)=>a+b,0)/s.length,median:s[Math.floor(s.length/2)],p95:s[Math.ceil(.95*s.length)-1],max:s.at(-1)};
};
const delta=(a,b,mask,fn=x=>x)=>stat(mask.flatMap((v,i)=>v?[0,1,2].map(c=>Math.abs(fn(a[3*i+c])-fn(b[3*i+c]))):[]));
const maskFor=(f,t)=>{
  const mask=erode(f.ids.map((v,i)=>v===1&&t.ids[i]===1));
  if(f.asset.startsWith('base'))return erode(mask.map((v,i)=>v&&
    [i-1,i+1,i-w,i+w].every(j=>[0,1,2].every(c=>Math.abs(f.rgba[4*i+c]-f.rgba[4*j+c])<=1))));
  return mask;
};
function samePreparedDifferentMaterial(a,b){
  const x=a.screen.backgroundProfile.identity,y=b.screen.backgroundProfile.identity;
  return x.prepared!==null&&x.prepared===y.prepared&&x.geometry!==null&&x.geometry===y.geometry&&
    x.material!==null&&y.material!==null&&x.material!==y.material&&JSON.stringify(x.pictures)===JSON.stringify(y.pictures);
}
const geometryEqual=(a,b)=>a.nativeIds.every((v,i)=>v===b.nativeIds[i]&&a.nativeDepth[i]===b.nativeDepth[i]&&
  a.threeIds[i]===b.threeIds[i]&&a.threeDepth[i]===b.threeDepth[i]);
const boundary=i=>i%w===0||i%w===w-1||i<w||i>=n-w;
// The prospective red-only reflectance is obtained independently from the fixed
// MR texels in the original fixture helpers. Base (metalness=0) cannot reflect it.
// The consumed GLB bytes are separately bound by the SHA of the original receipt.
const expectedReflection=name=>{
  if(name.startsWith('base'))return 0;
  const [g,b]=name==='mr-swapped'?[192,64]:[64,192];
  return .5*b/255*(1-.8*g/255)**2;
};
// Convert each observed byte to its half-byte radiance interval; never claim it
// directly measures raw floating radiance. At 255 the upper bound is unbounded.
const interval=b=>[b===0?0:linear(b-.5), b===255?Infinity:linear(b+.5)];
const intervalAccepts=(black,red,amount)=>{
  const b=interval(black),r=interval(red);
  // Two final f32 roundings can differ by at most 2^-22 for non-saturated
  // channels in [0,1]. This is a radiance-interval check, not a screen tolerance.
  return Math.max(b[0]+amount,r[0])<=Math.min(b[1]+amount,r[1])+2**-22;
};
const report={contract:'bitmap-native-three-background-result/v1',originalNativeSha256:sha(source),
  probeSha256:sha(raw),engine,frames:[],pairs:[],reuse:[],mechanismQualified:false,
  parityByBackground:{black:{qualified:false,failures:[]},red:{qualified:false,failures:[]}}};
let stage;
try {
  stage=await openStage(engine,{embeddedPictures:true});
  report.browser=stage.version;report.three=await stage.call('three');
  await stage.call('assets',assets);
  const old=new Map(original.frames.map(f=>[f.asset+'/'+f.view,f]));
  for(const f of d.frames){
    check(byteArray(f.rgba,4*n)&&gids(f),'native buffers');
    const t=await stage.call('mount',f.scene,w,h,{light:'screen',samples:1});
    const profile=await stage.call('bitmapScreenProfile');
    const backgroundProfile=await stage.call('bitmapBackgroundProfile');
    const guides=await stage.call('bitmapSurfaces',f.scene,w,h);
    check(!t.lost&&profile.width===w&&profile.height===h&&!profile.antialias&&profile.actualSamples===0&&byteArray(t.pixels,3*n)&&gids(guides),'actual raster profile/guide mismatch');
    const bg=f.background==='black'?[0,0,0]:[255,0,0];
    assert.deepEqual(backgroundProfile.background,bg.map(v=>v/255),'screen background really changed');
    assert.equal(backgroundProfile.environment,false,'this must not install environment lighting');
    const native=rgb(f), mask=maskFor(f,guides), edge=f.ids.map((v,i)=>(v===1||guides.ids[i]===1)&&!mask[i]);
    const oldFrame=old.get(f.asset+'/'+f.view);
    assert.deepEqual(f.ids,oldFrame.ids);assert.deepEqual(f.depth,oldFrame.depth);
    let borderCount=0;
    for(let i=0;i<n;i++)if(boundary(i)&&f.ids[i]===0&&guides.ids[i]===0){
      assert.deepEqual(native.slice(3*i,3*i+3),bg,'native border background');
      assert.deepEqual(t.pixels.slice(3*i,3*i+3),bg,'Three border background');borderCount++;
    }
    check(borderCount>0,'background not observed');
    const both=f.ids.filter((v,i)=>v===1&&guides.ids[i]===1).length;
    const fp=f.ids.filter((v,i)=>v===0&&guides.ids[i]===1).length, fn=f.ids.filter((v,i)=>v===1&&guides.ids[i]===0).length;
    const limits=limitsOf(report.three,'bitmap-native-three','screen'), inside=delta(native,t.pixels,mask), rim=delta(native,t.pixels,edge);
    const depth=stat(mask.flatMap((v,i)=>v?[Math.abs(f.depth[i]-guides.depth[i])]:[]));
    const depthFailures=mask.filter((v,i)=>v&&Math.abs(f.depth[i]-guides.depth[i])>
      1e-4+Math.max(...[i-1,i+1,i-w,i+w].map(j=>Math.abs(f.depth[i]-f.depth[j])))/8).length;
    const perPixel=stat(mask.flatMap((v,i)=>v?[Math.max(...[0,1,2].map(c=>Math.abs(native[3*i+c]-t.pixels[3*i+c])))]:[]));
    const stray=edge.filter((v,i)=>v&&[0,1,2].some(c=>Math.abs(native[3*i+c]-t.pixels[3*i+c])>limits.edge)).length/n;
    const key=f.asset+'/'+f.view;
    if(perPixel.max>limits.strict||perPixel.median>limits.middle||depthFailures!==0||stray>limits.stray||(fp+fn)/n>limits.stray)
      report.parityByBackground[f.background].failures.push(key+' colour/silhouette');
    report.frames.push({key,background:f.background,sceneSha256:f.sceneSha256,screen:{renderer:t.renderer,version:t.version,profile,backgroundProfile,material:guides.material},
      borderCount,ioU:both/(both+fp+fn),falsePositive:fp,falseNegative:fn,inside,perPixel,rim,linear:delta(native,t.pixels,mask,linear),depth,depthFailures,stray,
      native,three:t.pixels,nativeIds:f.ids,threeIds:guides.ids,nativeDepth:f.depth,threeDepth:guides.depth,mask});
  }
  check(report.frames.length===expectedCount,'incomplete real frames');
  const positiveNative=new Set(),positiveThree=new Set();
  for(const asset of names)for(const view of views){
    const key=asset+'/'+view, black=report.frames.find(f=>f.key===key&&f.background==='black'), red=report.frames.find(f=>f.key===key&&f.background==='red');
    assert.ok(geometryEqual(black,red),'background must not change geometry '+key);
    assert.ok(samePreparedDifferentMaterial(black,red),'prepared identity/material isolation '+key);
    assert.deepEqual(black.screen.backgroundProfile.lights,red.screen.backgroundProfile.lights,'lights changed '+key);
    assert.deepEqual(black.screen.material,red.screen.material,'material changed '+key);
    assert.deepEqual(black.mask,red.mask,'background changed comparison mask '+key);
    const mask=black.mask, amount=expectedReflection(asset);
    let nativeChanged=0,threeChanged=0,nativeWrongChannel=0,threeWrongChannel=0,nativeIntervalFailures=0,threeIntervalFailures=0,nativeDecrease=0,threeDecrease=0;
    for(let i=0;i<n;i++)if(mask[i]){
      const a=black.native.slice(3*i,3*i+3), b=red.native.slice(3*i,3*i+3), t=black.three.slice(3*i,3*i+3), u=red.three.slice(3*i,3*i+3);
      if(a.some((v,c)=>v!==b[c]))nativeChanged++;
      if(t.some((v,c)=>v!==u[c]))threeChanged++;
      if(a[1]!==b[1]||a[2]!==b[2])nativeWrongChannel++;
      if(t[1]!==u[1]||t[2]!==u[2])threeWrongChannel++;
      if(b[0]<a[0])nativeDecrease++;
      if(u[0]<t[0])threeDecrease++;
      if(!intervalAccepts(a[0],b[0],amount))nativeIntervalFailures++;
      if(!intervalAccepts(t[0],u[0],amount))threeIntervalFailures++;
    }
    if(nativeChanged>0&&amount>0)positiveNative.add(asset);
    if(threeChanged>0&&amount>0)positiveThree.add(asset);
    const ok=nativeWrongChannel===0&&threeWrongChannel===0&&nativeIntervalFailures===0&&threeIntervalFailures===0&&
      nativeDecrease===0&&threeDecrease===0&&(amount>0||(nativeChanged===0&&threeChanged===0));
    report.pairs.push({key,ok,expectedRedLinearReflection:amount,maskedPixels:mask.filter(Boolean).length,
      nativeChanged,threeChanged,nativeWrongChannel,threeWrongChannel,nativeIntervalFailures,threeIntervalFailures,nativeDecrease,threeDecrease,nativeDelta:delta(black.native,red.native,mask),threeDelta:delta(black.three,red.three,mask)});
  }
  check(report.pairs.length===names.length*views.length,'incomplete pairs');
  const expectedPositive=names.filter(name=>!name.startsWith('base')).sort();
  check(JSON.stringify([...positiveNative].sort())===JSON.stringify(expectedPositive),'not every metallic fixture exhibited a native response somewhere');
  check(JSON.stringify([...positiveThree].sort())===JSON.stringify(expectedPositive),'not every metallic fixture exhibited a Three response somewhere');
  // Return to both colours and all camera directions in reverse order, using
  // the SAME prepared asset catalogue (assets() is never called again).
  // Actual mountSceneV2 remains the screen path, not a surrogate shader renderer.
  const again=d.frames.filter(f=>['mr','normal-minus'].includes(f.asset)).toReversed();
  for(const f of again){
    const first=report.frames.find(row=>row.key===f.asset+'/'+f.view&&row.background===f.background);
    const t=await stage.call('mount',f.scene,w,h,{light:'screen',samples:1});
    const profile=await stage.call('bitmapScreenProfile');
    const backgroundProfile=await stage.call('bitmapBackgroundProfile');
    const guides=await stage.call('bitmapSurfaces',f.scene,w,h);
    const second={screen:{backgroundProfile}};
    assert.ok(samePreparedDifferentMaterial(first,second),'reuse material isolation '+first.key);
    assert.deepEqual(backgroundProfile.background,first.screen.backgroundProfile.background);
    assert.deepEqual(backgroundProfile.lights,first.screen.backgroundProfile.lights);
    assert.equal(backgroundProfile.environment,false);
    assert.deepEqual(profile,first.screen.profile);
    assert.deepEqual(guides.material,first.screen.material);
    assert.deepEqual(t.pixels,first.three,'stale sky or screen colour in prepared asset reuse');
    assert.deepEqual(guides.ids,first.threeIds);
    assert.deepEqual(guides.depth,first.threeDepth);
    report.reuse.push({key:first.key,background:f.background,ok:true,firstIdentity:first.screen.backgroundProfile.identity,
      replayIdentity:backgroundProfile.identity,rgbSha256:sha(Buffer.from(t.pixels))});
  }
  check(report.reuse.length===12,'incomplete reverse reuse schedule');
  for(const bg of Object.keys(backgrounds))report.parityByBackground[bg].qualified=report.parityByBackground[bg].failures.length===0;
  // This indicates the causal black/red response, NOT production parity.
  report.mechanismQualified=report.pairs.every(p=>p.ok);
  report.predictedBlackFailures=[]; // hypothesis from the pow5/backdrop source correction; not a substituted result
  report.predictedRedFailures=[];
  report.blackPredictionMatches=JSON.stringify(report.parityByBackground.black.failures.toSorted())===JSON.stringify(report.predictedBlackFailures.toSorted());
  report.redPredictionMatches=JSON.stringify(report.parityByBackground.red.failures.toSorted())===JSON.stringify(report.predictedRedFailures.toSorted());
} catch(error){report.error=String(error);report.mechanismQualified=false;}
finally {
  try{await stage?.close();}catch(error){report.closeError=String(error);report.mechanismQualified=false;}
  writeFileSync(output,JSON.stringify(report),{flag:'wx'});
}
if(!report.mechanismQualified)process.exitCode=1;
