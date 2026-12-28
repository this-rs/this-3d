import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {bakeForest} from '../examples/descent/forest.js';
import {elevation} from '../examples/descent/site.js';
import {sceneStart} from '../examples/descent/scene-start.js';

test('dry folds keep the lake bed and attenuate metre-scale spikes on the approach',()=>{
  equal(elevation(-52.5,-100),-18.871407556745464);
  equal(elevation(32.75,247.125),49.16274097426968);
  equal(elevation(-51.5,184.75),50.29363628869747);
  // Midpoint deviation from an 8 m chord. Track the worst spike as well
  // as the RMS. Preserve some smaller undulations on the long slopes.
  let sum=0,n=0,peak=0;
  for(let z=125;z<340;z+=3)for(let x=-80;x<80;x+=4){
    const d=.5*(elevation(x-4,z)+elevation(x+4,z))-elevation(x,z);
    sum+=d*d;
    peak=Math.max(Math.abs(d),peak);
    n++;
  }
  const rms=Math.sqrt(sum/n);
  ok(rms>.1&&rms<.4&&peak<1.6,JSON.stringify({rms,peak}));
});

test('the path opens onto a clearing, then woodland returns across the centre line',()=>{
  const {obstacles:trees}=bakeForest(elevation,new Vector3(.748,.36,-.567).normalize());
  let near=0,far=0;
  for(let i=0;i<trees.length;i+=3){
    const z=trees[i+1];
    if(Math.abs(trees[i])>=15||z<=0||z>=250)continue;
    if(z<44)near++;
    else far++;
  }
  equal(near,0);
  ok(far>80&&far<400,String(far));
  for(const [name,yaw,pitch,z] of [['amont',2.91,.18,3.5],['cimes',2.87,.56,0],['lisiere',1.9,.24,0]]){
    const pose=sceneStart('#'+name);
    equal(pose.yaw,yaw);
    equal(pose.pitch,pitch);
    equal(pose.z,z);
  }
});
