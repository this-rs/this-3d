import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';
import {MOTION_STEP as dt} from './motion.js';
import {createShallowWater2D} from './shallow-water-2d.js';
import {rectangleCoverage} from './hydrostatic-footprint.js';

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
  let disposed=false;
  const live=()=>{if(disposed)throw new Error('Hydrostatic plate pair 2D disposed');};
  function loads(depth){
    return specs.map(({patch})=>density*gravity*area*
      patch.reduce((sum,{index,fraction})=>sum+fraction*depth[index],0));
  }
  const waterCopy=()=>({depth:water.depth.slice(),dischargeX:water.dischargeX.slice(),dischargeZ:water.dischargeZ.slice()});
  function state(){
    live();
    const plates=bodies.map((p,i)=>({...p,displacedVolume:specs[i].area*p.displacement}));
    return {tick,time:tick*dt,plates,displacedVolume:plates[0].displacedVolume+plates[1].displacedVolume,
      bedElevation:bedAt(displacements(bodies)),water:waterCopy()};
  }
  function checkpoint(){
    live();
    return {format:FORMAT,producer:CHECKPOINT_PRODUCER,stateCodec:numericStateCodec(FORMAT),config,tick,plates:bodies.map(p=>({...p})),water:waterCopy()};
  }
  function step(atTick){
    live();
    need(atTick===tick&&tick<MAX_TICK,'tick (stale or invalid)');
    const initialLoads=loads(water.depth);
    let nextWater=water,F=initialLoads,next=bodies,substeps=0;
    const history=bodies.map((p,i)=>{
      const s=specs[i],upwardSupportForce=s.support(p.displacement,p.velocity);
      return {downwardWaterLoad:F[i],upwardSupportForce,weight:s.weight,
        netUpwardForce:upwardSupportForce-s.weight-F[i],waterStepWork:0,plateStepFluidWork:0};
    });
    for(let stage=0;stage<couplingSubsteps;stage++){
      need(substeps<256,'CFL substep budget');
      const staged=next.map(({displacement:y,velocity:v},i)=>{
        const s=specs[i],force=s.support(y,v)-s.weight-F[i];
        const velocity=v+splitDt*force/s.mass,displacement=y+splitDt*velocity;
        need(bounded(velocity,-.9,.9)&&bounded(displacement,-1,1),'predicted vertical speed or stroke');
        return {displacement,velocity};
      });
      const stroke=staged.map((p,i)=>p.displacement-next[i].displacement);
      const fluid=waterAt(next.map((p,i)=>p.displacement+stroke[i]*.5),
        nextWater.depth,nextWater.dischargeX,nextWater.dischargeZ);
      substeps+=fluid.advance(splitDt).substeps;
      need(substeps<=256,'CFL substep budget');
      nextWater=fluid.state();
      const G=loads(nextWater.depth);
      for(let i=0;i<2;i++){
        history[i].waterStepWork+=stroke[i]*(F[i]+G[i])*.5;
        history[i].plateStepFluidWork-=stroke[i]*F[i];
      }
      next=staged;F=G;
    }
    const result=next.map((p,i)=>{
      const stroke=p.displacement-bodies[i].displacement;
      const {waterStepWork,plateStepFluidWork}=history[i];
      const exchangeResidual=waterStepWork+plateStepFluidWork;
      need([bodies[i].waterWork+waterStepWork,bodies[i].plateFluidWork+plateStepFluidWork,exchangeResidual]
        .every(Number.isFinite),'work ledger');
      return {...history[i],endpointWaterLoad:F[i],...p,stroke,displacedVolumeChange:specs[i].area*stroke,exchangeResidual};
    });
    bodies=next.map((p,i)=>({...p,waterWork:bodies[i].waterWork+result[i].waterStepWork,
      plateFluidWork:bodies[i].plateFluidWork+result[i].plateStepFluidWork}));
    water=nextWater;tick++;
    return {tick,atTick,time:tick*dt,plates:result,substeps};
  }
  return Object.freeze({state,checkpoint,step,dispose(){disposed=true;}});
}
