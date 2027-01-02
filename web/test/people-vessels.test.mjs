import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {BufferGeometry,Float32BufferAttribute} from 'three';
import {skinVessels} from '../presentation/people-vessels.js';

function mesh(points){
  return new BufferGeometry().setAttribute('position',
    new Float32BufferAttribute(points.flat().map(mm=>mm/1000),3));
}

test('bind coordinates give repeatable, seam-independent skin values',()=>{
  const joint=[41,1493,16];
  const geometry=mesh([joint,[-41,1493,16],joint]);
  const data=skinVessels(geometry,'face');
  ok(data instanceof Float32Array);
  equal(data.length,6);
  deepEqual(data.slice(0,2),data.slice(4,6));
  deepEqual(skinVessels(geometry,'face'),data);
  deepEqual(skinVessels(geometry,'head'),data);
  deepEqual(skinVessels(geometry,'body'),data);
  deepEqual(skinVessels(geometry,'eyes'),new Float32Array(6));
});

test('both metacarpal branches converge at the wrist and fade across it',()=>{
  for(const sign of [-1,1]){
    const points=[];
    for(const [x,y,z] of [[234,811,42],[241,801,18]]){
      for(let i=0;i<=20;i++){
        const t=i/20;
        points.push([sign*(x+t*(240-x)),y+t*(857-y),z+t*(22-z)]);
      }
    }
    const field=skinVessels(mesh(points),'body');
    for(let i=0;i<points.length;i++)ok(field[2*i]>.43);
    const across=skinVessels(mesh([[240*sign,857,22],[240*sign,857,6]]),'body');
    ok(across[0]>.55);
    ok(across[2]<.1);
  }
});

test('absorption is regionally attenuated and distinct from capillary warmth',()=>{
  const regions=[
    ['body',[218,963,-5],.48,.8],['body',[81,96,-18],.27,.6],
    ['body',[83,1134,79],.1,.3],['face',[41,1493,16],.21,.4],
    ['face',[67,1650,48],.1,.27],['head',[66,1651,-29],.08,.22]
  ];
  for(const [region,point,min,max] of regions){
    const [vein,blood]=skinVessels(mesh([point]),region);
    ok(vein>=min&&vein<=max,`at ${point} got ${vein}`);
    ok(blood>=0&&blood<=1);
  }
  const [cheek,warm,forehead,cool]=skinVessels(mesh([[41,1605,92],[0,1670,105]]),'face');
  equal(cheek,0);
  equal(forehead,0);
  ok(warm>cool+.24);
});
