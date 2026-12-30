import {createExertion,runSpeed,sprintSpeed} from './exertion.js';

// A pose keeps its own recovery across changes of terrain controller.
const bodies=new WeakMap();

// Static trunks and rocks use a planar sweep. Other people are tested
// separately against the player's posed limbs at their actual elevation.
export const walkSpeed=1.75;
export {runSpeed};
const body=.25, dryMass=73, stride=.08, cell=4, maxGrade=.92, waterline=-.07;
const bin=x=>Math.floor(x/cell);
const key=(x,z)=>x+','+z;

function obstacleGrid(obstacles) {
  const cells=new Map();
  for(const {x,z,radius} of obstacles) {
    if(![x,z,radius].every(Number.isFinite) || radius<=0)continue;
    const r=radius+body, pad=r+stride, disk={x,z,r2:r*r};
    // Index all cells from which a single step could touch the disk.
    for(let i=bin(x-pad);i<=bin(x+pad);i++) for(let j=bin(z-pad);j<=bin(z+pad);j++) {
      const k=key(i,j);
      if(!cells.has(k))cells.set(k,[]);
      cells.get(k).push(disk);
    }
  }
  return cells;
}

// Two sources of contact: sweeping a pose with the walker's substeps,
// and the motion of the limbs themselves between successive solved poses.
// Keep one world-space history, independent of the presentation camera.
export function createBodyContact(avatar,other){
  const {points}=avatar,root=avatar.mesh.position;
  const previous=new Float64Array(3*points.length),swing=new Float64Array(previous.length);
  let lastTime,elapsed,px,py,pz,struck=0;
  function sweep(x,y,z,dx,dy,dz){
    return other.sweep(points,x-root.x,y-root.y,z-root.z,dx,dy,dz);
  }
  function impact(hit,vx,vy,vz){
    const bit=1<<hit.member;
    if(struck&bit)return 0;
    // Include local swing once. A foot in stance can be stationary in
    // world space even when its hip is travelling at running speed.
    const k=3*hit.member;
    const j=other.impact(hit,vx+swing[k],vy+swing[k+1],vz+swing[k+2]);
    if(j>0){
      struck|=bit;
      avatar.impact(hit.member,j*hit.nx,j*hit.ny,j*hit.nz);
    }
    return j;
  }
  function resolve(state,time=state.elapsed){
    const dt=time-lastTime,dx=root.x-px,dy=root.y-py,dz=root.z-pz;
    // A seek or jump has no intervening limb velocity. A second draw of
    // the same pose cannot produce a second impulse.
    const continuous=dt>0&&dt<=.25&&state.elapsed>=elapsed&&Math.hypot(dx,dz)<sprintSpeed*dt+.15;
    if(!continuous)swing.fill(0);
    for(let i=0;i<points.length;i++){
      const p=points[i],k=i*3;
      if(continuous){
        swing[k]=(p.x-previous[k]-dx)/dt;
        swing[k+1]=(p.y-previous[k+1]-dy)/dt;
        swing[k+2]=(p.z-previous[k+2]-dz)/dt;
      }
      previous[k]=p.x;
      previous[k+1]=p.y;
      previous[k+2]=p.z;
    }
    if(continuous){
      const hit=other.sweep(points,0,0,0,0,0,0);
      if(hit)impact(hit,dx/dt,dy/dt,dz/dt);
    }
    struck=0;
    lastTime=time;
    elapsed=state.elapsed;
    px=root.x;
    py=root.y;
    pz=root.z;
  }
  return {sweep,impact,resolve};
}

// A seek, teleport or loss of control has no intervening physical path.
export function resetMotion(pose) {
  pose.vx=pose.vz=0;
  pose.coasting=false;
  pose.hydro=undefined;
}

const bounded=(n,lo,hi,fallback)=>Number.isFinite(n)?Math.min(hi,Math.max(lo,n)):fallback;
function smooth(a,b,n) {
  const u=Math.min(1,Math.max(0,(n-a)/(b-a)));
  return u*u*(3-2*u);
}

// A supported foot anchors the walker. While afloat, the speed relevant
// to both drag and the stroke cycle is measured through the moving water.
function current(pose,key){
  const {hydro}=pose;
  return bounded(hydro?.[key],-8,8,0)*(1-bounded(hydro?.support,0,1,0));
}

// Horizontal force balance in world coordinates. Rotating the camera
// redirects thrust, not the momentum already carried by the body.
function propel(pose,depth,ux,uz,amount,effort,dt,paceOnLand,cx,cz) {
  const hydro=pose.hydro;
  const water=bounded(hydro?.waterFraction,0,1,.9*smooth(0,1.42,depth));
  const load=bounded(hydro?.support,0,1,1-smooth(.6,1.45,depth));
  const reach=smooth(0,.35,depth);
  // The solver has already clipped each limb to the local free surface.
  const area=bounded(hydro?.dragArea,0,.5,(.1+.14*load)*reach);
  const stroke=bounded(hydro?.propulsion,-70,70,0);
  const mass=dryMass+bounded(hydro?.carried,0,3,0)+12*water; // kg, including added mass
  const drag=.5*1000*.85*area; // freshwater, quadratic drag in kg/m
  // Braced steps shorten as water rises, especially when trying to run.
  // The foot controller hands thrust over to the arms as support falls.
  // The leading foot can slice through ankle-deep water while the
  // runner is still pushing off dry sand. Apply drag immediately, but
  // shorten the stride progressively as the lower leg enters the water.
  const brace=depth*smooth(.03,.38,depth);
  const walk=walkSpeed/(1+1.65*brace)+(paceOnLand-walkSpeed)/(1+3.75*brace)**1.5;
  const traction=mass*(17-7*reach);
  const pace=amount*(1.18+.72*effort);
  // Calibrate the stroke to a streamlined 0.1 m² swimmer. A larger area
  // therefore really slows the body. Sculling brakes it on release.
  const pull=Math.max(0,pace*(85+42.5*pace)+amount*stroke);
  const thrust=load*traction*amount*walk+(1-load)*pull;
  const resistance=load*traction+(1-load)*(amount?85:300);
  const impulse=thrust*dt/mass;
  // Solve in the fluid frame. Sole friction still acts against the
  // stationary bed, so it alone includes the full ground velocity.
  const anchor=1+dt*load*traction/mass;
  const x=pose.vx+ux*impulse-cx*anchor, z=pose.vz+uz*impulse-cz*anchor;
  // Solve the scalar backward-Euler drag equation along the new
  // momentum direction. A long frame cannot reverse a slowing body.
  const b=1+dt*resistance/mass;
  const scale=2/(b+Math.sqrt(b*b+4*dt*drag*Math.hypot(x,z)/mass));
  pose.vx=cx+x*scale;
  pose.vz=cz+z*scale;
}

export function createWalker(height,obstacles=[],{swim=false,inertia=false,contact,fitness,power}={}) {
  const cells=obstacleGrid(obstacles);
  function step(pose,dx,dz,dt,momentum=false) {
    // At most two successive slides before stopping in a tight corner.
    for(let attempt=0;attempt<3;attempt++) {
      const travel2=dx*dx+dz*dz;
      if(travel2<1e-14)return;
      const {x,z}=pose;
      let fraction=1,nx=0,nz=0,hit;
      const nearby=cells.get(key(bin(x),bin(z))),local=obstacles.nearby?.(x,z);
      const fixed=nearby?.length??0,total=fixed+(local?.length??0);
      for(let i=0;i<total;i++) {
        const disk=i<fixed?nearby[i]:local[i-fixed];
        const a=x-disk.x, b=z-disk.z, towards=-(a*dx+b*dz);
        if(towards<=0)continue;
        const gap=Math.max(0,a*a+b*b-(disk.r2??(disk.radius+body)**2));
        const delta=towards*towards-travel2*gap;
        if(delta<=0)continue;
        const t=gap/(towards+Math.sqrt(delta));
        if(t>=fraction)continue;
        fraction=t;
        nx=a+t*dx;
        nz=b+t*dz;
      }
      const u=x+fraction*dx, v=z+fraction*dz;
      const h=height(u,v), from=height(x,z);
      // The ground can fall away under the swimmer. Continue to reject
      // cliffs where a foot must land and invalid points off the chart.
      const change=swim?Math.max(-1.3,h)-Math.max(-1.3,from):h-from;
      if(!Number.isFinite(h)||!Number.isFinite(from))break;
      if((!swim&&h<waterline) || Math.abs(change)>maxGrade*fraction*Math.sqrt(travel2)+1e-9) {
        // Try the contour instead of sticking to the shoreline or cutting
        // through a cliff. The next iteration checks for trunks again.
        nx=height(u+stride,v)-height(u-stride,v);
        nz=height(u,v+stride)-height(u,v-stride);
      } else {
        // Sweep only to the first reachable point, including its change
        // in elevation. A limb behind a trunk cannot receive an impulse.
        hit=fraction>0&&contact?.sweep(x,from,z,fraction*dx,change,fraction*dz);
        if(hit){
          const impulse=contact.impact(hit,dx/dt,change/(fraction*dt),dz/dt);
          fraction*=hit.fraction;
          nx=hit.nx;
          nz=hit.nz;
          if(momentum){
            pose.vx+=impulse*nx/dryMass;
            pose.vz+=impulse*nz/dryMass;
          }
        }
        pose.x=x+fraction*dx;
        pose.z=z+fraction*dz;
        if(fraction===1&&!hit)return;
        dx*=1-fraction;
        dz*=1-fraction;
        dt*=1-fraction;
        // The player follows the ground. Project a spatial contact onto
        // that constraint so an uphill step into a limb can slide across it.
        if(hit && hit.ny!==0){
          nx+=hit.ny*(height(pose.x+stride,pose.z)-height(pose.x-stride,pose.z))/(2*stride);
          nz+=hit.ny*(height(pose.x,pose.z+stride)-height(pose.x,pose.z-stride))/(2*stride);
        }
      }
      const length2=nx*nx+nz*nz;
      if(!Number.isFinite(length2) || length2<1e-16)break;
      const projection=(dx*nx+dz*nz)/length2;
      dx-=projection*nx;
      dz-=projection*nz;
      if(momentum){
        const normal=(pose.vx*nx+pose.vz*nz)/length2;
        if(!hit||normal<0){
          pose.vx-=normal*nx;
          pose.vz-=normal*nz;
        }
        // A head-on hit can leave a few ulps after projection.
        if(Math.hypot(pose.vx,pose.vz)<1e-10)pose.vx=pose.vz=0;
      }
    }
    if(momentum)pose.vx=pose.vz=0;
  }

  // x,z in metres and yaw in radians. A landing pose faces -Z. Cap a
  // delayed callback so returning to a slow tab cannot jump metres.
  return (pose,{forward=0,right=0,run=false,sprint=false},seconds)=>{
    const amount=Math.hypot(forward,right);
    if(!(seconds>0 && Number.isFinite(amount)))return false;
    // Shift selects the fast endpoint. The outer fifth of a touch stick
    // blends continuously between the two speeds at the current depth.
    const effort=Math.max(0,Math.min(1,Number(run)));
    const s=Math.sin(pose.yaw), c=Math.cos(pose.yaw);
    const {x,z}=pose;
    const duration=Math.min(.1,seconds);
    const cx=swim&&inertia?current(pose,'currentX'):0,cz=swim&&inertia?current(pose,'currentZ'):0;
    const ux=amount?(right*c-forward*s)/amount:0;
    const uz=amount?(-forward*c-right*s)/amount:0;
    let body=bodies.get(pose);
    if(!body&&amount&&(sprint||inertia)){
      body=createExertion({fitness,power});
      bodies.set(pose,body);
      pose.exertion=body.state;
    }
    const floor=body&&amount?height(x,z):0;
    const burst=!!(sprint&&amount&&floor>=(pose.hydro?.wave??0)&&!(pose.hydro?.waterFraction>.01));
    const ahead=burst?height(x+ux*.4,z+uz*.4):floor;
    const grade=Number.isFinite(ahead-floor)?(ahead-floor)/.4:0;
    const land=burst?body.target({speed:runSpeed,sprint:true,grade}):walkSpeed+(runSpeed-walkSpeed)*effort;
    function finish(){
      const travel=Math.hypot(pose.x-x,pose.z-z);
      if(body){
        // Use the climb actually achieved after collision and sliding, not
        // the intended slope of the step ahead.
        const rise=amount&&travel?height(pose.x,pose.z)-floor:0;
        const speed=cx||cz?(amount?Math.hypot(pose.x-x-cx*duration,pose.z-z-cz*duration)/duration:0):travel/duration;
        body.update(duration,{speed,grade:travel?rise/travel:0,sprint:burst});
      }
      return travel>0;
    }
    if(swim&&inertia) {
      const ticks=Math.ceil(duration*120),dt=duration/ticks;
      pose.vx??=0;
      pose.vz??=0;
      for(let i=0;i<ticks;i++){
        const floor=height(pose.x,pose.z);
        if(!Number.isFinite(floor)){resetMotion(pose);break;}
        const vx=pose.vx,vz=pose.vz;
        propel(pose,Math.max(0,(pose.hydro?.wave??0)-floor),ux,uz,Math.min(1,amount),effort,dt,land,cx,cz);
        if(!amount&&!cx&&!cz&&Math.hypot(pose.vx,pose.vz)<.028){pose.vx=pose.vz=0;break;}
        step(pose,(vx+pose.vx)*dt*.5,(vz+pose.vz)*dt*.5,dt,true);
      }
      pose.coasting=pose.vx!==0||pose.vz!==0;
      return finish();
    }
    if(!amount)return finish();
    const immersion=swim?Math.min(1,Math.max(0,-height(pose.x,pose.z)/1.3)):0;
    const speed=land*(1-immersion)+(1.18+.72*effort)*immersion;
    const distance=duration*speed*Math.min(1,amount);
    const count=Math.ceil(distance/stride), scale=distance/(amount*count);
    const dx=(right*c-forward*s)*scale, dz=(-forward*c-right*s)*scale;
    for(let i=0;i<count;i++)step(pose,dx,dz,duration/count);
    return finish();
  };
}

// The same momentum, turning radius and gait clock apply to a local
// frame and to every input substep of an offscreen frame.
export function advanceWalker(walk,look,controls,dt){
  const {x,z}=look,{run,forward=0,right=0}=controls;
  const cx=current(look,'currentX'),cz=current(look,'currentZ');
  look.moving=walk(look,controls,dt);
  // Drifting translates the body without rotating it into the current
  // or replaying a crawl stroke for every metre carried downstream.
  if((cx||cz)&&!forward&&!right){
    look.moving=false;
    look.pace=0;
  }
  look.run=look.moving && (controls.sprint||run);
  if(look.moving){
    // Let the explorer turn into a swim or lateral step independently
    // of the camera boom. Shortest arc also covers the -pi/+pi seam.
    const facing=cx||cz?look.yaw+Math.atan2(-right,forward):Math.atan2(x-look.x,z-look.z);
    const old=look.heading??look.yaw;
    const angle=Math.atan2(Math.sin(facing-old),Math.cos(facing-old));
    const limit=dt*(8-4.7*(look.hydro?.waterFraction??0));
    look.heading=old+Math.max(-limit,Math.min(limit,angle));
    const travelled=Math.hypot(look.x-x-cx*dt,look.z-z-cz*dt);
    look.distance+=travelled;
    look.pace=travelled/dt;
    look.elapsed+=dt;
  }
}
