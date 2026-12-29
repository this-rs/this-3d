import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {createGroundPlan,createMounds,plans,standing,trunkFoot} from '../examples/descent/ground-plan.js';
import {bakeForest,footOf} from '../examples/descent/forest.js';
import {bakeGrove} from '../examples/descent/grove.js';
import {bakeTreeline} from '../examples/descent/treeline.js';
import {plantPatches} from '../examples/descent/habitat.js';
import {formOf} from '../examples/descent/timber.js';
import {buildTrunk} from '../examples/descent/trunk.js';
import {long,places} from '../examples/descent/tree-mesh.js';
import {createPlacement} from '../examples/descent/placement.js';
import {trailDistance} from '../examples/descent/site.js';
import {worldFrame} from '../examples/descent/world.js';
import {trees} from './support/grown-stand.mjs';

const sun=new Vector3(.748,.36,-.567).normalize();

test('the foot that keeps its place is that of the bark that is drawn, roots and all',()=>{
  equal(plans.length,trees.length);
  for(const [form,tree] of trees.entries()){
    const {thick,height,reach}=plans[form],foot=trunkFoot([0,0,0,height,1,0,1,1,1],0,form);
    ok(Math.abs(places(tree).point[3]-thick)<2e-4&&Math.abs(tree.height-height)<2e-3,'stale foot '+form);
    const {attributes:{position,local}}=buildTrunk(tree,true);
    let seen=0,far=0,roots=0;
    for(let i=0;i<position.count;i++){
      const x=(position.getX(i)-.5)*tree.size+long*local.getX(i),z=(position.getZ(i)-.5)*tree.size+long*local.getZ(i);
      const y=(position.getY(i)-1/32)*tree.size+long*local.getY(i);
      if(Math.abs(y-.02)>.12*thick)continue;
      seen++;
      if(Math.hypot(x,z)>foot.trunk)roots++;
      if(Math.abs(foot.off(x,z))>.03+.30*thick)far++;
    }
    ok(seen>30&&far<.05*seen,'form '+form+': '+far+' of '+seen+' points');
    // A grown tree shows its roots further out than its trunk goes.
    ok(form%6<3||roots>5&&reach>2.2*thick,'form '+form+' has '+roots);
    ok(foot.off(0,0)<-.6*thick&&foot.off(reach+1,0)>.9&&foot.walk>thick&&foot.walk<foot.trunk);
  }
});

test('the ground comes up against the roots, is uneven around a stem, and is left alone away from it',()=>{
  const tree=[0,0,0,plans[10].height,1,0,1,1,1,0,0,2,1,1,1,0],stand=Float32Array.from(tree);
  const up=createMounds([stand,()=>10]),foot=trunkFoot(tree,0,10),beside=[],round=[];
  for(let k=0;k<240;k++){
    const a=2*Math.PI*k/240,c=Math.cos(a),s=Math.sin(a);
    // The first place on that side that is free of wood.
    let r=foot.r;
    while(foot.off(c*r,s*r)<0)r+=.02;
    beside.push(up(c*r,s*r));round.push(up(c*1.4,s*1.4));
    equal(up(c*(foot.reach*1.7+3),s*(foot.reach*1.7+3)),0);
  }
  const mean=all=>all.reduce((sum,v)=>sum+v)/all.length,rough=all=>Math.sqrt(mean(all.map(v=>(v-mean(all))**2)));
  ok(mean(beside)>.03&&Math.max(...beside)<.25,'soil at the bark '+mean(beside));
  ok(rough(round)>.012,'a sheet around the stem: '+rough(round));
  // It goes over into the plain without a step.
  for(let x=-6;x<6;x+=.01)ok(Math.abs(up(x+.01,.3)-up(x,.3))<.02,'a step at '+x);
});

test('what is laid down goes to the nearest free place, and nowhere when there is none',()=>{
  const plan=createGroundPlan();
  plan.add(0,0,.5);
  equal(plan.gap(3,0),1);
  ok(Math.abs(plan.gap(1,0)-.5)<1e-9&&plan.gap(.2,0)<0);
  deepEqual(plan.settle(2,1,.3),{x:2,z:1});
  const beside=plan.settle(.3,.4,.2);
  ok(Math.abs(Math.hypot(beside.x,beside.z)-.7)<.01&&Math.abs(beside.z/beside.x-4/3)<1e-6);
  // Half of it may go into another stone.
  const leaning=plan.settle(.3,.4,.2,.5);
  ok(Math.abs(Math.hypot(leaning.x,leaning.z)-.6)<.01);
  for(let x=-6;x<=6;x++)for(let z=-6;z<=6;z++)plan.add(x,z,.7);
  equal(plan.settle(.1,.1,.4),null);
});

test('of two stems that are too near the lower one gives way, wherever one looks from',()=>{
  const all=[];
  let seed=7;
  const random=()=>(seed=Math.imul(seed,48271)%2147483647,Math.abs(seed)/2147483647);
  for(let i=0;i<2600;i++)all.push({x:160*random(),z:160*random(),h:4+22*random()});
  const kept=new Set(standing(all));
  ok(kept.size>.6*all.length&&kept.size<all.length);
  for(const a of kept)for(const b of kept)
    if(a!==b)ok(Math.hypot(a.x-b.x,a.z-b.z)>=.048*(a.h+b.h));
  const window=all.filter(p=>p.x>50&&p.x<110&&p.z>50&&p.z<110).reverse();
  for(const p of standing(window))
    if(p.x>53&&p.x<107&&p.z>53&&p.z<107)ok(kept.has(p));
  const old=[{x:80,z:80,h:1}];
  ok(standing([{x:80.2,z:80,h:20}],old).length===0);
});

// All that stands on the ground around one landing, two by two.
for(const [lat,lon] of [[0,0],[4,122],[-48,-140]])test('nothing grows or lies in anything else at ('+lat+', '+lon+')',t=>{
  const origin=worldFrame(lat,lon),height=origin.height;
  const forest=bakeForest(height,sun,origin);
  const grove=bakeGrove(height,sun,{image:{data:forest.shade,width:1024},roots:forest.packed},origin.seed,height,origin);
  const far=bakeTreeline(null,sun,origin,height,forest.packed).all,map=createPlacement(origin);
  const plan=createGroundPlan(),trunks=[];
  function trunk(data,i){
    const foot=footOf(data,i);
    foot.y=data[i+1];
    plan.add(foot);
    trunks.push(foot);
  }
  for(const data of [forest.packed,grove.stand])for(let i=0;i<data.length;i+=16)trunk(data,i);
  const near=trunks.length;
  for(let k=0;k<far.length;k+=8){
    const [x,y,z,h,,width,tint,species]=far.subarray(k,k+8);
    const a=tint*19.7+species*1.17+map.rotation(x,z);
    trunk([x,y,z,h,Math.cos(a),Math.sin(a),1,1,1.7*width+.12,0,0,tint-.5+2*species],0);
  }
  // Trunks: no bark in the bark of another.
  const cells=new Map(),cell=(x,z)=>Math.floor(x/3)+','+Math.floor(z/3);
  trunks.forEach((f,i)=>{const k=cell(f.x,f.z);if(!cells.has(k))cells.set(k,[]);cells.get(k).push(i);});
  trunks.forEach((f,i)=>{
    for(const dx of [-3,0,3])for(const dz of [-3,0,3])for(const j of cells.get(cell(f.x+dx,f.z+dz))??[]){
      if(j<=i)continue;
      const x=trunks[j].x-f.x,z=trunks[j].z-f.z;
      ok(Math.hypot(x,z)>=f.side(x,z)+trunks[j].side(-x,-z),'two trunks at '+f.x+', '+f.z);
    }
  });
  // Stones: beside the trunks, off the path, and not one in another.
  const {cells:boxes}=grove.stones,stones=[];
  for(let k=0;k<boxes.length;k+=7)stones.push({x:(boxes[k+1]+boxes[k+4])/2,z:(boxes[k+3]+boxes[k+6])/2,
    a:(boxes[k+4]-boxes[k+1])/2,b:(boxes[k+6]-boxes[k+3])/2});
  for(const s of stones)s.r=(s.a+s.b)/2;
  const rocks=stones.filter(s=>s.r>.15);
  for(const s of stones)ok(plan.gap(s.x,s.z)>=.6*s.r-.03,'a stone in a trunk at '+s.x+', '+s.z);
  for(const [i,a] of rocks.entries()){
    if(origin.home)ok(trailDistance(a.x,a.z)>.4+a.r,'a rock on the path at '+a.x+', '+a.z);
    for(const b of rocks.slice(i+1))ok(Math.hypot(a.x-b.x,a.z-b.z)>=.6*(a.r+b.r),'a rock in a rock');
  }
  // The turf, the ferns, the bushes and the flowers: with their root in
  // the earth, and what is broad with room for its leaves.
  const inRock=(x,z)=>rocks.some(s=>Math.abs(s.x-x)<.8*s.a&&Math.abs(s.z-z)<.8*s.b);
  let plants=0,flowers=0;
  for(const {data} of grove.grass)for(let i=0;i<data.length;i+=12){
    plants++;
    ok(plan.gap(data[i],data[i+2])>=.05*data[i+7]-.01&&!inRock(data[i],data[i+2]),'a plant in a trunk or a rock at '+data[i]+', '+data[i+2]);
  }
  const {anchor}=grove.timber.buffers;
  for(let i=0;i<anchor.length;i+=3)ok(plan.gap(anchor[i],anchor[i+2])>=0,'a bush in a trunk');
  const room=(x,z)=>inRock(x,z)?0:Math.max(0,plan.gap(x,z));
  for(const [x,z] of [[0,0],[30,30],[-30,30],[0,60]])
    for(const {data} of plantPatches(origin,height,x,z,new Map(),room).values())for(let i=0;i<data.length;i+=16){
      flowers++;
      const x=data[i]+data[i+4],y=data[i+1]+data[i+5],z=data[i+2]+data[i+6];
      ok(plan.gap(data[i],data[i+2])>0,'a flower out of the bark at '+data[i]+', '+data[i+2]);
      for(const dx of [-3,0,3])for(const dz of [-3,0,3])for(const j of cells.get(cell(x+dx,z+dz))??[]){
        const f=trunks[j];
        // Over a root there is room, as high as that is.
        const over=Math.min(.8*f.r,.02+2.4*f.swell(x-f.x,z-f.z));
        ok(y-f.y>over||f.off(x-f.x,z-f.z)>-.01,'a leaf through the bark at '+x+', '+z);
      }
    }
  t.diagnostic(near+' trees around, '+(trunks.length-near)+' beyond, '+stones.length+' stones, '+plants+' plants, '+flowers+' leaves and stems of flowers');
  ok(near>1000&&plants>50000&&flowers>5000);
});
