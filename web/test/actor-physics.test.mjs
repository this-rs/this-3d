import {deepEqual, equal, ok} from 'node:assert/strict';
import test from 'node:test';
import {PhysicsWorld, advanceFrame} from '@this-rs/3d/physics';
import {createWorld} from '@this-rs/3d/world';

const mesh={positions:[0,0,0,.3,0,0,0,.3,0],indices:[0,1,2]};
const node=(id,position)=>({id,position,mesh});
const doc=(nodes,simulation)=>({format:'this.world/1',scene:{version:'2',nodes},simulation});

// Lowest and highest offset from the resting height over 30 s of standing still.
async function stand(position,radius,bodies=[]){
  const [x,top,z]=position;
  const nodes=[node('a',position),...bodies.map(b=>node(b.id,[0,top-.25,0]))];
  const world=await createWorld(doc(nodes,{actors:[{id:'a',radius}],bodies}),{journalLimit:0});
  let low=Infinity,high=-Infinity;
  try{
    for(let i=0;i<1800;i++){
      world.step();
      const offset=world.pose('a').position[1]-top-radius-.22;
      low=Math.min(low,offset);high=Math.max(high,offset);
    }
  }finally{world.dispose()}
  return {low,high};
}

const spots=[[0,0],[11,11],[-11,11],[.001,.001]];

test('an idle actor stays on the built-in floor, including its centre and corners',async()=>{
  for(const radius of [.05,.35,1.5])for(const [x,z] of spots){
    const {low,high}=await stand([x,0,z],radius);
    ok(low>-.02&&high<.05,`radius ${radius} at ${x},${z}: ${low.toFixed(3)}..${high.toFixed(3)}`);
  }
});

test('an idle actor stays on large authored fixed and kinematic boxes',async()=>{
  for(const mode of ['fixed','kinematic'])for(const half of [3,5,8,24]){
    const slab={id:'slab',mode,shape:{kind:'box',halfExtents:[half,.25,half]}};
    for(const [x,z] of [[0,0],[half-.5,half-.5]]){
      const {low,high}=await stand([x,1,z],.35,[slab]);
      ok(low>-.02&&high<.05,`${mode} half ${half} at ${x},${z}: ${low.toFixed(3)}..${high.toFixed(3)}`);
    }
  }
});

const wall={id:'wall',mode:'fixed',shape:{kind:'box',halfExtents:[.01,1,2]}};
const walled=doc([node('a',[0,0,0]),node('wall',[.1,1,0])],{actors:[{id:'a',radius:.05,speed:12}],bodies:[wall]});

test('walls block an actor from the very first tick',async t=>{
  const world=await createWorld(walled);t.after(()=>world.dispose());
  const actor=world.actor('a');
  const receipts=[];
  for(let i=0;i<20;i++)receipts.push(world.step([actor.intent([1,0],world.tick)]));
  ok(receipts[0].events[0].blocked);
  ok(world.pose('a').position[0]<.04,`x=${world.pose('a').position[0]}`);

  const resumed=await createWorld(walled);t.after(()=>resumed.dispose());
  const again=receipts.map(r=>resumed.step(r.commands));
  deepEqual(again,receipts);
});

test('advanceFrame collides on its first frame without spending a tick',async t=>{
  const world=await PhysicsWorld.create();t.after(()=>world.dispose());
  world.addActor('a',0,0,.05);
  world.addRigidBody('wall',{position:[.1,1,0],fixed:true,shape:wall.shape});
  const ball=()=>world.getRigidPose('ball').position;
  world.addRigidBody('ball',{position:[3,5,0],shape:{kind:'sphere',radius:.2}});
  world.refreshQueries();
  deepEqual(ball(),[3,5,0]);
  equal(world.tickCount,0);
  const {tick,movements}=advanceFrame(world,[{id:'a',dx:.2,dy:0,dz:0}]);
  equal(tick,1);
  ok(movements[0].position.x<.04,`x=${movements[0].position.x}`);
});

test('dynamic bodies still land on the mesh floor',async t=>{
  const world=await PhysicsWorld.create();t.after(()=>world.dispose());
  for(const [i,height] of [2,10,50].entries())world.makeBall('ball'+i,i,height,0);
  world.addRigidBody('fast',{position:[-3,5,0],velocity:[0,-100,0],shape:{kind:'sphere',radius:.05}});
  for(let i=0;i<600;i++)world.step();
  for(let i=0;i<3;i++)ok(world.getRigidPose('ball'+i).position[1]>.2,'ball'+i);
  ok(world.getRigidPose('fast').position[1]>0,'continuous collision holds the floor');
});

test('locally translated and rotated compound slabs support an idle actor',async()=>{
  for(const mode of ['fixed','kinematic']){
    const slab={id:'slab',mode,shape:{kind:'compound',parts:[
      {shape:{kind:'box',halfExtents:[8,.25,6]},position:[4,0,1],rotation:[0,Math.sin(.3),0,Math.cos(.3)]},
      {shape:{kind:'sphere',radius:.1},position:[-6,0,0]},
    ]}};
    const {low,high}=await stand([4,1,1],.35,[slab]);
    ok(low>-.02&&high<.05,`${mode} compound: ${low.toFixed(3)}..${high.toFixed(3)}`);
  }
});

test('first-tick query preparation preserves checkpoint continuation with a moving joint',async t=>{
  const source=structuredClone(walled);
  source.scene.nodes.push(node('anchor',[4,3,0]),node('bob',[4,2,0]));
  source.simulation.bodies.push(
    {id:'anchor',mode:'fixed',shape:{kind:'sphere',radius:.1}},
    {id:'bob',mode:'dynamic',shape:{kind:'sphere',radius:.2},velocity:[1,0,0]});
  source.simulation.joints=[{a:'anchor',b:'bob',anchorA:[0,0,0],anchorB:[0,1,0]}];
  const direct=await createWorld(source);t.after(()=>direct.dispose());
  const snapshot=direct.checkpoint();
  const resumed=await createWorld(source,{snapshot});t.after(()=>resumed.dispose());
  const before=direct.pose('bob');
  equal(direct.tick,0);
  deepEqual(direct.pose('bob').position,[4,2,0]);
  let maxTravel=0;
  for(let i=0;i<60;i++){
    const inputs=[direct.actor('a').intent([1,0],direct.tick)];
    const receipt=direct.step(inputs);
    if(i===0){
      ok(receipt.events[0].blocked);
      ok(direct.pose('bob').position[0]-before.position[0]>.008,'initial tangential velocity is retained');
    }
    maxTravel=Math.max(maxTravel,Math.abs(direct.pose('bob').position[0]-before.position[0]));
    deepEqual(resumed.step(inputs),receipt);
    deepEqual(resumed.pose('bob'),direct.pose('bob'));
  }
  ok(maxTravel>.05,`the joint fixture must move (max travel ${maxTravel})`);
});

// #340: a downward cast can truncate the horizontal move even when all
// contacts are the nearly horizontal top of a fixed support.
test('flat fixed supports do not produce isolated blocked ticks during a short straight walk',async()=>{
  for(const floor of [true,false])for(const speed of [2,3,4,6]){
    const nodes=[
      ...(floor?[{id:'ground',position:[0,-.25,0],primitive:{kind:'box',width:60,height:.5,depth:60}}]:[]),
      {id:'a',position:[-4,0,0],primitive:{kind:'sphere',radius:.3}},
      {id:'b',position:[-4,0,3],primitive:{kind:'sphere',radius:.3}},
    ];
    const w=await createWorld({...doc(nodes,{gravity:[0,-9.81,0],
      ...(floor?{bodies:[{id:'ground',mode:'fixed',shape:{kind:'box',halfExtents:[30,.25,30]}}]}:{}),
      actors:[{id:'a',speed:2},{id:'b',speed}]}),seed:7},{journalLimit:0});
    try{
      const blocked=[];
      for(let tick=0;tick<240;tick++){
        const receipt=w.step([w.actor('a').intent([1,0],w.tick),w.actor('b').intent([0,1],w.tick)]);
        if(receipt.events.find(e=>e.id==='a').blocked)blocked.push(tick);
      }
      deepEqual(blocked,[],`floor=${floor}, peer speed=${speed}: blocked ticks`);
      const [x,y,z]=w.pose('a').position;
      // This is a bounded regression, not a bit-identical trajectory guarantee.
      ok(Math.abs(x-4)<.01&&Math.abs(z)<.006&&y>.5&&y<.65,`position ${x},${y},${z}`);
    }finally{w.dispose();}
  }
});
