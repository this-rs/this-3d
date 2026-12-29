import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {RedFormat} from 'three';
import {createTracks,sinkage,substrate} from '../examples/descent/tracks.js';
import {worldFrame} from '../examples/descent/world.js';

const origin=worldFrame(),snow=()=>1100;
const sole={x:0,z:0,step:1,side:1,yaw:0,force:700,standing:false,roll:.5,wetsuit:false};
function setup(t,groundAt=snow,options){
  const tracks=createTracks(origin,groundAt,options);
  t.after(()=>tracks.dispose());
  return tracks;
}
const close=(a,b)=>ok(Math.abs(a-b)<1e-10,`${a} != ${b}`);

test('R8 uploads merge solver steps and reproduce both complete atlases byte for byte',t=>{
  const resident=new Map(),versions=new Map(),copies=[];
  const renderer={copyTextureToTexture(source,map,box,position){
    equal(map.format,RedFormat);
    equal(source.format,RedFormat);
    ok(source!==map&&source.isDataTexture);
    equal(source.image.data,map.image.data);
    equal(versions.get(map),map.version,'no patch before the full upload');
    const {min,max}=box,{data,width:n}=source.image;
    ok(min.x>=0&&min.y>=0&&max.x<=n&&max.y<=n&&min.equals(position));
    for(let y=min.y;y<max.y;y++){
      const start=y*n+min.x;
      resident.get(map).set(data.subarray(start,y*n+max.x),start);
    }
    copies.push((max.x-min.x)*(max.y-min.y));
  }};
  const tracks=setup(t,snow,{renderer});
  const maps=[tracks.uniforms.prints.value,tracks.uniforms.farPrints.value];
  function render(full,partial){
    copies.length=0;
    tracks.upload();
    equal(copies.length,partial);
    for(const map of maps){
      if(map.version!==versions.get(map)){
        full--;
        resident.set(map,map.image.data.slice());
        versions.set(map,map.version);
        map.onUpdate(map);
      }
      ok(Buffer.from(resident.get(map).buffer).equals(map.image.data));
    }
    equal(full,0);
  }
  function step(id,x,z,roll=.5){
    tracks.onLoad({...sole,step:id,x,z,roll,yaw:.41*id});
    tracks.update(0,0);
  }
  step(1,0,0);
  render(2,0);
  step(2,.2,-.48,.1);
  step(2,.2,-.48);
  step(2,.2,-.48,.95);
  render(0,2);
  ok(copies[0]+copies[1]<2048,'one sole should transfer under 2 KiB');
  render(0,0);
  step(3,-5.99,5.98);
  render(0,2);
  step(4,17.99,-17.98);
  render(0,1);
  step(5,.4,.4);
  tracks.update(1.3,0);
  render(1,1);
  tracks.update(1.3,0,.002);
  render(2,0);
  step(6,-.5,.4);
  tracks.restore();
  step(7,.5,.5);
  render(2,0);
  step(8,.8,-.4);
  render(0,2);
});

test('soil compaction follows pressure and saturates at a material limit',()=>{
  let previous=Infinity;
  for(const [soil,yieldPa,limit] of [
    ['snow',2400,.089],['sand',7600,.037],['loam',15800,.014],['rock',3e6,0]
  ]){
    const depth=sinkage(soil,700,.023);
    ok(depth<previous);
    previous=depth;
    equal(sinkage(soil,yieldPa*.01,.01),0);
    equal(sinkage(soil,0,.01),0);
    equal(sinkage(soil,700,0),0);
    close(depth,sinkage(soil,350,.0115));
    close(sinkage(soil,1e9,.01),limit);
    if(limit)ok(sinkage(soil,700,.01)>depth&&depth>0);
    else equal(depth,0);
  }
  for(const [height,material] of [[-1,'sand'],[.24,'sand'],[4,'loam'],[710,'rock'],[1100,'snow']])
    equal(substrate(origin,()=>height,0,0),material);
  equal(substrate(origin,x=>-1+1.3*x,0,0),'rock');
  equal(substrate(origin,x=>1100+1.3*x,0,0),'rock');
  equal(substrate(worldFrame(65,44),()=>4,0,0),'snow');
});

test('one planted foot loads the heel, sole and forefoot without moving the print',t=>{
  const tracks=setup(t);
  tracks.onLoad({...sole,roll:.1});
  tracks.update(0,0);
  const heel=tracks.depthAt(0,-.11);
  ok(heel>.06);
  equal(tracks.depthAt(0,.11),0);
  ok(tracks.depthAt(-.065,-.11)<0,'displaced rim beside the heel');
  tracks.onLoad(sole);
  tracks.update(0,0);
  const toe=tracks.depthAt(.006,.11);
  ok(toe>0&&tracks.depthAt(0,0)>0);
  tracks.onLoad({...sole,roll:.89});
  tracks.update(0,0);
  equal(tracks.count,1);
  close(tracks.depthAt(0,-.11),heel);
  ok(tracks.depthAt(.006,.11)>toe);
  close(tracks.last.pressure,sole.force/.013);
  const pressure=tracks.last.pressure;
  // Integral texel offsets keep the reflected and rotated samples aligned.
  for(const [step,x,side,yaw] of [[2,-.75,-1,0],[3,.75,1,Math.PI/2],[4,1.5,1,0]])
    tracks.onLoad({...sole,step,x,side,yaw,roll:.89,wetsuit:step===4});
  tracks.update(0,0);
  ok(tracks.depthAt(.05,.11)>tracks.depthAt(-.05,.11));
  close(tracks.depthAt(.05,.11),tracks.depthAt(-.75-.05,.11));
  close(tracks.depthAt(.05,.11),tracks.depthAt(.75+.11,-.05));
  ok(tracks.last.pressure>pressure,'smaller swim shoe');
  ok(tracks.depthAt(.005,.147)>0&&tracks.depthAt(1.505,.147)<=0);
});

test('the atlas follows the walker, restores world contacts and evicts the oldest step',t=>{
  const tracks=setup(t,snow,{capacity:2});
  const x=-1.173,z=.447;
  tracks.onLoad({...sole,x,z});
  tracks.update(x,z);
  const depth=tracks.depthAt(x,z),version=tracks.revision;
  ok(depth>0);
  tracks.update(x+.1,z-.2);
  equal(tracks.revision,version);
  tracks.update(x+1.7,z-2.1);
  close(tracks.depthAt(x,z),depth);
  tracks.update(19,-22);
  equal(tracks.depthAt(x,z),0);
  equal(tracks.count,1);
  tracks.onLoad({...sole,step:2,x:19,z:-22});
  tracks.update(x,z);
  close(tracks.depthAt(x,z),depth);
  tracks.onLoad({...sole,step:3});
  tracks.update(x,z);
  equal(tracks.count,2);
  equal(tracks.depthAt(x,z),0);
  ok(tracks.depthAt(0,0)>0);
  tracks.update(19,-22);
  ok(tracks.depthAt(19,-22)>0);
});

test('an explicit budget keeps only the last 2048 contacts on a long walk',t=>{
  const tracks=setup(t,snow,{capacity:2048});
  for(let i=0;i<=2048;i++)tracks.onLoad({...sole,step:i,z:-.75*i});
  tracks.update(0,0);
  equal(tracks.count,2048);
  equal(tracks.depthAt(0,0),0);
  ok(tracks.depthAt(0,-.75)>0);
  tracks.update(0,-1536);
  ok(tracks.depthAt(0,-1536)>0);
});

function distant(tracks,x,z){
  const {farPrints,farPrintChart}=tracks.uniforms;
  const chart=farPrintChart.value,{data,width:n}=farPrints.value.image;
  if(!chart.z)return 0;
  const u=(x-chart.x)*chart.z*n+n/2-.5,v=(z-chart.y)*chart.z*n+n/2-.5;
  const i=Math.floor(u),j=Math.floor(v),k=i+j*n;
  if(i<0||j<0||i>=n-1||j>=n-1)return 0;
  const a=data[k]*(1-u+i)+data[k+1]*(u-i),b=data[k+n]*(1-u+i)+data[k+n+1]*(u-i);
  return ((1-v+j)*a+(v-j)*b-32)*.0005;
}

test('distant depressions survive dry travel and recentering without affecting local physics',t=>{
  const tracks=setup(t);
  const x=-9.087,z=2.531;
  tracks.onLoad({...sole,x,z});
  tracks.update(0,0);
  const far=distant(tracks,x,z);
  ok(far>.02);
  equal(tracks.depthAt(x,z),0);
  const revision=tracks.revision;
  for(let i=0;i<120;i++)tracks.update(.1,-.2,0);
  equal(tracks.revision,revision);
  for(const [a,b] of [[-2.731,2.1],[-4.885,-.27],[x,z]]){
    tracks.update(a,b);
    close(distant(tracks,x,z),far);
  }
  const near=tracks.depthAt(x,z);
  ok(near>.02);
  tracks.update(85,-120);
  equal(tracks.uniforms.farPrintChart.value.z,0);
  tracks.update(x,z);
  close(distant(tracks,x,z),far);
  close(tracks.depthAt(x,z),near);
  tracks.update(x,z,.009);
  ok(distant(tracks,x,z)<far&&tracks.depthAt(x,z)<near);
  tracks.update(x,z,.1);
  equal(distant(tracks,x,z),0);
  equal(tracks.depthAt(x,z),0);
});

test('archived contacts regain their exact relief on return and are only buried by snow',t=>{
  const tracks=setup(t,x=>x< -2?.24:1100);
  const x=-1.173,z=.447;
  for(const roll of [.1,.45,.87])tracks.onLoad({...sole,x,z,roll,yaw:.91,side:-1});
  tracks.onLoad({...sole,x:-3,z,step:2,wetsuit:true});
  tracks.update(0,0);
  const {prints,farPrints}=tracks.uniforms;
  const near=prints.value.image.data.slice(),far=farPrints.value.image.data.slice();
  for(let i=0;i<2048;i++)tracks.onLoad({...sole,x:125,z:-.75*i,step:i+3});
  tracks.update(125,-1536);
  equal(tracks.count,2050);
  equal(tracks.archivedCount,2);
  tracks.update(0,0);
  ok(Buffer.from(prints.value.image.data.buffer).equals(near));
  ok(Buffer.from(farPrints.value.image.data.buffer).equals(far));
  const sand=tracks.depthAt(-3,z);
  tracks.update(125,-1536,.12);
  tracks.update(0,0);
  equal(tracks.depthAt(x,z),0);
  equal(distant(tracks,x,z),0);
  close(tracks.depthAt(-3,z),sand);
  equal(tracks.archivedCount,1);
  equal(tracks.count,1);
});

test('powder forms pressure-dependent broken rims and loose clumps outside the sole',t=>{
  function relief(groundAt,force){
    const tracks=setup(t,groundAt);
    tracks.onLoad({...sole,force});
    tracks.update(0,0);
    const {data,width:n}=tracks.uniforms.prints.value.image;
    let rim=0,peak=0,chips=0,hollow=0;
    for(let j=-22;j<22;j++)for(let i=-22;i<22;i++){
      const d=data[(j+n/2)*n+i+n/2]-32;
      if(d<0){
        rim-=d;
        peak=Math.max(peak,-d);
        if(Math.abs(i+.5)*12/n>.105||Math.abs(j+.5)*12/n>.185)chips++;
      }else hollow+=d;
    }
    return {rim,peak,chips,hollow};
  }
  const light=relief(snow,120),heavy=relief(snow,700),saturated=relief(snow,6000);
  ok(heavy.rim>light.rim&&heavy.peak>light.peak);
  ok(heavy.chips>light.chips&&heavy.chips>3);
  ok(saturated.peak<=32&&saturated.rim<saturated.hollow);
  equal(relief(()=>.21,700).chips,0);
});

test('the foot solver tapers the edge of the moving mesh like the terrain shader',t=>{
  const tracks=setup(t);
  tracks.onLoad(sole);
  tracks.update(0,0);
  const depth=tracks.depthAt(0,0);
  tracks.update(4.5,0);
  const u=(4.5/12-.352)/(.414-.352);
  close(tracks.depthAt(0,0),depth*(1-u*u*(3-2*u)));
  tracks.update(5.625,0);
  equal(tracks.depthAt(0,0),0);
  tracks.update(-1,0);
  close(tracks.depthAt(0,0),depth);
});

test('the same snowfall produces identical relief at different frame rates',t=>{
  function cover(frames){
    const tracks=setup(t);
    tracks.onLoad({...sole,standing:true});
    tracks.update(0,0);
    const before=tracks.depthAt(0,0);
    for(let i=0;i<frames;i++)tracks.update(0,0,.0023/frames);
    close(tracks.cover,.0023);
    ok(tracks.depthAt(0,0)<before&&tracks.depthAt(0,0)>0);
    return Buffer.from(tracks.uniforms.prints.value.image.data.buffer);
  }
  const once=cover(1);
  for(const hz of [5,60])ok(once.equals(cover(hz)),'different snow raster at '+hz+' Hz');
});

test('snow buries old snow tracks offscreen without filling sand or loam',t=>{
  const tracks=setup(t,x=>x<-.5?.3:x<.5?4:x<1.5?1100:710);
  for(const x of [-1,0,1,2])tracks.onLoad({...sole,x,step:x+2});
  tracks.update(0,0);
  const depth=x=>tracks.depthAt(x,0);
  ok(depth(1)>depth(-1)&&depth(-1)>depth(0)&&depth(0)>0);
  equal(depth(2),0);
  equal(tracks.count,3);
  const [sand,loam,fresh]=[-1,0,1].map(depth);
  tracks.update(-18,10,.12);
  tracks.update(0,0);
  equal(tracks.count,2);
  equal(depth(1),0);
  equal(depth(-1),sand);
  equal(depth(0),loam);
  const version=tracks.revision;
  tracks.onLoad({...sole,step:2,force:500});
  tracks.update(0,0,.005);
  equal(tracks.revision,version,'unchanged soil should not upload the atlas');
  tracks.onLoad({...sole,x:1,step:5});
  tracks.update(0,0);
  equal(depth(1),fresh,'old snowfall must not bury a new contact');
});

test('incremental loading and replay after a chart shift leave the same overlapping relief',t=>{
  const tracks=setup(t);
  for(let i=0;i<42;i++){
    for(const roll of [.15,.45,.87]){
      tracks.onLoad({...sole,roll,x:.45*Math.sin(i),z:.3*Math.cos(i),step:i,yaw:.18*i});
      tracks.update(0,0);
    }
  }
  const bytes=tracks.uniforms.prints.value.image.data;
  const far=tracks.uniforms.farPrints.value.image.data;
  const distantBefore=far.slice();
  const before=bytes.slice();
  tracks.update(20,0);
  tracks.update(0,0);
  ok(Buffer.from(bytes.buffer).equals(before));
  ok(Buffer.from(far.buffer).equals(distantBefore));
});
