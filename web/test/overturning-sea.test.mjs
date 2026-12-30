import {test} from 'node:test';
import {equal,deepEqual,ok} from 'node:assert/strict';
import {Vector4} from 'three';
import {breakerLoad,createBreakers,throughWater} from '../src/breakers.js';
import {breakerMesh} from '../src/breaker-mesh.js';
import {oceanSpectrum,seaSpecification} from '../src/ocean.js';
import {createSurf,shoreSpectrum} from '../src/surf.js';
import {createCoastalFlow} from '../src/coastal-flow.js';

const flow={axis:[1,0],sample:()=>({offsetX:0,offsetZ:0,currentX:0,currentZ:0})};
const spec={kind:'water',id:'sea',size:[320,320],segments:152,windDirection:58,depth:12};

test('a folded tongue on the playable sea has an underside, an air pocket and moving water over it',()=>{
  const sea=createSurf('storm',seaSpecification(spec,'storm'),flow,null);
  const x=-84.97759094,z=21.59057526;
  const h=sea.sample(x,z,0).wave,field=sea.breakers;
  const bands=field.column(x,z,0,h);
  const [{top:face},{bottom,top,vx,vy,vz}]=bands;
  ok(bottom-face>.4&&top-bottom>.35);
  ok(Math.hypot(vx,vy,vz)>1);
  const dry=(bottom+face)*.5,wet=(bottom+top)*.5;
  equal(throughWater(bands,dry,h),face);
  equal(throughWater(bands,wet,h),top);
  equal(breakerLoad(bands,dry,.09).wet,0);
  equal(breakerLoad(bands,wet,.09).wet,1);
  equal(breakerLoad(bands,top,.09).wet,.5);
  const renderer=breakerMesh(field,{oceanChart:{value:new Vector4()}});
  renderer.update(0,x,4,z);
  const {geometry,visible}=renderer.mesh;
  ok(visible&&geometry.drawRange.count>0);
  const {normal,position}=geometry.attributes;
  const index=geometry.index.array;
  const intersections=[];
  for(let i=0;i<geometry.drawRange.count;i+=3){
    const a=index[i],b=index[i+1],c=index[i+2];
    const ax=position.getX(a),az=position.getZ(a);
    const ux=position.getX(b)-ax,uz=position.getZ(b)-az;
    const vx=position.getX(c)-ax,vz=position.getZ(c)-az;
    const det=ux*vz-uz*vx;
    if(Math.abs(det)<1e-8)continue;
    const u=((x-ax)*vz-(z-az)*vx)/det,v=(ux*(z-az)-uz*(x-ax))/det;
    if(u<0||v<0||u+v>1)continue;
    const y=attribute=>(1-u-v)*attribute.getY(a)+u*attribute.getY(b)+v*attribute.getY(c);
    intersections.push([y(position),y(normal)]);
  }
  for(const height of [top,bottom])ok(intersections.some(([y])=>Math.abs(y-height)<.0001));
  ok(intersections.some(([,n])=>n<0));
  renderer.update(5,0,1000,0);
  equal(renderer.mesh.visible,false);
  field.column(0,0,4,0);
  deepEqual(field.column(x,z,0,h),bands);
  renderer.dispose();
});

test('the inexpensive crest probe has the same phases, convergence and shoaling as the full contact',()=>{
  const coast=createCoastalFlow({width:64,size:32,height:x=>.16*x-4});
  for(const name of ['calm','swell','storm']){
    const sea=oceanSpectrum(name,flow);
    const field=shoreSpectrum(sea,coast,flow);
    if(name==='calm')equal(createBreakers(field),null);
    for(const x of [-18,0,18,24]){
      const full=field.sample(x,3,4,undefined,1.3);
      const fast=field.sample(x,3,4,{wave:0},1.3,coast.sampleBed(x,3));
      for(const key of ['wave','compression','breaking'])equal(fast[key],full[key]);
    }
  }
});
