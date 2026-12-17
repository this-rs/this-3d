import {planCheckpointMigration} from './checkpoint-migration.js';
import {assertWorldCheckpointProducer} from './world-checkpoint.js';
import {MOTION_STEP} from './motion.js';
import {createShallowWater2D} from './shallow-water-2d.js';
import {createWorld} from './world.js';

const FORMAT='this-3d.spatial-water-exchange-2d/1';
const BODY='body';
const MAX_SPEED=100;
const MAX_TICK=1_000_000;
const BODY_ROUNDING_BUDGET=8*2**-23; // Eight f32 relative spacings, checked against actual momentum.
const bounded=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const norm=v=>Math.hypot(...v);
const negate=v=>v.map(x=>x===0?0:-x);
function need(condition,field){
  if(!condition)throw new TypeError('Invalid spatial water exchange 2D '+field);
}
function inputPair(input,name){
  need(Array.isArray(input)&&input.length===2,name);
  const pair=Array.from(input);
  need(pair.every(Number.isFinite),name);
  return pair;
}

// Private isolated World and flat reflecting water: prescribed exchange,
// or a frozen local linear-drag source. No buoyancy or terrain contact.
export async function createSpatialWaterExchange2D(options){
  need(options&&typeof options==='object'&&!Array.isArray(options)&&Object.keys(options).every(k=>
    ['nx','nz','dx','dz','density','bodyMass','initialBodyPosition','initialBodyVelocity','depth','dischargeX','dischargeZ','dragCoefficient',
      'snapshot','checkpointMigration'].includes(k)),'options');
  const {nx,nz,dx,dz,density,bodyMass,dragCoefficient,snapshot,checkpointMigration}=options;
  need([nx,nz].every(n=>Number.isInteger(n)&&bounded(n,3,256))&&nx*nz<=16384,'grid');
  need(bounded(dx,.001,4)&&bounded(dz,.001,4),'cell dimensions');
  need(bounded(density,1,25_000)&&bounded(bodyMass,.01,25_000),'density or body mass');
  const automatic=dragCoefficient!==undefined;
  if(automatic)need(bounded(dragCoefficient,0,1000),'dragCoefficient');
  const position=inputPair(options.initialBodyPosition===undefined?[0,0]:options.initialBodyPosition,'initialBodyPosition');
  const velocity=inputPair(options.initialBodyVelocity===undefined?[0,0]:options.initialBodyVelocity,'initialBodyVelocity');
  need(norm(velocity)<=MAX_SPEED,'initialBodyVelocity');
  const area=dx*dz;
  function stencil([x,z]){
    const gx=x/dx+nx/2-.5,gz=z/dz+nz/2-.5;
    const i=Math.floor(gx),j=Math.floor(gz);
    // Even a zero-weight edge candidate does not grant extrapolation/wrap.
    // The uppermost centre is outside the half-open interpolation domain.
    need(i>=0&&i<nx-1&&j>=0&&j<nz-1,'body centre outside interior stencil');
    const fx=gx-i,fz=gz-j,cell=i+nx*j;
    return [
      {cell,weight:(1-fx)*(1-fz)}, {cell:cell+1,weight:fx*(1-fz)},
      {cell:cell+nx,weight:(1-fx)*fz}, {cell:cell+nx+1,weight:fx*fz},
    ];
  }
  stencil(position);
  const makeWater=(depth,dischargeX,dischargeZ,snapshot,checkpointMigration)=>createShallowWater2D({
    nx,nz,dx,dz,boundary:'reflecting',depth,dischargeX,dischargeZ,snapshot,checkpointMigration,
  });
  const initialWater=makeWater(options.depth,options.dischargeX,options.dischargeZ);
  const initial=initialWater.state();
  const configuration=[nx,nz,dx,dz,density,bodyMass,position,velocity,
    [...initial.depth],[...initial.dischargeX],[...initial.dischargeZ]];
  if(automatic)configuration.push({dragCoefficient});
  const config=JSON.stringify(configuration);
  if(snapshot!==undefined){
    need(snapshot?.format===FORMAT&&snapshot.config===config,'checkpoint');
    assertWorldCheckpointProducer(snapshot.world,checkpointMigration);
    if(checkpointMigration!==undefined)planCheckpointMigration(snapshot);
    need(Number.isInteger(snapshot.tick)&&bounded(snapshot.tick,0,MAX_TICK)&&snapshot.tick===snapshot.world.physics.tick&&
      snapshot.water?.time===(snapshot.tick===0?0:MOTION_STEP),'checkpoint clocks');
  }
  // Validate both producers/configuration before allocating a Wasm World.
  let water=snapshot===undefined?initialWater:makeWater(initial.depth,initial.dischargeX,initial.dischargeZ,snapshot.water,checkpointMigration);
  const source={format:'this.world/1',scene:{version:'2',nodes:[
    {id:BODY,position:[position[0],2,position[1]],primitive:{kind:'box',width:1,height:1,depth:1}},
  ]},simulation:{gravity:[0,0,0],bodies:[
    {id:BODY,mode:'dynamic',density:bodyMass,shape:{kind:'box',halfExtents:[.5,.5,.5]},
      velocity:[velocity[0],0,velocity[1]]},
  ]}};
  const makeWorld=(snapshot,checkpointMigration)=>createWorld(source,{snapshot,journalLimit:0,checkpointMigration});
  let world=await makeWorld(snapshot?.world,checkpointMigration);
  let disposed=false,busy=false,cleanupFailed=false;
  const live=()=>{if(disposed)throw new Error('Spatial water exchange 2D disposed');};

  function readBody(target){
    const body=target.rigidBodyKinematics(BODY);
    need(body&&bounded(body.mass,.009,25_001)&&body.centerOfMass[1]===2&&body.linearVelocity[1]===0&&
      body.angularVelocity.every(v=>v===0),'isolated horizontal body');
    const [x,,z]=body.centerOfMass,[vx,,vz]=body.linearVelocity;
    const center=[x,z],velocity=[vx,vz];
    need(norm(velocity)<=MAX_SPEED,'actual body speed');
    return {tick:body.tick,mass:body.mass,center,velocity,stencil:stencil(center)};
  }
  try{readBody(world);}
  catch(error){world.dispose();throw error;}

  function state(){
    live();
    const body=readBody(world);
    const {depth,dischargeX,dischargeZ}=water.state();
    return {tick:body.tick,time:body.tick*MOTION_STEP,bodyMass:body.mass,
      bodyPosition:body.center,bodyVelocity:body.velocity,water:{depth,dischargeX,dischargeZ}};
  }
  function checkpoint(){
    live();
    return {format:FORMAT,config,tick:world.tick,water:water.checkpoint(),world:world.checkpoint()};
  }
  async function step(atTick,requestedImpulse){
    live();
    need(!busy,'awaiting prior step');
    need(!cleanupFailed,'previous World cleanup failed');
    need(atTick===world.tick&&atTick<MAX_TICK,'tick (stale or invalid)');
    need(!automatic||requestedImpulse===undefined,'host impulse in automatic drag mode');
    const prescribed=requestedImpulse===undefined?[0,0]:inputPair(requestedImpulse,'water impulse');
    busy=true;
    let stagedWorld;
    try{
      const body=readBody(world);
      const {depth,dischargeX,dischargeZ}=water.state();
      let impulse=prescribed;
      if(automatic&&dragCoefficient>0){
        let mobility=1/body.mass,sx=0,sz=0;
        for(const {cell,weight} of body.stencil){
          const h=depth[cell];
          mobility+=weight*weight/(density*area*h);
          // Weighted differences avoid a subtraction of near-equal aggregate
          // velocities, and give exact zero when every cell co-moves.
          sx+=weight*((h*body.velocity[0]-dischargeX[cell])/h);
          sz+=weight*((h*body.velocity[1]-dischargeZ[cell])/h);
        }
        // Exact relaxation over a source substep with frozen masses, COM
        // and weights. Scatter uses the transpose of the sampling operator.
        const factor=-Math.expm1(-dragCoefficient*MOTION_STEP*mobility)/mobility;
        impulse=[factor*sx,factor*sz];
      }
      need(norm(impulse)<=10_000,'impulse magnitude');
      const bodyImpulse=negate(impulse);
      const predictedVelocity=body.velocity.map((v,i)=>v+bodyImpulse[i]/body.mass);
      need(norm(predictedVelocity)<=MAX_SPEED,'predicted body speed');
      let fluidEnergyChange=0;
      for(const {cell,weight} of body.stencil){
        for(const [axis,discharge] of [dischargeX,dischargeZ].entries()){
          const before=discharge[cell],target=weight*impulse[axis];
          discharge[cell]=before+target/(density*area);
          const actual=(discharge[cell]-before)*density*area;
          need(Math.abs(actual-target)<=1e-8*Math.abs(impulse[axis]),'unrepresentable water impulse');
          if(automatic)fluidEnergyChange+=actual*((before+discharge[cell])*.5/depth[cell]);
        }
      }
      // This autonomous solver starts at zero for each private source/flux
      // split. The public time is the single owning World clock.
      const stagedWater=makeWater(depth,dischargeX,dischargeZ);
      stagedWater.advance(MOTION_STEP);
      stagedWorld=await makeWorld(world.checkpoint());
      live();
      const receipt=stagedWorld.step([],norm(impulse)===0?undefined:{
        wrenches:[{body:BODY,atTick,force:[bodyImpulse[0]/MOTION_STEP,0,bodyImpulse[1]/MOTION_STEP]}],
      });
      const next=readBody(stagedWorld);
      const measured=next.velocity.map((v,i)=>(v-body.velocity[i])*body.mass);
      need(receipt.tick===atTick+1&&next.tick===receipt.tick&&next.mass===body.mass&&receipt.despawned.length===0&&
        measured.every((j,i)=>{
          const scale=Math.max(Math.abs(body.velocity[i]),Math.abs(predictedVelocity[i]),Math.abs(bodyImpulse[i]/body.mass));
          return Math.abs(j-bodyImpulse[i])<=Math.min(.01*Math.abs(bodyImpulse[i]),BODY_ROUNDING_BUDGET*scale*body.mass);
        }),
      'unaccounted body momentum');
      if(automatic){
        // Use delta momentum times average velocity, rather than subtracting
        // two large total energies. Only evaluate the split source, not flux.
        const bodyEnergyChange=measured.reduce((sum,j,i)=>sum+j*(body.velocity[i]+next.velocity[i])*.5,0);
        need(fluidEnergyChange+bodyEnergyChange<=0,'non-dissipative rounded drag source');
      }
      const previousWorld=world;
      world=stagedWorld;
      water=stagedWater;
      stagedWorld=undefined;
      try{previousWorld.dispose();}
      catch{cleanupFailed=true;}
      return {tick:receipt.tick,stencil:body.stencil,waterImpulse:impulse,bodyImpulse,
        measuredBodyImpulse:measured,world:receipt};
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
