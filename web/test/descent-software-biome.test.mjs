import {test} from 'node:test';
import {ok,deepEqual,strictEqual} from 'node:assert/strict';
import {worldFrame} from '../examples/descent/world.js';
import {radius} from '../examples/descent/site.js';
import {createPlacement} from '../examples/descent/placement.js';
import {createSoftwareBiome,obstacles} from '../examples/descent/software-biome.js';

const frame=worldFrame(),biome=createSoftwareBiome(frame);
test('software roots use actual planetary heights and the walker contacts the same objects',()=>{
  const discs=obstacles(frame);
  strictEqual(obstacles(frame,.2,.3),discs);
  const roots=new Set(),types=new Set();
  biome.scatter(0,0,12,(x,z,y,size,type)=>{
    ok(Math.abs(frame.height(x,z)-y)<1e-6);
    ok(size>0);
    types.add(type);
    if(type==='pine'||type==='rock'&&size>=.26)roots.add(x+','+z);
  });
  for(const d of discs)ok(roots.has(d.x+','+d.z)&&d.radius>0);
  deepEqual(types,new Set(['pine','rock','grass']));
  const neighbor=worldFrame(0,3/radius*180/Math.PI);
  const tree=createPlacement(neighbor).project(-4.2,-6.1);
  ok(obstacles(neighbor).some(d=>Math.hypot(d.x-tree.x,d.z-tree.z)<1e-6));
  obstacles(frame,60,30);
  deepEqual(obstacles(frame),discs);
});

test('material response separates wet sediment, dry ground, snow and moving water',()=>{
  function shade(h){
    const out=new Float64Array(3);
    biome.shade(0,0,h,0,1,0,.03,0,out);
    return out;
  }
  ok(shade(1200)[2]>shade(6)[2]);
  ok(shade(.06)[0]<shade(1)[0]);
  function water(depth,time){
    const out=new Float64Array(6);
    biome.water(13,-46,depth,0,-.6,-.8,.002,time,out);
    ok(out.every(Number.isFinite));
    ok(out[3]>=0&&out[3]<=1&&out[4]>=0&&out[4]<=1);
    return out;
  }
  const sea=water(40,0);
  ok(water(.2,0)[0]>sea[0]);
  ok(Math.abs(water(40,1)[3]-sea[3])>.0001);
  deepEqual(water(40,0),sea);
});

test('opaque terrain occludes roots, blades and foliage in the software depth pass',()=>{
  const width=210,height=114,focal=120,eye=frame.height(0,0)+1.7;
  const image=new Uint8ClampedArray(width*height*4),depths=new Float32Array(width*height);
  function project(x,y,z,out){
    out[0]=width/2-focal*x/z;
    out[1]=height/2+focal*(y-eye)/z;
    out[2]=-z;
    return z<-.04;
  }
  const view={x:0,z:0,yaw:0,width,height,focal,time:0,image,depths,project};
  depths.fill(.03);
  biome.drawVegetation(view);
  ok(image.every(v=>v===0));
  depths.fill(Infinity);
  biome.drawVegetation(view);
  ok(depths.filter(Number.isFinite).length>300);
  ok(image.some(v=>v>0));
});

test('high sun keeps white snow below clipping and distinguishes adjacent slope angles',()=>{
  const hill=createSoftwareBiome(worldFrame(15.477259,29.007426));
  let last=0;
  for(let i=0;i<5;i++){
    const nx=i*.08,ny=Math.sqrt(1-nx*nx),out=new Float64Array(3);
    hill.shade(0,0,1240,nx,ny,0,.01,0,out);
    ok(out[0]>last&&out[0]>154);
    ok(out[2]>out[1]&&out[1]>out[0]&&out[2]<254);
    last=out[0];
  }
});
