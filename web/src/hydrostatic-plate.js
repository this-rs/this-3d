import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';
import {MOTION_STEP as dt} from './motion.js';
import {createShallowWater1D} from './shallow-water.js';
import {axisCoverage} from './hydrostatic-footprint.js';
import {createBedPlates} from './bed-plates.js';

const FORMAT='this-3d.hydrostatic-plate/1';
const MAX_TICK=1_000_000;
const bounded=(x,lo,hi)=>Number.isFinite(x)&&x>=lo&&x<=hi;
function requireValue(condition,field){
  if(!condition)throw new RangeError('Invalid hydrostatic plate '+field);
}
function optionsWithKeys(value,keys){
  return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>keys.includes(key));
}
function cells(input,n,field,lo,hi){
  requireValue((Array.isArray(input)||input instanceof Float64Array)&&input.length===n,field);
  const output=new Float64Array(n);
  for(let i=0;i<n;i++){
    const value=input[i];
    requireValue(bounded(value,lo,hi),field+'['+i+']');
    output[i]=value;
  }
  return output;
}

function plateFootprint(cell,interval,n,dx){
  if(interval===undefined){
    requireValue(Number.isInteger(cell)&&cell>=0&&cell<n,'actuated cell');
    return {selection:cell,footprint:[{index:cell,fraction:1}]};
  }
  requireValue(cell===undefined&&Array.isArray(interval)&&interval.length===2,'exclusive plate cell or interval');
  const start=interval[0],end=interval[1];
  requireValue(bounded(start,0,n*dx)&&bounded(end,0,n*dx)&&end>start,'plate interval bounds');
  const patch=axisCoverage(start,end,n,dx);
  requireValue(patch.length>0,'nonempty plate footprint');
  return {selection:[start,end],footprint:patch};
}

// One vertical bed plate, in one cell or a bounded physical interval.
// A fixed-tick host co-simulation, not a moving-mesh 3-D fluid solver.
export function createHydrostaticPlate1D(options){
  requireValue(optionsWithKeys(options,['cellWidth','gravity','density','bedElevation','depth','discharge','plate','snapshot','checkpointMigration']),
    'options');
  const {cellWidth,gravity=9.81,density,depth:initialDepth,discharge:initialDischarge,bedElevation,plate,snapshot,checkpointMigration}=options;
  requireValue(bounded(cellWidth,.01,4),'cellWidth');
  requireValue(bounded(gravity,.001,100),'gravity');
  requireValue(bounded(density,1,25_000),'density');
  const n=initialDepth?.length;
  requireValue(Number.isInteger(n)&&n>=3&&n<=256,'cell count');
  requireValue(optionsWithKeys(plate,['cell','interval','mass','restDisplacement','preload','stiffness','damping',
    'initialDisplacement','initialVelocity']),'mechanical options');
  const {cell,interval,mass,restDisplacement=0,preload=0,stiffness,damping,initialDisplacement=0,initialVelocity=0}=plate;
  const {selection,footprint}=plateFootprint(cell,interval,n,cellWidth);
  requireValue(bounded(mass,.1,100_000),'mass');
  requireValue(bounded(restDisplacement,-1,1)&&bounded(initialDisplacement,-1,1)&&
    bounded(initialVelocity,-.9,.9),'initial or rest pose');
  requireValue(bounded(preload,0,10_000_000)&&bounded(stiffness,0,1_000_000)&&bounded(damping,0,100_000),
    'support parameters');
  requireValue(stiffness*dt*dt/mass<=.1&&damping*dt/mass<=.5,'support rate for fixed tick');
  const h0=cells(initialDepth,n,'depth',1e-6,1e4);
  const q0=initialDischarge===undefined?new Float64Array(n):cells(initialDischarge,n,'discharge',-1e7,1e7);
  const bed=bedElevation===undefined?new Float64Array(n):cells(bedElevation,n,'bedElevation',-100,100);
  const config=JSON.stringify([cellWidth,gravity,density,[...h0],[...q0],[...bed],
    selection,mass,restDisplacement,preload,stiffness,damping,initialDisplacement,initialVelocity]);
  if(snapshot!==undefined){
    if(checkpointMigration===undefined)requireValue(snapshot?.format===FORMAT&&snapshot.producer===CHECKPOINT_PRODUCER,
      'checkpoint producer or configuration');
    admitNumericCheckpoint(snapshot,FORMAT,checkpointMigration);
    requireValue(snapshot.config===config,
      'checkpoint producer or configuration');
    requireValue(Number.isInteger(snapshot.tick)&&bounded(snapshot.tick,0,MAX_TICK)&&
      bounded(snapshot.displacement,-1,1)&&bounded(snapshot.velocity,-.9,.9)&&Number.isFinite(snapshot.waterWork),
      'checkpoint state');
  }

  const elevation=z=>{
    const output=bed.slice();
    for(const {index,fraction} of footprint)output[index]+=fraction*z;
    return output;
  };
  const source=(z,h,q)=>({cellWidth,gravity,boundary:'reflecting',bedElevation:elevation(z),depth:h,discharge:q});
  const startsAt=snapshot?.displacement??initialDisplacement, basin=createShallowWater1D(source(startsAt,
    snapshot===undefined?h0:cells(snapshot.water?.depth,n,'checkpoint depth',1e-6,1e4),
    snapshot===undefined?q0:cells(snapshot.water?.discharge,n,'checkpoint discharge',-1e7,1e7))).state();
  // Authored initial discharge must remain meaningful even when restoring.
  if(snapshot!==undefined)createShallowWater1D(source(initialDisplacement,h0,q0));
  const weight=mass*gravity, loadFactor=density*gravity*cellWidth;
  const support=(y,v)=>preload-stiffness*(y-restDisplacement)-damping*v;
  // Match the stroke and bed raster exactly. The solver's generic
  // actuated-cell diagnostic counts entire touched cells, not fractions.
  const load=depth=>{let weighted=0;for(const {index,fraction} of footprint)weighted+=fraction*depth[index];return loadFactor*weighted;};
  // Explicit load and semi-implicit mechanical displacement. A hard
  // stroke/speed boundary rejects rather than imposing a hidden stop.
  const coupled=createBedPlates({dt,stages:1,need:requireValue,
    plates:[{id:'plate',mass,weight,support,load,area:cellWidth*footprint.reduce((sum,{fraction})=>sum+fraction,0),
      initial:{displacement:startsAt,velocity:snapshot?.velocity??initialVelocity,waterWork:snapshot?.waterWork??0}}],
    water:{initial:{depth:basin.depth,discharge:basin.discharge},places:[startsAt],flow([y],[stroke],{depth,discharge}){
      const offsets=new Float64Array(n);
      for(const {index,fraction} of footprint)offsets[index]=fraction*stroke;
      // Reuse the common conservative bed-ramp solver over one accepted tick.
      // The local ramp clock starts at zero; depth/discharge are the committed
      // input. No impulse, depth injection or surface reset is performed.
      const staged=createShallowWater1D({...source(y,depth,discharge),bedMotion:{offsets,duration:dt,hydrostaticDensity:density}});
      const {substeps}=staged.advance(dt), {depth:h,discharge:q}=staged.state();
      return {water:{depth:h,discharge:q},work:[staged.bedHydrostatics().workOnWater],substeps};
    }}});
  let tick=snapshot?.tick??0, disposed=false;
  const live=()=>{if(disposed)throw new Error('Hydrostatic plate disposed');};
  const now=()=>{const {plates:[plate],water}=coupled.peek();return {displacement:plate.displacement,velocity:plate.velocity,waterWork:water.work[0],water:{depth:water.water.depth.slice(),discharge:water.water.discharge.slice()}};};

  function state(){
    live();
    const {displacement,velocity,waterWork,water}=now();
    return {tick,time:tick*dt,displacement,velocity,waterWork,bedElevation:elevation(displacement),water};
  }

  function checkpoint(){
    live();
    return {format:FORMAT,producer:CHECKPOINT_PRODUCER,stateCodec:numericStateCodec(FORMAT),config,tick,...now()};
  }

  function step(atTick){
    live();
    requireValue(atTick===tick&&tick<MAX_TICK,'tick (stale or invalid)');
    const {plates:[before],water:{water}}=coupled.peek(), downwardWaterLoad=load(water.depth), upwardSupportForce=support(before.displacement,before.velocity);
    const {plates:[after],water:{stepWork:[waterStepWork],substeps}}=coupled.step();
    tick++;
    return {tick,atTick,time:tick*dt,downwardWaterLoad,upwardSupportForce,weight,netUpwardForce:upwardSupportForce-weight-downwardWaterLoad,
      displacement:after.displacement,velocity:after.velocity,stroke:after.displacement-before.displacement,waterStepWork,substeps};
  }

  return Object.freeze({state,checkpoint,step,exchange(){live();return coupled.exchange();},dispose(){disposed=true;}});
}

export {createHydrostaticPlate2D} from './hydrostatic-plate-2d.js';

export {createHydrostaticPlatePair2D} from './hydrostatic-plate-pair-2d.js';
