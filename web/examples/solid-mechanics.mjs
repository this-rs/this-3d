import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {createWorld} from '@this-rs/3d/world';

const hz=60, dt=1/hz, g=9.81;
const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const ball=radius=>({kind:'sphere',radius});
const item=(id,mode,position,shape,options={})=>({id,mode,position,shape,...options});

function document(items,{gravity=[0,-g,0],joints}={}){
  return {
    format:'this.world/1',
    scene:{version:'2',nodes:items.map(({id,position,rotation})=>({
      id,position,primitive:{kind:'sphere',radius:.1},...(rotation?{rotation}:{}),
    }))},
    simulation:{gravity,...(joints?{joints}:{}),bodies:items.map(({position,rotation,...spec})=>spec)},
  };
}
const maxError=(unit,expected,measured,tolerance)=>{
  const error=Math.abs(expected-measured);
  return {unit,expected,measured,error,tolerance,pass:Number.isFinite(error)&&error<=tolerance};
};
const atLeast=(unit,minimum,measured)=>({unit,minimum,measured,pass:Number.isFinite(measured)&&measured>=minimum});
const atMost=(unit,maximum,measured)=>({unit,maximum,measured,pass:Number.isFinite(measured)&&measured<=maximum});
function pose(world,id){
  const value=world.pose(id);
  if(!value)throw new Error('Missing fixture body: '+id);
  return value.position;
}

async function sample(source,ticks,ids){
  const world=await createWorld(source,{journalLimit:0});
  try{
    const trace=[ids.map(id=>pose(world,id))];
    const start=performance.now();
    for(let i=0;i<ticks;i++){
      const receipt=world.step();
      if(receipt.despawned.length)throw new Error('Unexpected fixture despawn');
      trace.push(ids.map(id=>pose(world,id)));
    }
    const elapsed=performance.now()-start;
    return {trace,ticks,elapsed};
  }finally{world.dispose();}
}

async function drop(){
  const initialY=5, supportTop=1, radius=.25, restitution=.8, contactY=supportTop+radius;
  const source=document([
    item('pad','fixed',[0,.75,0],box(2,.25,2),{friction:0,restitution}),
    item('ball','dynamic',[0,initialY,0],ball(radius),{friction:0,restitution}),
  ]);
  const run=await sample(source,130,['ball']);
  const ys=run.trace.map(([p])=>p[1]);
  // Continuous independent targets: y(t)=y0-gt²/2; post-impact energy ratio e².
  const tick=30, impact=Math.sqrt(2*(initialY-contactY)/g);
  const apexAt=impact*(1+restitution);
  const apex=Math.max(...ys.slice(Math.floor((apexAt-.25)*hz),Math.ceil((apexAt+.25)*hz)+1));
  return {run,metrics:{
    freeFallAtHalfSecond:maxError('m',initialY-.5*g*(tick*dt)**2,ys[tick],.06),
    firstReboundApex:maxError('m',contactY+restitution**2*(initialY-contactY),apex,.16),
  }};
}

async function thinWall(){
  const radius=.1, wallHalfWidth=.025, start=-.8, speed=96;
  const projectile=item('projectile','dynamic',[start,2,0],ball(radius),{velocity:[speed,0,0],friction:0});
  const noGravity={gravity:[0,0,0]};
  const run=await sample(document([
    projectile,item('wall','fixed',[0,2,0],box(wallHalfWidth,2,2),{friction:0}),
  ],noGravity),12,['projectile']);
  const control=await sample(document([projectile],noGravity),12,['projectile']);
  const face=-wallHalfWidth-radius;
  const wallX=run.trace.slice(1).map(([p])=>p[0]);
  return {run:{...run,ticks:run.ticks+control.ticks,elapsed:run.elapsed+control.elapsed},metrics:{
    // The control starts on one side and is wholly past the wall after one tick.
    unobstructedFirstTick:maxError('m',start+speed*dt,control.trace[1][0][0],.005),
    maxWallPenetration:atMost('m',.02,Math.max(0,Math.max(...wallX)-face)),
    finalCentreAgainstWall:maxError('m',face,wallX.at(-1),.04),
  }};
}

async function incline(){
  const angle=20*Math.PI/180, halfHeight=.25, normal=[-Math.sin(angle),Math.cos(angle),0];
  const base=[0,5,0], rotation=[0,0,20];
  const centre=base.map((v,i)=>v+2*halfHeight*normal[i]);
  const start=(friction)=>document([
    item('ramp','fixed',base,box(5,halfHeight,2),{rotation,friction}),
    item('block','dynamic',centre,box(halfHeight,halfHeight,halfHeight),{rotation,friction}),
  ]);
  const sliding=await sample(start(0),60,['block']);
  const holding=await sample(start(.65),60,['block']);
  const downhill=[-Math.cos(angle),-Math.sin(angle),0];
  const projected=(p,direction)=>p.reduce((sum,v,i)=>sum+(v-centre[i])*direction[i],0);
  // With zero friction the analytical tangential acceleration is g sin(theta).
  // With equal friction .65, tan(20°) < .65: static equilibrium is feasible.
  return {run:{ticks:sliding.ticks+holding.ticks,elapsed:sliding.elapsed+holding.elapsed},metrics:{
    frictionlessDisplacement:maxError('m',.5*g*Math.sin(angle),projected(sliding.trace.at(-1)[0],downhill),.06),
    frictionlessNormalMaxDrift:atMost('m',.025,Math.max(...sliding.trace.map(([p])=>Math.abs(projected(p,normal))))),
    highFrictionMaxDrift:atMost('m',.025,Math.max(...holding.trace.map(([p])=>Math.abs(projected(p,downhill))))),
  }};
}

async function stack(){
  const count=4, side=.5, supportTop=1, ids=Array.from({length:count},(_,i)=>'block-'+i);
  const height=i=>supportTop+(i+.5)*side;
  const source=document([
    item('pad','fixed',[0,.75,0],box(2,.25,2)),
    ...ids.map((id,i)=>item(id,'dynamic',[0,height(i),0],box(side/2,side/2,side/2))),
  ]);
  const run=await sample(source,360,ids);
  // Rigid, perfectly level face contacts predict centres spaced one full box edge apart.
  const final=run.trace.at(-1), settled=run.trace.slice(-61);
  return {run,metrics:{
    finalPeakHeightError:atMost('m',.04,Math.max(...final.map((p,i)=>Math.abs(p[1]-height(i))))),
    finalPeakLateralDrift:atMost('m',.04,Math.max(...final.map(([x,,z])=>Math.hypot(x,z)))),
    lastSecondPeakTranslation:atMost('m',.005,Math.max(...settled.flatMap(poses=>poses.map(
      (p,i)=>Math.hypot(...p.map((v,k)=>v-settled[0][i][k])),
    )))),
  }};
}

async function pendulum(){
  const length=1.5, radius=.2, angle=5*Math.PI/180, pivot=[0,3,0];
  const body=[length*Math.sin(angle),pivot[1]-length*Math.cos(angle),0];
  const source=document([
    item('pivot','fixed',pivot,ball(.05),{density:1}),
    item('bob','dynamic',body,ball(radius),{rotation:[0,0,5],density:1}),
  ],{joints:[{a:'pivot',b:'bob',anchorA:[0,0,0],anchorB:[0,length,0]}]});
  const run=await sample(source,600,['bob']);
  const bob=run.trace.map(([p])=>p), crossings=[];
  for(let i=1;i<bob.length;i++){
    const a=bob[i-1][0], b=bob[i][0];
    if(a>0&&b<=0)crossings.push((i-1+a/(a-b))*dt);
  }
  const period=crossings.length>2?(crossings.at(-1)-crossings[0])/(crossings.length-1):NaN;
  // Small-angle physical pendulum: I=mL²+2mr²/5, torque≈−mgLθ.
  const reference=2*Math.PI*Math.sqrt((length*length+.4*radius*radius)/(g*length));
  const radiusError=Math.max(...bob.map(p=>Math.abs(Math.hypot(...p.map((x,i)=>x-pivot[i]))-length)));
  return {run,metrics:{
    smallAnglePeriod:maxError('s',reference,period,.05),
    maxPivotRadiusDrift:atMost('m',.025,radiusError),
    observedDownwardCrossings:atLeast('count',3,crossings.length),
  }};
}

export async function solidMechanics(){
  const cases={};
  for(const [name,fixture] of Object.entries({drop,thinWall,incline,stack,pendulum})){
    const {run,metrics}=await fixture();
    cases[name]={metrics,workload:{ticks:run.ticks,wallMs:run.elapsed,ticksPerSecond:run.ticks/(run.elapsed/1000)}};
  }
  const memory=process.memoryUsage();
  const pass=Object.values(cases).every(c=>Object.values(c.metrics).every(metric=>metric.pass));
  return {format:'this-3d.solid-mechanics/1',backend:'Rapier WASM 0.21.0',stepHz:hz,pass,cases,
    environment:{node:process.version,platform:process.platform,arch:process.arch,
      afterRunRssBytes:memory.rss,afterRunHeapUsedBytes:memory.heapUsed}};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const report=await solidMechanics();
  console.log(JSON.stringify(report,null,2));
  if(!report.pass)process.exitCode=1;
}
