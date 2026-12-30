import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {lunarSky,observerFrame} from '../src/lunar-sky.js';
import {solarAtTime} from '../src/solar-position.js';
import {lightSpectrum} from '../src/light-spectrum.js';
import {orbitHeight} from '../examples/descent/site.js';
import {waterMoon,broadMoon,waterGlint,lunarSlope} from '../examples/descent/water-moon.js';
import {softwareRenderer} from '../examples/descent/software-renderer.js';

const sun=solarAtTime(1.5,1),source=waterMoon(1,1.5,sun);
const basis=observerFrame(28.10174,-21.08218);
const sky=lunarSky(1,1.5,basis,sun);
const up=basis.slice(3,6),down=up.map(v=>-v);

test('a remote sea has its own Moon, phase, atmosphere and terminator',()=>{
  const rgb=new Float64Array(3);
  ok(sky.moon[1]>.99999&&sky.fraction>.99);
  ok(broadMoon(rgb,source,sun,...up,...down,.1));
  const flux=sky.moonlight*waterGlint(1,1,1,1,.1);
  const {lunarTint}=lightSpectrum(sky);
  for(let i=0;i<3;i++)ok(Math.abs(rgb[i]-flux*lunarTint[i])<1e-6);
  // The atmosphere under the observer cannot extinguish a distant
  // reflection, and a visible Moon cannot illuminate its antipode.
  equal(broadMoon(rgb,source,down,...down,...up,.1),false);
  equal(broadMoon(rgb,source,up,...up,...down,.1),false);
  equal(broadMoon(rgb,source,sun,...up,...up,.1),false);
  equal(waterMoon(89,5.9,solarAtTime(5.9,89)).power,0);
  ok(waterMoon(7,2,solarAtTime(2,7)).power<.35*source.power);
  deepEqual(waterMoon(0,24,solarAtTime(24,0)),waterMoon(1,0,solarAtTime(0,1)));
});

test('rough water broadens the track while reducing its peak',()=>{
  const calm=waterMoon(1,1.5,sun,'calm').wind;
  const storm=waterMoon(1,1.5,sun,'storm').wind;
  for(const rough of [w=>lunarSlope(w,.2),w=>.012+.1*w]){
    const glint=(wind,cosine)=>waterGlint(.84,.84,cosine,.9,rough(wind));
    ok(glint(calm,1)>glint(storm,1));
    ok(glint(calm,.975)<glint(storm,.975));
  }
  equal(waterGlint(0,.84,1,.9,.03),0);
  equal(waterGlint(.84,0,1,.9,.03),0);
});

test('a low Moon reddens the reflected beam and parallax moves it below the limb',()=>{
  const rgb=new Float64Array(3);
  const sample=(elevation)=>{
    const a=elevation*Math.PI/180;
    const source={positionKm:[384400*Math.cos(a),384400*Math.sin(a),0],power:1};
    const x=source.positionKm[0],y=source.positionKm[1]-6371,d=Math.hypot(x,y);
    return broadMoon(rgb,source,[0,-1,0],0,1,0,x/d,-y/d,0,.1);
  };
  ok(sample(90));
  const zenith=rgb[0]/rgb[2];
  ok(sample(10));
  ok(rgb[0]/rgb[2]>zenith*1.35);
  equal(sample(.5),false);
});

test('Canvas keeps a lunar return through the mesh, regional and orbital handovers',()=>{
  const render=softwareRenderer();
  const view={width:10,height:8,focal:480,time:0,waveTime:2,basis,solar:sun,sky};
  for(const floor of [1300,2900,5400,10800,12500,140000,1800000,orbitHeight]){
    const pixel=lunarSea=>new Uint8Array(render({...view,floor,lunarSea},3))[0];
    const bright=pixel(source),dark=pixel({...source,power:0});
    ok(bright>dark+4,`No lunar return at ${floor} m: ${bright} vs ${dark}`);
  }
  // Advecting the facets changes the glints even with cloud time
  // frozen and a cached terrain buffer. Returning restores the image.
  const at=waveTime=>new Uint8Array(render({...view,floor:12500,lunarSea:source,waveTime},3));
  const before=at(0),later=at(60);
  ok(later.some((v,i)=>Math.abs(v-before[i])>2));
  deepEqual(at(0),before);
});
