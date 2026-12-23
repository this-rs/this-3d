import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createHydrostaticPlate1D,createHydrostaticPlate2D,createHydrostaticPlatePair2D} from '@this-rs/3d/hydrostatic-plate';
import {createReciprocalDrag1D} from '@this-rs/3d/reciprocal-drag';
import {createShallowWater2D} from '@this-rs/3d/shallow-water-2d';

// The couples that had a step of their own in two stages now go through a network. What passes between their two sides
// is told, and closes; and they go as that step did.
const dt=1/60, g=9.81, rho=1000;
function random(seed){let a=seed>>>0;return ()=>{a=(a+0x6d2b79f5)|0;let t=Math.imul(a^(a>>>15),1|a);t=(t+Math.imul(t^(t>>>7),61|t))^t;return ((t^(t>>>14))>>>0)/4294967296;};}

test('two plates and the water over them go as in a step of two stages written by hand, and stop where it stops',()=>{
  const draw=random(17), nx=12, nz=9, dx=.1, area=dx*dx;
  let worst=0, ticks=0, stopped=0;
  for(let round=0;round<12;round++){
    const h=.2+.4*draw(), stages=[1,2,4,8][round%4], depth=Array.from({length:nx*nz},()=>h*(1+.03*draw()));
    const plates=[[.1,.2,.4,.6],[.6,.1,.95,.62]].map(footprint=>{
      const mass=20+200*draw(), wide=(footprint[2]-footprint[0])*(footprint[3]-footprint[1]);
      return {footprint,mass,stiffness:mass*200*draw(),damping:mass*4*draw(),restDisplacement:.04*(draw()-.5),preload:mass*g+rho*g*h*wide*(round===5?2.4:.8+.4*draw()),initialVelocity:.1*(draw()-.5)};
    });
    const pair=createHydrostaticPlatePair2D({nx,nz,dx,dz:dx,density:rho,depth,couplingSubsteps:stages,plates});
    // By hand: how much of each cell each plate covers, then load, plate, water at mid-stroke.
    const covers=plates.map(({footprint:[x0,z0,x1,z1]})=>Array.from({length:nx*nz},(_,i)=>{const x=i%nx, z=Math.floor(i/nx), over=(a,b,k)=>Math.max(0,Math.min(k+1,b/dx)-Math.max(k,a/dx));return over(x0,x1,x)*over(z0,z1,z);}));
    const waterAt=(places,{depth,dischargeX,dischargeZ})=>createShallowWater2D({nx,nz,dx,dz:dx,gravity:g,boundary:'reflecting',bedElevation:Array.from({length:nx*nz},(_,i)=>covers.reduce((sum,cover,k)=>sum+cover[i]*places[k],0)),depth,...(dischargeX?{dischargeX,dischargeZ}:{})});
    let y=[0,0], v=plates.map(plate=>plate.initialVelocity), water=waterAt(y,{depth}).state();
    const load=(k,{depth})=>rho*g*area*covers[k].reduce((sum,share,i)=>sum+share*depth[i],0), h1=dt/stages;
    for(let t=0;t<120;t++){
      let place=y, speed=v, next=water, work=[0,0], refused=false;
      for(let stage=0;stage<stages&&!refused;stage++){
        const before=plates.map((_,k)=>load(k,next));
        const faster=plates.map((plate,k)=>speed[k]+h1*(plate.preload-plate.stiffness*(place[k]-plate.restDisplacement)-plate.damping*speed[k]-plate.mass*g-before[k])/plate.mass), further=faster.map((w,k)=>place[k]+h1*w);
        if(faster.some(w=>Math.abs(w)>.9)||further.some(p=>Math.abs(p)>1)){refused=true;break;}
        const solver=waterAt(further.map((p,k)=>(p+place[k])/2),next);solver.advance(h1);next=solver.state();
        plates.forEach((_,k)=>{work[k]+=(further[k]-place[k])*(before[k]+load(k,next))/2;});
        speed=faster;place=further;
      }
      if(refused){
        const kept=JSON.stringify(pair.checkpoint());
        throws(()=>pair.step(t),/predicted vertical speed or stroke/);equal(JSON.stringify(pair.checkpoint()),kept,'a stage that fails takes back those before it');
        stopped++;break;
      }
      y=place;v=speed;water=next;
      const told=pair.step(t), now=pair.state();ticks++;
      const compare=(a,b,scale=1)=>{worst=Math.max(worst,Math.abs(a-b)/scale);};
      told.plates.forEach((plate,k)=>{compare(plate.displacement,y[k]);compare(plate.velocity,v[k]);compare(plate.waterStepWork,work[k]);compare(plate.endpointWaterLoad,load(k,water),1e3);});
      now.water.depth.forEach((value,i)=>compare(value,water.depth[i]));now.water.dischargeX.forEach((value,i)=>compare(value,water.dischargeX[i]));
    }
    // What passed: each plate has pushed up into the basin what the bed has gained, and its momentum is accounted for.
    const {links,sides}=pair.exchange(), {plates:at}=pair.state();
    at.forEach(({displacedVolume},k)=>ok(Math.abs(links[2*k+1].passed.volume[0]-displacedVolume)<1e-14,'the volume that plate '+k+' has swept'));
    deepEqual(sides.map(({id})=>id),['plate-1','plate-2','water']);
    ok(sides.every(({worstResidual})=>Object.values(worstResidual).flat().every(left=>left<1e-12)),JSON.stringify(sides.map(side=>side.worstResidual)));
  }
  ok(ticks>1000&&stopped>0,ticks+' ticks, stopped '+stopped);
  ok(worst<3e-11,'the two go the same way, within '+worst);
});

test('of a plate in a channel or a basin, all that passes is told, and the bed is where the plate is, to the bit',()=>{
  const channel=()=>createHydrostaticPlate1D({cellWidth:.1,density:rho,depth:Array.from({length:20},(_,i)=>.4+.01*Math.sin(i)),plate:{interval:[.42,1.13],mass:80,stiffness:12000,damping:60,preload:80*g+rho*g*.4*.71}});
  const basin=()=>createHydrostaticPlate2D({nx:12,nz:9,dx:.1,dz:.1,density:rho,couplingSubsteps:4,depth:Array.from({length:108},(_,i)=>.4+.01*Math.sin(i)),plate:{footprint:[.23,.2,.71,.55],mass:80,stiffness:3000,damping:60,preload:80*g+rho*g*.4*.168}});
  for(const [make,area,stages] of [[channel,.71,1],[basin,.168,4]]){
    const plate=make(), first=plate.state();let push=0, volume=0;
    for(let t=0;t<200;t++){
      const {downwardWaterLoad,displacedVolumeChange,stroke}=plate.step(t);
      if(stages===1)push+=downwardWaterLoad*dt;
      volume+=displacedVolumeChange??area*stroke;
      // Anywhere the plate covers a cell wholly, the bed is just where the plate is.
      const {bedElevation,displacement}=plate.state();ok(bedElevation.includes(displacement));
    }
    const {links:[pressed,swept],sides:[own]}=plate.exchange(), last=plate.state();
    if(stages===1)ok(Math.abs(pressed.passed.momentum[0]+push)<1e-9*push,'the water has pressed it down by what it was told each tick');
    ok(pressed.passed.momentum[0]<0);ok(Math.abs(swept.passed.volume[0]-volume)<1e-14&&Math.abs(volume-area*last.displacement)<1e-12);
    ok(own.worstResidual.momentum[0]<1e-12&&own.worstResidual.volume[0]<1e-15);
    ok(Math.abs(last.water.depth.reduce((sum,h)=>sum+h,0)-first.water.depth.reduce((sum,h)=>sum+h,0))<1e-12,'and no water with it');
    // Put back from what it keeps, it goes on to the bit.
    const options=make===channel?{cellWidth:.1,density:rho,depth:Array.from({length:20},(_,i)=>.4+.01*Math.sin(i)),plate:{interval:[.42,1.13],mass:80,stiffness:12000,damping:60,preload:80*g+rho*g*.4*.71}}
      :{nx:12,nz:9,dx:.1,dz:.1,density:rho,couplingSubsteps:4,depth:Array.from({length:108},(_,i)=>.4+.01*Math.sin(i)),plate:{footprint:[.23,.2,.71,.55],mass:80,stiffness:3000,damping:60,preload:80*g+rho*g*.4*.168}};
    const again=(make===channel?createHydrostaticPlate1D:createHydrostaticPlate2D)({...options,snapshot:JSON.parse(JSON.stringify(plate.checkpoint(),(_,v)=>v instanceof Float64Array?Array.from(v):v))});
    for(let t=200;t<230;t++)deepEqual(again.step(t),plate.step(t));
    deepEqual(again.state(),plate.state());
    plate.dispose();throws(()=>plate.exchange(),/disposed/);
  }
});

test('a body and the parcel that drags it pass each other momentum, and the two are told',async()=>{
  const drag=await createReciprocalDrag1D({bodyMass:2.5,fluidMass:7,dragCoefficient:5,initialBodyVelocity:3,initialFluidVelocity:-2});
  const first=drag.state();let given=0;
  for(let t=0;t<120;t++){const {bodyImpulse,fluidImpulse}=drag.step(t);equal(bodyImpulse,-fluidImpulse);given+=bodyImpulse;}
  const {links:[link],sides:[fluid,world]}=drag.exchange(), {fluidMomentum,bodyVelocity,bodyMass}=drag.state();
  ok(Math.abs(link.passed.momentum[0]-given)<1e-12&&given<-1,'the parcel has slowed the body by '+given);
  ok(Math.abs(fluidMomentum-first.fluidMomentum+given)<1e-12);ok(Math.abs(bodyMass*(bodyVelocity-first.bodyVelocity)-given)<1e-5,'the World in single numbers');
  // What two masses that decay towards each other are after that long.
  const common=(2.5*3-7*2)/9.5, decay=Math.exp(-5*(1/2.5+1/7)*2);
  ok(Math.abs(bodyVelocity-(common+(3-common)*decay))<1e-5);
  ok(fluid.worstResidual.momentum.every(left=>left<1e-14));equal(world.verified,false);
  drag.dispose();
});
