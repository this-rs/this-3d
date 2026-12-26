import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createWorldInspector, rigidEnergyChange} from '@this-rs/3d/world-inspect';
import {free,G,DT,meeting,dot} from '../support/rigid-scenes.mjs';

const near=(x,y,tol=1e-5)=>ok(Math.abs(x-y)<=tol,x+' vs '+y+' +/- '+tol);
async function trial(t,doc,options){
  const world=await createWorld(doc,options);
  t.after(()=>world.dispose());
  const inspector=createWorldInspector(world,doc);
  function sample(){
    const row=inspector.capture({energy:true});
    equal(row.status,'ok',row.reason);
    return row.energy;
  }
  return {world,inspector,sample};
}

test('rotated offset box uses its actual centre, mass and full inertia, without changing the world',async t=>{
  const doc=free(-G), shape={kind:'box',halfExtents:[.5,.25,.125]};
  Object.assign(doc.scene.nodes[0],{position:[0,5,0],rotation:[0,0,45]});
  Object.assign(doc.simulation.bodies[0],{density:8,velocity:[3,4,0],spin:[2,2,0],
    shape:{kind:'compound',parts:[{position:[.4,0,0],shape}]}});
  const {world,sample,inspector}=await trial(t,doc);
  const saved=world.checkpoint(), state=sample();
  const mass=8*8*.5*.25*.125, ix=mass*(.25**2+.125**2)/3;
  near(state.translationJ,.5*mass*25);
  near(state.rotationJ,.5*ix*8);
  near(state.potentialJ,mass*G*(5+.4*Math.SQRT1_2));
  near(state.totalJ,state.translationJ+state.rotationJ+state.potentialJ);
  state.bodies[0].center[1]=100;
  near(sample().bodies[0].center[1],5+.4*Math.SQRT1_2);
  ok(!Object.hasOwn(inspector.capture(),'energy'));
  deepEqual(saved,world.checkpoint());
});

test('energy uses document positions across origin changes and separates force work from integration error',async t=>{
  const doc=free(-G);
  doc.simulation.solver='precision';
  const {world,sample}=await trial(t,doc);
  const mass=world.rigidBodyKinematics('probe').mass;
  const before=sample(), receipt=world.step([],{origin:[20,40,0],wrenches:[{body:'probe',atTick:0,force:[2*mass,0,0]}]});
  const after=sample(), change=rigidEnergyChange(before,receipt,after);
  near(after.bodies[0].center[1],50-G*DT**2*13/24,4e-6);
  near(change.forceWorkJ,2*mass*2*DT**2*13/24,.0004);
  near(change.residualJ,-mass*(4+G**2)*DT**2/24,.002);
  throws(()=>rigidEnergyChange(before,receipt,before),/consecutive/);
  const spin=world.step([],{wrenches:[{body:'probe',atTick:1,torque:[0,0,1]}]});
  throws(()=>rigidEnergyChange(after,spin,sample()),/torque/);
});

test('a live host copy enters the energy inventory and cannot be mistaken for an earlier population',async t=>{
  const doc=free(0);
  delete doc.simulation.bodies[0].density;
  doc.simulation.bodies[0].activation='host';
  const {world,sample}=await trial(t,doc);
  const empty=sample();
  equal(empty.totalJ,0);
  const birth=world.step([],{spawns:[{body:'copy',like:'probe',atTick:0,velocity:[1,0,0],spin:[0,0,1]}]});
  const born=sample();
  equal(born.bodies[0].id,'copy');
  equal(born.bodies[0].generation,1);
  ok(born.rotationJ>0 && born.translationJ>0);
  throws(()=>rigidEnergyChange(empty,birth,born),/population/);
  const same=world.step();
  near(rigidEnergyChange(born,same,sample()).residualJ,0);
});

test('motor work is taken from the accepted hinge receipt, sampling replays exactly',async t=>{
  const doc=free(0), shape={kind:'sphere',radius:.1};
  doc.scene.nodes.push({id:'pin',position:[-1,50,0],primitive:shape});
  doc.simulation.bodies.push({id:'pin',mode:'fixed',shape});
  doc.simulation.joints=[{kind:'revolute',a:'pin',b:'probe',anchorA:[0,0,0],anchorB:[-1,0,0],
    axisA:[0,0,1],axisB:[0,0,1],options:{motor:{velocity:1,damping:10,maxForce:8}}}];
  const a=await trial(t,doc);
  for(let i=0;i<8;i++)a.world.step();
  const b=await trial(t,doc,{snapshot:a.world.checkpoint()});
  const measure=({world,sample})=>rigidEnergyChange(sample(),world.step(),sample());
  const change=measure(a);
  deepEqual(change,measure(b));
  ok(change.motorWorkJ>0);
  near(change.motorWorkJ,a.world.journal().at(-1).motors[0].work);
  near(change.changeJ-change.motorWorkJ,change.residualJ);
});

test('a slender rotating box retains both large principal moments after an arbitrary rotation',async t=>{
  const doc=free(0), spin=[1.2,14,22], rotation=[25,12,29], a=20, b=.005;
  doc.scene.nodes[0].rotation=rotation;
  Object.assign(doc.simulation.bodies[0],{spin,shape:{kind:'box',halfExtents:[a,b,b]}});
  const {world,sample}=await trial(t,doc), energy=sample();
  // Long axis of the box in world coordinates, intrinsic XYZ.
  const [x,y,z]=rotation.map(d=>d*Math.PI/180), {cos:c,sin:s}=Math;
  const axis=[c(y)*c(z),c(x)*s(z)+s(x)*s(y)*c(z),s(x)*s(z)-c(x)*s(y)*c(z)];
  const mass=8*a*b*b*1000, along=mass*2*b*b/3, across=mass*(a*a+b*b)/3;
  const expected=spin.map((v,k)=>across*v+(along-across)*axis[k]*dot(axis,spin));
  near(energy.rotationJ,.5*dot(expected,spin),.05);
  expected.forEach((v,k)=>near(energy.angularMomentum[k],v,.005));
  const read=world.rigidBodySpin('probe');
  read.angularMomentum.fill(0);
  deepEqual(sample(),energy);
  equal(world.rigidBodySpin('unknown'),undefined);
});

test('off-centre impacts conserve linear momentum and transfer orbital motion into spin',async t=>{
  for(const solver of ['standard','precision'])for(const [restitution,mu] of [[0,0],[0,.5],[.5,0],[1,0]]){
    // At 0.2 s, the centre separation is (.16,.12,0) m. Normal relative
    // speed 4 m/s, reduced mass 3 kg, so 24 J is available to restitution.
    const doc=meeting({ratio:3,restitution,aside:.12,apart:1.16});
    doc.simulation.solver=solver;
    for(const body of doc.simulation.bodies)body.friction=mu;
    const {world,sample}=await trial(t,doc), first=sample();
    let last, maxLinear=0, maxAngular=0;
    for(let i=0;i<60;i++){
      world.step([],i===4?{origin:[0,20,0]}:{});
      last=sample();
      const error=field=>Math.hypot(...last[field].map((x,k)=>x-first[field][k]));
      maxLinear=Math.max(maxLinear,error('linearMomentum'));
      maxAngular=Math.max(maxAngular,error('angularMomentum'));
      ok(last.totalJ<=first.totalJ+.0001);
    }
    ok(maxLinear<.00001);
    // Rapier applies the bounce impulse at the end of the outer tick.
    // Bound the measured angular drift separately from the no-bounce case.
    ok(maxAngular<=.0002+.6*restitution);
    if(mu===0)near(first.totalJ-last.totalJ,24*(1-restitution**2),.0002);
    else {
      ok(first.totalJ-last.totalJ>24);
      ok(last.rotationJ>2.75 && last.rotationJ<2.76);
    }
    t.diagnostic(JSON.stringify({solver,restitution,mu,maxLinear,maxAngular,lossJ:first.totalJ-last.totalJ}));
  }
});
