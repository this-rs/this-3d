import * as T from 'three';
import {createShoreFlow} from '../../src/shore-flow.js';

// A moving strip of sand. Its seaward boundary is an open reservoir
// driven by the same wind waves and wake as the rest of the lake. Inside
// the strip water has to cross each sill before reaching the next cell.
// exchange(x,z,volumeM3,impulseX,impulseZ) receives the signed excess
// over the lake's ambient transport. Positive means into the lake. It
// can return a smaller signed volume if its local column runs dry.
export function createShore({groundAt,lake,exchange,size=128,dx=1/16,deferPresentation=false}){
  const count=size*size,half=size/2,step=1/60;
  const fixed=new Uint8Array(count);
  const {bed,water,u,v,step:advance}=createShoreFlow(size,dx,fixed);
  const currentX=exchange&&new Float32Array(count),currentZ=exchange&&new Float32Array(count);
  const sand=new Float32Array(count),damp=new Float32Array(count);
  let air=new Float32Array(count),nextAir=new Float32Array(count);
  const scratch=new Float32Array(count),edge=new Int32Array(count);
  const pixels=new Uint8Array(count*4),map=new T.DataTexture(pixels,size,size);
  map.minFilter=map.magFilter=T.LinearFilter;
  map.needsUpdate=true;
  const chart=new T.Vector3(),uniforms={shoreChart:{value:chart},shoreWater:{value:map}};
  let cx,cz,last,carry=0,open=0,active=false;
  function shift(field,sx,sz){
    const from=Math.max(0,-sx),to=Math.min(size,size-sx);
    scratch.fill(0);
    for(let j=Math.max(0,-sz);j<Math.min(size,size-sz);j++){
      const offset=(j+sz)*size+sx;
      scratch.set(field.subarray(offset+from,offset+to),j*size+from);
    }
    field.set(scratch);
  }
  const px=i=>(cx+i-half+.5)*dx,pz=j=>(cz+j-half+.5)*dx;
  function move(x,z,reset){
    // Recycle overlapping cells at integer offsets, including discharge
    // and residual moisture. Orbiting the camera never moves this chart.
    const a=4*Math.round(x/(4*dx)),b=4*Math.round(z/(4*dx));
    if(!reset&&a===cx&&b===cz)return false;
    const sx=a-cx,sz=b-cz;
    const fresh=reset||cx===undefined||Math.max(Math.abs(sx),Math.abs(sz))>=size-1;
    cx=a;cz=b;
    if(fresh){u.fill(0);v.fill(0);damp.fill(0);air.fill(0);}
    else for(const field of [sand,water,u,v,damp,air])shift(field,sx,sz);
    open=0;
    for(let j=0,k=0;j<size;j++)for(let i=0;i<size;i++,k++){
      if(fresh||i+sx<0||j+sz<0||i+sx>=size||j+sz>=size){
        const x=px(i),z=pz(j);
        // The same relief displaces sand in the mesh and in the solver.
        const h=groundAt(x,z);
        sand[k]=Math.max(-.145,Math.min(.33,h));
        water[k]=Math.max(0,-sand[k]);
        damp[k]=water[k]>0?1:0;
      }
      fixed[k]=sand[k]<-.07?1:0;
      if(fixed[k])edge[open++]=k;
    }
    bed.set(sand);
    active=open>0&&open<count;
    if(active){
      // Interior reservoir cells need no local solve. Sample only the
      // texture's blend band and the ghost cells touching real faces.
      let used=0;
      for(let i=0;i<open;i++){
        const k=edge[i],col=k%size;
        if((col&&!fixed[k-1])||(col+1<size&&!fixed[k+1])||
          (k>=size&&!fixed[k-size])||(k+size<count&&!fixed[k+size]))fixed[k]=2;
        if(fixed[k]===2||bed[k]>-.12)edge[used++]=k;
      }
      open=used;
    }
    chart.set(cx*dx,cz*dx,active?1/(dx*size):0);
    return true;
  }
  function block(points){
    bed.set(sand);
    // Raise the effective bed under a hand or boot. Keeping the same
    // water column means each submerged part pushes its own water aside.
    for(let m=0;m<Math.min(4,points.length);m++){
      const p=points[m];
      if(p.y>.21||p.y<-.29)continue;
      const r=m<2?.071:.104;
      const x=p.x/dx-cx+half-.5,z=p.z/dx-cz+half-.5;
      for(let j=Math.max(0,Math.ceil(z-r/dx));j<=Math.min(size-1,z+r/dx);j++){
        for(let i=Math.max(0,Math.ceil(x-r/dx));i<=Math.min(size-1,x+r/dx);i++){
          const k=j*size+i;
          if(sand[k]<-.07)continue;
          const h=Math.sqrt(Math.max(0,r*r-dx*dx*((i-x)**2+(j-z)**2)));
          const top=Math.min(p.y+h,sand[k]+water[k]);
          bed[k]+=Math.max(0,top-Math.max(sand[k],p.y-h));
        }
      }
    }
  }
  // Extrapolate a signed water depth onto the first dry cell. Directly
  // filtering positive depths against zero leaves a staircase of
  // half-wet texels. This estimate is for reconstruction only.
  function shoreDepth(k){
    if(water[k]>.0001)return water[k];
    let level=-Infinity;
    if(k%size&&water[k-1]>.0001)level=Math.max(level,bed[k-1]+water[k-1]);
    if((k+1)%size&&water[k+1]>.0001)level=Math.max(level,bed[k+1]+water[k+1]);
    if(water[k-size]>.0001)level=Math.max(level,bed[k-size]+water[k-size]);
    if(water[k+size]>.0001)level=Math.max(level,bed[k+size]+water[k+size]);
    return Math.max(-.043,Math.min(0,level-bed[k]));
  }
  function couple(k,s,field,index,sign,dt){
    const alongX=field===u;
    const q=sign*field[index];
    const speed=sign*(alongX?currentX[k]:currentZ[k]);
    // Match the common wetted face over its sill. The ambient discharge
    // and the locally solved discharge must both obey the donor budget.
    const h=Math.min(water[k],Math.max(0,bed[k]+water[k]-bed[s]));
    const cap=.24999*dx/dt;
    const ambient=Math.min(h,speed>0?water[s]:water[k])*Math.max(-cap,Math.min(cap,speed));
    // Relax toward the incident current over a gravity-wave crossing
    // time. The overlapping wake already transports the ambient part.
    const delta=(q-ambient)/(1+dt*Math.sqrt(9.81*h)/dx);
    const volume=delta*dt*dx;
    // A sub-microlitre residual must not wake a still lake. Remove
    // it on both sides so the shore gains no unaccounted water.
    if(Math.abs(volume)<1e-10){field[index]=sign*ambient;return;}
    const actual=ambient+delta;
    const depth=actual>0?water[s]:h;
    const normal=depth>0?sign*actual/depth:0;
    const tangent=actual>0&&water[s]?Math.max(-cap,Math.min(cap,
      (alongX?v[s]+(s>=size?v[s-size]:0):u[s]+(s%size?u[s-1]:0))/(2*water[s])))
      :alongX?currentZ[k]:currentX[k];
    const mass=1000*volume;
    const accepted=exchange(px(k%size),pz(Math.floor(k/size)),volume,
      mass*(alongX?normal:tangent),mass*(alongX?tangent:normal));
    const fraction=accepted===undefined?1:Math.max(0,Math.min(1,accepted/volume));
    field[index]=sign*(ambient+fraction*delta);
  }
  function transfer(dt){
    for(let i=0;i<open;i++){
      const k=edge[i];
      if(fixed[k]!==2)continue;
      const col=k%size;
      if(col&&!fixed[k-1])couple(k,k-1,u,k-1,1,dt);
      if(col+1<size&&!fixed[k+1])couple(k,k+1,u,k,-1,dt);
      if(k>=size&&!fixed[k-size])couple(k,k-size,v,k-size,1,dt);
      if(k+size<count&&!fixed[k+size])couple(k,k+size,v,k,-1,dt);
    }
  }
  function wash(){
    // Transport the local bubble fraction with incoming water. Only a
    // compressing, near-critical or supercritical flow entrains new air.
    // This is a visual closure for a shallow breaking front, not a second
    // source of water. The quieter retreat leaves a dark film behind.
    const ratio=step/dx;
    for(let k=0;k<count;k++){
      const h=water[k];
      damp[k]=Math.max(.998*damp[k],Math.min(1,h*400));
      if(h<.0004||h>.09){nextAir[k]=0;continue;}
      const west=k%size?u[k-1]:0,north=k>=size?v[k-size]:0;
      const east=u[k],south=v[k];
      const l=Math.max(0,west),r=Math.max(0,-east),t=Math.max(0,north),b=Math.max(0,-south);
      const incoming=l+r+t+b;
      const bubbles=(l?l*air[k-1]:0)+(r?r*air[k+1]:0)+(t?t*air[k-size]:0)+(b?b*air[k+size]:0);
      const mix=Math.min(ratio/h,1/Math.max(1e-8,incoming));
      const carried=air[k]+mix*(bubbles-incoming*air[k]);
      const compression=ratio*Math.max(0,west-east+north-south)/h;
      // The arriving discharge can be much larger than the water
      // already on a nearly dry grain. Use a face depth and bound the
      // gravity-wave estimate at the capillary length of fresh water.
      const front=Math.max(l,r,t,b);
      const source=l===front?k-1:r===front?k+1:t===front?k-size:k+size;
      const face=front?Math.max(.0027,h,.5*(water[source]+h)):.0027;
      const froude2=front*front/(9.81*face*face*face);
      const birth=Math.min(1,compression*Math.max(0,froude2-.72));
      nextAir[k]=Math.min(1,.944*carried+.39*birth);
    }
    const previous=air;air=nextAir;nextAir=previous;
  }
  // All coupling uses the floating-point state above. Multiple fixed
  // steps before a draw need only one conversion to the display texture.
  let pending=false;
  function publish(){
    if(!pending)return;
    pending=false;
    for(let k=0;k<count;k++){
      pixels[4*k]=Math.min(255,Math.round(52+shoreDepth(k)*1200));
      pixels[4*k+1]=Math.min(255,Math.round(128+bed[k]*600));
      pixels[4*k+2]=Math.round(255*damp[k]);
      pixels[4*k+3]=Math.round(255*air[k]);
    }
    map.needsUpdate=true;
  }
  function update(x,z,time,near,points=[]){
    if(!near){chart.z=0;last=undefined;pending=false;return;}
    const reset=last===undefined||time<last||time-last>.5;
    const changed=move(x,z,reset);
    carry=reset?0:carry+time-last;
    last=time;
    if(!active){carry=0;pending=false;return;}
    const ticks=Math.floor(carry/step+1e-8);
    if(!ticks&&!changed)return;
    block(points);
    for(let n=0;n<ticks;n++){
      lake.time=time-carry+step;
      for(let j=0;j<open;j++){
        const k=edge[j];
        const x=px(k%size),z=pz(Math.floor(k/size));
        if(exchange&&fixed[k]===2&&lake.sample){
          // Snapshot every incident face before sending anything back.
          const sample=lake.sample(x,z);
          currentX[k]=sample.currentX??0;
          currentZ[k]=sample.currentZ??0;
          water[k]=Math.max(0,sample.wave-bed[k]);
        }else water[k]=Math.max(0,lake.height(x,z)-bed[k]);
      }
      advance(step,exchange?transfer:undefined);
      wash();
      carry-=step;
    }
    lake.time=time;
    pending=true;
    if(!deferPresentation)publish();
  }
  return {update,publish,uniforms,dispose(){map.dispose();}};
}
