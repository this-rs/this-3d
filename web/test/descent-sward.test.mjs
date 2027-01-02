import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {Group,Triangle,Vector3} from 'three';
import {bakeGrove} from '../examples/descent/grove.js';
import {growingSun} from '../examples/descent/plant-light.js';
import {bakeMeadow,createMeadow} from '../examples/descent/meadow.js';
import {groundMix} from '../examples/descent/ground-form.js';
import {worldFrame} from '../examples/descent/world.js';

test('folded blades and new shoots share the original grass draw and stay rooted',t=>{
  const group=new Group(),meadow=createMeadow(group,()=>0,{}, {x:0,y:1,z:0});
  t.after(()=>{
    meadow.dispose();
    for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}
  });
  equal(group.children.length,2);
  const {attributes:{position},index}=group.children[0].geometry;
  ok(index.count<=82*3);
  const points=Array.from({length:position.count},(_,i)=>new Vector3().fromBufferAttribute(position,i));
  const links=points.map(()=>new Set());
  for(let i=0;i<index.count;i+=3){
    const [a,b,c]=index.array.subarray(i,i+3);
    ok(new Triangle(points[a],points[b],points[c]).getArea()>1e-6);
    links[a].add(b).add(c);
    links[b].add(a).add(c);
    links[c].add(a).add(b);
  }
  // Traverse each independent blade from its buried base to its tip.
  const seen=new Set();
  let folded=0,shoots=0;
  for(let i=0;i<points.length;i++){
    if(seen.has(i))continue;
    const blade=new Set([i]);
    for(const j of blade){
      seen.add(j);
      for(const k of links[j])blade.add(k);
    }
    const vertices=[...blade].map(j=>points[j]).sort((a,b)=>a.y-b.y);
    const roots=vertices.filter(p=>p.y<0);
    equal(roots.length,2);
    for(const p of roots)ok(p.y<-.03&&Math.hypot(p.x,p.z)<(vertices.length===3?.15:.045));
    const tip=vertices.at(-1);
    ok(tip.y>.04);
    if(tip.y<.10)shoots++;
    // Three intermediate vertices form a non-flat section at the vein.
    if(vertices.length===6){
      const section=new Triangle(...vertices.slice(2,5));
      ok(section.getArea()>1e-5);
      folded++;
    }
  }
  ok(folded>=8&&shoots>=15);
});

test('both meadow bands respect the substrate even with a permissive habitat',()=>{
  const shade={light:()=>1,stamp(){}},sun={x:.6,y:.8,z:0};
  const habitat={warmth:.55,moisture:()=>.65,grass:()=>1};
  const terrain=x=>x<0?.68:6;
  const bake=origin=>bakeMeadow(terrain,shade,sun,null,origin.seed,terrain,habitat,origin);
  const inlet=worldFrame();
  for(const {data} of bake(inlet)){
    ok(data.length>1000);
    for(let i=0;i<data.length;i+=12){
      const x=data[i],y=data[i+1],z=data[i+2];
      ok(x>=0);
      ok(groundMix(inlet,x,z,y).grass>.2);
    }
  }
  for(const {data} of bake(worldFrame(90,0)))equal(data.length,0);
});

test('both grass bands leave the measured footprints of loose rocks clear',()=>{
  const flat=()=>5;
  const {stones:{cells},grass}=bakeGrove(flat,growingSun);
  // Include loose stones below the walking collision threshold and
  // large blocks across grid boundaries on both sides of the trail.
  const blocks=[];
  for(let k=0;k<cells.length;k+=7){
    const [,left,,near,right,,far]=cells.subarray(k,k+7);
    if(Math.max(right-left,far-near)<.10||Math.abs(left)>7||Math.abs(near)>11)continue;
    blocks.push({left,right,near,far});
  }
  ok(blocks.length>10);
  for(const {data} of grass){
    let nearby=0;
    for(let i=0;i<data.length;i+=12){
      const x=data[i],z=data[i+2],scale=data[i+7];
      if(Math.abs(x)>8||Math.abs(z)>12)continue;
      for(const {left,right,near,far} of blocks){
        const d=Math.hypot(Math.max(0,left-x,x-right),Math.max(0,near-z,z-far));
        ok(d>=.22*scale,'grass fan enters a rock');
        if(d<.6)nearby++;
      }
    }
    ok(nearby>0);
  }
});
