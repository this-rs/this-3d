import {test} from 'node:test';
import {deepEqual,equal,notDeepEqual,ok,throws} from 'node:assert/strict';
import {LinearMipmapLinearFilter} from 'three';
import {canopyPitch,canopySpan,createAerialForest} from '../examples/descent/aerial-forest.js';
import {groundLayers} from '../examples/descent/material-array.js';

const side=canopySpan/canopyPitch;
const world=i=>(i+.5)*canopyPitch-canopySpan/2;
const offset=(i,j)=>2*(i+side*j);
const noon=Object.freeze({x:0,y:1,z:0});

test('crown centres project from world XZ to texel centres and clip at both chart edges',()=>{
  const {data,stamp}=createAerialForest(noon);
  equal(data.length,2*side*side);
  // A small sapling covers a fraction of exactly one texel. The two
  // coordinates deliberately have opposite signs and different magnitudes.
  stamp(world(109),world(817),2,1,.5,.3);
  const alpha=data[offset(109,817)];
  ok(alpha>0&&alpha<255);
  equal(data.reduce((n,a,k)=>n+Number(!(k%2)&&a>0),0),1);
  stamp(-canopySpan/2,world(150),18,1,.5,.3);
  stamp(world(700),canopySpan/2,18,1,.5,.3);
  ok(data[offset(0,150)]>0&&data[offset(700,side-1)]>0);
  for(let i=0;i<side;i++){
    equal(data[offset(side-1,i)],0);
    equal(data[offset(i,0)],0);
  }
});

function crown(sun,tint=.1){
  const forest=createAerialForest(sun);
  forest.stamp(world(432),world(544),26,1.2,0,tint);
  return forest;
}

test('tree traits rotate a soft outline independently of the light and overlaps keep the dominant crown',()=>{
  const {data,stamp}=crown(noon);
  const other=crown(noon,.16).data;
  const outline=bytes=>{
    const coverage=[];
    for(let j=-6;j<=6;j++)for(let i=-6;i<=6;i++)
      coverage.push(bytes[offset(432+i,544+j)]);
    return coverage;
  };
  const before=outline(data);
  ok(before.includes(0)&&before.includes(255)&&before.some(a=>a>0&&a<255));
  notDeepEqual(before,outline(other));
  const snapshot=data.slice();
  stamp(world(432),world(544),2,1,1,.95);
  deepEqual(data,snapshot);
});

test('reversing the sun swaps the bright side on X and Z and preserves premultiplied coverage',()=>{
  for(const [x,z] of [[1,0],[0,1]]){
    const a=crown(Object.freeze({x:.8*x,y:.6,z:.8*z})).data;
    const b=crown(Object.freeze({x:-.8*x,y:.6,z:-.8*z})).data;
    const lit=offset(432+2*x,544+2*z),dark=offset(432-2*x,544-2*z);
    ok(a[lit+1]>a[dark+1]&&b[lit+1]<b[dark+1]);
    let edges=0;
    for(let j=-6;j<=6;j++)for(let i=-6;i<=6;i++){
      const k=offset(432+i,544+j),opposite=offset(432-i,544-j);
      equal(a[k],b[k]);
      equal(a[k+1],b[opposite+1]);
      ok(a[k+1]<=a[k]);
      if(a[k]>5&&a[k]<100){
        // A faint edge still contributes light, but never more than
        // its coverage, even before mip filtering.
        ok(a[k+1]>0);
        edges++;
      }
    }
    ok(edges>0);
  }
});

test('ground layers preserve trail, snow and canopy RG, add aerial BA and what has fallen, and leave source buffers untouched',t=>{
  const width=3,height=2,size=width*height;
  const bytes=(length,start)=>Uint8Array.from({length},(_,i)=>start+i);
  const image=data=>({image:{width,height,data}});
  const trail=image(bytes(4*size,9)),snow=bytes(4*size,40);
  const canopy=image(bytes(2*size,80)),aerial=bytes(2*size,120),floor=bytes(2*size,160);
  const inputs=[trail,snow,canopy,aerial,floor],snapshot=structuredClone(inputs);
  for(const extra of [aerial,undefined]){
    const texture=groundLayers(trail,snow,canopy,extra,extra&&floor);
    t.after(()=>texture.dispose());
    const {data,depth}=texture.image;
    equal(depth,4);
    equal(texture.generateMipmaps,true);
    equal(texture.minFilter,LinearMipmapLinearFilter);
    deepEqual(data.subarray(0,4*size),trail.image.data);
    deepEqual(data.subarray(4*size,8*size),snow);
    for(let i=0;i<size;i++){
      const k=8*size+4*i;
      deepEqual(data.subarray(k,k+2),canopy.image.data.subarray(2*i,2*i+2));
      deepEqual(data.subarray(k+2,k+4),extra?extra.subarray(2*i,2*i+2):new Uint8Array(2));
      deepEqual(data.subarray(k+4*size,k+4*size+2),extra?floor.subarray(2*i,2*i+2):new Uint8Array(2));
    }
    data.fill(0);
    deepEqual(inputs,snapshot);
  }
  throws(()=>groundLayers(trail,snow,canopy,aerial.subarray(1)),/Incompatible ground maps/);
  throws(()=>groundLayers(trail,snow,canopy,aerial,floor.subarray(1)),/Incompatible ground maps/);
});
