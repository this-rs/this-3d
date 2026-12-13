import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {planGrid} from '../examples/nav-grid/plan.mjs';

const start=[0,1],goal=[4,1],y=1;
const bounds={width:5,depth:3,y,start,goal};
const boxes=[
  {id:'south',x:2,z:.25,hx:.15,hz:.50},
  {id:'post',x:2,z:1.40,hx:.15,hz:.15},
  {id:'door',x:2,z:2,hx:.15,hz:.27}
];
const source={format:'this.world/1',scene:{version:'2',nodes:boxes.map(({id,x,z,hx,hz})=>({
  id,position:[x,y,z],primitive:{kind:'box',width:2*hx,height:1,depth:2*hz}
}))},simulation:{bodies:boxes.map(({id,hx,hz})=>({
  id,mode:id==='door'?'kinematic':'fixed',shape:{kind:'box',halfExtents:[hx,.5,hz]}
})),paths:[{id:'door',keys:[{tick:0,position:[2,y,2]},{tick:2,position:[2,y,4]},{tick:4,position:[2,y,2]}]}]}};

// Independent exhaustive simple paths over exact segment-to-box distance:
// horizontal/vertical swept lines have interval projections in X/Z.
function oracle(radius,doorZ){
  const gap=(a,b,c,d)=>Math.max(0,c-b,a-d);
  const clear=([x,z],[qx,qz])=>boxes.every(({id,x:bx,z:bz,hx,hz})=>{
    if(id==='door') bz=doorZ;
    return Math.hypot(
      gap(Math.min(x,qx),Math.max(x,qx),bx-hx,bx+hx),
      gap(Math.min(z,qz),Math.max(z,qz),bz-hz,bz+hz)
    )>radius;
  });
  let shortest=Infinity;
  function walk(p,seen){
    const steps=seen.length-1;
    if(steps>=shortest)return;
    if(p[0]===goal[0]&&p[1]===goal[1]){shortest=steps;return}
    const [x,z]=p;
    for(const [nx,nz] of [[x-1,z],[x,z-1],[x+1,z],[x,z+1]]){
      if(nx<0||nx>4||nz<0||nz>2||seen.includes(nz*5+nx)||!clear(p,[nx,nz]))continue;
      walk([nx,nz],[...seen,nz*5+nx]);
    }
  }
  walk(start,[start[1]*bounds.width+start[0]]);
  return {shortest,clear};
}

test('the point ray clears a gap that blocks a large sphere; the door reopens a detour',async t=>{
  const world=await createWorld(source);
  t.after(()=>world.dispose());
  const confirm=(r,doorZ)=>{
    const expected=oracle(r,doorZ),found=planGrid(world,{...bounds,radius:r});
    equal(found.status,expected.shortest===Infinity?'unreachable':'found');
    if(found.path){
      equal(found.path.length-1,expected.shortest);
      found.path.slice(1).forEach((p,i)=>ok(expected.clear(found.path[i],p)));
    }
    ok(found.sweeps<=4*found.expanded);
    return found;
  };
  equal(world.raycast({origin:[0,y,1],direction:[1,0,0],maxDistance:4}),undefined);
  const initial=world.checkpoint();
  equal(confirm(.12,2).path.length,5);
  equal(confirm(.34,2).status,'unreachable');
  deepEqual(world.checkpoint(),initial);
  world.step();world.step();
  deepEqual(world.pose('door').position,[2,y,4]);
  const detour=confirm(.34,4);
  equal(detour.path.length,7);
  equal(detour.tick,2);
  const replay=await createWorld(source,{snapshot:initial});
  t.after(()=>replay.dispose());
  replay.step();replay.step();
  deepEqual(planGrid(replay,{...bounds,radius:.34}),detour);
  deepEqual(replay.journal(),world.journal());
  world.step();world.step();
  deepEqual(world.pose('door').position,[2,y,2]);
  const closed=confirm(.34,2);
  equal(closed.status,'unreachable');
  ok(closed.tick>detour.tick,'old route has a different observation tick');
});

test('budget exhaustion and a blocked goal are distinct, without changing World',async t=>{
  const world=await createWorld(source);
  t.after(()=>world.dispose());
  const before=world.checkpoint();
  const budget=planGrid(world,{...bounds,radius:.12,maxExpanded:1});
  equal(budget.status,'budget');
  equal(budget.expanded,1);
  equal(planGrid(world,{...bounds,radius:.12,goal:[2,2]}).status,'blocked-endpoint');
  throws(()=>planGrid(world,{...bounds,radius:.12,width:17}),/bounds/);
  deepEqual(world.checkpoint(),before);
  deepEqual(world.journal(),[]);
});
