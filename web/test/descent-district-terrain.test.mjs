import test from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {Vector3} from 'three';

// Mirror the optional define shared by the standalone player and workers.
globalThis.__NADIR_DISTRICT__={
  grading:[{x:0,z:0,halfX:23,halfZ:94},{x:0,z:0,halfX:76,halfZ:17}],
  trees:[{x:6.15,y:.15,z:-92,scale:.7,yaw:1},{x:-6.15,y:.15,z:89,scale:.6,yaw:3}]
};
const {districtSite:site,districtDistance}=await import('../examples/descent/district-site.js');
delete globalThis.__NADIR_DISTRICT__;
const {worldFrame}=await import('../examples/descent/world.js');
const {grid,elevation}=await import('../examples/descent/site.js');
const {terrainJob}=await import('../examples/descent/geography.js');
const {createFooting}=await import('../examples/descent/footing.js');
const {createTread}=await import('../examples/descent/tread.js');
const {bakeForest}=await import('../examples/descent/forest.js');
const {bakeGrove}=await import('../examples/descent/grove.js');
const {plantPatches}=await import('../examples/descent/habitat.js');
const {createWalker}=await import('../examples/descent/walk.js');

test('survey applies only at the lake and preserves the shore and old town',()=>{
  const home=worldFrame();
  for(const [x,z] of [[1.55,-32.6],[0,0],[-555,370],[300,124],[0,360]])
    ok(Math.abs(home.height(x,z)-elevation(x,z))<1e-8);
  const remote=worldFrame(0,.001);
  ok(Math.abs(remote.height(0,site.z)-site.y)>1);
  ok(districtDistance(62,site.z+66)>30);
  equal(home.height(site.x,site.z),home.relief(site.x,site.z));
});

test('the terrain workers, planted stand and running surface share one survey',t=>{
  const origin=worldFrame(),sun=new Vector3(.748,.36,-.567).normalize();
  let prefix;
  const {data}=terrainJob('mesh',origin,sun,ground=>{prefix=ground;});
  function surface(mesh){
    const feet=createFooting({...grid,levels:mesh.levels??grid.levels},mesh);
    return (x,z,n)=>feet(x,z,{level:0,blend:1},n);
  }
  const base=surface(data),near=surface(prefix),tread=createTread(base,0,{origin});
  t.after(()=>tread.geometry.dispose());
  for(const plot of site.grading){
    for(let i=-plot.halfX;i<=plot.halfX;i+=2)for(let j=-plot.halfZ;j<=plot.halfZ;j+=2){
      const x=site.x+plot.x+i,z=site.z+plot.z+j;
      equal(near(x,z),base(x,z));
      const gap=site.y-tread.contact(x,z);
      ok(gap>.015&&gap<.025);
    }
  }
  const forest=bakeForest(near,sun,origin);
  const grove=bakeGrove(near,sun,{image:{data:forest.shade,width:1024},roots:forest.packed},
    0,tread.height,origin);
  const {packed,obstacles}=forest;
  let streets=0;
  for(let i=0;i<packed.length;i+=16){
    const [x,y,z,h]=packed.subarray(i,i+4);
    if(districtDistance(x,z)>0)continue;
    const tree=site.trees.find(p=>Math.abs(p.x+site.x-x)<.001&&Math.abs(p.z+site.z-z)<.001);
    ok(tree&&Math.abs(y-site.y-tree.y)<.001&&h>4&&h<7);
    equal(Math.round(packed[i+11]/2),1);
    streets++;
  }
  equal(streets,site.trees.length);
  for(const {data} of grove.grass)
    for(let i=0;i<data.length;i+=12)ok(districtDistance(data[i],data[i+2])>.79);
  for(const {data} of plantPatches(origin,tread.height,site.x,site.z).values())
    for(let i=0;i<data.length;i+=16)ok(districtDistance(data[i],data[i+2])>.79);

  const trunks=grove.obstacles.slice();
  for(let i=0;i<obstacles.length;i+=3)
    trunks.push({x:obstacles[i],z:obstacles[i+1],radius:obstacles[i+2]});
  equal(trunks.filter(p=>districtDistance(p.x,p.z)===0).length,streets);
  const walk=createWalker(tread.contact,trunks,{swim:true,inertia:true});
  const pose={x:1.55,z:-32.6,yaw:Math.PI};
  for(let i=0;i<2400&&pose.z<site.z;i++)walk(pose,{forward:1,run:true},1/60);
  ok(pose.z>=site.z&&Math.abs(pose.x)<3);
});
