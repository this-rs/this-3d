// The same eye must see the same daylight while the old terrain previews
// the destination and once the new tangent frame takes over.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';
import {createOrbit} from './orbit.js';
import {flightClearance,radius} from './site.js';
import {worldFrame} from './world.js';

const origin=worldFrame(43,-71),progress=.125;
// Pan east by one flight clearance on the stereographic chart.
const x=flightClearance(progress),z=.31*x;
const site=origin.location(x,radius-(x*x+z*z)/(4*radius),z);
const orbit=createOrbit(origin);
orbit.focus(worldFrame(site.lat,site.lon));

const difference=await inBrowser(page=>page.evaluate(async({progress,site,pose})=>{
  const {view,worldFrame,gl}=window.fixture;
  const width=790,height=480,clock={time:0,weatherTime:0};
  function capture(active,aim){
    active.draw(progress,{...clock,aim});
    const pixels=new Uint8Array(width*height*4);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if(gl.isContextLost()||gl.getError())throw Error('Failed to read the flight image');
    return pixels;
  }
  view.resize(width,height);
  view.draw(progress,clock);
  const frame=worldFrame(site.lat,site.lon);
  const rotation=view.camera.quaternion.clone().fromArray(pose);
  const before=capture(view,{frame,rotation});
  const next=await view.travel(frame);
  try{
    next.resize(width,height);
    const after=capture(next);
    let sum=0,light=0;
    for(let i=0;i<before.length;i+=4){
      for(let j=i;j<i+3;j++){
        sum+=Math.abs(before[j]-after[j]);
        light+=Math.min(before[j],after[j]);
      }
    }
    if(!light)throw Error('Empty flight image');
    return sum/(width*height*3*255);
  }finally{next.dispose();}
},{progress,site,pose:orbit.pose.toArray()}),origin);

console.log('Mean absolute RGB difference across the site transfer',difference);
assert.ok(difference<.01,'Daylight changed when the preview became the active site');
