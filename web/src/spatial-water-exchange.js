import {assertWorldCheckpointProducer} from './world-checkpoint.js';
import {MOTION_STEP} from './motion.js';
import {createShallowWater1D} from './shallow-water.js';
import {createWorld} from './world.js';

const FORMAT='this-3d.spatial-water-exchange/2';
const BODY='body';
const MAX_SPEED=100;
const MAX_TICK=1_000_000;
const MIN_WET_DEPTH=1e-6; // Same threshold as shallow-water impulse admission.
const bounded=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
function requireValue(condition,field){
  if(!condition)throw new TypeError('Invalid spatial water exchange '+field);
}
function inputCells(values,count,field){
  requireValue((Array.isArray(values)||values instanceof Float64Array)&&values.length===count,field);
  const copy=new Float64Array(count);
  for(let i=0;i<count;i++){
    const value=values[i];
    requireValue(Number.isFinite(value),field);
    copy[i]=value;
  }
  return copy;
}

// A signed impulse between an isolated World cube and the water cell under
// its centre, prescribed by the host or computed by local linear drag.
export async function createSpatialWaterExchange1D(options){
  const {cellWidth,density,bodyMass,initialBodyVelocity=0,depth,discharge,dragCoefficient,snapshot,checkpointMigration}=options??{};
  requireValue(bounded(cellWidth,.001,4),'cellWidth');
  requireValue(bounded(density,1,25_000),'density');
  requireValue(bounded(bodyMass,.01,25_000),'bodyMass');
  requireValue(bounded(initialBodyVelocity,-MAX_SPEED,MAX_SPEED),'initialBodyVelocity');
  const automatic=dragCoefficient!==undefined;
  if(automatic)requireValue(bounded(dragCoefficient,0,1000),'dragCoefficient');
  const n=depth?.length;
  requireValue(Number.isInteger(n)&&n>=3&&n<=256,'cell count');
  const h0=inputCells(depth,n,'depth');
  const q0=discharge===undefined?new Float64Array(n):inputCells(discharge,n,'discharge');
  const configuration=[cellWidth,density,bodyMass,initialBodyVelocity,[...h0],[...q0]];
  if(automatic)configuration.push({dragCoefficient});
  const config=JSON.stringify(configuration);
  if(snapshot!==undefined){
    requireValue(snapshot?.format===FORMAT&&snapshot.config===config,'checkpoint');
    assertWorldCheckpointProducer(snapshot.world,checkpointMigration);
    requireValue(
      Number.isInteger(snapshot.tick)&&bounded(snapshot.tick,0,MAX_TICK)&&snapshot.tick===snapshot.world?.physics?.tick&&
      snapshot.water?.depth instanceof Float64Array&&snapshot.water?.discharge instanceof Float64Array,
    'checkpoint');
  }
  const makeWater=(depth,discharge)=>createShallowWater1D({cellWidth,depth,discharge,
    allowDry:true,boundary:'periodic'});
  // Validate authored and restored fluid arrays before allocating a World.
  const initialWater=makeWater(h0,q0);
  let water=snapshot===undefined?initialWater:makeWater(inputCells(snapshot.water.depth,n,'checkpoint depth'),
    inputCells(snapshot.water.discharge,n,'checkpoint discharge'));
  const source={format:'this.world/1',scene:{version:'2',nodes:[
    {id:BODY,position:[0,2,0],primitive:{kind:'box',width:1,height:1,depth:1}},
  ]},simulation:{gravity:[0,0,0],bodies:[
    {id:BODY,mode:'dynamic',density:bodyMass,shape:{kind:'box',halfExtents:[.5,.5,.5]},
      velocity:[initialBodyVelocity,0,0]},
  ]}};
  const makeWorld=(snapshot,checkpointMigration)=>createWorld(source,{snapshot,journalLimit:0,checkpointMigration});
  let world=await makeWorld(snapshot?.world,checkpointMigration);
  let disposed=false, busy=false, cleanupFailed=false;
  const live=()=>{if(disposed)throw new Error('Spatial water exchange disposed');};

  function readBody(target){
    const body=target.rigidBodyKinematics(BODY);
    requireValue(body&&bounded(body.mass,.009,25_001)&&bounded(body.linearVelocity[0],-MAX_SPEED,MAX_SPEED)&&
      Number.isFinite(body.centerOfMass[0])&&body.centerOfMass[1]===2&&body.centerOfMass[2]===0&&
      body.linearVelocity[1]===0&&body.linearVelocity[2]===0&&body.angularVelocity.every(v=>v===0),
    'isolated horizontal body');
    return body;
  }
  try{readBody(world);}
  catch(error){world.dispose();throw error;}

  function state(){
    live();
    const body=readBody(world),fluid=water.state();
    return {tick:body.tick,time:body.tick*MOTION_STEP,bodyMass:body.mass,
      bodyPosition:body.centerOfMass[0],bodyVelocity:body.linearVelocity[0],
      water:{depth:fluid.depth,discharge:fluid.discharge}};
  }
  function checkpoint(){
    const {tick,water}=state();
    return {format:FORMAT,config,tick,water,world:world.checkpoint()};
  }
  function bodyCell(x){
    const length=n*cellWidth;
    const wrapped=((x+length/2)%length+length)%length;
    return Math.min(n-1,Math.floor(wrapped/cellWidth));
  }
  async function step(atTick,requestedImpulse){
    live();
    requireValue(!busy,'awaiting prior step');
    requireValue(!cleanupFailed,'previous World cleanup failed');
    requireValue(atTick===world.tick&&atTick<MAX_TICK,'tick (stale or invalid)');
    const explicit=requestedImpulse!==undefined;
    requireValue(!automatic||!explicit,'host impulse in automatic drag mode');
    busy=true;
    let stagedWorld;
    try{
      const body=readBody(world), cell=bodyCell(body.centerOfMass[0]);
      const {depth,discharge}=water.state();
      let waterImpulse=explicit?requestedImpulse:0;
      if(automatic&&dragCoefficient>0&&depth[cell]>=MIN_WET_DEPTH){
        const h=depth[cell], u=body.linearVelocity[0];
        const cellMass=density*cellWidth*h; // one metre span
        const inverseMass=1/body.mass+1/cellMass;
        // Exact relaxation over the source split with both masses frozen.
        // Flux transport follows only after this local exchange is staged.
        const fraction=-Math.expm1(-dragCoefficient*inverseMass*MOTION_STEP);
        const relative=(h*u-discharge[cell])/h;
        waterImpulse=relative*fraction/inverseMass;
      }
      requireValue(bounded(waterImpulse,-10_000,10_000),'impulse bounds');
      const bodyImpulse=waterImpulse===0?0:-waterImpulse;
      const predictedVelocity=body.linearVelocity[0]+bodyImpulse/body.mass;
      requireValue(bounded(predictedVelocity,-MAX_SPEED,MAX_SPEED),'predicted body speed');
      const stagedWater=makeWater(depth,discharge);
      // The shallow-water PDE is autonomous; its private per-step clock starts at
      // zero. The public owning clock is the monotonically increasing World tick.
      stagedWater.advance(MOTION_STEP,!explicit&&bodyImpulse===0?undefined:{
        atTime:0,density,impulses:[{cell,impulse:waterImpulse}],
      });

      // Speculative independent World: even an error after its mutation cannot
      // change the live World or the live water. Not a real-time throughput design.
      stagedWorld=await makeWorld(world.checkpoint());
      live();
      const receipt=stagedWorld.step([],bodyImpulse===0?undefined:{
        wrenches:[{body:BODY,atTick,force:[bodyImpulse/MOTION_STEP,0,0]}],
      });
      const nextBody=readBody(stagedWorld);
      const tolerance=2e-6*Math.max(1,Math.abs(body.linearVelocity[0]),Math.abs(predictedVelocity));
      requireValue(receipt.tick===atTick+1&&nextBody.tick===receipt.tick&&
        nextBody.mass===body.mass&&receipt.despawned.length===0&&
        Math.abs(nextBody.linearVelocity[0]-predictedVelocity)<=tolerance,
      'unaccounted body momentum');
      const previousWorld=world;
      world=stagedWorld;
      water=stagedWater;
      stagedWorld=undefined;
      // Post-commit cleanup must not make a committed step look rejected.
      try{previousWorld.dispose();}
      catch{cleanupFailed=true;}
      return {tick:receipt.tick,cell,waterImpulse:waterImpulse||0,bodyImpulse,
        measuredBodyImpulse:body.mass*(nextBody.linearVelocity[0]-body.linearVelocity[0]),world:receipt};
    }finally{
      try{stagedWorld?.dispose();}
      finally{busy=false;}
    }
  }
  function dispose(){
    if(!disposed){disposed=true;world.dispose();}
  }
  return Object.freeze({state,checkpoint,step,dispose});
}

export {createSpatialWaterExchange2D} from './spatial-water-exchange-2d.js';
