import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from 'three';
import {worldFrame} from '../examples/descent/world.js';
import {createPlacement} from '../examples/descent/placement.js';
import {scatterFragments,fragmentLimit} from '../examples/descent/fragments.js';
import {createGroundPlan} from '../examples/descent/ground-plan.js';
import {growingSun} from '../examples/descent/plant-light.js';

function sample(origin,bed,detail=bed,sun=growingSun){
  const vertices=[],index=[],contacts=[];
  const shade={light:()=>1,stamp:(...args)=>contacts.push(args)};
  scatterFragments(createPlacement(origin),origin,bed,detail,sun,shade,createGroundPlan(),(p,n,anchor,rgb,earth)=>{
    assert.ok(Math.abs(n.length()-1)<1e-6&&rgb.every(Number.isFinite));
    return vertices.push({x:p.x,y:p.y,z:p.z,anchor,earth})-1;
  },index);
  const count=vertices.length/12;
  assert.ok(count<=fragmentLimit&&count<=576);
  assert.equal(index.length,60*count);
  assert.equal(contacts.length,(sun.y>0?2:1)*count);
  for(let i=0;i<count;i++){
    const start=12*i,top=vertices[start+10];
    const {x,y,z,anchor}=top;
    assert.deepEqual(anchor,[x,detail(x,z),z]);
    assert.ok(y>anchor[1]&&y-anchor[1]<.1);
    for(const k of [5,6,7,8,9,11]){
      const {x,y,z}=vertices[start+k];
      assert.ok(y<Math.min(bed(x,z),detail(x,z))-.008);
    }
    // A closed oriented shell has each directed edge exactly once and
    // a mate in the opposite direction. No edge may join two fragments.
    const edges=new Set();
    for(let k=i*60;k<(i+1)*60;k++){
      const a=index[k]-start,b=index[k+(k%3===2?-2:1)]-start;
      assert.ok(a>=0&&a<12&&a!==b);
      edges.add(12*a+b);
    }
    assert.equal(edges.size,60);
    for(const e of edges)assert.ok(edges.has((e%12)*12+Math.floor(e/12)));
  }
  return {vertices,index};
}

test('a steep joint stays within budget, closed, rooted across both tread levels and fixed as the sun moves',()=>{
  const cliff=worldFrame(-49.19686,-29.55858);
  const wall=(x,z,n)=>{
    n?.set([1,.38,-.16]);
    return 230+(-x+.16*z)/.38;
  };
  const rough=(x,z)=>wall(x,z)+.023*Math.sin(13*x-6*z);
  const stone=sample(cliff,wall,rough);
  assert.equal(stone.vertices.length,12*fragmentLimit);
  assert.ok(stone.vertices.every(p=>!p.earth));
  for(const {x,z,anchor:[u,,v]} of stone.vertices){
    assert.ok(Math.hypot(x-u,z-v,wall(x,z)-wall(u,v))<.145,'sliver stretched downslope');
  }
  assert.deepEqual(sample(cliff,wall,rough,new Vector3(0,-1,0)),stone);
});

test('earth crumbs and gravel share the trail, leaving fine sand, water and powder clear',()=>{
  const home=worldFrame(),earth=sample(home,home.height);
  assert.ok(earth.vertices.some(p=>p.earth)&&earth.vertices.some(p=>!p.earth));
  assert.deepEqual(sample(home,home.height),earth);
  assert.equal(sample(home,()=>-.4).vertices.length,0);
  assert.equal(sample(home,()=>.29).vertices.length,0);
  assert.equal(sample(worldFrame(-49,-20.5),()=>2800).vertices.length,0);
});
