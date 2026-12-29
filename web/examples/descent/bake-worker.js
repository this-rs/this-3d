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
import {bakeTwigs} from './twigs.js';
import {bakeForest,siteHabitat} from './forest.js';
import {bakeHiker,trailPose} from './hiker.js';
import {bakeGrove} from './grove.js';
import {bakeTreeline} from './treeline.js';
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

function plants(h,origin,sun){
  const forest=bakeForest(h,sun,origin);
  const floor=treadSurface(h,origin.seed,origin);
  const grove=bakeGrove(h,sun,{image:{data:forest.shade,width:1024},roots:forest.packed},origin.seed,floor.height,origin);
  const result={forest,grove};
  if(origin.home)result.hiker=bakeHiker({...trailPose,sun,height:floor.height});
  return result;
}

install(async(job,origin,dir,port,options)=>{
  const sun=new Vector3(dir.x,dir.y,dir.z);
  if(job==='light+planet')return {...terrainJob('light',origin,sun),planetFaces:bakePlanetFaces(),foliar:bakeCanopy(),twigs:bakeTwigs()};
  if(job==='materials'){
    const region=siteHabitat(origin.seed,origin)?.seed??0;
    const result={textures:{grains:substrate(region).image.data,path:trailMask(origin.home,region).image.data,
      rockFace:bedding(origin.generation).image.data,wind:lakeWind(region).mipmaps}};
    if(port){
      const ground=await new Promise((resolve,reject)=>{
        port.onmessage=event=>resolve(event.data);
        port.onmessageerror=()=>reject(new Error('Invalid near terrain'));
      });
      port.close();
      Object.assign(result,plants(roots(ground,origin),origin,sun));
    }
    return result;
  }
  const result=terrainJob(job,origin,sun,port?ground=>{
    port.postMessage(ground,Array.from(buffers(ground)));
    port.close();
  }:undefined,options);
  if(job==='mesh'){
    const h=roots(result.data,origin);
    if(!port)Object.assign(result,plants(h,origin,sun));
    result.trees=bakeTreeline(result.data,sun,origin,h);
  }
  return result;
});
