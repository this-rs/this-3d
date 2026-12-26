// Detached gravity waves in a frame following the boat. Keep the arithmetic
// aligned with src/swell/release.rs. The grid spacing is 0.25 m on both axes.
import {sine,cosine,exponential} from '../src/portable-math.js';
import {root} from './sea-math.js';
import {cruise} from './sea-trail.js';

const width=128,height=256,size=width*height,tau=2*Math.PI;
function fade(low,high,v){
  const u=Math.max(0,Math.min(1,(v-low)/(high-low)));
  return 1-u*u*(3-2*u);
}

// Radix-2 transforms of interleaved complex numbers, rows then columns.
// Reuse the same bit reversal and twiddles across the whole axis.
function axis(n,stride,lines,offset){
  const rev=new Uint16Array(n),re=new Float64Array(n),im=new Float64Array(n);
  for(let i=1;i<n;i++)rev[i]=(rev[i>>1]>>1)|((i&1)*(n>>1));
  for(let half=1;half<n;half*=2)for(let i=0;i<half;i++){
    const angle=-tau*i/(2*half);
    re[half+i]=cosine(angle);
    im[half+i]=sine(angle);
  }
  return (a,sign)=>{
    for(let line=0;line<lines;line++){
      const origin=line*offset;
      for(let i=0;i<n;i++){
        if(rev[i]<=i)continue;
        const p=origin+i*stride,q=origin+rev[i]*stride,r=a[p],s=a[p+1];
        a[p]=a[q];a[p+1]=a[q+1];a[q]=r;a[q+1]=s;
      }
      for(let half=1;half<n;half*=2){
        for(let base=0;base<n;base+=2*half)for(let i=0;i<half;i++){
          const p=origin+(base+i)*stride,q=p+half*stride;
          const c=re[half+i],s=im[half+i]*sign;
          const r=c*a[q]-s*a[q+1],v=s*a[q]+c*a[q+1];
          a[q]=a[p]-r;a[q+1]=a[p+1]-v;
          a[p]+=r;a[p+1]+=v;
        }
      }
    }
  };
}

export function releaseSolver(wakeHeight){
  const data=new Float32Array(size);
  const spectrum=new Float64Array(2*size);
  let profile=new Float64Array(2*size),work=new Float64Array(2*size);
  const rows=axis(width,2,height,2*width),cols=axis(height,2*width,width,2);
  const bins=width/2+1;
  const omega=new Float64Array(bins*height),loss=new Float64Array(bins*height);
  const kd=new Float64Array(height);
  for(let j=0;j<height;j++){
    kd[j]=tau*(j<=128?j:j-height)/64;
    for(let i=0;i<bins;i++){
      const kx=tau*i/32;
      const k=root(kx*kx+kd[j]*kd[j]),p=j*bins+i;
      omega[p]=root(9.81*k);
      loss[p]=.38+.024*k*k;
    }
  }

  // Q = Fourier(h - i h_t / omega). Its real-space real part is height.
  // At steady speed h_t = U dh/dd. Limit high-frequency vertical velocity
  // from the pressure close to the hull to that of a travelling wave.
  function project(out,speed){
    out.fill(0);
    if(!speed)return;
    for(let j=52;j<=168;j++){
      const d=(j-64)*.25,z=fade(16,26,d);
      for(let i=0;i<=56;i++){
        const x=i*.25,h=wakeHeight(x,d,speed)*z*fade(10,14,x);
        const mid=j*width+64;
        out[2*(mid+i)]=out[2*(mid-i)]=h;
      }
    }
    rows(out,1);cols(out,1);
    for(let j=1;j<height;j++){
      if(j===128)continue;
      const frequency=kd[j]*speed;
      for(let i=0;i<width;i++){
        const p=2*(j*width+i);
        const scale=1+Math.min(1,Math.max(-1,frequency/omega[j*bins+Math.min(i,width-i)]));
        out[p]*=scale;out[p+1]*=scale;
      }
    }
  }

  // Exact phase advance in the lab frame, followed by translation into
  // the new local coordinates. Suppress energy returning from a periodic edge.
  function rotate(out,p,c,s,scale){
    const r=spectrum[p],v=spectrum[p+1];
    out[p]=(r*c-v*s)*scale;
    out[p+1]=(r*s+v*c)*scale;
  }
  function advance(out,dt,speed){
    const distance=dt*speed;
    if(dt>=6||distance>=34){out.fill(0);return false;}
    if(dt===0){if(out!==spectrum)out.set(spectrum);return true;}
    const taper=fade(4.5,6,dt)*fade(24,34,distance);
    for(let j=0;j<height;j++){
      const shift=kd[j]*distance;
      // Positive and negative cross-track frequencies share a propagator.
      for(let i=0;i<bins;i++){
        const p=j*bins+i;
        const angle=omega[p]*dt-shift;
        const c=cosine(angle),s=sine(angle);
        const scale=taper*exponential(-loss[p]*dt-.094*distance);
        rotate(out,2*(j*width+i),c,s,scale);
        if(i>0&&i<width/2)rotate(out,2*(j*width+width-i),c,s,scale);
      }
    }
    return true;
  }

  // Cache only at actual changes of speed. Rendering between two changes
  // never advances the cache, so frame rate and seeks have no effect.
  const log=[];
  let stamp,speed,start;
  function update(time,course){
    if(course===undefined)throw new RangeError('InvalidSample');
    cruise(time,0,course);
    let count=0;
    while(count<course.length&&course[count].time<=time)count++;
    // A long gap erases all earlier contributions, including on a cold seek.
    let first=count,next=time;
    for(let i=count-1;i>0;i--){
      const change=course[i];
      if(change.speed===course[i-1].speed)continue;
      const dt=next-change.time;
      if(dt>=6||dt*change.speed>=34)break;
      next=change.time;
      first=i-1;
    }
    if(first===count){data.fill(0);return false;}
    let valid=start===first&&start+log.length/2<=count;
    for(let i=0;valid&&i<log.length/2;i++){
      valid=log[2*i]===course[start+i].time&&log[2*i+1]===course[start+i].speed;
    }
    if(!valid){
      start=first;stamp=undefined;speed=course[start].speed;
      log.length=0;log.push(course[start].time,speed);
    }
    for(let i=start+log.length/2;i<count;i++){
      const change=course[i];
      log.push(change.time,change.speed);
      if(change.speed===speed)continue;
      if(stamp===undefined){
        spectrum.fill(0);
        project(profile,speed);
      }else advance(spectrum,change.time-stamp,speed);
      project(work,change.speed);
      for(let k=0;k<spectrum.length;k++)spectrum[k]+=profile[k]-work[k];
      const temp=profile;profile=work;work=temp;
      speed=change.speed;
      stamp=change.time;
    }
    if(stamp===undefined||!advance(work,time-stamp,speed)){
      data.fill(0);
      return false;
    }
    rows(work,-1);cols(work,-1);
    for(let k=0;k<size;k++)data[k]=work[2*k]/size;
    return true;
  }
  return {data,width,height,update};
}
