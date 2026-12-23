import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';
import {MOTION_STEP as dt} from './motion.js';
import {createShallowWater2D} from './shallow-water-2d.js';
import {rectangleCoverage} from './hydrostatic-footprint.js';
import {createBedPlates,flowAtMidStroke} from './bed-plates.js';

const FORMAT='this-3d.hydrostatic-plate-pair-2d/1';
const MAX_TICK=1_000_000;
const bounded=(x,lo,hi)=>Number.isFinite(x)&&x>=lo&&x<=hi;
const keys=(value,allowed)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).every(key=>allowed.includes(key));
function need(condition,field){
  if(!condition)throw new RangeError('Invalid hydrostatic plate pair 2D '+field);
}
function preparePlate(value,nx,nz,dx,dz,gravity){
  need(keys(value,['footprint','mass','stiffness','damping','preload','restDisplacement',
    'initialDisplacement','initialVelocity']),'mechanical options');
  const {footprint,mass,stiffness,damping,preload=0,restDisplacement=0,
    initialDisplacement=0,initialVelocity=0}=value;
  need(Array.isArray(footprint)&&footprint.length===4,'footprint');
  const [x0,z0,x1,z1]=footprint;
  need(bounded(x0,0,nx*dx)&&bounded(x1,0,nx*dx)&&bounded(z0,0,nz*dz)&&bounded(z1,0,nz*dz)&&
    x1-x0>=.001&&z1-z0>=.001,'footprint bounds');
  need(bounded(mass,.1,1e5)&&bounded(stiffness,0,1e6)&&bounded(damping,0,1e5)&&bounded(preload,0,1e7),
    'support parameters');
  need(stiffness*dt*dt/mass<=.1&&damping*dt/mass<=.5,'support rate for fixed tick');
  need(bounded(restDisplacement,-1,1)&&bounded(initialDisplacement,-1,1)&&bounded(initialVelocity,-.9,.9),
    'initial or rest pose');
  const patch=rectangleCoverage(footprint,nx,nz,dx,dz);
  need(patch.length>0,'nonempty raster footprint');
  const area=dx*dz*patch.reduce((s,p)=>s+p.fraction,0);
  return {patch,area,mass,weight:mass*gravity,
    support:(y,v)=>preload-stiffness*(y-restDisplacement)-damping*v,
    initial:{displacement:initialDisplacement,velocity:initialVelocity,waterWork:0,plateFluidWork:0},
    footprint:[x0,z0,x1,z1],config:[[x0,z0,x1,z1],mass,stiffness,damping,preload,restDisplacement,
      initialDisplacement,initialVelocity]};
}

// Both loads for a stage come from a single committed fluid field. Neither
// plate gets precedence, nor can either publish a partially staged update.
export function createHydrostaticPlatePair2D(options){
  need(keys(options,['nx','nz','dx','dz','gravity','density','depth','dischargeX','dischargeZ',
    'plates','couplingSubsteps','snapshot','checkpointMigration']),'options');
  const {nx,nz,dx,dz,gravity=9.81,density,plates,couplingSubsteps=1,snapshot,checkpointMigration}=options;
  need([nx,nz].every(n=>Number.isInteger(n)&&bounded(n,3,256))&&nx*nz<=16384,'grid');
  need(bounded(dx,.01,4)&&bounded(dz,.01,4)&&bounded(gravity,.001,100)&&bounded(density,1,25_000),'units');
  need([1,2,4,8].includes(couplingSubsteps),'coupling substeps');
  need(Array.isArray(plates)&&plates.length===2,'two plates');
  const specs=Array.from(plates,p=>preparePlate(p,nx,nz,dx,dz,gravity));
  const [[ax,az,bx,bz],[cx,cz,ex,ez]]=specs.map(s=>s.footprint);
  need(bx<=cx||ex<=ax||bz<=cz||ez<=az,'overlapping physical footprints');
  const first=new Set(specs[0].patch.map(p=>p.index));
  // Disjoint geometry alone is insufficient: two footprints sharing one
  // averaged cell can reverse the sharp equilibrium cross-load sign.
  need(!specs[1].patch.some(p=>first.has(p.index)),'shared raster cell (refine or separate the footprints)');
  const area=dx*dz,splitDt=dt/couplingSubsteps;
  function bedAt(displacements){
    const bed=new Float64Array(nx*nz);
    for(let i=0;i<2;i++){
      for(const {index,fraction} of specs[i].patch)bed[index]+=fraction*displacements[i];
    }
    return bed;
  }
  const waterAt=(displacements,depth,dischargeX,dischargeZ)=>createShallowWater2D({
    nx,nz,dx,dz,gravity,boundary:'reflecting',bedElevation:bedAt(displacements),depth,dischargeX,dischargeZ,
  });
  const displacements=states=>states.map(p=>p.displacement);
  let bodies=specs.map(s=>s.initial);
  const initial=waterAt(displacements(bodies),options.depth,options.dischargeX,options.dischargeZ).state();
  const config=JSON.stringify([nx,nz,dx,dz,gravity,density,couplingSubsteps,specs.map(s=>s.config),
    [...initial.depth],[...initial.dischargeX],[...initial.dischargeZ]]);
  let tick=0,water=initial;
  if(snapshot!==undefined){
    if(checkpointMigration===undefined)need(snapshot?.format===FORMAT&&snapshot.producer===CHECKPOINT_PRODUCER,
      'checkpoint producer or configuration');
    admitNumericCheckpoint(snapshot,FORMAT,checkpointMigration);
    need(snapshot.config===config,
      'checkpoint producer or configuration');
    need(Number.isInteger(snapshot.tick)&&bounded(snapshot.tick,0,MAX_TICK)&&Array.isArray(snapshot.plates)&&
      snapshot.plates.length===2,'checkpoint state');
    bodies=Array.from(snapshot.plates,p=>{
      need(p&&bounded(p.displacement,-1,1)&&bounded(p.velocity,-.9,.9)&&
        [p.waterWork,p.plateFluidWork].every(Number.isFinite),'checkpoint plate state');
      return {displacement:p.displacement,velocity:p.velocity,waterWork:p.waterWork,plateFluidWork:p.plateFluidWork};
    });
    need(snapshot.water?.dischargeX!==undefined&&snapshot.water?.dischargeZ!==undefined,'checkpoint water discharge fields');
    water=waterAt(displacements(bodies),snapshot.water.depth,snapshot.water.dischargeX,snapshot.water.dischargeZ).state();
    tick=snapshot.tick;
  }
  const loads=specs.map(({patch})=>depth=>density*gravity*area*patch.reduce((sum,{index,fraction})=>sum+fraction*depth[index],0));
  const coupled=createBedPlates({dt,stages:couplingSubsteps,need,
    plates:specs.map(({mass,weight,support,area},i)=>({id:'plate-'+(i+1),mass,weight,support,area,load:loads[i],initial:bodies[i]})),
    water:{initial:water,places:displacements(bodies),flow:flowAtMidStroke((places,{depth,dischargeX,dischargeZ})=>waterAt(places,depth,dischargeX,dischargeZ),loads,splitDt)}});
  let disposed=false;
  const live=()=>{if(disposed)throw new Error('Hydrostatic plate pair 2D disposed');};
  const now=()=>{
    const {plates,water:{water:{depth,dischargeX,dischargeZ},work}}=coupled.peek();
    return {plates:plates.map(({displacement,velocity,work:plateFluidWork},i)=>({displacement,velocity,waterWork:work[i],plateFluidWork})),
      water:{depth:depth.slice(),dischargeX:dischargeX.slice(),dischargeZ:dischargeZ.slice()}};
  };
  function state(){
    live();
    const at=now(),plates=at.plates.map((p,i)=>({...p,displacedVolume:specs[i].area*p.displacement}));
    return {tick,time:tick*dt,plates,displacedVolume:plates[0].displacedVolume+plates[1].displacedVolume,
      bedElevation:bedAt(displacements(at.plates)),water:at.water};
  }
  function checkpoint(){
    live();
    return {format:FORMAT,producer:CHECKPOINT_PRODUCER,stateCodec:numericStateCodec(FORMAT),config,tick,...now()};
  }
  function step(atTick){
    live();
    need(atTick===tick&&tick<MAX_TICK,'tick (stale or invalid)');
    const was=coupled.peek(),is=coupled.step();
    const plates=was.plates.map((before,i)=>{
      const s=specs[i],after=is.plates[i],downwardWaterLoad=loads[i](was.water.water.depth),upwardSupportForce=s.support(before.displacement,before.velocity);
      const stroke=after.displacement-before.displacement,waterStepWork=is.water.stepWork[i],plateStepFluidWork=after.stepWork;
      return {downwardWaterLoad,upwardSupportForce,weight:s.weight,netUpwardForce:upwardSupportForce-s.weight-downwardWaterLoad,waterStepWork,plateStepFluidWork,
        endpointWaterLoad:loads[i](is.water.water.depth),displacement:after.displacement,velocity:after.velocity,stroke,displacedVolumeChange:s.area*stroke,exchangeResidual:waterStepWork+plateStepFluidWork};
    });
    tick++;
    return {tick,atTick,time:tick*dt,plates,substeps:is.water.substeps};
  }
  return Object.freeze({state,checkpoint,step,exchange(){live();return coupled.exchange();},dispose(){disposed=true;}});
}
