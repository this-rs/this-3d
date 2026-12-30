import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createSurfaceWake} from '../src/surface-wake.js';
import {createSurfaceCurrent} from '../src/surface-current.js';
import {lunarSky} from '../src/lunar-sky.js';

// One second of propagation remains well inside the absorbing perimeter.
const size=128,span=12,dx=span/size;
const coord=i=>(i+.5-size*.5)*dx;
const station=(x=0,z=0)=>({x,z,radius:.085,depth:.04,volume:0,fx:0,fy:0,fz:0});
function basin(groundAt=()=>-3,reactions=[station()]){
  const w=createSurfaceWake({size,span,groundAt});
  const depth=-groundAt(reactions[0].x,reactions[0].z);
  const tick=i=>w.update({elapsed:i/60,x:0,z:0,depth,reactions});
  tick(0);
  return {w,tick,source:reactions[0]};
}
function volume(h){
  return h.reduce((sum,value)=>sum+value,0)*dx*dx;
}

test('a level surface stays at rest above irregular bathymetry and dry islands',()=>{
  const floor=(x,z)=>-.24+.38*Math.sin(1.7*x)*Math.cos(.9*z);
  const {w,tick}=basin(floor,[{...station(),volume:.014}]);
  for(let i=1;i<=90;i++)tick(i);
  equal(w.active,false);
  ok(w.snapshot().every(h=>h===0));
  ok(w.pixels.every((b,i)=>b===(i%4===3?0:128)));
});

test('tidal tilt balances gravity separately on each side of a dry divide',()=>{
  // Near full Moon and perigee the two pulls reinforce one another.
  // The maximum horizontal solar tide alone is below 4.1e-7 m/s².
  const {tide}=lunarSky(1,9);
  ok(tide.east>8e-7);
  const n=32,span=4;
  const w=createSurfaceWake({size:n,span,groundAt:x=>Math.abs(x)<.1?.4:-.23,tide});
  for(let i=0;i<=480;i++)w.update({elapsed:i/60,x:0,z:0,depth:.23,reactions:[]});
  const net=[0,0];
  for(const [k,h] of w.snapshot().entries()){
    const x=k%n;
    if(x===15||x===16)equal(h,0);
    net[Number(x>=16)]+=h*(span/n)**2;
  }
  for(const volume of net)ok(Math.abs(volume)<1e-12);
  for(const x of [-1,1]){
    const {slopeX,currentX}=w.sample(x,0);
    ok(Math.abs(9.81*slopeX/tide.east-1)<.01);
    ok(Math.abs(currentX)<1e-10);
  }
});

test('dispersion preserves a tidal slope up to the bank, then a different tide or a drop restarts the motion',()=>{
  const n=24,span=2,spacing=span/n,depth=.5;
  const tide={east:6e-7,south:-3e-7};
  const w=createSurfaceWake({size:n,span,groundAt:()=>-depth,tide});
  let step=0;
  const tick=()=>w.update({elapsed:step++/60,x:0,z:0,depth,reactions:[],contacts:[]});
  function settle(){
    for(let i=0;i<1200;i++)tick();
    equal(w.active,false);
    const h=w.snapshot(),a=n+1;
    const force=(p,q)=>(h[q]-h[p])*9.81/spacing;
    for(const k of [a,a+(n-4)*n+n-4]){
      ok(Math.abs(force(k,k+1)-tide.east)<1e-10);
      ok(Math.abs(force(k,k+n)-tide.south)<1e-10);
    }
    ok(Math.abs(h.reduce((sum,z)=>sum+z,0)*spacing**2)<1e-12);
    for(let i=0;i<60;i++)equal(tick(),false);
    deepEqual(w.snapshot(),h);
    equal(w.sample(0,0).currentX,0);
  }
  settle();
  tide.east*=-1;
  tick();
  ok(w.sample(0,0).currentX<0);
  settle();
  w.impact(0,0,step/60,.12);
  tick();
  ok(w.snapshot().some(h=>Math.abs(h)>.0001));
});

test('a horizontal load drives a current and raises a bow opposite the trough',()=>{
  function push(x,z){
    const {w,tick,source}=basin();
    source.fx=x*65;
    source.fz=z*65;
    for(let i=1;i<=4;i++)tick(i);
    const {currentX,currentZ}=w.sample(0,0);
    ok(x*currentX+z*currentZ>0);
    ok(Math.abs(x*currentZ-z*currentX)<1e-6);
    const bow=w.sample(x*.15,z*.15).wave,stern=w.sample(-x*.15,-z*.15).wave;
    ok(bow>0&&stern<0);
    return bow;
  }
  const reference=push(1,0);
  for(const [x,z] of [[-1,0],[0,1],[0,-1]])ok(Math.abs(reference-push(x,z))<1e-6);
});

test('a 14 litre change in immersed volume persists as the free wave radiates',()=>{
  const {w,tick,source}=basin();
  source.volume=.014;
  for(let i=1;i<=60;i++){
    tick(i);
    if(i===1||i%15===0){
      const actual=volume(w.snapshot());
      ok(Math.abs(actual-source.volume)<5e-8,`step ${i} displaced ${actual} m³`);
    }
  }
});

test('off-grid pressure redistributes the water without creating or removing it',()=>{
  const {w,tick,source}=basin(undefined,[station(.021,-.039)]);
  source.fx=31;source.fy=-47;source.fz=-13;
  let peak=0;
  for(let i=1;i<=50;i++){
    if(i===8)source.fx=source.fy=source.fz=0;
    tick(i);
    if(i===7||i===30||i===50){
      const h=w.snapshot(),net=volume(h);
      peak=Math.max(peak,h.reduce((p,value)=>Math.max(p,Math.abs(value)),0));
      ok(Math.abs(net)<5e-8,`step ${i} created ${net} m³`);
    }
  }
  ok(peak>.0001);
});

test('a neutral display texture does not erase the displaced volume or pump it on release',()=>{
  const {w,tick,source}=basin();
  source.volume=.014;
  for(let i=1;i<=360;i++)tick(i);
  equal(w.active,false);
  ok(Math.abs(volume(w.snapshot())-.014)<5e-8);
  source.volume=0;
  for(let i=361;i<=420;i++)tick(i);
  ok(Math.abs(volume(w.snapshot()))<5e-8);
});

test('the wave front travels more slowly in ten centimetres of water',()=>{
  function front(depth){
    const {w,tick,source}=basin(()=>-depth);
    source.volume=.014;
    for(let i=1;i<=54;i++)tick(i);
    // Mean radius weighted by surface potential energy.
    const h=w.snapshot();
    let energy=0,moment=0;
    for(let k=0;k<h.length;k++){
      const radius=Math.hypot(coord(k%size),coord(Math.floor(k/size)));
      energy+=h[k]*h[k];
      moment+=radius*h[k]*h[k];
    }
    return moment/energy;
  }
  const deep=front(3),shallow=front(.10);
  ok(deep>1&&deep<1.85,`deep front ${deep} m`);
  ok(shallow>.5&&shallow<1.2,`shallow front ${shallow} m`);
  ok(deep>1.25*shallow,`deep ${deep} m, shallow ${shallow} m`);
});

test('a dry strip separates two wet basins without transmitting the incident wave',()=>{
  const floor=x=>Math.abs(x)<.42?.21:-.25;
  const {w,tick,source}=basin(floor,[station(-1.1,0)]);
  source.volume=.014;
  let reached=false;
  for(let i=1;i<=72;i++){
    tick(i);
    if(i%6)continue;
    const h=w.snapshot();
    for(let k=0;k<h.length;k++){
      const x=coord(k%size);
      if(x>=0)equal(h[k],0);
      if(x>-.75&&x<-.53&&Math.abs(h[k])>.0005)reached=true;
    }
  }
  ok(reached);
});

test('a contact wider than a dry dam displaces water in its own basin only',()=>{
  const {w,tick,source}=basin(x=>Math.abs(x)<.14?.1:-.25,[station(-.23,0)]);
  source.volume=.014;
  source.fy=-50;
  for(let i=1;i<=12;i++)tick(i);
  const h=w.snapshot();
  for(let k=0;k<h.length;k++)if(coord(k%size)>0)equal(h[k],0);
  ok(Math.abs(volume(h)-.014)<5e-8);
});

test('a drop between initialisation and the first tick sees the lake bed',()=>{
  const {w,tick}=basin();
  w.impact(0,0,.001,.12);
  for(let i=1;i<=6;i++)tick(i);
  ok(w.snapshot().some(h=>Math.abs(h)>.0001));
});

test('a settled pond retains its displaced volume without streaming identical textures',()=>{
  const w=createSurfaceWake({size:64,span:6,groundAt:(x,z)=>Math.abs(x)<.79&&Math.abs(z)<.79?-.22:.6});
  const cap=station();
  for(let i=0;i<=480;i++){
    cap.volume=i ? .044 : 0;
    const changed=w.update({elapsed:i/60,x:0,z:0,depth:.22,reactions:[cap]});
    if(i>360)equal(changed,false);
  }
  ok(Math.abs(volume(w.snapshot())-.044)<5e-8);
});

test('withdrawing a cap near shore cannot leave negative depth or lose the withdrawn litres',()=>{
  const bank=x=>.16*x;
  const {w,tick,source}=basin(bank,[{...station(-.2,0),volume:.014}]);
  source.volume=0;
  for(let i=1;i<=30;i++){
    tick(i);
    const h=w.snapshot();
    for(let k=0;k<h.length;k++)ok(h[k]+Math.max(0,-bank(coord(k%size)))>=-1e-7);
    ok(Math.abs(volume(h)+.014)<5e-8);
  }
});

test('alternating submerged strokes remain bounded across a sloping bed',()=>{
  const arms=[station(-.38),station(.38)];
  const {w,tick}=basin((x,z)=>-.21+.12*Math.sin(.63*x+.52*z),arms);
  let peak=0;
  for(let i=1;i<=360;i++){
    for(let j=0;j<arms.length;j++){
      const a=i*.095+j*Math.PI,p=arms[j];
      p.z=.49*Math.sin(a);
      p.volume=.0018*(1+.78*Math.sin(a));
      p.fz=38*Math.cos(a);
      p.fy=-24*Math.sin(a);
    }
    tick(i);
    if(i%6)continue;
    for(const source of arms){
      const {currentX,currentZ}=w.sample(source.x,source.z);
      ok(Math.hypot(currentX,currentZ)<3);
    }
    for(const h of w.snapshot())peak=Math.max(peak,Math.abs(h));
  }
  ok(peak>.001&&peak<.2,`peak ${peak} m`);
});

test('palm entry entrains a small pocket which disperses and bursts, without a broad pressure halo',()=>{
  function stroke(direction,depth=0){
    const w=createSurfaceWake({size,span,groundAt:()=>-2});
    const p={x:.41,z:-.22,nx:0,ny:1,nz:0};
    const tick=i=>{
      p.y=depth+direction*Math.min(.41,-.16+i/30);
      w.update({elapsed:i/60,x:0,z:0,depth:2,contacts:[p],reactions:[]});
    };
    for(let i=0;i<=8;i++)tick(i);
    const air=w.sample(p.x,p.z).air??0;
    for(let k=0;k<size*size;k++){
      const d=Math.hypot(coord(k%size)-p.x,coord(Math.floor(k/size))-p.z);
      if(d>.22)equal(w.pixels[k*4+3],0);
    }
    if(direction<0&&depth===0){
      for(let i=9;i<=50;i++)tick(i);
      const later=w.sample(p.x,p.z).air;
      ok(later>0&&later<air);
      for(let i=51;i<=180;i++)tick(i);
      equal(w.sample(p.x,p.z).air,0);
    }
    return air;
  }
  const entry=stroke(-1),release=stroke(1);
  ok(entry>.25&&entry<1&&release<entry*.5);
  equal(stroke(-1,-.8),0);
  equal(entry,stroke(-1));
});

test('only a shearing, converging crest traps air and transport cannot change water momentum',()=>{
  const side=12,k=6*side+6;
  function step(peak,squeeze,seed=0,drift=0){
    const field=()=>new Float32Array(side*side);
    const flow=createSurfaceCurrent(side,dx,1/60,1.65,field().fill(1));
    for(let j=1;j<side-1;j++)for(let i=1;i<side-1;i++)flow.depth[i+j*side]=.22;
    const h=field(),u=field(),v=field(),air=field(),next=field(),vertical=field();
    h[k]=peak;
    u[k-1]=drift+squeeze;
    u[k]=drift-squeeze;
    air[k]=seed;
    flow.step(h,u,v,vertical,air,next,.98);
    return {next,water:[h,u,v,vertical]};
  }
  ok(step(.02,.38).next[k]>0);
  equal(step(.02,-.38).next[k],0);
  equal(step(0,.38).next[k],0);
  const a=step(0,0,.5,.5),b=step(0,0,0,.5);
  ok(a.next[k+1]>0&&a.next[k-1]===0);
  ok(a.next[k]+a.next[k+1]<.5);
  deepEqual(a.water,b.water);
});

test('the deep solver agrees bit for bit with the general bed solver through flow reversals',()=>{
  const n=25,field=()=>new Float32Array(n*n),wet=(n-2)**2;
  function run(deep){
    const flow=createSurfaceCurrent(n,dx,1/60,Math.sqrt(9.81*.5),field().fill(1));
    const h=field(),u=field(),v=field(),vertical=field();
    let air=field(),next=field();
    for(let j=1;j<n-1;j++)for(let i=1;i<n-1;i++){
      const k=i+j*n;
      flow.depth[k]=flow.maxDepth;
      h[k]=.017*Math.sin(k);
      u[k]=.12*(i%3-1);
      v[k]=.11*(j%3-1);
      air[k]=k%7===0?.37:0;
    }
    // Omit the optional deep-cell count to force the general factors.
    flow.connect(wet,deep?wet:0);
    for(let t=0;t<45;t++){
      flow.pressure[n*12+8]=t%2?.13:-.13;
      flow.step(h,u,v,vertical,air,next,.98);
      [air,next]=[next,air];
    }
    return [h,u,v,vertical,air];
  }
  deepEqual(run(true),run(false));
});

test('standing waves disperse with wavelength at the same water depth on both grid axes',()=>{
  const n=66,depth=.5,g=9.81,dt=1/60;
  function phaseSpeed(mode,along){
    // Closed ends are faces, half a cell beyond the end samples. Fit
    // an integer number of half waves without imposing a boundary drive.
    const field=()=>new Float32Array(n*n);
    const flow=createSurfaceCurrent(n,dx,dt,Math.sqrt(g*depth),field().fill(1));
    const h=field(),u=field(),v=field(),vertical=field(),air=field(),next=field();
    const wavelength=2*(n-2)*dx/mode,k=2*Math.PI/wavelength;
    const profile=Array.from({length:n},(_,i)=>Math.cos(k*(i-.5)*dx));
    for(let i=1;i<n-1;i++)for(let j=1;j<n-1;j++){
      const cell=i*along+j*(n/along);
      flow.depth[cell]=depth;
      h[cell]=.0001*profile[i];
    }
    // Measure the half-period between successive nodes in time. Using
    // the mode projection avoids measuring a harmonic or a local crest.
    let first,prior=0;
    for(let step=0;step<180;step++){
      let amplitude=0;
      for(let i=1;i<n-1;i++)amplitude+=profile[i]*h[i*along+n/2*(n/along)];
      if(amplitude*prior<0){
        const crossing=(step-1+prior/(prior-amplitude))*dt;
        if(first!==undefined){
          const speed=wavelength/(2*(crossing-first));
          const theory=Math.sqrt(g*Math.tanh(k*depth)/k);
          ok(Math.abs(speed/theory-1)<.1,`λ=${wavelength} m, ${speed} vs ${theory} m/s`);
          return speed;
        }
        first=crossing;
      }
      prior=amplitude;
      flow.step(h,u,v,vertical,air,next,1);
    }
    throw new Error('Standing wave did not complete two zero crossings');
  }
  for(const axis of [1,n]){
    const long=phaseSpeed(2,axis),short=phaseSpeed(8,axis); // 6 m and 1.5 m
    ok(long>1.25*short,`long ${long} m/s, short ${short} m/s`);
  }
});

test('separate displaced volumes launch two fronts, with no source at their midpoint',()=>{
  // Compare identical small displacements in isolation and together.
  // The wake chart stays centred between the two real contact patches.
  function radiate(...xs){
    const caps=xs.map(x=>station(x));
    const pool=basin(()=>-3,caps);
    for(const cap of caps)cap.volume=.002;
    return pool;
  }
  const left=radiate(-1),right=radiate(1),pair=radiate(-1,1);
  let peak=0,arrival=0;
  for(let i=1;i<=54;i++){
    left.tick(i);right.tick(i);pair.tick(i);
    const centre=pair.w.sample(0,0);
    if(i===1){
      equal(centre.wave,0);
      equal(centre.currentX,0);
      for(const x of [-1,1])ok(pair.w.sample(x,0).wave>.005);
      equal(left.w.sample(1,0).wave,0);
      equal(right.w.sample(-1,0).wave,0);
    }
    if(centre.wave<=peak)continue;
    peak=centre.wave;
    arrival=i/60;
    const a=left.w.sample(0,0),b=right.w.sample(0,0);
    // Opposing horizontal currents cancel as the elevations add. Allow
    // for the nonlinear depth dependence of the actual face discharges.
    ok(Math.abs(centre.currentX)<1e-7);
    ok(Math.abs(peak-a.wave-b.wave)<.02*peak+1e-8);
    if(peak>.001)ok(a.currentX>.001&&b.currentX<-.001);
  }
  ok(peak>.001&&arrival>.4&&arrival<.85,`crest ${peak} m at ${arrival} s`);
  ok(Math.abs(volume(pair.w.snapshot())-.004)<5e-8);
});
