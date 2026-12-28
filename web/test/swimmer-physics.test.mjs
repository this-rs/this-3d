import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createSwimmerPhysics} from '../src/swimmer-physics.js';

const near=(x,y,tol=1e-8)=>ok(Math.abs(x-y)<tol,`${x} vs ${y}`);
const water={floor:-20};
test('weight balances displaced water and a heavier body has less freeboard',()=>{
  let last=Infinity;
  for(const mass of [66,73,78]){
    const p=createSwimmerPhysics({mass});
    const s=p.update({...water,elapsed:0});
    ok(s.wet&&s.swimming&&!s.grounded);
    ok(s.base<last);
    last=s.base;
    near(s.displacedVolume,mass/1000,.000001);
    near(s.buoyancy,9.81*mass,.01);
    if(mass===73)near(s.base,-1.42,.005);
  }
  const salt=createSwimmerPhysics({density:1030}).update({...water,elapsed:0});
  near(salt.displacedVolume,73/1030,.000001);
});

test('dive, coasting, buoyant ascent and active recovery obey momentum and drag',()=>{
  for(const effort of [0,-1]){
    const p=createSwimmerPhysics();
    const start=p.update({...water,elapsed:0});
    const deep=p.update({...water,elapsed:2,dive:1});
    ok(deep.velocity<0&&deep.drag>0&&deep.pitch<-.15);
    ok(deep.submersion>2&&deep.submersion<4);
    equal(deep.dive,1);
    near(deep.displacedVolume,.0825);
    const coast=p.update({...water,elapsed:2.1,dive:effort});
    ok(coast.base<deep.base&&coast.velocity>deep.velocity);
    const ascent=p.update({...water,elapsed:3.3,dive:effort});
    ok(ascent.velocity>0&&ascent.drag<0&&ascent.pitch>0);
    const nearSurface=p.update({...water,elapsed:4,dive:effort});
    if(effort===0)ok(nearSurface.submersion>2);
    else ok(nearSurface.submersion<.2);
    const settled=p.update({...water,elapsed:11,dive:effort});
    near(settled.base,start.base,.003);
    near(settled.velocity,0,.003);
    equal(settled.dive,0);
  }
});

test('bottom contact supports the feet and prevents an underwater crossing of a rising shelf',()=>{
  const p=createSwimmerPhysics();
  for(let i=0;i<=200;i++){
    const floor=i<120?-2.4:-2.4+(i-120)*.035;
    const s=p.update({elapsed:i/60,floor,dive:1});
    ok(s.base>=floor);
    if(floor> -1.3)equal(s.base,floor);
    if(floor>0)ok(!s.wet&&!s.swimming&&s.grounded&&s.velocity===0);
  }
  const dry=p.update({elapsed:4,floor:2,dive:1});
  equal(dry.base,2);
  equal(dry.displacedVolume,0);
});

test('wave elevation produces lift and opposite slopes produce opposite moments',()=>{
  function step(slopeX){
    const p=createSwimmerPhysics();
    const start=p.update({...water,elapsed:0});
    const s=p.update({...water,wave:.15,slopeX,slopeZ:-.2,elapsed:3});
    ok(s.base>start.base+.1&&s.pitch>.03);
    return s;
  }
  const left=step(-.2),right=step(.2);
  near(left.roll,-right.roll);
  ok(right.roll>.04);
  near(left.pitch,right.pitch);
});

test('fixed steps interpolate a dive independently of the rendering frequency',()=>{
  function dive(rate){
    const p=createSwimmerPhysics();
    let state;
    for(let i=0;i<=rate*3;i++){
      const elapsed=i/rate;
      state=p.update({...water,elapsed,wave:elapsed*.07,distance:elapsed*1.35,
        speed:1.35,slopeX:.06,slopeZ:.03,yaw:.14,dive:elapsed<=2?1:0});
    }
    const start=p.update({...water,elapsed:0});
    p.reset();
    deepEqual(p.update({...water,elapsed:0}),start);
    return state;
  }
  const reference=dive(60);
  for(const rate of [15,24,30,120,144]){
    const sample=dive(rate);
    for(const key of ['base','velocity','pitch','roll','buoyancy','drag'])near(sample[key],reference[key]);
  }
});

test('bad inputs cannot poison the next solve',()=>{
  throws(()=>createSwimmerPhysics({density:-1}),RangeError);
  const p=createSwimmerPhysics();
  throws(()=>p.update({floor:NaN,elapsed:0}),RangeError);
  throws(()=>p.update({...water,elapsed:0,dive:Infinity}),RangeError);
  const s=p.update({...water,elapsed:0});
  deepEqual(s,createSwimmerPhysics().update({...water,elapsed:0}));
});

test('jumping straight from the warmed-up trail to a deep water shot initializes at rest',()=>{
  const p=createSwimmerPhysics();
  p.update({elapsed:0,floor:3});
  const jump=p.update({...water,elapsed:0});
  deepEqual(jump,createSwimmerPhysics().update({...water,elapsed:0}));
  deepEqual(p.update({...water,elapsed:0}),jump);
  const heavy=createSwimmerPhysics({mass:93});
  heavy.update({...water,elapsed:0});
  const sink=heavy.update({...water,elapsed:1});
  ok(sink.velocity<0&&sink.buoyancy<93*9.81);
});
