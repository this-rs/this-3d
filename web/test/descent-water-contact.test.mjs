import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {hailJourney} from '../src/hail.js';
import {hailImpact} from '../src/material-impact.js';
import {hydrometeor} from '../src/hydrometeors.js';
import {rainImpacts} from '../examples/descent/precipitation.js';
import {contactResponse,createWaterContact} from '../examples/descent/water-contact.js';

const frame={x:.99,z:0,time:100.3,clearance:2,focal:640,fall:{rain:15,east:2,south:-1}};
function events(contact,options={}){
  ok(contact.update({...frame,...options}));
  const g=contact.mesh.geometry,{strike,plane,incident,response}=g.attributes;
  return Array.from({length:g.instanceCount},(_,i)=>({
    x:strike.getX(i),z:strike.getZ(i),y:strike.getY(i),age:strike.getW(i),
    nx:plane.getX(i),lake:plane.getW(i),vx:incident.getX(i),vy:incident.getY(i),
    diameter:incident.getW(i),launch:response.getX(i),ice:response.getZ(i)<0,pellet:response.getZ(i)>7
  }));
}

test('capillary work limits ejecta, with more splash on a wet film and none in powder',()=>{
  const drop=hydrometeor('rain',.003);
  const dry=contactResponse(drop,false,7,false,false,0);
  const wet=contactResponse(drop,false,7,false,false,1);
  const lake=contactResponse(drop,false,7,true,false,0);
  ok(lake.launch>wet.launch&&wet.launch>dry.launch&&dry.launch>0);
  ok(.5*drop.mass*lake.launch**2<lake.energy);
  equal(contactResponse(drop,false,7,false,true,1).launch,0);
  equal(contactResponse(drop,true,7,true,false,1).launch,0);
  equal(contactResponse(drop,false,.01,true,false,1).launch,0);
  ok(contactResponse(hydrometeor('rain',.004),false,7,true,false,0).energy>lake.energy);
});

test('one continuous strike crosses t=0 at the same place after a camera cell change or seek',()=>{
  const contact=createWaterContact({groundAt:()=>4});
  const first=events(contact);
  const a=first.find(e=>e.age<0&&Math.abs(e.x)<1&&Math.abs(e.z)<2);
  ok(a);
  const b=events(contact,{x:1.04,time:frame.time+.03}).find(e=>e.x===a.x&&e.z===a.z);
  ok(b.age>0&&Math.abs(b.age-a.age-.03)<1e-6);
  equal(a.y,4);
  equal(a.diameter,b.diameter);
  equal(a.vx,2);
  ok(Math.abs(a.vy+hydrometeor('rain',a.diameter).speed)<1e-6);
  events(contact,{time:30000});
  deepEqual(events(contact),first);
  contact.dispose();
});

test('bank slope, wind and moving water alter normal energy, ice settles without a crown',()=>{
  const contact=createWaterContact({
    groundAt:(x,z,n)=>{n.set([.6,.8,0]);return x<0?-1:1;},
    sampleAt:()=>({wave:.031,slopeX:.08,slopeZ:0,vertical:.35})
  });
  const drops=events(contact);
  const calm=events(contact,{fall:{rain:15,east:0,south:0}});
  ok(drops.some(e=>e.lake)&&drops.some(e=>!e.lake));
  drops.forEach((e,i)=>{
    equal(e.lake,+(e.x<0));
    if(e.lake){
      equal(e.y,Math.fround(.031));
      ok(e.nx<0&&e.launch>calm[i].launch);
    }else ok(e.nx>0&&e.launch<calm[i].launch);
  });
  ok(events(contact,{fall:{snow:6}}).every(e=>e.ice&&e.launch===0));
  contact.dispose();
});

test('dry and airborne frames skip all height sampling, draw and buffer upload',()=>{
  let reads=0;
  const contact=createWaterContact({groundAt:()=>{reads++;return 1;}});
  events(contact);
  const count=reads,buffer=contact.mesh.geometry.attributes.strike.data,version=buffer.version;
  for(const options of [{fall:null},{fall:{rain:0,snow:0}},{clearance:7}]){
    equal(contact.update({...frame,...options}),false);
    equal(contact.mesh.visible,false);
    equal(contact.mesh.geometry.instanceCount,0);
    equal(buffer.version,version);
    equal(reads,count);
  }
  contact.dispose();
});

test('the visual contact and lake impulse share one world site and timestamp',()=>{
  const floor=()=>-1;
  const contact=createWaterContact({groundAt:floor});
  const visible=events(contact);
  const hits=[];
  const wake={impact(x,z){hits.push([Math.fround(x),Math.fround(z)]);}};
  const tick=Math.floor(frame.time*128);
  rainImpacts(wake,floor,frame.x,frame.z,0,(tick-32)/128,frame.time,frame.fall.rain);
  equal(hits.length,32);
  hits.forEach(([x,z],i)=>{
    const strike=visible.find(e=>e.x===x&&e.z===z);
    ok(strike?.lake);
    equal(strike.age,Math.fround(frame.time-(tick-31+i)/128));
  });
  const shifted=events(contact,{x:frame.x+.05});
  ok(hits.every(([x,z])=>shifted.some(e=>e.x===x&&e.z===z)));
  contact.dispose();
});

test('only young liquid impacts on water submit curved sheets',()=>{
  const contact=createWaterContact({groundAt:(x,z)=>x<0?-1:1});
  const sheets=contact.mesh.children[0];
  const recent=events(contact).filter(e=>e.lake&&e.age>=0&&e.age<.064&&e.launch>0);
  ok(recent.length>0&&sheets.visible);
  equal(sheets.geometry.instanceCount,recent.length);
  recent.forEach((e,i)=>equal(sheets.geometry.attributes.strike.getX(i),e.x));
  events(contact,{fall:{snow:12}});
  equal(sheets.visible,false);
  equal(sheets.geometry.instanceCount,0);
  contact.dispose();
});

test('hail rebounds on dry soil, damps on a film and raises a sheet only on liquid',()=>{
  const pellet=hydrometeor('hail',.01);
  const impulse=(wet,snowy)=>contactResponse(pellet,false,pellet.speed,false,snowy,wet,true);
  ok(impulse(0,false).launch>impulse(1,false).launch);
  equal(impulse(0,true).launch,0);
  let depth=0;
  const contact=createWaterContact({groundAt:()=>4,depthAt:()=>depth});
  const fall={hail:8.4,rain:0,snow:0};
  const dry=events(contact,{fall});
  ok(dry.every(e=>e.diameter>.005&&e.age<=.36&&!e.lake&&e.launch>0));
  equal(contact.mesh.children[0].visible,false);
  depth=.032;
  const pooled=events(contact,{fall});
  ok(pooled.every(e=>e.lake&&e.y===Math.fround(4.001)));
  ok(contact.mesh.children[0].visible);
  contact.dispose();
});

test('retained ice supplies rebound energy while water and rough rime damp it',()=>{
  const mass=.0004,speed=18,diameter=.01;
  const hit=(ice,roughness,wetness=0,snowy=false)=>contactResponse(
    {diameter,mass,ice,roughness},false,speed,false,snowy,wetness,true);
  const smooth=hit(mass,0),rough=hit(mass,1),melting=hit(mass/2,1);
  equal(smooth.energy,.5*mass*speed**2);
  ok(smooth.launch>rough.launch&&rough.launch>melting.launch);
  ok(melting.launch>hit(mass/2,1,1).launch);
  ok(.5*mass*melting.launch**2<.5*(mass/2)*speed**2);
  equal(hit(mass,0,0,true).launch,0);
  equal(hit(0,0).launch,0);
});

const storm={base:5000,top:9500,freezing:1030,updraft:29,supercooled:1};
test('one local hail body sets number flux, incident velocity and water displacement',()=>{
  const contact=createWaterContact({groundAt:x=>x<0?-1:1,sampleAt:()=>({vertical:.25})});
  const {ground:body}=hailJourney(storm);
  ok(body.caught>0&&body.water>0&&body.ice>0);
  const fall={hail:30,hailBody:body};
  const hits=events(contact,{fall});
  ok(hits.some(e=>e.lake)&&hits.some(e=>!e.lake));
  const mass=body.ice+body.water;
  for(const e of hits){
    equal(e.diameter,Math.fround(body.diameter));
    equal(e.vy,Math.fround(-body.speed));
    const expected=contactResponse({...body,mass},false,body.speed+.25*e.lake,e.lake,false,0,true);
    equal(e.launch,Math.fround(expected.launch));
  }
  equal(contact.mesh.children[0].geometry.instanceCount,
    hits.filter(e=>e.lake&&e.age>=0&&e.age<.064).length);
  // Double the mass at constant density and flux. A coarser shower
  // occupies a subset of the same clock slots.
  const coarse=events(contact,{fall:{hail:30,hailBody:{...body,
    diameter:body.diameter*Math.cbrt(2),ice:body.ice*2,water:body.water*2}}});
  ok(coarse.length<hits.length);
  ok(coarse.every(e=>hits.some(h=>h.x===e.x&&h.z===e.z&&h.age===e.age)));
  const mixed=events(contact,{fall:{...fall,rain:40,snow:5}});
  ok(mixed.some(e=>e.pellet)&&mixed.some(e=>e.ice)&&mixed.some(e=>!e.ice&&!e.pellet));
  ok(mixed.filter(e=>e.pellet).every(e=>e.diameter===Math.fround(body.diameter)));
  deepEqual(events(contact,{fall,time:frame.time}),hits);
  contact.dispose();
});

test('complete melting routes residual hail flux to rain without a solid impact',()=>{
  const contact=createWaterContact({groundAt:x=>x<0?-1:1});
  const {ground:hailBody}=hailJourney({...storm,freezing:4000});
  equal(hailBody.ice,0);
  deepEqual(events(contact,{fall:{hailBody,rain:5,hail:10}}),events(contact,{fall:{rain:15}}));
  contact.dispose();
});

test('the core and zero to six equal-mass chips retain the solid volume after film loss',()=>{
  const {ground:body}=hailJourney(storm);
  const counts=new Set();
  for(let speed=1;speed<=50;speed++){
    const response=contactResponse(body,false,speed,false,false,0,true,'rock');
    const hit=hailImpact(body,'rock',speed);
    const {coreDiameter,chipDiameter,fragments}=response;
    counts.add(fragments);
    equal(response.launch,hit.rebound);
    equal(response.fragmentSpeed,hit.fragmentSpeed);
    equal(fragments,hit.fragments);
    const iceVolume=body.diameter**3*Math.PI/6-body.water/1000;
    const density=body.ice/iceVolume;
    const mass=d=>density*Math.PI/6*d**3;
    ok(Math.abs(mass(coreDiameter)-hit.coreMass)<1e-14);
    ok(Math.abs(mass(chipDiameter)*fragments-hit.fragmentMass)<1e-14);
    if(!fragments)equal(chipDiameter,0);
  }
  deepEqual([...counts],[0,1,2,3,4,5,6]);
});

test('each sloping receiver uses its own material, normal speed, wetness and deformation',()=>{
  const {ground:body}=hailJourney(storm);
  const fall={hail:30,hailBody:body,east:1,south:0};
  const contact=createWaterContact({
    groundAt:(x,z,n)=>{n.set([.6,.8,0]);return 2;},
    materialAt:(x,z,floor,ny,snowy)=>{
      equal(floor,2);
      ok(Math.abs(ny-.8)<1e-6);
      equal(snowy,false);
      return x<0?'rock':'sand';
    }
  });
  const hits=events(contact,{fall,wetness:.25});
  const {debris,deformation}=contact.mesh.geometry.attributes;
  const speed=.8*body.speed-.6;
  const rock=contactResponse(body,false,speed,false,false,.25,true,'rock');
  const sand=contactResponse(body,false,speed,false,false,.25,true,'sand');
  ok(rock.fragments>0&&rock.compression>sand.compression);
  ok(sand.fragments===0&&sand.indentation>rock.indentation);
  ok(hits.some(h=>h.x<0)&&hits.some(h=>h.x>0));
  hits.forEach(({x,launch},i)=>{
    const hit=x<0?rock:sand;
    equal(debris.getX(i),hit.fragments);
    for(const [actual,expected] of [[launch,hit.launch],[debris.getY(i),hit.fragmentSpeed],
      [debris.getZ(i),hit.coreDiameter],[debris.getW(i),hit.chipDiameter],
      [deformation.getX(i),hit.compression],[deformation.getY(i),hit.indentation]])
      ok(Math.abs(actual-expected)<1e-6*Math.max(1e-10,expected));
  });
  equal(contact.mesh.children[0].visible,false);
  contact.dispose();
});

test('hard-ground returns outlive the splash history and stay fixed when seeking',()=>{
  const {ground:body}=hailJourney(storm);
  const fall={hail:50,hailBody:{...body,water:0,roughness:.1,speed:14}};
  const contact=createWaterContact({groundAt:()=>2,materialAt:()=>'rock'});
  const first=events(contact,{fall});
  ok(first.some(e=>e.age>.36&&e.age<2*e.launch/9.81));
  const {debris}=contact.mesh.geometry.attributes;
  const packet=i=>[debris.getX(i),debris.getY(i),debris.getZ(i),debris.getW(i)];
  const before=first.map((_,i)=>packet(i));
  events(contact,{fall,time:307});
  deepEqual(events(contact,{fall}),first);
  deepEqual(first.map((_,i)=>packet(i)),before);
  contact.dispose();
});

test('snow yields to a real stone while a deep pool bypasses the solid material',()=>{
  const {ground:body}=hailJourney(storm);
  const fall={hail:30,hailBody:body};
  const contact=createWaterContact({groundAt:()=>1});
  const snow=events(contact,{fall,snowy:true});
  const hit=hailImpact(body,'snow');
  ok(snow.every(e=>e.launch===Math.fround(hit.rebound)));
  equal(contact.mesh.geometry.attributes.deformation.getY(0),Math.fround(hit.indentation));
  equal(contact.mesh.geometry.attributes.debris.getX(0),0);
  contact.dispose();
  const pool=createWaterContact({groundAt:()=>1,depthAt:()=>.02,
    materialAt:()=>{throw Error('Submerged solid should not be queried');}});
  const hits=events(pool,{fall});
  ok(hits.every(e=>e.lake&&e.age<=.36));
  equal(pool.mesh.geometry.attributes.debris.getX(0),0);
  equal(pool.mesh.children[0].visible,true);
  pool.dispose();
});
