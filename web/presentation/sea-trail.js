import {sine,cosine,exponential} from '../src/portable-math.js';
import {root,reduce} from './sea-math.js';

const sin=angle=>sine(reduce(angle));
const cos=angle=>cosine(reduce(angle));

// Exact integration of a piecewise constant speed log. Extend the first
// speed backwards so frame zero can also show steady cruise.
export function cruise(time,speed,course){
  if(!Number.isFinite(time)||time<0||time>1e7)throw new RangeError('InvalidSample');
  if(course===undefined){
    if(!Number.isFinite(speed)||speed<0||speed>14)throw new RangeError('InvalidSample');
    return {speed,distance:time*speed};
  }
  if(!Array.isArray(course)||course[0]?.time!==0)throw new RangeError('InvalidSample');
  speed=course[0].speed;
  let previous=-1,start=0,distance=0;
  for(const entry of course){
    if(!Number.isFinite(entry?.time)||entry.time<=previous||entry.time>1e7||
      !Number.isFinite(entry.speed)||entry.speed<0||entry.speed>14)throw new RangeError('InvalidSample');
    if(entry.time<=time){
      distance+=speed*(entry.time-start);
      start=entry.time;
      speed=entry.speed;
    }
    previous=entry.time;
  }
  return {speed,distance:distance+(time-start)*speed};
}

// Sample the vessel's recent motion backwards in time. A droplet keeps
// the velocity at launch even after the engine stops. Store the exact
// integrated distance at each knot as well, for the moving camera frame.
export function sampleMotion(samples,time,speed,course){
  let index=course?course.length-1:-1;
  while(index>0&&course[index].time>time)index--;
  let distance=0,next=time;
  for(let i=0;i<samples.length;i+=2){
    const stamp=time-i/120; // two floats per 60 Hz sample
    while(index>0&&course[index].time>stamp){
      distance+=(next-course[index].time)*speed;
      next=course[index].time;
      speed=course[--index].speed;
    }
    distance+=(next-stamp)*speed;
    samples[i]=speed;
    samples[i+1]=distance;
    next=stamp;
  }
}

// Compact parcels of entrained air and associated surface displacement.
// Fixed emission times make this independent of frame rate. Reconstruct the
// last few seconds in boat coordinates instead of accumulating frame noise.
const ticks=40,life=5.5;
const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x);
const drag=(age,tau)=>tau*(1-exponential(-age/tau));
export function createTrail(high=true){
  if(typeof high!=='boolean')throw new TypeError('Expected boolean quality');
  // The footprint spans [-8,8] m across and [-4,20] m aft of the hull.
  const scale=high?16:10,w=16*scale,h=24*scale;
  const cells=new Float32Array(w*h*4);
  const bytes=new Uint8ClampedArray(cells.length);
  const pixels=new Uint32Array(bytes.buffer);
  // One packed clear per pixel. Read the byte order on this platform.
  const neutral=new Uint32Array(Uint8Array.of(0,0,0,128).buffer)[0];
  const left=new Uint16Array(h),right=new Uint16Array(h);
  // Deposit a compact C1 kernel. Source, fresh films, submerged bubbles
  // and vertical excursion use the same subpixel centre.
  function deposit(x,z,rx,rz,source,fresh,air,lift){
    const u=(x+8)*scale-.5,v=(z+4)*scale-.5;
    const a=rx*scale,b=rz*scale,ia=1/(a*a),ib=1/(b*b);
    const x0=Math.max(0,Math.ceil(u-a)),x1=Math.min(w-1,Math.floor(u+a));
    const y0=Math.max(0,Math.ceil(v-b)),y1=Math.min(h-1,Math.floor(v+b));
    if(x1<x0)return;
    for(let j=y0;j<=y1;j++){
      left[j]=Math.min(left[j],x0);
      right[j]=Math.max(right[j],x1+1);
      const radius=1-(j-v)*(j-v)*ib;
      for(let i=x0,k=(x0+j*w)*4;i<=x1;i++,k+=4){
        const edge=radius-(i-u)*(i-u)*ia;
        if(edge<=0)continue;
        const weight=edge*edge;
        cells[k]+=source*weight;
        cells[k+1]+=fresh*weight;
        cells[k+2]+=air*weight;
        cells[k+3]+=lift*weight;
      }
    }
  }

  function update(time,speed,course){
    speed=cruise(time,speed,course).speed;
    cells.fill(0);
    left.fill(w);
    right.fill(0);
    let next=time,behind=0,active=false,index=course?course.length-1:-1;
    while(index>0&&course[index].time>time)index--;
    let tick=Math.floor(time*ticks);
    while(tick>(time-life)*ticks){
      // Split fixed ticks at throttle changes. Even a short pulse wholly
      // between two emissions contributes its actual travelled distance.
      if(index>0&&course[index].time===next)speed=course[--index].speed;
      const boundary=tick/ticks;
      const born=index>0?Math.max(boundary,course[index].time):boundary;
      const duration=next-born,age=time-born;
      if(born===boundary)tick--;
      if(duration<=0)continue;
      behind+=speed*duration;
      next=born;
      if(behind>26)break;
      if(speed<=.72)continue;
      active=true;
      let seed=Math.imul((tick+1)^0x2d531307,0x45d9f3b);
      const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
      const energetic=speed*speed/(12+speed*speed)*smooth((speed-.72)/3.3);
      const pulse=smooth(age*24)*smooth((life-age)*2);
      const flux=pulse*energetic*speed*duration;
      const shear=drag(age,.46),swirl=drag(age,.85);
      const jet=drag(age,.28);
      const expansion=root(age+.012);
      const lift=exponential(-2.2*age);
      const emulsion=exponential(-.69*age);
      const white=exponential(-1.32*age);
      const start=exponential(-10*age);
      const spread=.3535534*Math.min(1,1.16*root(9.81*5.6)/speed);
      // A correlated pair of eddies detaches on opposite sides of the
      // propeller. Inject a fast narrow core and slower, wider bubbles.
      const turn=sin(6.7*born)+.47*sin(10.3*born+.74);
      for(const side of [-1,1]){
        const eddy=side*turn*swirl;
        const surge=sin(4.3*born+side*.84)+.53*sin(9.6*born+side*2.7);
        const phase=2.6*born+side*5.8*swirl;
        const x=side*(.092+.4*expansion+.33*eddy+.36*swirl*cos(phase));
        const z=behind+2.89+jet*speed*.36+.21*swirl*sin(phase);
        const amount=flux*(1+.19*surge);
        const r=.23+.63*expansion;
        deposit(x,z,r*1.48,r*1.23,0,0,amount*1.4*emulsion/(r*r),0);
        for(let j=0;j<3;j++){
          const dx=(random()-.5)*(.23+1.12*expansion);
          const dz=(random()-.5)*(.23+.64*expansion);
          const size=(.135+.245*expansion)*(.63+.77*random());
          const strength=amount/(size*size);
          deposit(x+dx,z+dz,size,size*1.47,.66*start*strength,
            .148*white*strength,0,(random()-.34)*.65*lift*strength);
        }

        // Spray shed along the chines moves outwards and slightly forward
        // with the hull, then slows in the surrounding water.
        for(let j=0;j<4;j++){
          const aft=-.44+random()*3.24;
          const chine=.96+.084*surge+.06*random();
          const vx=speed*spread*(.44+1.12*random())+.42*surge;
          const sx=side*(chine+vx*shear+.23*eddy+.2*swirl*sin(phase+aft));
          const sz=behind+aft-jet*speed*(.05+.19*random());
          const size=.16+.18*expansion+.095*random();
          const strength=amount/(size*size);
          deposit(sx,sz,size,size*1.35,.61*start*strength,
            .055*white*strength,.124*emulsion*strength,(random()-.38)*.59*lift*strength);
        }
      }
    }
    // Only the occupied span of each row needs optical conversion.
    pixels.fill(neutral);
    for(let j=0;j<h;j++)for(let k=(j*w+left[j])*4,end=(j*w+right[j])*4;k<end;k+=4){
      // Convert optical thickness to a fraction and bound the surface
      // perturbation. Empty water has lift encoded at the neutral value 128.
      bytes[k]=255*cells[k]/(1+cells[k]);
      bytes[k+1]=255*cells[k+1]/(1+cells[k+1]);
      bytes[k+2]=255*cells[k+2]/(1+cells[k+2]);
      bytes[k+3]=128+127*cells[k+3]/(1+Math.abs(cells[k+3]));
    }
    return active;
  }
  return {width:w,height:h,data:new Uint8Array(bytes.buffer),update};
}
