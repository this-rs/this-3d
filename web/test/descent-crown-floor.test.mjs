import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Group} from 'three';
import {bakeMeadow,createMeadow} from '../examples/descent/meadow.js';

test('fallen blades cross the soil and stay inside the existing ribbon bound',t=>{
  const group=new Group(),meadow=createMeadow(group,()=>0,{}, {x:0,y:1,z:0});
  t.after(()=>{
    meadow.dispose();
    for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}
  });
  const {fallen,position}=group.children[0].geometry.attributes;
  equal(fallen.count,position.count);
  let buried=0;
  for(let i=0;i<fallen.count;i++){
    const h=fallen.getY(i);
    if(h<0)buried++;
    ok(h<.05);
    ok(Math.hypot(fallen.getX(i),h,fallen.getZ(i))<.45);
  }
  ok(buried>fallen.count*.15&&buried<fallen.count*.6);
});

test('crown competition changes both meadow bands locally without displacing any roots',()=>{
  const sun={x:.6,y:.8,z:0},height=()=>42;
  const habitat={warmth:.58,moisture:()=>.7,grass:()=>1};
  // Hold direct light fixed. Every 4 m crown straddles four grid cells,
  // including negative coordinates, with open ground between crowns.
  const trees=[],local=[];
  for(let z=-27;z<=18;z+=9)for(let x=-27;x<=27;x+=9){
    trees.push(x,42,z,12.5,1,0,1,1,1,0,0,0,1,1,1,0);
    local.push(x,z,4,.89);
  }
  const bake=(roots,crowns)=>bakeMeadow(height,{light:()=>1,stamp(){},crowns},
    sun,{roots},317,height,habitat);
  const open=bake(),forest=bake(Float32Array.from(trees));
  deepEqual(forest,bake(undefined,local));
  for(let layer=0;layer<2;layer++){
    const a=open[layer].data,b=forest[layer].data;
    equal(a.length,b.length);
    const cores=[0,0,0,0],litter=[0,0,0,0];
    let flowers=0,ferns=0,before=0;
    for(let i=0;i<a.length;i+=12){
      for(let j=0;j<7;j++)equal(a[i+j],b[i+j]);
      const x=a[i],z=a[i+2];
      const dx=x-9*Math.max(-3,Math.min(3,Math.round(x/9)));
      const dz=z-9*Math.max(-3,Math.min(2,Math.round(z/9)));
      const d=Math.hypot(dx,dz),tile=Math.floor(b[i+11])%16,old=Math.floor(a[i+11])%16;
      if(d>4){
        for(let j=7;j<12;j++)equal(a[i+j],b[i+j]);
        if(tile>=12)flowers++;
      }else if(d<1.6){
        const quadrant=(dx<0?1:0)+(dz<0?2:0);
        cores[quadrant]++;
        if(tile===3)litter[quadrant]++;
      }else if(d<2.8){
        if(tile===4||tile===5)ferns++;
        if(old===4||old===5)before++;
      }
    }
    ok(cores.every((n,i)=>n>0&&litter[i]>.3*n));
    ok(ferns>3*before);
    ok(flowers>0);
  }
});
