import test from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {DataUtils,HalfFloatType} from 'three';
import {shelfMap} from '../presentation/sea-floor.js';

const shelf=shelfMap();
const {width,height,data}=shelf.image;
const half=DataUtils.fromHalfFloat;

test('the seabed atlas respects the ray tracer limits',()=>{
  equal(shelf.type,HalfFloatType);
  equal(width,height);
  for(let i=0;i<data.length;i+=4){
    const x=half(data[i]),z=half(data[i+1]),albedo=half(data[i+2]),depth=half(data[i+3]);
    // Rays skip the water above 1.25 m and stop on the 80 m basin.
    ok(depth>=1.25&&depth<=80);
    ok(albedo>=0&&albedo<=1);
    ok(x*x+z*z<=1.001); // allow a half-float rounding step
    if(depth===80)ok(x===0&&z===0);
  }
});

// Probe the atlas in world metres using the same reciprocal projection
// as shelfUV. Sample texel centres nearest to each bearing.
function index(x){
  const u=Math.abs(x)<=6?x/24:Math.sign(x)*(.5-1.5/Math.abs(x));
  return Math.floor((u+.5)*width);
}

test('channels pass between shallow spurs into the open basin',()=>{
  let reef=0,channel=0,widestReef=0,widestChannel=0;
  for(let angle=-90;angle<90;angle++){
    const a=angle*Math.PI/180;
    const depth=r=>half(data[4*(index(r*Math.sin(a))+width*index(-r*Math.cos(a)))+3]);
    ok(depth(6)<5);
    reef=depth(28)<6?reef+1:0;
    channel=depth(22)>7&&depth(28)>10&&depth(34)>14?channel+1:0;
    widestReef=Math.max(widestReef,reef);
    widestChannel=Math.max(widestChannel,channel);
    equal(depth(65),80);
  }
  // A continuous annular ridge blocks every channel. Require both types
  // of terrain over multiple adjacent texels, not a single outlier.
  ok(widestReef>=10,'missing shallow reef');
  ok(widestChannel>=10,'reef closes off the deeper channels');
});
