import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';
import {MOTION_STEP as dt} from './motion.js';
import {createShallowWater2D} from './shallow-water-2d.js';
import {rectangleCoverage} from './hydrostatic-footprint.js';

const FORMAT='this-3d.hydrostatic-plate-2d/1';
const MAX_TICK=1_000_000;
const bounded=(x,lo,hi)=>Number.isFinite(x)&&x>=lo&&x<=hi;
function need(condition,field){
  if(!condition)throw new RangeError('Invalid hydrostatic plate 2D '+field);
}
const hasKeys=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));

export function createHydrostaticPlate2D(options){
  need(hasKeys(options,['nx','nz','dx','dz','gravity','density','depth','dischargeX','dischargeZ','plate','couplingSubsteps','snapshot','checkpointMigration']),
    'options');
  const {nx,nz,dx,dz,gravity=9.81,density,plate,couplingSubsteps=1,snapshot,checkpointMigration}=options;
  need([nx,nz].every(n=>Number.isInteger(n)&&bounded(n,3,256))&&nx*nz<=16384,'grid');
  need(bounded(dx,.01,4)&&bounded(dz,.01,4)&&bounded(gravity,.001,100)&&bounded(density,1,25_000),'units');
  need([1,2,4,8].includes(couplingSubsteps),'coupling substeps');
  const splitDt=dt/couplingSubsteps;
  need(hasKeys(plate,['footprint','mass','stiffness','damping','preload','restDisplacement',
    'initialDisplacement','initialVelocity']),'mechanical options');
  const {footprint,mass,stiffness,damping,preload=0,restDisplacement=0,initialDisplacement=0,initialVelocity=0}=plate;
  need(Array.isArray(footprint)&&footprint.length===4,'plate footprint');
  const [x0,z0,x1,z1]=footprint;
  need(bounded(x0,0,nx*dx)&&bounded(x1,0,nx*dx)&&bounded(z0,0,nz*dz)&&bounded(z1,0,nz*dz)&&
    x1-x0>=.001&&z1-z0>=.001,'plate footprint bounds');
  need(bounded(mass,.1,100_000)&&bounded(stiffness,0,1e6)&&bounded(damping,0,1e5)&&
    bounded(preload,0,1e7),'support parameters');
  need(stiffness*dt*dt/mass<=.1&&damping*dt/mass<=.5,'support rate for fixed tick');
  need(bounded(restDisplacement,-1,1)&&bounded(initialDisplacement,-1,1)&&bounded(initialVelocity,-.9,.9),
    'initial or rest pose');
  const n=nx*nz,area=dx*dz;
  const patch=rectangleCoverage(footprint,nx,nz,dx,dz);
  need(patch.length>0,'nonempty raster footprint');
  const plateArea=area*patch.reduce((s,p)=>s+p.fraction,0);
  function elevation(displacement){
    const bed=new Float64Array(n);
    for(const {index,fraction} of patch)bed[index]=fraction*displacement;
    return bed;
  }
  const waterAt=(displacement,depth,dischargeX,dischargeZ)=>createShallowWater2D({
    nx,nz,dx,dz,gravity,boundary:'reflecting',bedElevation:elevation(displacement),depth,dischargeX,dischargeZ,
  });
  const initial=waterAt(initialDisplacement,options.depth,options.dischargeX,options.dischargeZ).state();
  const configuration=[nx,nz,dx,dz,gravity,density,[x0,z0,x1,z1],mass,stiffness,damping,
    preload,restDisplacement,initialDisplacement,initialVelocity,[...initial.depth],[...initial.dischargeX],[...initial.dischargeZ]];
  if(couplingSubsteps!==1)configuration.push({couplingSubsteps});
  const config=JSON.stringify(configuration);
  if(snapshot!==undefined){
    if(checkpointMigration===undefined)need(snapshot?.format===FORMAT&&snapshot.producer===CHECKPOINT_PRODUCER,
      'checkpoint producer or configuration');
    admitNumericCheckpoint(snapshot,FORMAT,checkpointMigration);
    need(snapshot.config===config,
      'checkpoint producer or configuration');
    need(Number.isInteger(snapshot.tick)&&bounded(snapshot.tick,0,MAX_TICK)&&bounded(snapshot.displacement,-1,1)&&
      bounded(snapshot.velocity,-.9,.9)&&Number.isFinite(snapshot.waterWork)&&Number.isFinite(snapshot.plateFluidWork),
    'checkpoint state');
  }
  let tick=snapshot?.tick??0,displacement=snapshot?.displacement??initialDisplacement;
  let velocity=snapshot?.velocity??initialVelocity,waterWork=snapshot?.waterWork??0;
  let plateFluidWork=snapshot?.plateFluidWork??0;
  let {depth,dischargeX,dischargeZ}=snapshot===undefined?initial:waterAt(displacement,
    snapshot.water?.depth,snapshot.water?.dischargeX,snapshot.water?.dischargeZ).state();
  if(snapshot!==undefined)need(snapshot.water.dischargeX!==undefined&&snapshot.water.dischargeZ!==undefined,
    'checkpoint water discharge fields');
  let disposed=false;
  const live=()=>{if(disposed)throw new Error('Hydrostatic plate 2D disposed');};
  const weight=mass*gravity;
  function load(depth){
    let h=0;
    for(const {index,fraction} of patch)h+=fraction*depth[index];
    return density*gravity*area*h;
  }
  const waterCopy=()=>({depth:depth.slice(),dischargeX:dischargeX.slice(),dischargeZ:dischargeZ.slice()});
  function state(){
    live();
    return {tick,time:tick*dt,displacement,velocity,displacedVolume:plateArea*displacement,
      waterWork,plateFluidWork,bedElevation:elevation(displacement),water:waterCopy()};
  }
  function checkpoint(){
    live();
    return {format:FORMAT,producer:CHECKPOINT_PRODUCER,stateCodec:numericStateCodec(FORMAT),config,tick,displacement,velocity,waterWork,
      plateFluidWork,water:waterCopy()};
  }
  function step(atTick){
    live();
    need(atTick===tick&&tick<MAX_TICK,'tick (stale or invalid)');
    const downwardWaterLoad=load(depth);
    const support=(y,v)=>preload-stiffness*(y-restDisplacement)-damping*v;
    const upwardSupportForce=support(displacement,velocity);
    const netUpwardForce=upwardSupportForce-weight-downwardWaterLoad;
    let next={depth,dischargeX,dischargeZ},y=displacement,v=velocity,F=downwardWaterLoad;
    let waterStepWork=0,plateStepFluidWork=0,substeps=0;
    for(let i=0;i<couplingSubsteps;i++){
      need(substeps<256, 'CFL substep budget');
      const force=i===0?netUpwardForce:support(y,v)-weight-F;
      const nextVelocity=v+splitDt*force/mass;
      const nextDisplacement=y+splitDt*nextVelocity;
      need(bounded(nextVelocity,-.9,.9)&&bounded(nextDisplacement,-1,1),'predicted vertical speed or stroke');
      const stroke=nextDisplacement-y;
      // Freeze the water geometry at this split's midpoint, not at each
      // internal CFL substep. No resets of depth or discharge.
      const staged=waterAt(y+stroke*.5,next.depth,next.dischargeX,next.dischargeZ);
      substeps+=staged.advance(splitDt).substeps;
      need(substeps<=256,'CFL substep budget');
      next=staged.state();
      const endLoad=load(next.depth);
      const waterDelta=stroke*(F+endLoad)*.5,plateDelta=-stroke*F;
      waterStepWork=i===0?waterDelta:waterStepWork+waterDelta;
      plateStepFluidWork=i===0?plateDelta:plateStepFluidWork+plateDelta;
      y=nextDisplacement;v=nextVelocity;F=endLoad;
    }
    const stroke=y-displacement,exchangeResidual=waterStepWork+plateStepFluidWork;
    need([waterWork+waterStepWork,plateFluidWork+plateStepFluidWork,exchangeResidual].every(Number.isFinite),'work ledger');
    ({depth,dischargeX,dischargeZ}=next);
    displacement=y;velocity=v;
    waterWork+=waterStepWork;plateFluidWork+=plateStepFluidWork;tick++;
    return {tick,atTick,time:tick*dt,downwardWaterLoad,endpointWaterLoad:F,upwardSupportForce,weight,netUpwardForce,
      displacement,velocity,stroke,displacedVolumeChange:plateArea*stroke,waterStepWork,plateStepFluidWork,exchangeResidual,substeps};
  }
  return Object.freeze({state,checkpoint,step,dispose(){disposed=true;}});
}
