import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {basinSpans,flatSnow,snowChart} from '../examples/descent/biome.js';
import {worldFrame} from '../examples/descent/world.js';
import {snowReflection} from '../examples/descent/stone.js';
import {radius} from '../examples/descent/site.js';

const sites=[[0,0],[90,0],[-90,0],[0,180],[53,68],[30,20],[35.264,45],[-49,-20.5],[-23,-162]];

test('flat snow follows the solar snowline and polar cap but excludes submerged ground',()=>{
  const warm=worldFrame(),cold=worldFrame(65,44);
  equal(flatSnow(warm,739),0);
  equal(flatSnow(warm,874),.5);
  equal(flatSnow(warm,1008),1);
  equal(flatSnow(cold,-3),0);
  equal(flatSnow(cold,10),1);
  for(const [lat,lon] of sites.slice(-2)){
    const site=worldFrame(lat,lon);
    equal(flatSnow(site,site.height(0,0)),1);
  }
});

test('the warm rain belt raises the snowline smoothly in fluvial uplands',()=>{
  const warm=worldFrame(4,151),glacier=worldFrame(-49,155);
  equal(flatSnow(warm,1800),0);
  equal(flatSnow(glacier,1800),1);
  equal(flatSnow(warm,3000),1);
  for(const height of [1200,1700,2200]){
    const east=flatSnow(worldFrame(4,180),height),west=flatSnow(worldFrame(4,-180),height);
    ok(Math.abs(east-west)<1e-10);
  }
});

const residual=t=>Math.abs(t-Math.round(t));
test('snow and regional charts stay anchored when the tangent frame moves, including across the date line',()=>{
  for(const [lat,lon] of sites){
    const origin=worldFrame(lat,lon),chart=snowChart(origin);
    deepEqual(chart,snowChart(worldFrame(lat,lon)));
    for(const [x,z] of [[.013,-.012],[21,12],[146,-207]]){
      const sag=(x*x+z*z)/(2*radius);
      const destination=origin.location(x,radius-sag/2,z);
      const next=snowChart(worldFrame(destination.lat,destination.lon));
      for(let i=0;i<3;i++){
        const shift=(x*origin.basis[i]+z*origin.basis[6+i]-sag*origin.basis[3+i])/(1+sag/(2*radius));
        ok(residual(chart.basinOrigin.value[i]+shift/basinSpans[i]-next.basinOrigin.value[i])<1e-6);
      }
      for(let k=0;k<4;k++){
        const d=x*chart.snowEast.value[k]+z*chart.snowSouth.value[k]-sag*chart.snowUp.value[k];
        const expected=chart.snowOrigin.value[k]+d/(1+sag/(2*radius));
        const period=[1,1,53,317][k];
        ok(residual((expected-next.snowOrigin.value[k])/period)<.000001);
      }
    }
  }
});

test('the two drift charts never reset together on the old rock and scrub periods',()=>{
  for(const [lat,lon] of sites){
    const chart=snowChart(worldFrame(lat,lon));
    for(const {value} of [chart.snowEast,chart.snowSouth]){
      for(const metres of [43,211,257]){
        ok(Math.max(...value.map(uv=>residual(uv*metres)))>.08);
      }
    }
  }
});

test('ice glints are directional and preserve the diffuse energy budget at normal incidence',()=>{
  const {exponent,peak,diffuse}=snowReflection;
  // With the sun at zenith the half angle is half the viewing angle.
  // Integrate reflected radiance over the hemisphere, weighted by cos θ.
  const lobe=cosine=>peak*((1+cosine)/2)**(exponent/2);
  ok(lobe(1)>diffuse);
  ok(lobe(Math.cos(Math.PI/18))<.02*diffuse);
  const steps=4096;
  let reflected=0;
  for(let i=0;i<steps;i++){
    const mu=(i+.5)/steps;
    reflected+=2*mu*lobe(mu)/steps;
  }
  ok(reflected>.005&&reflected+diffuse<=1);
});
