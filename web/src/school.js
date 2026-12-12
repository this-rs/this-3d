import {MOTION_STEP as dt} from './motion.js';

const bounded=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
const vec=(v,max=Number.MAX_VALUE)=>Array.isArray(v)&&v.length===3&&
  [0,1,2].every(i=>bounded(v[i],-max,max));
const record=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k));
const zero=()=>[0,0,0];

function readMember({state,gradient}={}){
  const {id,tick,mass,centerOfMass:p,linearVelocity:v}=state??{};
  if(typeof id!=='string'||id.length>64||!/^[a-z0-9]+([-.][a-z0-9]+)*$/.test(id)||
     !Number.isSafeInteger(tick)||tick<0||!bounded(mass,Number.MIN_VALUE,1e39)||
     !vec(p,1e39)||!vec(v,1e39)||!vec(gradient))throw new TypeError('Invalid school member');

  // Evaluate g / (1 + |g|) without overflowing even for a steep field.
  const scale=Math.max(1,Math.abs(gradient[0]),Math.abs(gradient[1]),Math.abs(gradient[2]));
  const g=gradient.map(x=>x/scale), norm=1/scale+Math.hypot(...g);
  return {id,tick,mass,p,v,signal:g.map(x=>x/norm),neighbors:0,relative:zero(),avoid:zero()};
}

// A velocity target for one free 60 Hz step. External accelerations, contacts
// and force saturation can all leave the actual speed above maxSpeed.
function wrench({id,tick,mass,v},acceleration,maxSpeed,maxForce){
  const target=v.map((speed,k)=>speed+dt*acceleration[k]);
  const speed=Math.hypot(...target);
  const desired=speed>maxSpeed?target.map(x=>x*maxSpeed/speed):target;
  const force=desired.map((x,k)=>(x-v[k])*mass/dt);
  const magnitude=Math.hypot(...force);
  // Reserve rounding room at World's hard norm limit.
  const cap=maxForce*(1-1e-12);
  return {body:id,atTick:tick,force:force.map(x=>(magnitude>cap?x/magnitude*cap:x)||0)};
}

export function createSchool(config={}){
  if(!record(config,['radius','separationRadius','separation','cohesion','alignment',
    'attraction','damping','maxSpeed','maxForce','bounds']))throw new TypeError('Invalid school configuration');
  const {radius=2,separationRadius=Math.min(.5,radius),separation=5,cohesion=.8,alignment=1.5,
    attraction=3,damping=.8,maxSpeed=3,maxForce=100,bounds}=config;
  if(!bounded(radius,.001,10000)||!bounded(separationRadius,0,radius)||
     ![separation,cohesion,attraction].every(x=>bounded(x,0,10000))||
     ![alignment,damping].every(x=>bounded(x,0,30))||
     !bounded(maxSpeed,.001,1000)||!bounded(maxForce,0,1e6))throw new RangeError('School gains outside bounds');

  let walls;
  if(bounds!==undefined){
    if(!record(bounds,['min','max'])||!vec(bounds.min,10000)||!vec(bounds.max,10000))
      throw new TypeError('Invalid school bounds');
    walls=bounds.min.map((lo,k)=>{
      const hi=bounds.max[k];
      if(hi-lo<.001)throw new RangeError('Invalid school bounds extent');
      const margin=Math.min(radius,hi-lo)/2;
      return {lo,hi,margin,strength:maxSpeed**2/margin};
    });
  }

  return function sample(members){
    if(!Array.isArray(members)||members.length>256)throw new RangeError('Expected at most 256 school members');
    const rows=Array.from({length:members.length},(_,i)=>readMember(members[i]));
    rows.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    for(let i=1;i<rows.length;i++){
      if(rows[i].id===rows[i-1].id)throw new TypeError('Duplicate school member');
      if(rows[i].tick!==rows[0].tick)throw new TypeError('Mixed school ticks');
    }
    // Visit each pair once in canonical order, independent of host enumeration.
    for(let i=0;i<rows.length;i++){
      const a=rows[i];
      for(let j=i+1;j<rows.length;j++){
        const b=rows[j];
        const d=Math.hypot(b.p[0]-a.p[0],b.p[1]-a.p[1],b.p[2]-a.p[2]);
        if(d>=radius)continue;
        a.neighbors++;b.neighbors++;
        for(let k=0;k<3;k++){
          const delta=b.p[k]-a.p[k];
          const response=cohesion*delta+alignment*(b.v[k]-a.v[k]);
          a.relative[k]+=response;b.relative[k]-=response;
          if(d<separationRadius){
            // Exact coincidence has no direction. Break ties along X by ID.
            const direction=d===0?Number(k===0):delta/d;
            const repel=separation*(1-d/separationRadius)*direction;
            a.avoid[k]-=repel;b.avoid[k]+=repel;
          }
        }
      }
    }
    return rows.map(a=>{
      const acceleration=a.signal.map((signal,k)=>{
        let value=attraction*signal+a.relative[k]/Math.max(1,a.neighbors)+a.avoid[k]-damping*a.v[k];
        if(walls){
          const {lo,hi,margin,strength}=walls[k];
          const inward=dist=>Math.max(0,Math.min(1,1-dist/margin));
          value+=strength*(inward(a.p[k]-lo)-inward(hi-a.p[k]));
        }
        return value;
      });
      return wrench(a,acceleration,maxSpeed,maxForce);
    });
  };
}
