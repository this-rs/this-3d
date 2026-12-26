import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createWorld, validateWorldDocument} from '@this-rs/3d/world';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {DT, G, THICK, WALL, dot, free, incline, shot, slope, stack} from '../support/rigid-scenes.mjs';

const near=(x,y,tolerance)=>ok(Math.abs(x-y)<=tolerance, x+' differs from '+y+' by more than '+tolerance);
async function run(t,doc,solver,ticks) {
  if(solver!==undefined)doc.simulation.solver=solver;
  const w=await createWorld(doc);
  t.after(()=>w.dispose());
  for(let i=0;i<ticks;i++)w.step();
  equal(w.tick,ticks);
  return w;
}

test('precision reduces errors in free flight and sliding at the same tick rate',async t=>{
  const {along,angle}=incline(20);
  for(const solver of ['standard','precision']) {
    const n=solver==='standard'?4:12;
    const fall=await run(t,free(-G),solver,60);
    const distance=50-fall.pose('probe').position[1];
    // Semi-implicit Euler under g gives g*t²/2 + g*t*dt/(2*n).
    near(distance-G/2,G*DT/(2*n),3e-5);
    near(fall.rigidBodyKinematics('probe').linearVelocity[1],-G,1e-4);
    const doc=slope(.2), ramp=await run(t,doc,solver,60);
    const slid=dot(along,ramp.pose('block').position.map((x,i)=>x-doc.scene.nodes[1].position[i]));
    const exact=G*(Math.sin(angle)-.2*Math.cos(angle))/2;
    near(slid,exact,solver==='standard' ? .007 : .002);
  }
});

test('ten resting cubes, less than 3 mm top settlement with precision, standard replay unchanged',async t=>{
  const plain=await run(t,stack(10),undefined,300);
  const standard=await run(t,stack(10),'standard',300);
  deepEqual(plain.visible(),standard.visible());
  const doc=stack(10);
  const precision=await run(t,doc,'precision',17);
  const snapshot=precision.checkpoint();
  const copy=await createWorld(doc,{snapshot});
  t.after(()=>copy.dispose());
  await rejects(createWorld(stack(10),{snapshot}),/does not match/);
  for(let i=17;i<300;i++){precision.step();copy.step();}
  deepEqual(copy.checkpoint(),precision.checkpoint());
  const top=world=>world.pose('cube9').position;
  const [x,y,z]=top(precision), sag=6.75-y;
  ok(sag>0 && sag<.003 && sag<(6.75-top(plain)[1])/6);
  ok(Math.hypot(x,z)<.001);
  for(let k=1;k<10;k++){
    const gap=precision.pose('cube'+k).position[1]-precision.pose('cube'+(k-1)).position[1]-.5;
    ok(gap>=-.0005 && gap<=.0001);
  }
});

test('precision keeps a fast sphere on the incident side of a 2 cm wall and respects collision masks',async t=>{
  for(const through of [false,true]){
    const world=await run(t,shot(200,.25,.05,through),'precision',0);
    for(let i=0;i<5;i++){
      world.step();
      if(!through)ok(world.pose('ball').position[0]<=WALL-THICK-.05+1e-5);
    }
    near(world.rigidBodyKinematics('ball').linearVelocity[0],through?200:-50,.01);
    if(through)ok(world.pose('ball').position[0]>WALL+10);
  }
});

test('authored spin and independent ambient damping dissipate energy with the Rapier tick law',async t=>{
  for(const solver of ['standard','precision']){
    const doc=free(0);
    Object.assign(doc.simulation.bodies[0],{velocity:[2,0,0],spin:[0,0,10],linearDamping:1.2,angularDamping:.6,canSleep:false});
    const world=await run(t,doc,solver,0);
    let prior=Infinity;
    for(let i=0;i<=60;i++){
      if(i)world.step();
      const {mass,linearVelocity:[v],angularVelocity:[,,w]}=world.rigidBodyKinematics('probe');
      const energy=.5*mass*(v*v+.4*.2**2*w*w);
      ok(energy<prior);prior=energy;
      near(v,2/(1+1.2*DT)**i,2e-5);
      near(w,10/(1+.6*DT)**i,.002);
    }
    const restored=await createWorld(doc,{snapshot:world.checkpoint()});
    const visible=await createWorld(doc,{visible:world.visible()});
    t.after(()=>{restored.dispose();visible.dispose();});
    for(let i=0;i<12;i++){world.step();restored.step();visible.step();}
    deepEqual(restored.visible(),world.visible());
    // A visible reconstruction normalizes the f32 rotation again. Check
    // both rates against the law independently of checkpoint byte identity.
    const state=visible.rigidBodyKinematics('probe');
    near(state.linearVelocity[0],2/(1+1.2*DT)**72,2e-5);
    near(state.angularVelocity[2],10/(1+.6*DT)**72,.002);
    near(visible.pose('probe').position[0],world.pose('probe').position[0],2e-5);
  }
});

test('a nearby origin preserves centimetre motion even for a slow body 500 m from the document origin',async t=>{
  const doc=free(0);
  doc.scene.nodes[0].position[0]=500;
  Object.assign(doc.simulation.bodies[0],{velocity:[.01,0,0],canSleep:false});
  const w=await run(t,doc,'precision',0);
  w.step([],{origin:[500,0,0]});
  for(let i=1;i<60;i++)w.step();
  near(w.pose('probe').position[0],.01,1e-6);
});

test('admission rejects invalid profiles, initial motion and surface coefficients before publication',async t=>{
  for (const solver of ['Precise',null,4,{precision:null}]){
    const doc=free(0);doc.simulation.solver=solver;
    throws(()=>validateWorldDocument(doc),/solver/);
  }
  for(const bad of [{linearDamping:-1},{angularDamping:null},{spin:[0,0,1001]},{velocity:[300,300,0]},
    {mode:'fixed',linearDamping:0},{mode:'kinematic',spin:[1,0,0]},{density:0},{friction:1.1},{restitution:-1},
    {mode:'fixed',activation:'streamed',friction:-1}]){
    const doc=free(0), b=doc.simulation.bodies[0];
    delete b.density;
    Object.assign(b,bad);
    throws(()=>validateWorldDocument(doc),error=>error.place?.path==='simulation.bodies[0]' && error.place.id==='probe');
    await rejects(createWorld(doc));
  }
  const physics=await PhysicsWorld.create();
  t.after(()=>physics.dispose());
  throws(()=>physics.addRigidBody('bad',{shape:{kind:'sphere',radius:.1},position:[0,1,0],linearDamping:NaN}),/damping/);
  equal(physics.props.size,0);
});
