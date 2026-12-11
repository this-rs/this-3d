import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import test from 'node:test';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {createWorld} from '@this-rs/3d/world';

const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const rails={
  kind:'compound',
  parts:[
    {shape:box(.25,1.2,.35),position:[0,1,-1.3]},
    {shape:box(.25,.35,1.2),position:[0,1,1.3],rotation:[Math.SQRT1_2,0,0,Math.SQRT1_2]},
  ],
};
const scene={
  format:'this.world/1',
  scene:{version:'2',nodes:[
    {id:'gate',primitive:{kind:'box',width:.5,height:7,depth:9},position:[0,0,0]},
    {id:'walker',primitive:{kind:'sphere'},position:[-2,0,0]},
  ]},
  simulation:{
    actors:[{id:'walker',speed:2}],
    bodies:[{id:'gate',mode:'fixed',shape:rails}],
  },
};
const forward=world=>world.actor('walker').intent([1,0],world.tick);
function go(world,steps){
  const output=[];
  for(let i=0;i<steps;i++)output.push(world.step([forward(world)]));
  return output;
}
const moved=v=>v.pose('walker').position[0];

test('the same headless proxy leaves a passage, blocks its rotated rail, and survives restore',async t=>{
  const passage=await createWorld(scene);
  t.after(()=>passage.dispose());
  go(passage,110);
  ok(moved(passage)>1,'actor should pass through the gap despite the solid visual box');

  const against=structuredClone(scene);
  against.scene.nodes[1].position[2]=1.3;
  const wall=await createWorld(against);
  t.after(()=>wall.dispose());
  go(wall,30);
  const resumed=await createWorld(against,{snapshot:wall.checkpoint()});
  t.after(()=>resumed.dispose());
  const trace=go(wall,80);
  deepEqual(go(resumed,80),trace);
  ok(trace.some(receipt=>receipt.events[0].blocked),'collision must be reported at the rail');
  ok(moved(wall)<-.5,'actor must remain before the collider');
  deepEqual(resumed.pose('gate'),wall.pose('gate'));

  const noVisualHull=structuredClone(against);
  noVisualHull.scene.nodes[0].primitive={kind:'sphere',radius:.1};
  const renamedDisplay=await createWorld(noVisualHull);
  t.after(()=>renamedDisplay.dispose());
  go(renamedDisplay,30);
  deepEqual(go(renamedDisplay,80),trace,'visual LOD must not change receipts or physics');
});

test('one dynamic body owns box, sphere and capsule parts and their local offsets',async t=>{
  const shape={kind:'compound',parts:[
    {shape:box(.5,.2,.3)},
    {shape:{kind:'sphere',radius:.2},position:[.9,0,0]},
    {shape:{kind:'capsule',radius:.1,halfHeight:.4},rotation:[0,0,Math.SQRT1_2,Math.SQRT1_2]},
  ]};
  const world=await PhysicsWorld.create();
  t.after(()=>world.dispose());
  const body=world.addRigidBody('payload',{position:[0,4,0],shape});
  equal(body.numColliders(),3);
  deepEqual({...body.collider(1).translationWrtParent()},{x:Math.fround(.9),y:0,z:0});
  const localRotation={...body.collider(2).rotationWrtParent()};
  ok(Math.abs(localRotation.z-Math.SQRT1_2)<1e-6);
  world.step();
  const restored=await PhysicsWorld.restore(world.checkpoint());
  t.after(()=>restored.dispose());
  const state=restored.checkpoint();
  equal(state.props.length,1);
  equal(state.props[0].kind,'compound');
  const restoredBody=restored.world.getRigidBody(state.props[0].body);
  equal(restoredBody.numColliders(),3);
  deepEqual({...restoredBody.collider(2).rotationWrtParent()},localRotation);
  for(let i=0;i<20;i++){world.step();restored.step();}
  deepEqual(restored.getRigidPose('payload'),world.getRigidPose('payload'));
  ok(world.getRigidPose('payload').position[1]<3.9);
});

test('rejects invalid compound parts atomically before allocating a body',async t=>{
  const world=await PhysicsWorld.create();
  t.after(()=>world.dispose());
  const invalid=[
    [],
    Array.from({length:17},()=>({shape:box(1,1,1)})),
    [{shape:rails}],
    [{shape:box(1,1,1),rotation:[0,0,0,0]}],
    [{shape:box(1,1,1),position:[0,0,101]}],
    [{shape:{kind:'trimesh'}}],
  ];
  for(const parts of invalid) throws(()=>world.addRigidBody('b',{position:[0,0,0],shape:{kind:'compound',parts}}),TypeError);
  equal(world.checkpoint().props.length,0);
  equal(world.world.bodies.len(),1,'only the initial floor body exists');
  const malformed=structuredClone(scene);
  malformed.simulation.bodies[0].shape.parts[1].rotation=[0,0,0,0];
  await rejects(createWorld(malformed),/compound part transform/);
});

test('individually legal compounds still count against the aggregate world limit',async()=>{
  const overflowing={
    format:'this.world/1',
    scene:{version:'2',nodes:[]},
    simulation:{bodies:[]},
  };
  for(let i=0;i<65;i++){
    const id='b-'+String(i);
    overflowing.scene.nodes.push({id,primitive:{kind:'box'}});
    overflowing.simulation.bodies.push({id,mode:'fixed',shape:{kind:'compound',parts:Array.from({length:16},()=>({shape:box(.5,.5,.5)}))}});
  }
  await rejects(createWorld(overflowing),/collision proxy budget/);
});

test('sight uses transformed compound centres rather than hidden or empty body origins',async t=>{
  const node=(id,position,quaternion)=>({id,position,primitive:{kind:'box'},...(quaternion?{quaternion}:{})});
  const fixed=(id,shape)=>({id,mode:'fixed',shape});
  const document={
    format:'this.world/1',
    scene:{version:'2',nodes:[
      node('observer',[-4,0,0]),
      node('wall-left',[0,1,-1.5]),node('wall-right',[0,1,1.5]),
      node('empty-origin',[4,1,0]),
      node('exposed-side',[5,1,-3],[0,Math.SQRT1_2,0,Math.SQRT1_2]),
      node('hidden-primitive',[4,1,3]),
    ]},
    simulation:{
      actors:[{id:'observer',sight:12}],
      bodies:[
        fixed('wall-left',box(.1,2,.55)),fixed('wall-right',box(.1,2,.55)),
        fixed('empty-origin',{kind:'compound',parts:[
          {shape:box(.15,.15,.15),position:[0,0,-3]},
          {shape:box(.15,.15,.15),position:[0,0,3]},
        ]}),
        fixed('exposed-side',{kind:'compound',parts:[
          {shape:box(.15,.15,.15)},
          {shape:box(.15,.15,.15),position:[-3,0,0]},
        ]}),
        fixed('hidden-primitive',box(.15,.15,.15)),
      ],
    },
  };
  const expected=['wall-left','wall-right','exposed-side'];
  const world=await createWorld(document);
  const control=await createWorld(document);
  t.after(()=>{world.dispose();control.dispose();});
  const observe=w=>w.actor('observer').observe();
  const ids=w=>observe(w).visible.map(({id})=>id);
  deepEqual(ids(world),expected,'tick zero must use actual transformed colliders');
  const result=observe(world);
  result.visible[0].position.fill(99);
  result.visible.pop();
  deepEqual(ids(world),expected,'mutating an observation must not change later observations');
  equal(world.tick,0);
  deepEqual(world.journal(),[]);
  deepEqual(world.step(),control.step(),'observing does not alter the next receipt');
  deepEqual(ids(world),expected,'broadphase agrees with the tick-zero queries');
  const restored=await createWorld(document,{snapshot:world.checkpoint()});
  t.after(()=>restored.dispose());
  deepEqual(observe(restored),observe(world));
  deepEqual(restored.step(),world.step());
  deepEqual(observe(restored),observe(world));
});

test('legacy standalone shape keys remain compatible without allowing unknown world or compound keys',async t=>{
  const sphere={kind:'sphere',radius:.2,halfExtents:['ignored'],custom:123};
  const physics=await PhysicsWorld.create();
  t.after(()=>physics.dispose());
  equal(physics.addRigidBody('legacy',{position:[0,1,0],shape:sphere}).numColliders(),1);
  const compound={kind:'compound',parts:[{shape:sphere}]};
  throws(()=>physics.addRigidBody('strict',{position:[0,1,0],shape:compound}),/Invalid body shape/);

  const document=structuredClone(scene);
  document.simulation.bodies[0].shape=sphere;
  await rejects(createWorld(document),/Invalid shape/);
  delete document.simulation.bodies[0].shape.custom;
  const world=await createWorld(document);
  t.after(()=>world.dispose());
  ok(world.pose('gate'));
});

test('accepted quaternion scales preserve authored compound geometry, contact and replay',async t=>{
  const make=scale=>({
    format:'this.world/1',
    scene:{version:'2',nodes:[
      {id:'proxy',primitive:{kind:'box'},position:[-.17,4,0]},
      {id:'ball',primitive:{kind:'sphere',radius:.1},position:[-1.6,4.52,0]},
    ]},
    simulation:{gravity:[0,0,0],bodies:[
      {id:'proxy',mode:'fixed',shape:{kind:'compound',parts:[
        {position:[.17,0,0],rotation:[0,0,Math.SQRT1_2*scale,Math.SQRT1_2*scale],shape:box(.8,.12,.35)},
        {position:[0,0,2],shape:{kind:'sphere',radius:.1}},
      ]},friction:0},
      {id:'ball',mode:'dynamic',shape:{kind:'sphere',radius:.1},velocity:[6,0,0],friction:0},
    ]},
  });
  const traces=[];
  for(const scale of [.99991,1,1.00009]){
    const source=make(scale),world=await createWorld(source);
    t.after(()=>world.dispose());
    const ray=world.raycast({origin:[-1,4.52,0],direction:[1,0,0],maxDistance:2});
    const sweep=world.sweepSphere({center:[-1,4.52,0],radius:.1,direction:[1,0,0],maxDistance:2});
    equal(ray.id,'proxy');equal(sweep.id,'proxy');equal(sweep.part,0);
    ok(Math.abs(ray.distance-.88)<2e-6,'ray reaches the rotated face at x=-0.12 m');
    ok(Math.abs(sweep.distance-.78)<2e-6,'sphere reaches the face 0.1 m sooner');
    const trace=[];
    for(let i=0;i<20;i++)trace.push([world.step(),world.pose('ball')]);
    const resumed=await createWorld(source,{snapshot:world.checkpoint()});
    t.after(()=>resumed.dispose());
    for(let i=20;i<40;i++){
      const frame=[world.step(),world.pose('ball')];
      deepEqual([resumed.step(),resumed.pose('ball')],frame);
      trace.push(frame);
    }
    ok(Math.abs(world.pose('ball').position[0]+.22)<.015);
    traces.push([ray,sweep,trace]);
  }
  deepEqual(traces[0],traces[1]);
  deepEqual(traces[2],traces[1]);
});

test('direct PhysicsWorld stores a unit rigid-body orientation',async t=>{
  const world=await PhysicsWorld.create();
  t.after(()=>world.dispose());
  const scale=1.00009;
  const body=world.addRigidBody('direct',{position:[0,4,0],fixed:true,shape:box(.8,.12,.35),
    rotation:[0,0,Math.SQRT1_2*scale,Math.SQRT1_2*scale]});
  const {x,y,z,w}=body.rotation();
  ok(Math.abs(Math.hypot(x,y,z,w)-1)<1e-6);
});
