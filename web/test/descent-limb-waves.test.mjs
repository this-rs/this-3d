import {test} from 'node:test';
import {ok,equal} from 'node:assert/strict';
import {createSurfaceWake} from '../src/surface-wake.js';
import {createAvatar} from '../examples/descent/avatar.js';
import {createLake} from '../examples/descent/wake-surface.js';
import {createRunoff} from '../examples/descent/runoff.js';
import {createSwimmer} from '../examples/descent/swimmer.js';

const groundAt=()=>-5;
const size=128,span=9,dx=span/size;
const pool=()=>createSurfaceWake({size,span,groundAt});

for(const fine of [false,true])test('each hand and foot of the actual crawl launches a distinct propagating crest'+
  (fine?' with short contact waves':''),t=>{
  const wake=createSurfaceWake({size,span,groundAt,rippleData:fine?new Float32Array(4*size*size):null});
  const lake=createLake(wake);
  const avatar=createAvatar({height:groundAt,light:{uniforms:{}}});
  const runoff=createRunoff({groundAt,surfaceAt:lake.height,onImpact:wake.impact});
  t.after(()=>{avatar.dispose();runoff.dispose();});
  const simulate=createSwimmer({groundAt,avatar,wake,lake,runoff,upload:()=>{},
    close:()=>false,viewportHeight:()=>720});
  const history=[],entries=[],previous=[];
  const update=wake.update;
  wake.update=state=>{
    // Record the real articulated trajectory and its solver loads once,
    // before contact with the surface changes the next stroke.
    const {x,z,elapsed,depth,contacts,reactions}=state;
    const frame={x,z,elapsed,depth,contacts:contacts.map(p=>({...p})),
      reactions:reactions.filter(r=>r.member!==undefined).map(r=>({...r}))};
    for(let i=0;i<4;i++){
      const p=contacts[i],gap=p.y-lake.height(p.x,p.z);
      if(elapsed>1.8&&previous[i]>0&&gap<=0&&entries[i]===undefined)entries[i]=history.length;
      previous[i]=gap;
    }
    history.push(frame);
    return update(state);
  };
  for(let i=0;i<=230;i++){
    const elapsed=i/60,distance=1.5*elapsed;
    simulate({elapsed,distance,z:-distance,moving:true,pace:1.5,wetsuit:true});
  }
  for(let i=0;i<4;i++){
    const at=entries[i];
    ok(at>108&&at+5<history.length,`no entry for member ${i}`);
    const hit=history[at].contacts[i];
    equal(i%2===0,hit.x<0);
    const rippleData=fine?new Float32Array(4*size*size):null;
    const isolated=createSurfaceWake({size,span,groundAt,rippleData});
    // Keep only this limb and its proximal joint to distinguish its
    // own front from the translating trunk and the previous swimmer wake.
    const contacts=Array.from({length:10+i},()=>({x:0,z:0,y:2}));
    for(let j=at-18;j<=at+5;j++){
      const frame=history[j];
      contacts[i]=frame.contacts[i];
      contacts[9+i]=frame.contacts[9+i];
      isolated.update({...frame,contacts,reactions:frame.reactions.filter(r=>r.member===i)});
    }
    function crest(){
      const h=isolated.snapshot();
      let top=0;
      for(let k=1;k<h.length;k++)if(h[k]>h[top])top=k;
      const x=isolated.centerX+(top%size-(size-1)/2)*dx;
      const z=isolated.centerZ+(Math.floor(top/size)-(size-1)/2)*dx;
      return {peak:h[top],radius:Math.hypot(x-hit.x,z-hit.z)};
    }
    function fineCrest(){
      let peak=0;
      for(let k=2;k<rippleData.length;k+=4)peak=Math.max(peak,Math.abs(rippleData[k]));
      return peak;
    }
    const early=crest();
    if(fine)ok(fineCrest()>.0001,`member ${i} must also excite the short-wave band`);
    ok(early.peak>.011&&early.radius<.35,`member ${i}: ${JSON.stringify(early)}`);
    // Shut off all forcing for 300 ms. A moving source cannot account
    // for the advance of the front during this interval.
    const {x,z}=history[at+5];
    for(let j=at+6;j<=at+23;j++)isolated.update({x,z,elapsed:j/60,depth:5,contacts:[],reactions:[]});
    const late=crest();
    if(fine)ok(fineCrest()>.00001,`member ${i} ripples must persist after contact`);
    ok(late.peak>.004&&late.peak<early.peak*.85);
    ok(late.radius>early.radius+.13&&late.radius<.8);
  }
});

test('turning the contacting segment rotates the pressure patch without adding water',()=>{
  function stroke(axis){
    const w=createSurfaceWake({size:64,span:4.5,groundAt});
    const contacts=Array.from({length:10},()=>({x:0,z:0,y:.8}));
    Object.assign(contacts[0],{nx:0,ny:1,nz:0});
    contacts[9][axis]=.41;
    contacts[9].y=.17;
    for(let i=0;i<8;i++){
      contacts[0].y=.15-i/30;
      w.update({x:0,z:0,depth:2,elapsed:i/60,contacts,reactions:[]});
    }
    const h=w.snapshot();
    let sum=0,mx=0,mz=0;
    for(let k=0;k<h.length;k++){
      const x=k%64-31.5,z=Math.floor(k/64)-31.5;
      mx+=x*x*h[k]*h[k];
      mz+=z*z*h[k]*h[k];
      sum+=h[k];
    }
    ok(Math.abs(sum*dx*dx)<1e-8);
    return {mx,mz};
  }
  const along=stroke('x'),across=stroke('z');
  ok(along.mx>1.25*along.mz&&across.mz>1.25*across.mx);
  ok(Math.abs(along.mx-across.mz)<1e-6);
});

test('an immersed foot at rest creates no waves and rotation conserves its displaced litres',()=>{
  const w=pool(),foot={x:.11,z:-.05,depth:.03,radius:.052,volume:.0019,offsetX:.061,offsetZ:0};
  const tick=i=>w.update({x:0,z:0,elapsed:i/60,depth:5,reactions:[foot]});
  for(let i=0;i<=30;i++)tick(i);
  ok(w.snapshot().every(h=>h===0));
  foot.offsetX=0;foot.offsetZ=.061;
  tick(31);
  ok(w.snapshot().some(h=>h>.0001));
  const volume=()=>dx*dx*w.snapshot().reduce((a,b)=>a+b,0);
  ok(Math.abs(volume())<1e-8);
  foot.volume=0;
  for(let i=32;i<=64;i++)tick(i);
  ok(Math.abs(volume()+.0019)<1e-8);
});

test('floating surface preserves signed submillimetre ripples and the centred normal after an impact',()=>{
  const surfaceData=new Float32Array(4*size*size);
  const wake=createSurfaceWake({size,span,surfaceData,groundAt});
  wake.update({x:0,z:0,depth:5,elapsed:0,contacts:[],reactions:[]});
  wake.impact(.05,-.2,0,.13);
  for(let i=1;i<=5;i++)wake.update({x:0,z:0,depth:5,elapsed:i/60,contacts:[],reactions:[]});
  const h=wake.snapshot();
  let fine=0;
  for(let j=1;j<size-1;j++)for(let i=1;i<size-1;i++){
    const k=j*size+i;
    equal(surfaceData[4*k+2],h[k]);
    if(Math.abs(h[k])>1e-5&&Math.abs(h[k])<.001)fine++;
    ok(Math.abs(surfaceData[4*k]-(h[k-1]-h[k+1])/(2*dx))<1e-6);
    ok(Math.abs(surfaceData[4*k+1]-(h[k-size]-h[k+size])/(2*dx))<1e-6);
  }
  ok(fine>4);
  wake.reset();
  ok(surfaceData.every(v=>v===0));
});

test('under solved pitch and roll, crawl recovery clears the surface and re-entry is ahead of the head',t=>{
  const wake=pool(),lake=createLake(wake);
  const avatar=createAvatar({height:groundAt,light:{uniforms:{}}});
  const runoff=createRunoff({groundAt,surfaceAt:lake.height,onImpact:wake.impact});
  const simulate=createSwimmer({groundAt,avatar,wake,lake,runoff,upload:()=>{},
    close:()=>false,viewportHeight:()=>720});
  t.after(()=>{avatar.dispose();runoff.dispose();});
  const speed=1.5,cycle=2.39;
  const previous=[],entries=[0,0],pulls=[0,0],recovery=[0,0],clear=[0,0];
  let breath=0;
  const gap=p=>p.y-lake.height(p.x,p.z);
  // Warm up heave and pitch before comparing two full arm cycles.
  for(let tick=0;tick*speed/60<4*cycle;tick++){
    const elapsed=tick/60,distance=speed*elapsed;
    simulate({elapsed,distance,z:-distance,moving:true,pace:speed,wetsuit:true});
    if(distance<2*cycle)continue;
    if(gap(avatar.mouth)>.005)breath++;
    for(let i=0;i<2;i++){
      const hand=avatar.contacts[i],water=gap(hand);
      const phase=(distance/cycle+.505*i)%1;
      if(phase>.62&&phase<.8){
        recovery[i]++;
        if(water>.005&&avatar.points[9+i].y>hand.y)clear[i]++;
      }
      if(water<=0&&previous[i]>0){
        ok(hand.z<avatar.mouth.z-.15,'hand catches water behind the head');
        entries[i]++;
      }
      if(water<-.4&&hand.nz>.75)pulls[i]++;
      previous[i]=water;
    }
  }
  ok(breath>6,'mouth stays submerged through the breath');
  for(let i=0;i<2;i++){
    equal(entries[i],2);
    ok(clear[i]>.8*recovery[i]);
    ok(pulls[i]>20);
  }
});
