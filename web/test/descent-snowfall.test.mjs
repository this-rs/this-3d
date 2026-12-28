import {test} from 'node:test';
import {deepEqual,equal,notDeepEqual,ok} from 'node:assert/strict';
import {createSnowfall} from '../examples/descent/snowfall.js';

test('snow crystals and wrap distances are stable for each site without recurring as a single block',t=>{
  const views=[17,17,-43].map(seed=>createSnowfall({seed}));
  t.after(()=>views.forEach(v=>v.dispose()));
  const [a,b,c]=views.map(v=>v.mesh.geometry.attributes);
  equal(a.position.count,3400);
  equal(a.crystal.count,a.position.count);
  deepEqual(a.position.array,b.position.array);
  deepEqual(a.crystal.array,b.crystal.array);
  notDeepEqual(a.crystal.array,c.crystal.array);
  const periods=new Set();
  let powder=0,large=0;
  for(let i=0;i<a.crystal.count;i++){
    periods.add(a.crystal.getZ(i));
    if(a.crystal.getX(i)<.25)powder++;
    if(a.crystal.getX(i)>.8)large++;
  }
  ok(periods.size>240&&powder>3*large&&large>200);
});

test('the projected shutter uses the derivative of the same wind path at both deposition rates',t=>{
  const snow=createSnowfall();
  t.after(()=>snow.dispose());
  const {drift,wind,clock}=snow.mesh.material.uniforms;
  const rate=1/60000,eps=.0001;
  for(const time of [0,2.1,7.4,61]){
    snow.update(time-eps,rate,600);
    const before=drift.value.clone();
    snow.update(time+eps,rate,600);
    const speed=drift.value.clone().sub(before).divideScalar(2*eps);
    snow.update(time,300*rate,600);
    ok(snow.mesh.visible);
    equal(clock.value,time);
    ok(speed.distanceTo(wind.value)<1e-7);
    const point=drift.value.clone();
    snow.update(time,rate,600);
    deepEqual(drift.value,point);
  }
  snow.update(63,0,600);
  equal(snow.mesh.visible,false);
});

test('each aggregate and its liquid orbit share one water mass',t=>{
  const fall=createSnowfall();
  t.after(()=>fall.dispose());
  const {water,aggregate}=fall.mesh.geometry.attributes;
  for(let i=0;i<water.count;i++){
    const mass=h=>h.getW(i)*h.getX(i)**3*Math.PI/6;
    ok(Math.abs(mass(water)/mass(aggregate)-1)<5e-7);
    ok(water.getZ(i)>aggregate.getZ(i));
    ok(aggregate.getW(i)<917);
    ok(water.getY(i)<1&&water.getY(i)>aggregate.getY(i));
  }
});

test('magnification isolates physical diameters without changing the shader or weather population',t=>{
  const fall=createSnowfall(),{mesh}=fall,{geometry,material}=mesh;
  t.after(()=>fall.dispose());
  const {screen,hasScene,magnification,inspectRain,pixels}=material.uniforms;
  const frame={};
  fall.setScene(frame,1200,800);
  fall.inspect('rain',[1,3,5]);
  fall.update(1,0,500);
  equal(mesh.visible,true);
  equal(mesh.material,material);
  equal(mesh.geometry.instanceCount,1);
  equal(inspectRain.value,1);
  equal(pixels.value,500);
  equal(screen.value,frame);
  equal(hasScene.value,true);
  const {water}=mesh.geometry.attributes;
  deepEqual([0,1,2].map(i=>Math.round(1000*water.getX(i))),[1,3,5]);
  ok(water.getY(2)<water.getY(0));
  const large=magnification.value;
  fall.setScene(null,240,160);
  ok(magnification.value<large);
  equal(hasScene.value,false);
  fall.inspect('snow',8);
  equal(inspectRain.value,0);
  equal(mesh.geometry.attributes.position.count,1);
  fall.inspect(null);
  fall.update(1,0,500);
  equal(mesh.visible,false);
  equal(mesh.geometry,geometry);
  equal(mesh.material,material);
});

test('the loupe shares ice growth and seeded variation with the falling population',t=>{
  const fall=createSnowfall({seed:82}),{mesh}=fall;
  t.after(()=>fall.dispose());
  const {growth,inspectHail,pellets,liquid}=mesh.material.uniforms;
  const front={rain:2,snow:4,hail:1,east:0,south:0,aggregation:.77,rime:.16};
  const {hailstone,aggregate}=mesh.geometry.attributes;
  for(let i=0;i<hailstone.count;i++){
    ok(hailstone.getZ(i)>aggregate.getZ(i)&&hailstone.getW(i)>aggregate.getW(i));
  }
  fall.inspect('snow',[6,6,6]);
  const crystals=mesh.geometry.attributes.crystal.array;
  notDeepEqual(crystals.slice(1,4),crystals.slice(5,8));
  fall.update(2,7,500,front);
  deepEqual(growth.value.toArray(),[.77,.16]);
  ok(liquid.value>0&&pellets.value>0&&liquid.value+pellets.value<1);
  fall.inspect('hail',[6,10,16]);
  equal(inspectHail.value,1);
  const h=mesh.geometry.attributes.hailstone;
  deepEqual([0,1,2].map(i=>Math.round(h.getX(i)*1000)),[6,10,16]);
  fall.inspect('snow',[6,6,6]);
  equal(inspectHail.value,0);
  deepEqual(mesh.geometry.attributes.crystal.array,crystals);
  fall.inspect(null);
  fall.update(3,6,500,{...front,hail:0});
  equal(pellets.value,0);
});
