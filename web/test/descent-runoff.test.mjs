import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createRunoff} from '../examples/descent/runoff.js';

function setup(t,groundAt=()=>-2) {
  const impacts=[];
  const surfaceAt=()=>.025;
  const effect=createRunoff({groundAt,surfaceAt,onImpact:(...args)=>impacts.push(args)});
  const {mesh}=effect;
  const points=Array.from({length:14},()=>({x:0,y:.77,z:0}));
  const step=(elapsed,extra={})=>effect.update({elapsed,wet:true,eyeY:1,
    visible:true,points,viewportHeight:720,...extra});
  let disposed=0;
  for(const item of [mesh.geometry,mesh.material])item.addEventListener('dispose',()=>disposed++);
  t.after(()=>{effect.dispose();equal(disposed,2);});
  return {effect,mesh,points,step,impacts};
}

test('drainage requires prior immersion, inherits hand velocity and separates ballistically',t=>{
  const {effect,mesh,points,step,impacts}=setup(t);
  const {position,diameter,tail}=mesh.geometry.attributes;
  const hand=points[0];
  const sample=i=>{
    const time=i/60;
    hand.x=time*1.6;
    hand.y=-.12+3*time;
    step(time);
  };
  sample(0);
  equal(mesh.visible,false);
  for(let i=1;i<=5;i++)sample(i);
  ok(mesh.visible&&effect.active);
  ok(diameter.getX(0)>.001&&diameter.getX(0)<.007);
  ok(tail.getX(0)<position.getX(0));
  const y=position.getY(0),x=position.getX(0);
  sample(6);
  const y1=position.getY(0),x1=position.getX(0);
  ok(x1>x&&y1>y);
  sample(7);
  ok(Math.abs(position.getY(0)-2*y1+y+9.81/3600)<1e-6);
  ok(Math.abs(position.getX(0)-2*x1+x)<1e-6);
  for(let i=8;i<=150;i++)step(i/60);
  ok(!mesh.visible&&!effect.active);
  equal(mesh.geometry.drawRange.count,0);
  ok(impacts.length>6&&impacts.length<=14);
  for(const [x,z,time,strength] of impacts){
    ok(Number.isFinite(x+z+time+strength));
    ok(time>.08&&time<2&&strength>0&&strength<=.16);
  }
  const ended=impacts.length;
  step(2.6);
  equal(impacts.length,ended);
});

test('exposure and callbacks stay bounded across cadences, with no land impacts',t=>{
  function collect(hz,groundAt){
    const {mesh,points,step,impacts}=setup(t,groundAt);
    const {position}=mesh.geometry.attributes;
    for(let i=0;i<3*hz;i++){
      const time=i/hz;
      for(const p of points){
        p.x=.87*time;
        p.y=Math.min(1.385,-.188+2.42*time);
      }
      step(time);
      ok(mesh.geometry.drawRange.count<=mesh.geometry.index.count);
      equal(mesh.geometry.attributes.position,position);
    }
    ok(!mesh.visible);
    return impacts.map(p=>p.map(x=>Math.round(x*1e7))).sort((a,b)=>a[2]-b[2]);
  }
  const baseline=collect(60);
  ok(baseline.length>=150&&baseline.length<=220);
  for(const hz of [20,30,120])deepEqual(collect(hz),baseline);
  deepEqual(collect(60,()=>.27),[]);
});

test('a wet probe can emerge while hidden, then drain without stale drops on seek',t=>{
  const {effect,mesh,points,step,impacts}=setup(t);
  step(0);
  step(.035);
  equal(effect.active,false);
  points[8].y=-.12;
  step(.12,{eyeY:-.3});
  points[8].y=.25;
  step(.22,{eyeY:-.05});
  ok(effect.active&&!mesh.visible);
  step(.23,{visible:false});
  equal(mesh.geometry.drawRange.count,0);
  step(.24);
  ok(mesh.visible);
  step(0);
  ok(!mesh.visible&&!effect.active);
  step(.35,{wet:false});
  equal(impacts.length,0);
  points[8].y=-.25;
  step(.42);
  points[8].y=.25;
  step(.5);
  ok(mesh.visible);
  points[8].z=-14;
  step(.52);
  ok(!mesh.visible&&!effect.active);
  step(2);
  equal(impacts.length,0);
});

test('bare feet lose their surface film while neoprene cuffs and hiking boots retain water',t=>{
  for(const wetsuit of [true,false]){
    const {effect,points,step}=setup(t);
    for(const i of [2,3,11,12])points[i].y=-.3;
    for(let i=0;i<=120;i++)step(i/60,{wetsuit});
    for(const i of [2,3]){
      equal(effect.layers[3*i],1);
      if(wetsuit)equal(effect.layers[3*i+1],0);
      else ok(effect.layers[3*i+1]>.5);
    }
    for(const i of [2,3,11,12])points[i].y=.4;
    for(let i=121;i<=300;i++)step(i/60,{wetsuit});
    for(const i of [2,3]){
      if(wetsuit){
        ok(effect.layers[3*i]<.001);
        equal(effect.layers[3*i+1],0);
      }else{
        // The absorbent boot lining continues to feed the outer film.
        ok(effect.layers[3*i]>.001);
        ok(effect.layers[3*i+1]>.2);
      }
    }
    for(const i of [14,15])ok(effect.layers[3*i+1]>.2);
  }
});

test('drops detach beneath the posed forearm, then follow their own trajectory',t=>{
  const {mesh,points,step}=setup(t);
  const {position,tail}=mesh.geometry.attributes;
  for(const p of points)p.z=1;
  const [hand,elbow]=[points[0],points[9]];
  hand.x=-.19;elbow.x=.19;
  hand.z=elbow.z=0;
  let found=0;
  for(let i=0;i<30;i++){
    const y=hand.y=elbow.y=-.14+i*.03;
    step(i/60);
    for(let j=0;j<mesh.geometry.drawRange.count/6;j++){
      const v=4*j;
      if(Math.abs(position.getX(v))>.08||Math.abs(position.getZ(v))>.1)continue;
      if(position.getY(v)!==tail.getY(v))continue;
      // A new drop must originate in the lower arc, normal to the arm.
      ok(Math.abs(position.getX(v))<1e-6);
      ok(y-position.getY(v)>.044&&y-position.getY(v)<.047);
      ok(position.getY(v)>.025);
      found++;
    }
  }
  ok(found>=2);
});

test('local drainage responds to lateral arm motion and stops advancing on dry patches',t=>{
  function collect(swing,translate){
    const {effect,points,step}=setup(t);
    const hand=points[0];
    hand.y=-.13;
    step(0);
    equal(effect.transport[0],0);
    for(let i=1;i<=12;i++){
      hand.y=Math.min(.32,-.13+i*.08);
      for(const p of points)p.x=(translate||(p===hand&&swing))?2*i/60:0;
      step(i/60);
    }
    const distance=effect.transport[0];
    ok(distance>0);
    equal(effect.transport[2],0);
    effect.reset();
    ok(effect.transport.every(v=>v===0));
    return distance;
  }
  const still=collect(false,false);
  equal(collect(false,true),still);
  ok(collect(true,false)>still);
});

test('the lowest articulated pad sheds distinct parcels with a normal momentum',t=>{
  const {step,points,mesh,impacts}=setup(t);
  const tips=Array.from({length:10},(_,i)=>({x:i===2?.12:.35,y:0,z:.01}));
  const position=mesh.geometry.attributes.position;
  let live=0;
  for(let i=0;i<180;i++){
    const y=points[0].y=Math.min(.33,-.12+i*.05);
    for(let j=0;j<tips.length;j++)tips[j].y=y+(j===2?-.01:.05);
    step(i/60,{tips});
    live=Math.max(live,mesh.geometry.drawRange.count/6);
    for(let j=0;j<mesh.geometry.drawRange.count/6;j++){
      ok(Math.abs(position.getX(4*j)-.12)<.013);
    }
  }
  ok(live>4&&impacts.length>20);
  let distinct=0;
  for(const [x,z,time,strength,impulse] of impacts){
    ok(Math.abs(x-.12)<.013&&Math.abs(z-.01)<.013);
    ok(time>0&&strength>0&&impulse>0&&impulse<.001);
    if(Math.abs(time*60-Math.round(time*60))>.01)distinct++;
  }
  ok(distinct>10);
  equal(mesh.visible,false);
});

test('a surface receding faster than the falling water gets no second impulse',t=>{
  const sampleAt=()=>({slopeX:0,slopeZ:0,wave:.025,vertical:-10});
  const impact=[];
  const effect=createRunoff({sampleAt,surfaceAt:()=>.025,onImpact:(...args)=>impact.push(args)});
  t.after(()=>effect.dispose());
  const points=Array.from({length:14},()=>({x:0,y:.77,z:0}));
  let airborne=false;
  for(let i=0;i<120;i++){
    points[0].y=Math.min(.15,-.12+i*.03);
    effect.update({elapsed:i/60,wet:true,points,viewportHeight:720});
    airborne||=effect.mesh.visible;
  }
  ok(airborne);
  equal(impact.length,0);
});
