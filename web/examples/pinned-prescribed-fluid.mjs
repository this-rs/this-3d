import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {MOTION_STEP as dt} from '@this-rs/3d/motion';
import {createWorld} from '@this-rs/3d/world';
import {samplePrescribedFluid} from '@this-rs/3d/prescribed-fluid';

const gravity=9.81, liquidDensity=1000, solidDensity=500, radius=.25;
const length=1, offset=.2, pivot=[0,3,0], initialCenter=[0,2,0];
const steps=120, checkpointTick=40;
const liquid={surfaceY:initialCenter[1],density:liquidDensity,gravity};
const document={
  format:'this.world/1',
  scene:{version:'2',nodes:[
    {id:'pivot',position:pivot,primitive:{kind:'sphere',radius:.03}},
    {id:'bob',position:initialCenter,primitive:{kind:'sphere',radius}},
  ]},
  simulation:{gravity:[0,-gravity,0],bodies:[
    {id:'pivot',mode:'fixed',shape:{kind:'sphere',radius:.03}},
    {id:'bob',mode:'dynamic',density:solidDensity,shape:{kind:'sphere',radius}},
  ],joints:[{a:'pivot',b:'bob',anchorA:[0,0,0],anchorB:[0,length,0]}]},
};

const add=(a,b)=>a.map((v,i)=>v+b[i]);
const subtract=(a,b)=>a.map((v,i)=>v-b[i]);
const scale=(a,k)=>a.map(v=>v*k);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function rotate(vector,rotation){
  const turn=rotation.slice(0,3), twice=scale(cross(turn,vector),2);
  return add(vector,add(scale(twice,rotation[3]),cross(turn,twice)));
}
const reference=(unit,target,observed,tolerance)=>{
  const error=Math.abs(target-observed);
  return {unit,target,observed,error,tolerance,pass:Number.isFinite(error)&&error<=tolerance};
};
const minimum=(unit,lower,observed)=>({unit,minimum:lower,observed,pass:Number.isFinite(observed)&&observed>=lower});
const maxMagnitude=v=>Math.max(...v.map(Math.abs));

export async function pinnedPrescribedFluid(){
  const worlds=[];
  async function fresh(options){
    const world=await createWorld(document,options);
    worlds.push(world);
    return world;
  }
  try{
    const world=await fresh(), noFluid=await fresh(), missingTorque=await fresh(), replay=await fresh();
    let checkpointReplay, checkpointReceiptAndPose=true, fullReceiptAndPose=true, init, first;
    let anchorError=0, baselineMotion=0, missingTorqueMotion=0, branchMotion=0;
    for(let i=0;i<steps;i++){
      const before=world.rigidBodyKinematics('bob'), pose=world.pose('bob');
      const center=add(pose.position,rotate([offset,0,0],pose.rotation));
      const load=samplePrescribedFluid(liquid,{...before,sphere:{center,radius}});
      if(i===0)init=load;
      const receipt=world.step([],{wrenches:[{body:'bob',atTick:world.tick,force:load.force,torque:load.torque}]});
      const after=world.rigidBodyKinematics('bob'), afterPose=world.pose('bob');
      if(i===0)first=after;

      // Replay accepted inputs, never call the fluid model again.
      const copy=replay.step(receipt.commands,{wrenches:receipt.wrenches});
      fullReceiptAndPose&&=isDeepStrictEqual(copy,receipt)&&isDeepStrictEqual(replay.pose('bob'),afterPose)&&
        isDeepStrictEqual(replay.rigidBodyKinematics('bob'),after);
      if(checkpointReplay){
        const copy=checkpointReplay.step(receipt.commands,{wrenches:receipt.wrenches});
        checkpointReceiptAndPose&&=isDeepStrictEqual(copy,receipt)&&isDeepStrictEqual(checkpointReplay.pose('bob'),afterPose)&&
          isDeepStrictEqual(checkpointReplay.rigidBodyKinematics('bob'),after);
      }
      if(world.tick===checkpointTick)checkpointReplay=await fresh({snapshot:world.checkpoint()});

      // Same model on the independent control state, with torque intentionally omitted.
      const fixed=missingTorque.rigidBodyKinematics('bob');
      const fixedPose=missingTorque.pose('bob');
      const fixedCenter=add(fixedPose.position,rotate([offset,0,0],fixedPose.rotation));
      const fakeLoad=samplePrescribedFluid(liquid,{...fixed,sphere:{center:fixedCenter,radius}});
      missingTorque.step([],{wrenches:[{body:'bob',atTick:missingTorque.tick,force:fakeLoad.force}]});
      noFluid.step();
      baselineMotion=Math.max(baselineMotion,Math.abs(noFluid.pose('bob').position[0]));
      missingTorqueMotion=Math.max(missingTorqueMotion,Math.abs(missingTorque.pose('bob').position[0]));
      branchMotion=Math.max(branchMotion,Math.abs(afterPose.position[0]));
      const movedAnchor=add(afterPose.position,rotate([0,length,0],afterPose.rotation));
      anchorError=Math.max(anchorError,Math.hypot(...subtract(movedAnchor,pivot)));
    }

    // Archimedes and independent solid-sphere mass/parallel-axis inertia.
    const ballVolume=4*Math.PI*radius**3/3, wetVolume=ballVolume/2;
    const buoyancy=liquidDensity*gravity*wetVolume;
    const torque=offset*buoyancy;
    const mass=solidDensity*ballVolume;
    const pivotInertia=mass*(length**2+.4*radius**2);
    const angularRate=torque*dt/pivotInertia;
    const metrics={
      initialDisplacedVolume:reference('m³',wetVolume,init.displacedVolume,1e-10),
      initialHydrostaticForce:reference('N',buoyancy,init.buoyancy[1],1e-6),
      initialOffsetTorque:reference('N·m',torque,init.torque[2],1e-6),
      firstPinnedAngularVelocity:reference('rad/s',angularRate,first.angularVelocity[2],1e-4),
      firstTangentialVelocity:reference('m/s',length*angularRate,first.linearVelocity[0],1e-4),
      firstNonPlanarAngularVelocity:reference('rad/s',0,maxMagnitude(first.angularVelocity.slice(0,2)),1e-5),
      maxAnchorSeparation:reference('m',0,anchorError,5e-4),
      displacementWithTorque:minimum('m',.04,branchMotion),
      noFluidControlLateralDrift:reference('m',0,baselineMotion,1e-5),
      forceOnlyControlLateralDrift:reference('m',0,missingTorqueMotion,1e-5),
    };
    return {format:'this-3d.pinned-prescribed-fluid/1',steps,checkpointTick,
      metrics,replay:{fullReceiptAndPose,checkpointReceiptAndPose},
      pass:fullReceiptAndPose&&checkpointReceiptAndPose&&Object.values(metrics).every(metric=>metric.pass)};
  }finally{for(const world of worlds)world.dispose();}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const report=await pinnedPrescribedFluid();
  console.log(JSON.stringify(report,null,2));
  if(!report.pass)process.exitCode=1;
}
