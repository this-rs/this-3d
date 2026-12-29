import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createSurfaceWake} from '../src/surface-wake.js';
import {createSwimmerLoads} from '../src/swimmer-loads.js';

const size=64,span=6,dx=span/size;
const lake=()=>createSurfaceWake({size,span});
const pose={x:0,z:0,yaw:0,speed:1.55,swim:1,depth:3,distance:.1};
const index=(x,z)=>4*(x+z*size);
function advance(wake,state,frames) {
  for(let i=0;i<=frames;i++)wake.update({...state,elapsed:i/60});
}
function extent(pixels) {
  let radius=0,slope=0,foam=0,height=0,splashX=0,splashZ=0;
  for(let j=0;j<size;j++)for(let i=0;i<size;i++) {
    const k=index(i,j),x=(i+.5-size*.5)*dx,z=(j+.5-size*.5)*dx;
    const gradient=Math.max(Math.abs(pixels[k]-128),Math.abs(pixels[k+1]-128));
    if(gradient)radius=Math.max(radius,Math.hypot(x,z));
    slope=Math.max(slope,gradient);
    height=Math.max(height,Math.abs(pixels[k+2]-128));
    if(pixels[k+3]>foam) {
      foam=pixels[k+3];
      splashX=x;
      splashZ=z;
    }
  }
  return {radius,slope,foam,height,splashX,splashZ};
}

test('wake reuses a neutral RGBA texture on shore and encodes outward normal offsets at rest',()=>{
  const wake=lake(),{pixels}=wake;
  ok(pixels instanceof Uint8Array);
  equal(pixels.length,4*size*size);
  ok(pixels.every((b,i)=>b===(i%4===3?0:128)));
  throws(()=>createSurfaceWake({span:0}),RangeError);
  throws(()=>createSurfaceWake({size:1.5}),RangeError);
  equal(wake.update({x:1,z:0,elapsed:0}),false);
  equal(wake.update({x:0,z:0,elapsed:.1}),false);
  const still={x:0,z:0,elapsed:.5,depth:.5};
  equal(wake.update(still),true);
  equal(wake.update(still),false);
  equal(wake.pixels,pixels);
  const mid=size/2;
  ok(pixels[index(mid,mid)+2]>128);
  ok(pixels[index(mid-2,mid)]<128&&pixels[index(mid+1,mid)]>128);
  ok(pixels[index(mid,mid-2)+1]<128&&pixels[index(mid,mid+1)+1]>128);
  const {slope,foam}=extent(pixels);
  ok(slope>0&&slope<10);
  equal(foam,0);
});

test('wake bytes match rounded physical gradients, elevation and air through clipped crests',()=>{
  const surfaceData=new Float32Array(4*size*size);
  const wake=createSurfaceWake({size,span,surfaceData,groundAt:()=>-2});
  const byte=v=>Math.max(0,Math.min(255,Math.round(128+v)));
  const scale=127.5/dx;
  wake.update({...pose,elapsed:0});
  wake.exchange(.11,-.06,.027);
  let clipped=false,foam=false;
  for(let frame=1;frame<=24;frame++){
    wake.update({...pose,elapsed:frame/60,distance:frame*.03});
    const h=wake.snapshot();
    for(let j=1;j<size-1;j++)for(let i=1;i<size-1;i++){
      const k=j*size+i,p=4*k;
      equal(wake.pixels[p],byte((h[k-1]-h[k+1])*scale));
      equal(wake.pixels[p+1],byte((h[k-size]-h[k+size])*scale));
      equal(wake.pixels[p+2],byte(h[k]*255));
      equal(wake.pixels[p+3],Math.round(surfaceData[p+3]*255));
      if(wake.pixels[p]===0||wake.pixels[p]===255)clipped=true;
      if(wake.pixels[p+3])foam=true;
    }
  }
  ok(clipped&&foam);
});

test('crawl entries alternate on the correct side and rotate with the swimmer',()=>{
  function stroke(distance,yaw) {
    const w=lake();
    advance(w,{...pose,distance,yaw},8);
    return extent(w.pixels);
  }
  const left=stroke(.1,0),right=stroke(.1+2.39/2,0),turn=stroke(.1,Math.PI/2);
  ok(left.foam>0&&left.slope>10&&left.height>0);
  ok(left.splashX<-.2&&left.splashZ<-.8);
  equal(right.splashX,-left.splashX);
  equal(right.splashZ,left.splashZ);
  equal(turn.splashX,left.splashZ);
  equal(turn.splashZ,-left.splashX);
});

test('a complete crawl cycle produces six alternating foot impacts behind the hips',()=>{
  const kicks=[];
  let prev=0;
  const w=createSurfaceWake({size,span,onImpact(x,z){
    if(z<.8)return;
    if(Math.sign(x)!==prev)kicks.push(Math.sign(x));
    prev=Math.sign(x);
  }});
  for(let i=0;i<=120;i++)w.update({...pose,elapsed:i/60,distance:2.39*i/120});
  deepEqual(kicks,[-1,1,-1,1,-1,1]);
  const rest=lake();
  advance(rest,{...pose,speed:0},20);
  const hand=index(Math.floor(size/2+.63/dx),Math.floor(size/2-.34/dx));
  ok(rest.pixels[hand+2]>128);
  equal(extent(rest.pixels).foam,0);
});

test('fixed steps interpolate a swimming path independently of presentation frequency',()=>{
  function solve(fps) {
    const w=lake();
    for(let i=0;i<=fps;i++) {
      const t=i/fps;
      w.update({...pose,x:.3*t,z:-1.07*t,yaw:t*.25,elapsed:t,distance:1.12*t,speed:1.12});
    }
    return w.pixels;
  }
  const baseline=solve(60);
  ok(extent(baseline).foam>0);
  for(const fps of [20,30,120,144])deepEqual(solve(fps),baseline);
});

test('whole-texel shifts preserve world samples and discontinuities clear the field',()=>{
  const w=lake(),neutral=w.pixels.slice();
  advance(w,pose,10);
  const before=w.pixels.slice();
  ok(extent(before).height>0);
  const moved={...pose,x:1.8*dx,z:-2.7*dx,elapsed:10/60};
  equal(w.update(moved),true);
  equal(w.centerX,2*dx);
  equal(w.centerZ,-3*dx);
  for(let j=6;j<size-4;j++)for(let i=4;i<size-6;i++) {
    const a=index(i,j),b=index(i+2,j-3);
    for(let channel=0;channel<4;channel++)equal(w.pixels[a+channel],before[b+channel]);
  }
  equal(w.update({...moved,elapsed:0}),true);
  deepEqual(w.pixels,neutral);
  advance(w,pose,10);
  equal(w.update({...pose,x:span,elapsed:.2}),true);
  deepEqual(w.pixels,neutral);
  advance(w,pose,10);
  w.reset();
  deepEqual(w.pixels,neutral);
  equal(w.update({x:0,z:0,elapsed:0}),true);
  equal(w.update({x:0,z:0,elapsed:.1}),false);
});

test('a pulse propagates after exiting, loses foam and dissipates against neutral edges',()=>{
  const w=lake(),neutral=w.pixels.slice();
  advance(w,pose,10);
  const before=extent(w.pixels);
  const dry={...pose,depth:0,speed:0};
  w.update({...dry,elapsed:.67});
  const after=extent(w.pixels);
  ok(after.radius>before.radius+.5);
  ok(after.slope<before.slope&&after.foam<before.foam);
  for(let i=1;i<=5;i++) {
    w.update({...dry,elapsed:i});
    for(let k=0;k<size;k++)for(const p of [index(k,0),index(k,size-1),index(0,k),index(size-1,k)]) {
      for(let channel=0;channel<4;channel++)equal(w.pixels[p+channel],neutral[p+channel]);
    }
  }
  deepEqual(w.pixels,neutral);
  equal(w.update({...dry,elapsed:5.1}),false);
});

test('swept finger contact displaces the real surface and a deep stroke makes no spray',()=>{
  function cross(fps,deep) {
    const impacts=[];
    const w=createSurfaceWake({size,span,onImpact:(...p)=>impacts.push(p)});
    const contacts=Array.from({length:4},()=>({x:.5,z:-.6,y:-3}));
    // Mutate the same probes every frame, as the real skinning rig does.
    for(let i=0;i<=fps/5;i++){
      const elapsed=i/fps;
      contacts[0].y=.2-elapsed*2-(deep?2:0);
      w.update({...pose,contacts,elapsed,speed:0,submersion:deep?2:0});
    }
    return {impacts,w};
  }
  const {w,impacts}=cross(60,false);
  ok(impacts.length>0&&impacts.every(([x,z])=>x===.5&&z===-.6));
  ok(w.sample(.5,-.6).wave<0);
  deepEqual(w.sample(100,100),{wave:0,slopeX:0,slopeZ:0});
  const slower=cross(20,false);
  deepEqual(slower.w.pixels,w.pixels);
  const deep=cross(60,true);
  equal(deep.impacts.length,0);
  equal(extent(deep.w.pixels).foam,0);
  equal(extent(deep.w.pixels).height,0);
});

test('a moving shank cuts a wake even when neither endpoint touches the surface',()=>{
  const trail=lake(),still=lake();
  const probes=Array.from({length:14},()=>({x:0,z:0,y:.6}));
  probes[2].y=-.3;
  const step=(w,i)=>w.update({contacts:probes,elapsed:i/60,x:0,z:0,depth:.5});
  for(let i=0;i<24;i++)step(still,i);
  equal(extent(still.pixels).height,0);
  for(let i=0;i<24;i++){
    probes[2].x=probes[11].x=i/60;
    step(trail,i);
  }
  const moving=extent(trail.pixels);
  ok(moving.height>0&&moving.slope>0&&moving.foam>0);
  for(let i=24;i<70;i++)step(trail,i);
  const decaying=extent(trail.pixels);
  ok(decaying.radius>moving.radius&&decaying.foam<moving.foam);
});

test('submerged reaction is directional, attenuated by depth, and makes no surface spray',()=>{
  const pressure=(depth,fx)=>{
    let spray=0;
    const w=createSurfaceWake({size,span,onImpact:()=>spray++});
    const contacts=Array.from({length:4},()=>({x:0,z:0,y:-1}));
    const reactions=[{x:0,z:0,depth,radius:.075,fx,fy:0,fz:0}];
    for(let i=0;i<9;i++)w.update({x:0,z:0,depth:5,elapsed:i/60,contacts,reactions});
    equal(spray,0);
    equal(extent(w.pixels).foam,0);
    return w.sample(.13,0).wave;
  };
  const crest=pressure(.15,80);
  ok(crest>0&&Math.abs(crest+pressure(.15,-80))<1e-8);
  ok(Math.abs(pressure(.7,80))<crest*.15);
  equal(pressure(2,80),0);
});

test('droplet impact radiates outwards without a recursive spray or a stale impulse on reset',()=>{
  const w=createSurfaceWake({size,span,onImpact:()=>{throw Error('recursive spray');}});
  w.update({x:0,z:0,elapsed:0});
  w.impact(0,0,.001,.12);
  for(let i=1;i<=8;i++)w.update({x:0,z:0,elapsed:i/60});
  ok(extent(w.pixels).slope>0);
  w.reset();
  w.impact(0,0,.15,.13);
  equal(w.active,false);
});

test('the first volume increment excludes its exact litres, translation redistributes them and a seek is neutral',()=>{
  function step(before,after,shift){
    const w=lake(),station={x:.011,z:-.022,depth:.11,radius:.12,volume:before};
    const update=elapsed=>w.update({elapsed,x:0,z:0,depth:3,reactions:[station]});
    update(0);
    equal(w.active,false);
    station.x+=shift;
    station.volume=after;
    update(1/60);
    const volume=w.snapshot().reduce((s,h)=>s+h*dx*dx,0);
    ok(Math.abs(volume-(after-before))<1e-9);
    equal(extent(w.pixels).foam,0);
    if(shift>0){
      ok(w.sample(.26,0).wave>0);
      ok(w.sample(-.26,0).wave<0);
    }
    update(0);
    equal(w.active,false);
    equal(extent(w.pixels).height,0);
  }
  step(0,.014,0);
  step(.014,0,0);
  step(.014,.014,.038);
});

test('moving an immersed cap near wave speed leaves a bounded wake, quiet again after stopping',()=>{
  function cross(fps){
    const w=lake(),station={x:0,z:.017,depth:.11,radius:.12,volume:.017};
    const tick=elapsed=>{
      station.x=1.65*Math.min(1,elapsed);
      w.update({elapsed,x:station.x,z:0,depth:3,reactions:[station]});
    };
    for(let i=0;i<=fps;i++)tick(i/fps);
    const image=w.pixels.slice(),peak=extent(image);
    ok(peak.slope>0&&peak.slope<127&&peak.height<127);
    equal(peak.foam,0);
    ok(w.sample(station.x+.23,0).wave>0);
    ok(w.sample(station.x-.23,0).wave<0);
    tick(1.1);
    ok(extent(w.pixels).height>0);
    for(let i=2;i<=7;i++)tick(i);
    equal(w.active,false);
    return image;
  }
  const baseline=cross(60);
  for(const fps of [20,30,120,144])deepEqual(cross(fps),baseline);
});

test('lateral reactions advect entrained air with the current and both decay when contact ends',()=>{
  function pull(fx){
    const w=lake(),hand={x:0,z:0,y:.25};
    const station={x:0,z:0,radius:.09,depth:.05,fx};
    function tick(i){
      hand.y=Math.max(-.45,.25-i/30);
      w.update({x:0,z:0,elapsed:i/60,depth:2,contacts:[hand],reactions:[station]});
    }
    function centroid(){
      let total=0,moment=0;
      for(let k=0;k<size*size;k++){
        const air=w.pixels[4*k+3];
        total+=air;
        moment+=air*((k%size+.5)*dx-span*.5);
      }
      ok(total>0);
      return moment/total;
    }
    for(let i=0;i<=32;i++)tick(i);
    const current=w.sample(0,0),x=centroid();
    equal(current.currentZ,0);
    station.fx=0;
    for(let i=33;i<=55;i++)tick(i);
    const after=w.sample(0,0).currentX;
    if(fx){
      ok(current.currentX*fx>0&&after*fx>0);
      ok(Math.abs(after)<Math.abs(current.currentX));
      ok((centroid()-x)*fx>0);
    }
    for(let i=60;i<=360;i+=60)tick(i);
    equal(w.active,false);
    equal(extent(w.pixels).foam,0);
    return x;
  }
  equal(pull(0),0);
  const x=pull(100);
  ok(x>.05);
  equal(x,-pull(-100));
});

test('coupled cap volumes follow the wake without sustaining waves on an immobile rig',()=>{
  const rig=createSwimmerLoads(),w=lake();
  const pose=[[.38,.88],[-.38,.88],[.11,-.91],[-.11,-.91],[0,.66],
    [.19,.44],[-.19,.44],[0,.38],[0,0],[.34,.63],[-.34,.63],[.1,-.43],[-.1,-.43],[0,.81]];
  for(let i=0;i<=420;i++){
    const elapsed=i/60,z=-Math.min(1,elapsed)*1.65;
    const points=pose.map(([x,forward])=>({x,z:z-forward,y:-.04}));
    const state={x:0,z,yaw:0,elapsed,points};
    rig.sample(state,w.sample);
    w.update({...state,depth:3,contacts:points,reactions:rig.reactions});
    if(i===60){
      ok(w.active&&extent(w.pixels).height>0);
      ok(w.sample(0,z).currentZ<0);
    }
    if(i<=120)ok(extent(w.pixels).slope<127);
  }
  equal(w.active,false);
  deepEqual(w.pixels,lake().pixels);
});

test('two staggered palm entries emit distinct circular fronts away from the contact points',()=>{
  const w=lake();
  const contacts=[-1.125,1.125].map(x=>({x,z:0,nx:0,ny:1,nz:0}));
  for(let i=0;i<=41;i++){
    for(let j=0;j<2;j++)contacts[j].y=Math.min(.15,Math.max(-.28,.15-(i-j*17)/30));
    w.update({elapsed:i/60,x:0,z:0,depth:3,contacts});
  }
  // Estimate the front radius by the first moment of slope energy.
  // Axial and diagonal probes should agree regardless of chart orientation.
  function front(x,angle){
    let energy=0,moment=0;
    for(let r=dx;r<=1.125;r+=dx){
      const {slopeX,slopeZ}=w.sample(x+r*Math.cos(angle),r*Math.sin(angle));
      const e=r*(slopeX*slopeX+slopeZ*slopeZ);
      energy+=e;
      moment+=e*r;
    }
    ok(energy>.00025);
    return moment/energy;
  }
  for(const {x} of contacts){
    const radii=Array.from({length:8},(_,j)=>front(x,j*Math.PI/4));
    ok(Math.max(...radii)-Math.min(...radii)<dx);
    for(const r of radii)ok(x<0?r>.7&&r<1:r>.33&&r<.6);
  }
  ok(extent(w.pixels).slope<127);
});

test('a broadside entry makes a stronger free wave than a slicing entry with the same trajectory',()=>{
  function strike(nx,ny){
    const w=lake(),hand={x:0,z:0,nx,ny,nz:0};
    for(let i=0;i<=46;i++){
      hand.y=Math.max(-.28,.15-i/30);
      w.update({elapsed:i/60,x:0,z:0,depth:3,contacts:[hand]});
    }
    return extent(w.pixels);
  }
  const flat=strike(0,1),edge=strike(1,0);
  deepEqual(flat,strike(0,-2));
  ok(flat.slope>edge.slope&&flat.foam>edge.foam);
  ok(flat.radius>1&&flat.height<3);
});

test('the real bank absorbs waves and excludes dry contacts independently of swimmer depth',()=>{
  function cross(groundAt,x=-.27){
    let spray=0;
    const w=createSurfaceWake({size,span,groundAt,onImpact:()=>spray++});
    const hand={x,z:0};
    for(let i=0;i<=24;i++){
      hand.y=Math.max(-.32,.15-i/30);
      w.update({elapsed:i/60,x:-.32,z:0,depth:.19,contacts:[hand]});
    }
    let right=0,left=0;
    w.snapshot().forEach((h,k)=>{
      if((k%size+.5)*dx-span*.5+w.centerX>0)right+=h*h;
      else left+=h*h;
    });
    return {right,left,spray};
  }
  const bank=x=>.52*x;
  const shore=cross(bank),open=cross(()=>-1);
  ok(open.right>0&&shore.left>0&&shore.left<open.left);
  equal(shore.right,0);
  ok(shore.spray>0);
  deepEqual(cross(bank,.12),{right:0,left:0,spray:0});
  ok(cross(()=>-.1).left<shore.left);
});

test('the world-aligned bank cache only samples newly exposed rows and columns',()=>{
  let probes=0;
  const w=createSurfaceWake({size:128,span:12,groundAt:()=>{probes++;return -1;}});
  function step(i,x){
    probes=0;
    w.update({elapsed:i/60,x,z:0,depth:2,contacts:[]});
    return probes;
  }
  equal(step(0,0),0);
  const initial=step(1,0);
  ok(initial>0&&initial<=26*26);
  equal(step(2,0),0);
  let rows=0;
  for(let i=1;i<=12;i++){
    const calls=step(i+2,-dx*i);
    ok(calls<=26);
    if(calls)rows++;
  }
  ok(rows>0&&rows<=3);
});

// Both endpoints stay away from the surface, isolating the load on
// the shank itself. Establish any background current before the stroke.
function shank({speed=3,tilt=0,wet=.34,current=0}={}){
  const events=[];
  const w=createSurfaceWake({size,span,onImpact:(...p)=>events.push(p)});
  const contacts=Array.from({length:14},()=>({x:0,y:.36,z:0}));
  contacts[2].y=-wet;
  contacts[2].x=tilt*.5;
  contacts[11].x=-tilt*.5;
  const station={x:0,z:0,depth:.03,radius:.1,fx:current};
  const tick=i=>w.update({elapsed:i/60,x:0,z:0,depth:.8,contacts,reactions:[station]});
  for(let i=0;i<10;i++)tick(i);
  station.fx=0;
  contacts[2].x+=speed/60;
  contacts[11].x+=speed/60;
  tick(10);
  equal(events.length,1);
  return {power:events[0][3],foam:extent(w.pixels).foam};
}

test('shank impulses vary with projected area, wet length and relative water velocity',()=>{
  const full=shank(),shallow=shank({wet:.18});
  // A 3:4:5 incline keeps the same immersed length of 34 cm.
  const oblique=shank({wet:.272,tilt:.474});
  ok(full.power>oblique.power&&full.foam>oblique.foam);
  ok(full.power>shallow.power&&full.foam>shallow.foam);
  ok(shank({current:100}).power<full.power);
  ok(shank({current:-100}).power>full.power);
});

test('fast shin sweeps approach a bounded spray load without identical clipped emissions',()=>{
  const powers=[3,4,5,6].map(speed=>shank({speed}).power);
  for(let i=1;i<powers.length;i++){
    ok(powers[i]>powers[i-1]&&powers[i]<.79);
    if(i>1)ok(powers[i]-powers[i-1]<powers[i-1]-powers[i-2]);
  }
  deepEqual(shank({speed:4}),shank({speed:4}));
});

// A shoreline cell can be wet even before the walker's centre reaches
// the lake. The fine shore solver already transports the blocked water.
function filmStrike({member=2,waterDepth=.16,vy=-3,vx=0,currentX=0,vertical=0,y=0}={}){
  const events=[];
  const w=createSurfaceWake({size,span,groundAt:()=>.1,onImpact:(...e)=>events.push(e)});
  const contacts=Array.from({length:member+1},()=>({x:0,z:0,y:1}));
  const contactSurface=()=>({waterDepth,wave:.12,currentX,vertical});
  for(let i=0;i<2;i++){
    const t=(i-.5)/60;
    contacts[member]={x:vx*t,z:.1,y:.12+y+vy*t};
    w.update({elapsed:i/60,x:0,z:0,depth:0,contacts,contactSurface,reactions:[]});
  }
  ok(w.snapshot().every(h=>h===0));
  return events;
}

test('the first running boot draws on the local film and a dry or drowned boot ejects nothing',()=>{
  const [deep]=filmStrike(),[thin]=filmStrike({waterDepth:.005});
  equal(deep[6],2);
  equal(deep[8].wave,.12);
  equal(deep[8].dt,1/60);
  ok(deep[8].volume>0&&deep[8].volume<.0019);
  ok(Math.abs(thin[8].volume-.005*.019)<1e-10);
  // Toe centre finishes 71 mm above the bed, with only 9 mm of
  // free water. Contact begins at the sole, below the load station.
  equal(filmStrike({waterDepth:.009,y:.087}).length,1);
  equal(filmStrike({waterDepth:0}).length,0);
  equal(filmStrike({y:-.25}).length,0);
  equal(filmStrike({y:.25}).length,0);
});

test('swept hand, boot, elbow and knee contacts distinguish entry and withdrawal',()=>{
  for(const member of [0,1,2,3,9,10,11,12]){
    const [entry]=filmStrike({member}),[exit]=filmStrike({member,vy:3});
    equal(entry[6],member);
    ok(entry[7]<0&&exit[7]>0);
    ok(entry[8].volume>exit[8].volume&&exit[8].volume>0);
    ok(Math.abs(entry[8].energy-4500*entry[8].volume)<1e-9);
  }
  const [fast]=filmStrike({vy:-9});
  ok(Math.abs(fast[8].volume-.0019)<1e-10);
});

test('spray direction and kinetic energy use the water frame including vertical motion',()=>{
  equal(filmStrike({vx:3,currentX:3,vy:1,vertical:1}).length,0);
  const [left]=filmStrike({vx:1,currentX:3,vy:0});
  const [right]=filmStrike({vx:2,vy:0});
  ok(Math.abs(left[4]+2)<1e-10&&left[8].currentX===3);
  ok(Math.abs(left[8].energy-right[8].energy)<1e-10);
  ok(Math.abs(left[8].volume-right[8].volume)<1e-10);
  const [up]=filmStrike({vy:-1,vertical:-4});
  ok(up[7]>0);
});

test('shore-owned displacement and pressure reach the lake only through its open boundary',()=>{
  const w=createSurfaceWake({size,span,groundAt:()=>-.06});
  const foot={x:0,z:0,depth:.03,radius:.052,volume:0,fx:0};
  const contactSurface=()=>({waterDepth:.06,wave:0});
  const step=i=>w.update({elapsed:i/60,x:0,z:0,depth:.06,reactions:[foot],contactSurface});
  step(0);
  foot.volume=.001;
  foot.fx=24;
  step(1);
  step(2);
  ok(w.snapshot().every(h=>h===0));
  equal(w.exchange(0,0,.0001),.0001);
  step(3);
  ok(w.snapshot().some(h=>h>0));
});
