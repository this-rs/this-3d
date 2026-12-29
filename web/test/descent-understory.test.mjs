import {test} from 'node:test';
import {deepEqual,equal,notDeepEqual,ok} from 'node:assert/strict';
import {Group,MathUtils} from 'three';
import {plantCopse} from '../examples/descent/copse.js';
import {createGroundPlan} from '../examples/descent/ground-plan.js';
import {bakeMeadow,createMeadow} from '../examples/descent/meadow.js';

const sun={x:.6,y:.8,z:0};

function meadow(damp,warmth,light,grade=0){
  const ground=(x,z,n)=>{
    if(n)n.set([-grade,1,0]);
    return 40;
  };
  const shade={light:()=>light,stamp(){}};
  const habitat={warmth,moisture:()=>damp,grass:()=>1};
  return bakeMeadow(ground,shade,sun,null,317,ground,habitat).map(({data})=>{
    let herbs=0,straw=0,red=0,green=0,scale=0;
    for(let i=0;i<data.length;i+=12){
      const tile=Math.floor(data[i+11])%16;
      if(tile===4||tile===5)herbs++;
      if(tile>=8&&tile<=10)straw++;
      red+=data[i+8];
      green+=data[i+9];
      scale+=data[i+7];
    }
    return {count:data.length/12,herbs,straw,tone:red/green,scale:scale*12/data.length};
  });
}

test('both meadow bands vary by light, drainage and climate without resampling the roots',()=>{
  const cool=meadow(.89,.22,.28),open=meadow(.89,.22,1);
  const dry=meadow(.08,.92,1),bank=meadow(.89,.22,.28,.59);
  for(let i=0;i<2;i++){
    equal(cool[i].count,open[i].count);
    equal(cool[i].count,bank[i].count);
    ok(cool[i].herbs>2*open[i].herbs);
    ok(bank[i].scale<cool[i].scale);
    ok(dry[i].tone>cool[i].tone);
    ok(dry[i].straw>cool[i].straw);
  }
});

test('fern and rosette tufts filter to olive green and fit the existing blade culling bounds',t=>{
  const group=new Group(),plants=createMeadow(group,()=>0,{},sun);
  t.after(()=>{
    plants.dispose();
    for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}
  });
  equal(group.children.length,2);
  const [leaves,fringe]=group.children;
  const {width,data}=fringe.material.uniforms.herbs.value.image,n=width/4;
  for(const tile of [4,5]){
    let red=0,green=0,blue=0,coverage=0;
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const k=4*((j+n)*width+(tile%4)*n+i);
      red+=data[k];green+=data[k+1];blue+=data[k+2];coverage+=data[k+3];
    }
    // Mips average premultiplied attributes, not the colours of bare pixels.
    ok(coverage>0&&green>red&&red>1.5*blue);
  }
  const {position,rosette}=leaves.geometry.attributes;
  equal(rosette.count,position.count);
  for(const reach of [0,.71])for(let i=0;i<rosette.count;i++){
    const h=rosette.getY(i),y=h*(1+reach*(1+2.2*MathUtils.smoothstep(h,.15,.26)));
    const gust=Math.hypot(.19,.061)*1.35*Math.max(0,y)**2;
    const radius=Math.hypot(rosette.getX(i),rosette.getZ(i))+gust;
    ok(Math.hypot(radius,y)<.46+.79*reach);
  }
});

function bush(habitat,turn=0,slope=.79){
  const site={x:4,z:-7,h:2.6,seed:3197,turn,down:.55,slope,habitat};
  const plan=createGroundPlan();
  const finish=plantCopse({mapSite:{},sites:{aspen:[site]},height:()=>32,sun,
    shade:{project:()=>()=>{},stamp(){}},canopy:{cast(){},receiver:()=>0},limb(){},tree(){throw Error('a thicket is not a tree');},plan});
  return {finish,ground:[0,.1,.4].map(d=>plan.gap(4+d,-7))};
}

test('leaf habit and crown respond to stress and light without adding geometry or changing collisions',()=>{
  const wet=bush({leaf:.96,damp:.9,vigor:.93,stress:.02,cover:.7,warmth:.3});
  const dry=bush({leaf:.04,damp:.1,vigor:.25,stress:.94,cover:.1,warmth:.9});
  const a=wet.finish([1]),b=dry.finish([1]),shade=wet.finish([.16]);
  // Both take the same place on the ground, and only that of their stems.
  deepEqual(wet.ground,dry.ground);
  ok(wet.ground[0]<0&&wet.ground[1]<.05&&wet.ground[2]>.3);
  deepEqual(a.index,b.index);
  deepEqual(a.anchor,b.anchor);
  notDeepEqual(a.position,b.position);
  const broad=data=>data.open.reduce((n,x,i)=>i%2?n+x:n,0);
  ok(broad(a)>broad(b));
  ok(a.tint[0]<b.tint[0]&&a.tint[1]>b.tint[1]);
  ok(shade.tint[0]<a.tint[0]&&shade.tint[2]>a.tint[2]);
  deepEqual(wet.finish([1]),a);
});

test('the downhill crown lobe rotates with the chart, independent of landing orientation',()=>{
  const habitat={cover:.56,stress:.3},angle=.82;
  const a=bush(habitat).finish([1]),b=bush(habitat,angle).finish([1]);
  notDeepEqual(a.position,bush(habitat,0,0).finish([1]).position);
  deepEqual(a.open,b.open);
  for(let i=0;i<a.position.length;i+=3){
    const x=a.position[i]-4,z=a.position[i+2]+7;
    ok(Math.abs(b.position[i]-4-x*Math.cos(angle)+z*Math.sin(angle))<2e-6);
    equal(a.position[i+1],b.position[i+1]);
    ok(Math.abs(b.position[i+2]+7-x*Math.sin(angle)-z*Math.cos(angle))<2e-6);
  }
});
