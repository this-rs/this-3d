import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {worldFrame} from '../examples/descent/world.js';
import {groundRenderer,groundHeight} from '../examples/descent/software-ground.js';
import {drawDiscs} from '../examples/descent/software-light.js';

function eye(x,z,clearance,pitch,yaw=0){
  const y=Math.max(0,worldFrame().height(x,z))+clearance;
  return {lat:0,lon:0,x,z,y,pitch,yaw};
}

test('footing follows the same tangent chart after moving or changing hemispheres',()=>{
  for(const frame of [worldFrame(),worldFrame(-49,-20.5),worldFrame(56,171)]){
    for(const [x,z] of [[-.42,-6],[0,-39],[128,-640],[0,0]])
      equal(groundHeight(frame,x,z),frame.height(x,z));
  }
});

test('no sky holes at nadir, even after a ring shift, and sky rays use the shared weather',()=>{
  let rays=0;
  const render=groundRenderer({
    setTime(t){equal(t,4);},
    trace(x,y,z,a,b,c,range,angle,out){
      ok(Math.abs(Math.hypot(a,b,c)-1)<1e-10);
      ok(angle>0&&range===Infinity);
      rays++;
      out.set([0,0,0,1]);
    },
  });
  const view={width:37,height:25,focal:48,time:4};
  for(const h of [1600,38,1.7]){
    view.ground=eye(-3.4,1.2,h,-Math.PI/2);
    for(let id=0;id<4;id++){
      const pixels=new Uint8ClampedArray(render(view,id));
      equal(pixels.length,37*25*4);
      for(let k=3;k<pixels.length;k+=4)equal(pixels[k],255);
    }
  }
  equal(rays,0);
  view.ground=eye(0,0,1.7,.64);
  render(view,0);
  ok(rays>0);
});

test('a water view animates and reproduces exactly after moving and reusing a transferred buffer',()=>{
  const render=groundRenderer({setTime(){},trace(){throw Error('sky below water');}});
  const view={width:49,height:33,focal:63,time:2,ground:eye(0,-50,.42,-.8)};
  const first=new Uint8ClampedArray(render(view,3));
  const out=render({...view,time:3},3);
  const moving=new Uint8ClampedArray(out);
  ok(first.some((v,i)=>Math.abs(v-moving[i])>1));
  render(view,3,out);
  deepEqual(moving,first);
  render({...view,ground:eye(82,-257,112,-Math.PI/2)},3,out);
  equal(render(view,3,out),out);
  deepEqual(new Uint8ClampedArray(out),first);
});

test('the software sky resolves the Moon across quadrants, behind clouds, on the same solar clock',()=>{
  let transmission=1;
  const render=groundRenderer({
    setTime(){},trace(...args){args.at(-1).set([0,0,0,transmission]);},
  });
  const view={width:32,height:32,focal:2800,time:0,ground:eye(0,0,50,Math.PI/2)};
  const sky={moon:[0,1,0],moonRadius:.0048,sunRadius:.0048,moonlight:0,lunarEclipse:0,solarEclipse:0};
  function pixel(id,sun,extra={}){
    const bytes=new Uint8ClampedArray(render({...view,sky:{...sky,sun,...extra}},id));
    const k=4*(31*32+(id===1?6:25));
    return bytes.slice(k,k+3);
  }
  const east=[1,0,0],west=[-1,0,0],up=[0,1,0],down=[0,-1,0];
  ok(pixel(1,east)[0]>pixel(0,east)[0]+100);
  ok(pixel(0,west)[0]>pixel(1,west)[0]+100);
  ok(pixel(1,down)[0]>200);
  const red=pixel(1,down,{lunarEclipse:1});
  ok(red[0]>red[2]&&red[0]<100);
  // The planet-centred position sets the side in shadow even for the
  // same apparent Moon direction and the same total area in shadow.
  const eclipse=(id,offset,coverage)=>pixel(id,down,{positionKm:[offset,380000,0],lunarEclipse:coverage});
  deepEqual(eclipse(0,4560,.46),red);
  deepEqual(eclipse(1,-4560,.46),red);
  ok(eclipse(1,4560,.46)[1]>red[1]+50);
  deepEqual(eclipse(0,-4560,.46),eclipse(1,4560,.46));
  // Penumbral dimming precedes first contact with the umbra.
  ok(eclipse(0,6500,0)[1]<eclipse(1,6500,0)[1]-50);
  ok(pixel(1,up,{solarEclipse:1})[0]<65);
  transmission=0;
  ok(pixel(1,down).every(v=>v===0));
});

test('the software corona surrounds the limb during totality and leaves the centre dark',()=>{
  const sky={sun:[0,1,0],moon:[0,1,0],sunRadius:.0046,moonRadius:.0048,lunarEclipse:0};
  function red(angle,solarEclipse){
    const rgb=[0,0,0];
    drawDiscs(rgb,0,{...sky,solarEclipse},Math.sin(angle),Math.cos(angle),0,10000);
    return rgb[0];
  }
  equal(red(0,1),0);
  equal(red(.005,.9),0);
  ok(red(.005,1)>60&&red(.005,1)>red(.01,1));
});
