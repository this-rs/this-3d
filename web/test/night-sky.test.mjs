import {test} from 'node:test';
import {deepEqual,equal,notEqual,ok} from 'node:assert/strict';
import {Matrix3,Vector3} from 'three';
import {planets,stars} from '@this-rs/3d/celestial';
import {lunarSky,observerFrame} from '@this-rs/3d/lunar-sky';
import {createNightSky} from '@this-rs/3d/night-sky';
import {directionCell,nightFrame,stellarAtlas,side} from '../src/stellar-atlas.js';
import {drawDiscs} from '../examples/descent/software-light.js';
import {sightline} from '../examples/descent/observations.js';

const close=(a,b,tolerance=1e-12)=>ok(Math.abs(a-b)<tolerance,a+' vs '+b);
const basis=observerFrame(-23,-10);
const vector=a=>new Vector3().fromArray(a);

test('the cube atlas retains stellar energy and neighbours on both sides of seams',()=>{
  const {data,width,height}=stellarAtlas();
  equal(data.length,4*width*height);
  const cells=6*side*side;
  let next=cells;
  for(let i=0;i<cells;i++){
    equal(data[i*4],next);
    next+=data[i*4+1];
  }
  equal(Math.ceil(next/width),height);
  let faces=0;
  for(const {direction,color,magnitude} of stars){
    const star=vector(direction);
    const u=new Vector3(0,0,1).cross(star).normalize();
    const v=star.clone().cross(u);
    const centre=directionCell(...direction);
    const bins=new Set([centre]);
    // Extremal rays of the largest allowed PSF. Include diagonals to
    // straddle the less common corners shared by three cube faces.
    for(let i=0;i<8;i++){
      const angle=i*Math.PI/4;
      const ray=star.clone().addScaledVector(u,.01045*Math.cos(angle)).addScaledVector(v,.01045*Math.sin(angle));
      bins.add(directionCell(ray.x,ray.y,ray.z));
    }
    const [x,y,z]=direction.map(Math.fround);
    // Close binary components can share a quantised J2000 position.
    // Check their individual fluxes as well as their directions.
    const flux=Math.min(5,1.08*10**(-.3*magnitude));
    const packed=color.reduce((sum,c,i)=>sum+(Math.round(255*Math.sqrt(c*flux/5))<<(8*i)),0);
    for(const cell of bins){
      const face=Math.floor(cell/(side*side));
      if(face!==Math.floor(centre/(side*side)))faces|=1<<face;
      const start=data[4*cell],end=start+data[4*cell+1];
      let found=false;
      for(let j=4*start;j<4*end;j+=4){
        if(data[j]===x&&data[j+1]===y&&data[j+2]===z&&data[j+3]===packed){found=true;break;}
      }
      ok(found,'missing star in cell '+cell);
    }
  }
  equal(faces,63);
});

test('night uniforms track the observer, with an absolute globe rotation and separate textures',()=>{
  const sky=createNightSky(),other=createNightSky();
  const {nightMap,nightToEq,nightPositions,nightColours}=sky.uniforms;
  notEqual(nightMap.value,other.uniforms.nightMap.value);
  equal(nightMap.value.image.data,stellarAtlas().data);
  equal(other.uniforms.nightMap.value.image.data,stellarAtlas().data);
  const turn=new Matrix3().set(0,0,1,0,1,0,-1,0,0);
  for(const [d,h,site] of [[0,12,observerFrame(60,180)],[1,0,basis],[1245,18,observerFrame(-90,30)]]){
    sky.update(d,h,site);
    const current=nightFrame(d,h,site),targets=planets(d,h);
    deepEqual(sky.bodies,current.bodies);
    for(const rotation of [undefined,turn,turn,undefined]){
      sky.rotate(rotation);
      for(const [i,p] of sky.bodies.entries()){
        const ray=vector(p.direction);
        if(rotation)ray.applyMatrix3(rotation);
        close(ray.applyMatrix3(nightToEq.value).distanceTo(vector(targets[i].direction)),0);
        const pos=nightPositions.value[i],tint=nightColours.value[i];
        close(vector(pos.toArray()).distanceTo(vector(targets[i].direction)),0);
        equal(pos.w,p.radius);
        deepEqual(tint.toArray(),[...p.color,p.energy]);
      }
    }
  }
  let disposed=0;
  nightMap.value.addEventListener('dispose',()=>disposed++);
  sky.dispose();
  equal(disposed,1);
  other.dispose();
});

test('software sightlines resolve stars and planets, with horizon, daylight and occultation',()=>{
  const sky={...lunarSky(1,0,basis),night:nightFrame(1,0,basis),moonlight:0};
  const aim=id=>sightline(id,1,0,basis,sky);
  const sirius=aim('Sirius'),jupiter=aim('jupiter'),venus=aim('venus');
  const black=[0,0,0];
  function sample(ray,override={},space=false,focal=8000){
    const pixels=[17,0,0,0,91];
    drawDiscs(pixels,1,{...sky,...override},...ray,focal,space);
    equal(pixels[0],17);equal(pixels[4],91);
    return pixels.slice(1,4).map(x=>(x/255)**2);
  }
  const blue=sample(sirius),red=sample(aim('Betelgeuse'));
  ok(blue[2]>blue[0]&&blue[0]>1&&red[0]>2*red[2]);
  const offset=vector(sirius).add(new Vector3(.001,0,0)).normalize().toArray();
  ok(sample(offset,{},false,500)[2]>1);
  deepEqual(sample(offset),black);
  deepEqual(sample(sirius,{night:undefined}),black);
  ok(sample(jupiter)[0]>2);
  deepEqual(sample(venus),black);
  ok(sample(venus,{},true)[0]>4);
  const sun=[0,1,0];
  deepEqual(sample(sirius,{sun}),black);
  close(sample(sirius,{sun,solarEclipse:1})[2],.53*blue[2]);
  const washed=sample(sirius,{moonlight:1})[2];
  ok(washed>0&&washed<blue[2]/3);
  // Compare disc pixels with the night pass off. Neither a planet nor a
  // star may show through even a crescent's unilluminated hemisphere.
  for(const ray of [sirius,jupiter]){
    for(const override of [{moon:ray},{sun:ray,solarEclipse:1}]){
      for(const space of [true,false])
        deepEqual(sample(ray,override,space),sample(ray,{...override,night:undefined},space));
    }
  }
});
