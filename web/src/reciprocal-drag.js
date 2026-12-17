import {assertWorldCheckpointProducer} from './world-checkpoint.js';
import {MOTION_STEP} from './motion.js';
import {createWorld} from './world.js';

const FORMAT='this-3d.reciprocal-drag/2';
const BODY='body';
const MAX_SPEED=100;

function bounded(v,min,max){
  return Number.isFinite(v)&&v>=min&&v<=max;
}
function requireValue(condition,field){
  if(!condition)throw new TypeError('Invalid reciprocal drag '+field);
}

// Single isolated Rapier body coupled to the momentum of one lumped fluid
// parcel. It is not a mesh sampler or a displacement/free-surface model.
export async function createReciprocalDrag1D(options){
  const {bodyMass,fluidMass,dragCoefficient,initialBodyVelocity=0,initialFluidVelocity=0,snapshot,checkpointMigration}=options??{};
  requireValue(bounded(bodyMass,.01,25_000),'bodyMass');
  requireValue(bounded(fluidMass,.01,25_000),'fluidMass');
  requireValue(bounded(dragCoefficient,0,1000),'dragCoefficient');
  requireValue(bounded(initialBodyVelocity,-MAX_SPEED,MAX_SPEED),'initialBodyVelocity');
  requireValue(bounded(initialFluidVelocity,-MAX_SPEED,MAX_SPEED),'initialFluidVelocity');
  const config=JSON.stringify([bodyMass,fluidMass,dragCoefficient,initialBodyVelocity,initialFluidVelocity]);

  if(snapshot!==undefined){
    requireValue(snapshot?.format===FORMAT&&snapshot.config===config,'checkpoint');
    assertWorldCheckpointProducer(snapshot.world,checkpointMigration);
    requireValue(
      bounded(snapshot.fluidMomentum,-fluidMass*(MAX_SPEED+.001),fluidMass*(MAX_SPEED+.001))&&
      Number.isInteger(snapshot.tick)&&snapshot.tick>=0&&snapshot.world?.physics?.tick===snapshot.tick,
    'checkpoint');
  }
  let fluidMomentum=snapshot===undefined?fluidMass*initialFluidVelocity:snapshot.fluidMomentum;
  // Unit cube: density equals its requested mass. Use the actual backend mass
  // exposed through World for all exchange and diagnostics.
  const source={format:'this.world/1',scene:{version:'2',nodes:[
    {id:BODY,position:[0,2,0],primitive:{kind:'box',width:1,height:1,depth:1}},
  ]},simulation:{gravity:[0,0,0],bodies:[
    {id:BODY,mode:'dynamic',density:bodyMass,shape:{kind:'box',halfExtents:[.5,.5,.5]},
      velocity:[initialBodyVelocity,0,0]},
  ]}};
  const world=await createWorld(source,{snapshot:snapshot?.world,journalLimit:0,checkpointMigration});
  // Equal authored speeds share the actual f32 World initial velocity.
  // Distinct authored speeds are not snapped, and there is no per-tick deadband.
  if(snapshot===undefined&&initialFluidVelocity===initialBodyVelocity){
    const speed=world.rigidBodyKinematics(BODY).linearVelocity[0];
    fluidMomentum=speed===0?0:fluidMass*speed;
  }
  let disposed=false;
  const live=()=>{if(disposed)throw new Error('Reciprocal drag disposed')};
  function state(){
    live();
    const body=world.rigidBodyKinematics(BODY);
    return {tick:body.tick,bodyMass:body.mass,bodyVelocity:body.linearVelocity[0],
      bodyPosition:body.centerOfMass[0],fluidMass,fluidMomentum,fluidVelocity:fluidMomentum/fluidMass};
  }
  function checkpoint(){
    live();
    return {format:FORMAT,config,tick:world.tick,fluidMomentum,world:world.checkpoint()};
  }
  function step(atTick){
    live();
    requireValue(atTick===world.tick,'tick (stale or invalid)');
    const {bodyVelocity,bodyMass:actualMass}=state();
    const weightedInverse=1/actualMass+1/fluidMass;
    // Exact decay of relative speed for the closed two-mass exchange.
    // Avoid loss of tiny positive drag by using expm1 near zero.
    const delta= -Math.expm1(-dragCoefficient*weightedInverse*MOTION_STEP);
    // Compare momenta first, so an exactly shared speed survives f64
    // multiplication/division round-off even when fluidMass is not binary exact.
    const relative=(fluidMomentum-fluidMass*bodyVelocity)/fluidMass;
    const exchange=relative*delta/weightedInverse;
    const impulse=exchange===0?0:exchange;
    const fluidImpulse=impulse===0?0:-impulse;
    const nextFluidMomentum=fluidMomentum+fluidImpulse;
    requireValue(Number.isFinite(impulse)&&Number.isFinite(nextFluidMomentum),'computed momentum');
    const receipt=world.step([],impulse===0?undefined:{wrenches:[{body:BODY,atTick,force:[impulse/MOTION_STEP,0,0]}]});
    fluidMomentum=nextFluidMomentum;
    return {tick:receipt.tick,bodyImpulse:impulse,fluidImpulse,world:receipt};
  }
  function dispose(){
    if(!disposed){disposed=true;world.dispose();}
  }
  return Object.freeze({state,checkpoint,step,dispose});
}
