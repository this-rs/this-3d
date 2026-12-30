// Bundle this entry for the standalone player. Workers do not inherit
// document import maps. Only transferable data crosses back to WebGL.
import {Vector3} from 'three';
import {terrainJob} from './geography.js';
import {bakePlanetFaces} from './planet-map.js';
import {buffers,install} from './terrain-worker.js';
import {grid} from './site.js';
import {createFooting} from './footing.js';
import {treadSurface} from './tread.js';
import {bakeCanopy} from './foliage.js';
import {bakeForest,moundsOf,siteHabitat,standIndex} from './forest.js';
import {bakeHiker,trailPose} from './hiker.js';
import {around,bakeGrove} from './grove.js';
import {bakeTreeline,localStand,slopesAround} from './treeline.js';
import {formOf,prepareShape} from './timber.js';
import {bakeFloor} from './forest-floor.js';
import {createClearance} from './clearance.js';
import {lakeWind} from './lake-wind.js';
import {substrate,trailMask,bedding} from './soil.js';

function roots(data,origin){
  const feet=createFooting({...grid,levels:data.levels??grid.levels},data),level={level:0,blend:1};
  // Original seed streams also test outlying stems before rejecting
  // them beyond the 600 m draw window. Preserve their finite-height
  // check without needing the mountain mesh for discarded roots.
  return (x,z,normal)=>{
    const y=feet(x,z,level,normal);
    return data.levels&&!Number.isFinite(y)?origin.height(x,z):y;
  };
}

function plants(h,origin,sun,rooted){
  const forest=bakeForest(h,sun,origin);
  rooted?.(forest.packed);
  const slopes=slopesAround(sun,origin,h,forest.packed,around);
  const floor=treadSurface(h,origin.seed,origin,moundsOf(forest.packed,slopes));
  const grove=bakeGrove(h,sun,{image:{data:forest.shade,width:1024},roots:forest.packed,slopes},origin.seed,floor.height,origin);
  const result={forest,grove,slopes,floor:bakeFloor(forest.packed,slopes,grove.stand)};
  if(origin.home)result.hiker=bakeHiker({...trailPose,sun,height:floor.height});
  return result;
}

// Solve the arrival corridor ahead of the first near shadow pass.
// Keep neighbours on slopes even when they are outside the corridor.
// No camera-dependent input ever changes a tree's cuts.
function prepareCuts({ground,packed,stand,trees,all,grid,jobs},origin){
  const index=standIndex(packed);
  index.attachGrove(stand);
  localStand(all,{origin,attachTreeline:(_,find)=>index.attachSlopes(find)},grid);
  const cut=createClearance(trees,{height:roots(ground,origin),
    find:(x,z,r,visit)=>index.find(x,z,r,(data,i)=>visit(data,i,formOf(data,i)))});
  const queue=[];
  for(let i=0;i<packed.length;i+=16){
    const x=packed[i],z=packed[i+2];
    const d2=x*x+(z-Math.max(0,Math.min(96,z)))**2;
    if(d2<=108**2)queue.push({data:packed,i,id:i,d2});
  }
  index.planted.forEach((data,j)=>queue.push({data,i:0,id:-1-j,d2:data[0]**2+data[2]**2}));
  queue.sort((a,b)=>a.d2-b.d2);
  const forms=new Set(queue.map(({data,i})=>formOf(data,i)));
  function prepare(level){
    for(const [form,lod] of jobs)if(lod===level&&forms.has(form)){
      const shape=prepareShape(trees[form],form,level);
      self.postMessage({shape},Array.from(buffers(shape.mesh)));
    }
  }
  // Shadows at 120 m need level 3 first. The much closer level 2
  // can wait for the masks that determine which limbs are present.
  prepare(3);
  // Bound speculation in dense forests. A miss takes the exact live path.
  for(let start=0;start<Math.min(queue.length,3072);start+=48){
    const entries=queue.slice(start,start+48).map(({data,i,id})=>[id,cut(data,i,formOf(data,i))]);
    self.postMessage({entries},Array.from(buffers(entries)));
  }
  prepare(2);
}

function received(port){
  return new Promise((resolve,reject)=>{
    port.onmessage=event=>resolve(event.data);
    port.onmessageerror=()=>reject(new Error('Invalid near terrain'));
  });
}

install(async(job,origin,dir,port,options,stand)=>{
  if(job==='clearance'){
    prepareCuts(stand,origin);
    return {};
  }
  const sun=new Vector3(dir.x,dir.y,dir.z);
  if(job==='light+planet')return {...terrainJob('light',origin,sun),planetFaces:bakePlanetFaces(),foliar:bakeCanopy()};
  if(job==='materials'){
    const region=siteHabitat(origin.seed,origin)?.seed??0;
    const result={textures:{grains:substrate(region).image.data,path:trailMask(origin.home,region).image.data,
      rockFace:bedding(origin.generation).image.data,wind:lakeWind(region).mipmaps}};
    if(port){
      const ground=await received(port);
      // The far trees are made beside this, and leave their place to these.
      Object.assign(result,plants(roots(ground,origin),origin,sun,near=>{
        port.postMessage(near);
        port.close();
      }));
    }
    return result;
  }
  let near;
  const result=terrainJob(job,origin,sun,port?ground=>{
    near=received(port);
    port.postMessage(ground,Array.from(buffers(ground)));
  }:undefined,options);
  if(job==='mesh'){
    const h=roots(result.data,origin);
    if(!port)Object.assign(result,plants(h,origin,sun));
    result.trees=bakeTreeline(result.data,sun,origin,h,near?await near:result.forest.packed);
    port?.close();
  }
  return result;
});
