import {test} from 'node:test';
import {planetClimateAt} from '@this-rs/3d/explorer';
import {equal,deepEqual,ok,throws} from 'node:assert/strict';
import {Vector3} from 'three';
import {planetClimate} from '../src/planet-climate.js';
import {worldFrame} from '../examples/descent/world.js';
import {bakeForest} from '../examples/descent/forest.js';
import {createSoftwareBiome} from '../examples/descent/software-biome.js';

const sample=(lat,lon,...args)=>planetClimate(...worldFrame(lat,lon).basis.slice(3,6),...args);

test('both hemispheres have wet equatorial lowlands, dry subtropics and a second rainfall maximum',t=>{
  for(const sign of [-1,1]){
    const mean=lat=>{
      let rain=0,water=0,season=0,wood=0;
      for(let lon=-180;lon<180;lon+=5){
        const c=sample(sign*lat,lon,100);
        rain+=c.precipitation;
        water+=c.water;
        season+=c.seasonality;
        wood+=c.woodland;
      }
      t.diagnostic(sign*lat+'° at 100 m, 72 longitudes: '+Math.round(rain/72)+
        ' mm/yr, available water '+(water/72).toFixed(2)+', woodland suitability '+(wood/72).toFixed(2));
      return {rain:rain/72,water:water/72,season:season/72,wood:wood/72};
    };
    const equator=mean(0),desert=mean(27),temperate=mean(52),polar=mean(90);
    ok(equator.rain>2000&&desert.rain<320&&temperate.rain>800);
    ok(equator.water>.9&&desert.water<.22&&temperate.water>.8);
    ok(equator.season<.1&&temperate.season>.7);
    ok(equator.wood>.95&&desert.wood<.1&&polar.wood===0);
  }
});

test('thermal lapse, aspect, soil storage and erosion constrain growth continuously across the date line',()=>{
  const base=sample(-21,57,100),peak=sample(-21,57,1100);
  ok(Math.abs(base.temperature-peak.temperature-6.5)<1e-10);
  const dry=sample(-21,57,100,.1),wet=sample(-21,57,100,.9);
  ok(wet.water>dry.water&&wet.woodland>dry.woodland);
  const exposed=sample(-21,57,100,.5,.4),sheltered=sample(-21,57,100,.5,-.4);
  ok(sheltered.water>exposed.water&&sheltered.temperature<exposed.temperature);
  ok(sample(-21,57,100,.5,0,.8).water<base.water);
  ok(sample(-65,16,50).woodland>sample(-65,16,950).woodland);
  const west=sample(21,-180,70),east=sample(21,180,70);
  for(const key in west)ok(Math.abs(west[key]-east[key])<1e-9);
  // Longitudes in the same latitude band have different seasonal deficits.
  ok(sample(23,-11,100).water>sample(23,106.5,100).water+.3);
});

test('real stands change density, height, colour and family across climates and agree with software roots',t=>{
  const sun=new Vector3(.748,.36,-.567).normalize();
  function survey(lat,lon){
    const frame=worldFrame(lat,lon),cpu=createSoftwareBiome(frame);
    const {packed}=bakeForest(frame.height,sun,frame);
    const roots=new Map();
    let broad=0,height=0,grass=0,red=0,green=0;
    for(let i=0;i<packed.length;i+=16){
      if(Math.hypot(packed[i],packed[i+2])>95)continue;
      const family=Math.floor(.5+.5*packed[i+11]);
      roots.set(packed[i]+','+packed[i+2],[packed[i+3],family]);
      broad+=family===1;
      height+=packed[i+3];
    }
    const trees=roots.size;
    cpu.scatter(0,0,95,(x,z,y,h,type,seed,family)=>{
      if(type==='grass')grass++;
      if(type!=='pine')return;
      const key=Math.fround(x)+','+Math.fround(z);
      deepEqual(roots.get(key),[Math.fround(h),family]);
      roots.delete(key);
    });
    equal(roots.size,0);
    const pixel=[];
    for(let x=0;x<100;x++){
      cpu.shade(x,0,100,0,1,0,.03,0,pixel);
      red+=pixel[0];
      green+=pixel[1];
    }
    const mean=height/Math.max(1,trees);
    t.diagnostic('('+lat+', '+lon+'), 95 m radius: '+trees+' stems, '+broad+
      ' broadleaf, mean height '+mean.toFixed(2)+' m, soil R/G '+(red/green).toFixed(2));
    return {trees,broad,mean,grass,red,green};
  }
  const humid=survey(4,60),dry=survey(23,106.5),open=survey(-21,57),cool=survey(48,150.5);
  ok(humid.trees>600&&humid.broad>.85*humid.trees);
  ok(cool.trees>500&&cool.broad<.3*cool.trees);
  ok(dry.trees<20&&dry.grass<.3*humid.grass);
  ok(open.trees>100&&open.trees<.5*humid.trees&&open.mean<.9*humid.mean);
  ok(humid.green>1.2*humid.red&&dry.red>1.2*dry.green);
});

test('geographic samples expose the same annual water balance to the game',()=>{
  for(const [lat,lon] of [[4,60],[-21,57],[23,106.5],[48,150.5]]){
    const sample=planetClimateAt({lat,lon,altitude:100});
    const expected=planetClimate(...worldFrame(lat,lon).basis.slice(3,6),100);
    for(const key in expected)ok(Math.abs(sample[key]-expected[key])<1e-8,key);
  }
  for(const overrides of [{lat:91},{wet:NaN},{exposure:-2},{altitude:Infinity},{stress:1.1}])
    throws(()=>planetClimateAt({lat:0,lon:0,...overrides}),RangeError);
});
