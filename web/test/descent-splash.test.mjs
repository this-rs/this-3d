import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createSplash} from '../examples/descent/splash.js';
import {createSurfaceWake} from '../src/surface-wake.js';

test('world-space drops follow gravity, land and disappear when disabled or rewound',t=>{
  const spray=createSplash(),{mesh,impact,update}=spray;
  t.after(()=>spray.dispose());
  equal(mesh.visible,false);
  impact(0,-44,1,.95);
  const {geometry}=mesh,{position,diameter}=geometry.attributes;
  const sample=elapsed=>{
    update(elapsed,true,1080);
    ok(mesh.visible&&mesh.isPoints);
    ok(diameter.getX(0)>=.002&&diameter.getX(0)<.007);
    return [position.getX(0),position.getY(0),position.getZ(0)];
  };
  const a=sample(1),b=sample(1.05),c=sample(1.1);
  ok(Math.abs(c[1]-2*b[1]+a[1]+9.81*.05**2)<1e-7);
  ok(Math.abs(c[0]-2*b[0]+a[0])<1e-6);
  ok(Math.abs(c[2]-2*b[2]+a[2])<1e-5);
  update(1.7,true,1080);
  equal(mesh.visible,false);
  impact(0,0,2,1);
  update(2,false,1080);
  update(2.01,true,1080);
  equal(geometry.drawRange.count,0);
  impact(0,0,3,1);
  sample(3);
  update(2,true,1080);
  equal(mesh.visible,false);
});

test('interpolated foot and hand impacts drive the same bounded spray across frame rates',t=>{
  function run(fps,depth,swim) {
    const spray=createSplash(),{mesh}=spray;
    t.after(()=>spray.dispose());
    const wake=createSurfaceWake({size:64,span:6,onImpact:spray.impact});
    for(let i=0;i<=fps;i++) {
      const elapsed=i/fps,distance=1.6*elapsed;
      wake.update({x:0,z:-distance,elapsed,distance,speed:1.6,depth,swim});
      spray.update(elapsed,depth>0,1080);
    }
    const {position}=mesh.geometry.attributes,count=mesh.geometry.drawRange.count;
    ok(count<=position.count);
    return position.data.array.slice(0,4*count);
  }
  equal(run(60,0,0).length,0);
  for(const swim of [0,1]) {
    const baseline=run(60,2,swim);
    ok(baseline.length>0);
    deepEqual(run(30,2,swim),baseline);
    deepEqual(run(144,2,swim),baseline);
  }
});

test('a water sheet launches at the wave, travels with the limb and falls under gravity',t=>{
  const spray=createSplash({surfaceAt:()=>.035});
  t.after(()=>spray.dispose());
  const [sheet]=spray.mesh.children;
  ok(sheet.isMesh&&sheet.material.transparent&&!sheet.material.depthWrite);
  const {geometry}=sheet,{position}=geometry.attributes;
  function burst(strength,vx){
    spray.update(0,false,720);
    spray.impact(0,-37,1,strength,vx,0);
    function sample(age){
      spray.update(1+age,true,720);
      ok(sheet.visible);
      let x=0,y=-Infinity;
      const {count}=geometry.drawRange;
      for(let i=0;i<count;i++){
        const k=geometry.index.getX(i);
        x+=position.getX(k);
        y=Math.max(y,position.getY(k));
      }
      return {x:x/count,y};
    }
    return [0,.05,.1].map(sample);
  }
  const [a,b,c]=burst(1,2.4);
  ok(Math.abs(a.y-.035)<1e-6);
  ok(Math.abs(c.y-2*b.y+a.y+9.81*.05**2)<1e-6);
  ok(c.x>.07&&c.y>.13);
  const reverse=burst(1,-2.4)[2];
  ok(reverse.x<-.07&&Math.abs(reverse.y-c.y)<1e-6);
  ok(burst(.3,2.4)[2].y<c.y-.05);
  spray.update(1.7,true,720);
  equal(sheet.visible,false);
  equal(geometry.drawRange.count,0);
});

test('surface contacts coalesce locally, preserve distant hits and keep the sheet pool bounded',t=>{
  const spray=createSplash();
  t.after(()=>spray.dispose());
  const [sheet]=spray.mesh.children,{geometry}=sheet;
  const fire=(x,time,power)=>{
    spray.impact(x,0,time,power);
    spray.update(time,true,720);
    return geometry.drawRange.count;
  };
  equal(fire(0,0,.13),0);
  const one=fire(0,.01,.5);
  ok(one>0);
  equal(fire(.02,.03,.5),one);
  equal(fire(.28,.03,.5),2*one);
  equal(fire(.02,.04,1),3*one);
  for(let i=1;i<=128;i++)fire(i,.06,.85);
  equal(geometry.drawRange.count,geometry.index.count);
  spray.update(.02,true,720);
  ok(!sheet.visible&&geometry.drawRange.count===0);
  equal(fire(0,.03,.7),one);
  spray.update(.04,false,720);
  spray.update(.05,true,720);
  ok(!sheet.visible&&geometry.drawRange.count===0);
});

test('returns intersect a moving, inclined lake at ballistic time, independently of render cadence',t=>{
  function run(frames,sampled=false){
    let elapsed=0;
    const hits=[],air=[];
    const surfaceAt=(x,z)=>.16*elapsed+.054*x-.08*z;
    const surfaceSample=sampled?()=>({vertical:.16,slopeX:.054,slopeZ:-.08}):undefined;
    const spray=createSplash({surfaceAt,surfaceSample,onLand:(...p)=>hits.push(p),onAir:(...p)=>air.push(p)});
    t.after(()=>spray.dispose());
    spray.impact(0,0,0,1,1.8);
    spray.advance(1/60,0);
    spray.update(0,true,720);
    const {geometry}=spray.mesh,{velocity,position,diameter}=geometry.attributes;
    const initial=Array.from({length:geometry.drawRange.count},(_,i)=>{
      const vx=velocity.getX(i),vz=velocity.getZ(i);
      const entry=velocity.getY(i)-.16-.054*vx+.08*vz;
      const time=2*entry/9.81;
      return {x:position.getX(i)+time*vx,z:position.getZ(i)+time*vz,time,
        entry:sampled?entry/Math.hypot(1,.054,.08):entry,d:diameter.getX(i)};
    });
    for(let i=1;i<=60;i++){
      elapsed=i/60;
      spray.advance(1/60,elapsed);
      if(i%(60/frames)===0){
        spray.update(elapsed,true,720);
        spray.update(elapsed,true,1080);
      }
    }
    ok(hits.length>initial.length&&hits.length<=2*initial.length);
    ok(air.length>0&&air.length<=initial.length);
    for(const {x,z,time,entry,d} of initial){
      const match=hits.find(([u,v,t])=>Math.hypot(u-x,v-z,t-time)<1e-6);
      ok(match);
      const incoming=d*d*d*2.4e5*entry;
      ok(Math.abs(match[3]/incoming-1)<.021);
      const jet=d>.004&&1000*d*entry**2/.072>110?Math.min(.64,.26*entry):0;
      const expected=1000*Math.PI*d**3/6*(entry+.42**3*jet);
      ok(Math.abs(match[4]/expected-1)<1e-6);
    }
    equal(spray.mesh.visible,false);
    return {hits,air};
  }
  deepEqual(run(20),run(60));
  deepEqual(run(20,true),run(60,true));
});

test('returning droplets excite the real wake once without generating runaway spray or dry impacts',t=>{
  let recycling=0,excursion=0,count=0;
  const wake=createSurfaceWake({size:64,span:6,groundAt:()=>-2,onImpact:()=>recycling++});
  const spray=createSplash({surfaceAt:(x,z)=>wake.sample(x,z).wave,groundAt:x=>x<0?1:-2,
    onLand:(x,z,time,strength,impulse)=>{
      ok(x>=0&&strength>0&&strength<=.16);
      count++;
      wake.impact(x,z,time,strength,impulse);
    }});
  t.after(()=>spray.dispose());
  spray.impact(0,0,0,1,1.8);
  for(let i=0;i<=60;i++){
    const elapsed=i/60;
    wake.update({x:0,z:0,depth:2,contacts:[],elapsed});
    spray.advance(1/60,elapsed);
    excursion=Math.max(excursion,...wake.snapshot());
  }
  ok(count>0&&excursion>0);
  equal(recycling,0);
  const completed=count;
  spray.impact(0,0,1,1,1.8);
  spray.reset();
  for(let i=1;i<=60;i++)spray.advance(1/60,1+i/60);
  equal(count,completed);
});

test('two nearby limbs shed separate moving films and later contacts cannot pull earlier jets along',t=>{
  const spray=createSplash();
  t.after(()=>spray.dispose());
  const sheet=spray.mesh.children[0].geometry;
  const {position,film}=sheet.attributes;
  function tips(time){
    spray.update(time,true,720);
    const out=new Map();
    for(let i=0;i<sheet.drawRange.count;i++){
      const k=sheet.index.getX(i);
      if(film.getY(k)===1)out.set(film.getX(k),[position.getX(k),position.getY(k),position.getZ(k)]);
    }
    return out;
  }
  spray.impact(0,0,1,.76,1.8,0,2,2);
  const a=tips(1);
  const one=sheet.drawRange.count;
  spray.impact(.06,0,1,.76,1.8,0,3,-2);
  const pair=tips(1);
  equal(sheet.drawRange.count,2*one);
  ok(pair.size>a.size);
  spray.impact(.03,0,1+1/60,.78,1.8,0,2,1.8);
  const b=tips(1.05),c=tips(1.1);
  equal(sheet.drawRange.count,2*one);
  ok(b.size>pair.size);
  for(const [key,[x,y,z]] of pair){
    const [u,v,w]=b.get(key),[p,q,r]=c.get(key);
    ok(Math.abs(p-2*u+x)<1e-6&&Math.abs(r-2*w+z)<1e-6);
    ok(Math.abs(q-2*v+y+9.81*.05**2)<1e-6);
    ok(q>0&&q<.16);
  }
  // An unrelated hit from the same foot is not connected across a gap.
  spray.impact(.91,0,1.11,.8,1.8,0,2,1.2);
  tips(1.11);
  equal(sheet.drawRange.count,3*one);
});

test('the upward recovery lifts a narrower film than the sideways spray on entry',t=>{
  const spray=createSplash();
  t.after(()=>spray.dispose());
  function envelope(normal){
    spray.reset();
    for(let i=0;i<5;i++)spray.impact(.035*i,0,i/60,.83,2.1,0,0,normal);
    spray.update(.11,true,720);
    const {index,drawRange,attributes:{position}}=spray.mesh.children[0].geometry;
    let height=0,width=0;
    for(let i=0;i<drawRange.count;i++){
      const k=index.getX(i);
      height=Math.max(height,position.getY(k));
      width=Math.max(width,Math.abs(position.getZ(k)));
    }
    return {height,width};
  }
  const up=envelope(2.2),down=envelope(-2.2);
  ok(up.height>down.height+.01);
  ok(down.width>up.width+.01);
  deepEqual(envelope(2.2),up);
});

test('a saturated spray pool preserves every airborne droplet until its return to the water',t=>{
  const hits=[];
  const spray=createSplash({onLand:(x,z)=>hits.push([x,z])});
  t.after(()=>spray.dispose());
  spray.advance(1/60,0);
  for(let i=0;i<100;i++)spray.impact(i*5,0,0,1,1.8,0,0,2.1);
  spray.update(0,true,720);
  const {geometry}=spray.mesh;
  equal(geometry.drawRange.count,geometry.attributes.position.count);
  ok(geometry.attributes.position.getX(0)<.1);
  for(let i=1;i<=60;i++)spray.advance(1/60,i/60);
  ok(hits.length>=geometry.attributes.position.count);
  ok(hits.some(([x])=>Math.abs(x)<2));
});

test('a moving edge sheds spray along its measured trajectory between ticks, independently of redraws',t=>{
  const spray=createSplash();
  t.after(()=>spray.dispose());
  const {geometry}=spray.mesh;
  const {velocity,flightTime,position}=geometry.attributes;
  spray.impact(0,0,0,.9,6.8,0,0,-1.7);
  spray.update(0,true,720);
  const first=geometry.drawRange.count;
  ok(first>0);
  const vy=velocity.getY(0);
  spray.impact(.136,0,.02,.8,6.8,0,0,-1.4);
  spray.update(.035,true,720);
  const total=geometry.drawRange.count;
  ok(total>first);
  const ages=new Set();
  for(let i=0;i<total;i++){
    const age=flightTime.getX(i);
    if(i<first)ok(Math.abs(age-.035)<1e-7);
    else{
      ok(age>=.015-1e-7&&age<=.035+1e-7);
      const launchX=position.getX(i)-age*velocity.getX(i);
      ok(Math.abs(launchX-6.8*(.035-age))<1e-6);
      ages.add(age);
    }
  }
  ok(ages.size>6);
  ok(Math.abs(velocity.getY(0)-vy+9.81*.035)<1e-6);
  ok(Math.abs(position.getY(0)-.5*.035*(vy+velocity.getY(0)))<1e-6);
  const motion=flightTime.data.array.slice(0,4*total);
  spray.update(.035,true,1440);
  deepEqual(flightTime.data.array.slice(0,4*total),motion);
  equal(flightTime.data.updateRanges.length,1);
  equal(flightTime.data.updateRanges[0].count,4*total);
});

test('measured limb discharge scales with swept volume and energy in the frame of the water',t=>{
  const spray=createSplash();
  t.after(()=>spray.dispose());
  function burst(volume,speed,currentX=0,normal=-2){
    spray.reset();
    spray.impact(0,0,0,1,4,0,2,normal,{currentX,volume,energy:500*volume*speed**2,dt:1/60,radius:.06});
    spray.update(0,true,720);
    const {velocity,diameter}=spray.mesh.geometry.attributes;
    const {drops,jets}=spray.stats;
    let mass=0,vx=0,vz=0,energy=0;
    for(let i=0;i<drops;i++){
      const m=1000*Math.PI*diameter.getX(i)**3/6;
      mass+=m;
      vx+=velocity.getX(i);
      vz+=Math.abs(velocity.getZ(i));
      energy+=.5*m*((velocity.getX(i)-currentX)**2+velocity.getY(i)**2+velocity.getZ(i)**2);
    }
    ok(mass<=5*volume);
    ok(energy<=500*volume*speed**2);
    spray.update(.1,true,720);
    return {drops,jets,height:spray.stats.height,vx:vx/drops,vz:vz/drops};
  }
  equal(burst(0,4).jets,0);
  equal(burst(.001,0).drops,0);
  const fast=burst(.0006,4),slow=burst(.0006,1.8),skim=burst(.0001,4);
  ok(fast.jets>0&&fast.drops>skim.drops&&fast.drops>slow.drops);
  ok(fast.height>slow.height+.06&&fast.vx>slow.vx);
  const current=burst(.0006,4,-.8);
  ok(Math.abs(fast.vx-current.vx-.8)<1e-6);
  equal(current.height,fast.height);
  const exit=burst(.0006,4,0,2);
  ok(exit.vz<fast.vz&&exit.height>fast.height);
});

test('a dry bank stops incoming spray before it can return to open water',t=>{
  let hits=0;
  const spray=createSplash({groundAt:x=>x>.09&&x<.32?1:-1,onLand:()=>hits++});
  t.after(()=>spray.dispose());
  spray.impact(0,0,0,.8,4,0,2,-2,{volume:.0006,energy:4.8,dt:1/60,radius:.06});
  for(let i=0;i<=90;i++)spray.advance(1/60,i/60);
  spray.update(1.5,true,720);
  const {stats}=spray;
  ok(stats.emitted>0);
  equal(stats.groundHits,stats.emitted);
  equal(stats.waterHits,hits);
  equal(hits,0);
  equal(stats.height+stats.drops+stats.jets+stats.sheets,0);
  spray.reset();
  equal(stats.groundHits+stats.emitted,0);
});

test('the same foot and shank path through the water throws more spray at running speed',t=>{
  function cross(speed){
    const spray=createSplash();
    t.after(()=>spray.dispose());
    const wake=createSurfaceWake({size:64,span:6,onImpact:spray.impact});
    const contacts=Array.from({length:14},()=>({x:0,y:.36,z:0}));
    let peak=0;
    for(let i=0;i<=120;i++){
      const elapsed=i/60,x=Math.min(.8,speed*elapsed);
      contacts[2].x=contacts[11].x=x;
      contacts[2].y=Math.max(-.25,.12-.85*x);
      wake.update({elapsed,x,z:0,depth:.3,contacts});
      spray.advance(1/60,elapsed);
      spray.update(elapsed,true,720);
      peak=Math.max(peak,spray.stats.height);
    }
    const {skipped,emitted,waterHits,drops}=spray.stats;
    equal(skipped+drops,0);
    ok(waterHits>=emitted&&emitted>0);
    return {peak,emitted};
  }
  const walk=cross(1.75),run=cross(4.6);
  ok(run.peak>walk.peak+.1&&run.emitted>walk.emitted);
});

test('hiding a simulated splash preserves its pending returns and their impulses',t=>{
  function run(visible){
    const hits=[];
    const spray=createSplash({onLand:(...args)=>hits.push(args)});
    t.after(()=>spray.dispose());
    spray.impact(0,0,0,1,1.8);
    for(let i=0;i<=60;i++){
      spray.advance(1/60,i/60);
      spray.update(i/60,visible,720);
      if(!visible)equal(spray.mesh.visible,false);
    }
    equal(hits.length,spray.stats.waterHits);
    ok(hits.length>0&&hits.every(hit=>hit[4]>0));
    return hits;
  }
  deepEqual(run(false),run(true));
});

test('a change of water chart during release cannot launch a secondary jet',t=>{
  for(const sampled of [false,true]){
    let wave=0;
    const hits=[];
    const spray=createSplash({surfaceAt:()=>wave,
      surfaceSample:sampled?()=>({wave,vertical:0}):undefined,
      onLand:(...args)=>hits.push(args)});
    t.after(()=>spray.dispose());
    spray.advance(1/60,0);
    spray.impact(0,0,1/60-.0001,1,1.8);
    spray.update(1/60-.0001,true,720);
    ok(spray.stats.drops>0);
    // The new shore level is 25 mm above the interpolated release
    // site after 0.1 ms. This is not a wave rising at 250 m/s.
    wave=.025;
    spray.advance(1/60,1/60);
    spray.update(.2,true,720);
    equal(spray.stats.drops,0);
    equal(hits.length,0);
  }
});

test('a discontinuity after takeoff cannot supply rebound energy from a height derivative',t=>{
  let wave=0;
  const hits=[];
  const spray=createSplash({surfaceAt:()=>wave,surfaceSample:()=>({wave,vertical:0}),
    onLand:(...args)=>hits.push(args)});
  t.after(()=>spray.dispose());
  spray.impact(0,0,0,1,1.8);
  spray.advance(1/60,0);
  spray.advance(1/60,1/60);
  // All drops still travel upward relative to the calm local water.
  wave=.14;
  spray.advance(1/60,2/60);
  spray.update(.3,true,720);
  equal(hits.length,0);
  equal(spray.stats.drops,0);
});

test('extreme vertical readings cannot exceed the launch head of a breaking jet',t=>{
  const spray=createSplash({surfaceSample:()=>({vertical:80,wave:0})});
  t.after(()=>spray.dispose());
  spray.impact(0,0,0,1,4,0,2,12,{volume:.001,energy:80,dt:1/60,radius:.05,vertical:80});
  let peak=0;
  for(let i=0;i<=120;i++){
    spray.advance(1/60,i/60);
    spray.update(i/60,true,720);
    peak=Math.max(peak,spray.stats.height);
  }
  ok(peak>.25&&peak<=4.2**2/(2*9.81));
  equal(spray.stats.drops+spray.stats.jets,0);
});
