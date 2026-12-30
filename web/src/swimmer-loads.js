import {breakerLoad} from './breakers.js';
// The same world-space landmarks that generate the wake also feel it.
// Endpoints: hands, feet, mouth, shoulders, sternum, pelvis, elbows,
// knees, crown. Quadrature stations give litres, radius for the wet
// section, and effective broadside area in m². Sum = 82.5 L.
const stations=[
  [8,7,.06,13,.137,.054],[8,7,.49,11,.119,.047],[8,7,.96,14,.14,.065],
  [7,13,.36,2,.079,.014],[4,13,.45,5.5,.112,.032],
];
for(let i=0;i<2;i++)stations.push(
  [5+i,9+i,.38,2.55,.069,.024],[9+i,i,.35,1.35,.052,.017],[9+i,i,.91,.60,.044,.014],
  [8,11+i,.29,5.1,.099,.037],[8,11+i,.78,3.55,.077,.029],
  [11+i,2+i,.35,3.45,.058,.032],[11+i,2+i,.91,1.90,.052,.019],
);
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
// Wind waves produce orbital motion which decays with immersion, whereas
// the background current also transports a diver below the wave train.
// In a lake the resolved wake is confined to the upper layer.
export function swimmerCurrent(water,depth,out){
  const gain=Math.exp(-Math.max(0,depth)*(water.wavenumber??2.5));
  const {driftX=0,driftZ=0,currentX=0,currentZ=0}=water;
  out.currentX=driftX+(currentX-driftX)*gain;
  out.currentZ=driftZ+(currentZ-driftZ)*gain;
  return gain;
}

export function createSwimmerLoads({density=1000,gravity=9.81}={}) {
  const prior=new Float64Array(stations.length*3);
  const flow={};
  // Scratch buffer consumed by the wake in the same fixed tick. Each
  // entry stores position, footprint and force on the water in newtons.
  const reactions=stations.map(([,b,t,,radius,area])=>{
    const station={x:0,z:0,radius,depth:0,volume:0,fx:0,fy:0,fz:0,extent:Math.sqrt(area/Math.PI)};
    // Keep the number of pressure nodes stable from a dry start.
    if(b<4&&t>.8){station.member=b;station.offsetX=station.offsetZ=0;}
    return station;
  });
  let last,lastX,lastZ;
  function reset(){last=undefined;}
  function sample({points,elapsed,yaw,x,z},surface){
    const dt=elapsed-last,rate=dt>0&&dt<.25?1/dt:0;
    const c=Math.cos(yaw),s=Math.sin(yaw);
    const lastForward=rate?-rate*(s*(x-lastX)+c*(z-lastZ)):0;
    let volume=0,drag=0,pitch=0,roll=0,dragArea=0,propulsion=0;
    let cx=0,cz=0;
    for(let i=0;i<stations.length;i++){
      const [a,b,t,litres,r,area]=stations[i],u=points[a],v=points[b];
      const dx=v.x-u.x,dy=v.y-u.y,dz=v.z-u.z;
      const px=u.x+dx*t,py=u.y+dy*t,pz=u.z+dz*t;
      const k=i*3,vy=(py-prior[k+1])*rate;
      const forward=-s*(px-x)-c*(pz-z),side=-c*(px-x)+s*(pz-z);
      cx+=litres*side;
      cz+=litres*forward;
      const water=surface(px,pz);
      const coupling=swimmerCurrent(water,water.wave-py,flow);
      const f=clamp(.5+.5*(water.wave-py)/r,0,1);
      const base=water.waterDepth===undefined?0:clamp(.5+.5*(water.wave-py-water.waterDepth)/r,0,1);
      const bulk=f*f*(3-2*f)-base*base*(3-2*base);
      const lip=water.layers&&breakerLoad(water.layers,py,r);
      const wet=bulk+(lip?.wet??0);
      if(lip?.wet){
        flow.currentX=(bulk*flow.currentX+lip.x)/wet;
        flow.currentZ=(bulk*flow.currentZ+lip.z)/wet;
      }
      const vx=(px-prior[k])*rate-flow.currentX;
      const vz=(pz-prior[k+2])*rate-flow.currentZ;
      const tow=lastForward+s*flow.currentX+c*flow.currentZ;
      const speed=-s*vx-c*vz;
      prior[k]=px;prior[k+1]=py;prior[k+2]=pz;
      const source=reactions[i];
      source.fx=source.fy=source.fz=0;
      source.x=px;source.z=pz;source.radius=r;
      source.depth=Math.max(0,water.wave-py);
      source.volume=litres*.001*wet;
      if(source.offsetX!==undefined){
        // Two Gauss points integrate each wetted palm and foot along
        // its projected axis. Equal loads preserve both the force and
        // its first moment about the station used for buoyancy.
        const halfLength=b<2?.093:.124;
        const offset=halfLength*Math.sqrt(wet/(3*Math.max(.0001,dx*dx+dy*dy+dz*dz)));
        source.offsetX=offset*dx;
        source.offsetZ=offset*dz;
      }
      if(!wet)continue;
      const displaced=source.volume;
      volume+=displaced;
      const length2=Math.max(.0001,dx*dx+dy*dy+dz*dz);
      const axis=dx*s+dz*c,section=area*wet;
      // The sampled derivative is at a fixed point. Undo the translation
      // of the wave field before comparing against an advected station.
      const vertical=(water.vertical??0)+(water.driftX??0)*(water.slopeX??0)+(water.driftZ??0)*(water.slopeZ??0);
      const rise=vertical*(water.wavenumber?coupling:clamp(1+3*(py-water.wave),0,1));
      const relative=vy-((lip?.wet?(bulk*rise+lip.vertical)/wet:rise)-(water.frameSpeed??0));
      const n=b<2&&t>.8?Math.hypot(v.nx,v.ny,v.nz):0;
      let pressure;
      if(n>1e-6&&Number.isFinite(n)){
        // The distal station is a plate. Pressure acts along its world
        // normal, skin friction along motion. Reversing the normal cannot
        // reverse thrust. Work done on the water is non-negative.
        const nx=v.nx/n,ny=v.ny/n,nz=v.nz/n;
        const across=nx*vx+ny*relative+nz*vz;
        const scale=.5*density*section;
        const push=.98*across*Math.min(3,Math.abs(across));
        const shear=.105*Math.min(3,Math.hypot(vx,relative,vz));
        source.fx=scale*(push*nx+shear*vx);
        source.fz=scale*(push*nz+shear*vz);
        source.fy=scale*(push*ny+shear*relative);
        pressure=-source.fy;
        // Remove the drag of an identically oriented hand carried
        // passively by the controller, retaining the actual paddle load.
        const face=-s*nx-c*nz,passive=tow*face;
        const towing=scale*(.98*face*passive*Math.min(3,Math.abs(passive))
          +.105*tow*Math.min(3,Math.abs(tow)));
        propulsion+=towing+s*source.fx+c*source.fz;
        dragArea+=section*(.105+.895*Math.abs(face));
      }else{
        const frontal=section*(1-.89*axis*axis/length2);
        dragArea+=frontal;
        // The arms pull against the water. Subtract the translation term
        // already paid by the horizontal controller, leaving the stroke.
        if(a===5||a===6||a===9||a===10){
          const delta=speed*Math.abs(speed)-tow*Math.abs(tow);
          propulsion-=.5*density*.85*frontal*clamp(delta,-16,16);
        }
        pressure=-.5*density*.86*section*(1-.85*dy*dy/length2)
          *relative*Math.min(2.6,Math.abs(relative));
        const lateral=Math.hypot(vx,vz);
        const normal=(dx*vx+dz*vz)/Math.max(.0001,lateral);
        const resistance=.5*density*.85*section*(1-.89*normal*normal/length2)*Math.min(3,lateral);
        source.fx=resistance*vx;source.fz=resistance*vz;
        source.fy=-pressure;
      }
      drag+=pressure;
      const force=density*gravity*displaced+pressure;
      pitch+=force*forward;
      roll+=force*side;
    }
    const buoyancy=density*gravity*volume;
    last=elapsed;lastX=x;lastZ=z;
    return {displacedVolume:volume,buoyancy,drag,dragArea,propulsion:clamp(propulsion,-70,70),
      pitchTorque:pitch-(buoyancy+drag)*cz/82.5,rollTorque:roll-(buoyancy+drag)*cx/82.5};
  }
  return {sample,reset,reactions};
}
