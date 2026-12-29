// From engine, with dependencies installed in both web directories:
// node web/examples/descent/check-ground-profile.mjs --root=/tmp/old/engine --out=/tmp/before
// node web/examples/descent/check-ground-profile.mjs --poses=/tmp/before --out=/tmp/after
// Optional: --site=roche,terre,sable,herbe,neige (default all), --gpu,
// --height=0.22 (metres vertically above ground), --angle=9 (degrees below
// the local slope). Replay uses the original absolute eye and orientation.
import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

const string={type:'string'};
const {values:{root,out,poses,site='all',height,angle}}=parseArgs({options:{
  root:string,out:string,poses:string,site:string,height:string,angle:string,gpu:{type:'boolean'},
}});
const lift=Number(height??.22),dip=Number(angle??9);
assert.ok(out,'Specify --out=<directory>');
assert.ok(!poses||resolve(out)!==resolve(poses),'Choose a separate output directory for replay');
assert.ok(!poses||(height===undefined&&angle===undefined),'Replay already defines the eye and angle');
assert.ok(lift>=.15&&lift<=.30&&dip>0&&dip<=30,'Use --height=0.15…0.30 and --angle=1…30');

const engine=resolve(root??resolve(import.meta.dirname,'../../..'));
const source=file=>pathToFileURL(resolve(engine,'web/examples/descent',file));
const {inBrowser}=await import(source('harness.mjs'));
const {route}=await import(source('site.js'));
const landing=route(1);
// Fixed stations beyond the smooth landing disk. Look along the centre
// of the footpath, across the beach and up the rock face respectively.
const home={lat:0,lon:0,solarHour:12,solarDay:80};
const cases={
  roche:{location:{lat:-49.19686,lon:-29.55858,solarHour:13,solarDay:355},x:0,z:-4,yaw:0},
  terre:{location:home,x:1,z:-4.5,yaw:0},
  sable:{location:home,x:-10.4,z:-31.8,yaw:-.42},
  herbe:{location:home,x:3.1,z:-4.9,yaw:0},
  neige:{location:{lat:-49,lon:-20.5,solarHour:12.8,solarDay:355},x:0,z:-4,yaw:0},
};
const names=site==='all'?Object.keys(cases):site.split(',');
for(const name of names)assert.ok(Object.hasOwn(cases,name),'Unknown site '+name);
mkdirSync(out,{recursive:true});

for(const name of names){
  const before=poses?JSON.parse(readFileSync(resolve(poses,name+'.json'),'utf8')):null;
  const {location,x,z,yaw}=cases[name];
  if(before){
    assert.equal(before.site,name);
    assert.deepEqual(before.location,location);
    assert.deepEqual([before.eye.x,before.eye.z,before.eye.yaw],[x,z,yaw]);
    assert.ok(Number.isFinite(before.eye.y)&&Number.isFinite(before.eye.pitch));
  }
  const {gpu,png,...report}=await inBrowser(async(page,gpu)=>{
    const data=await page.evaluate(({x,z,yaw,lift,dip,landing,replay})=>{
      const {view,canvas,gl}=window.fixture;
      const width=960,height=540;
      view.resize(width,height);
      if(gl.drawingBufferWidth!==width||gl.drawingBufferHeight!==height)
        throw Error('Unexpected framebuffer size');
      // These are collision heights, independent of lighting and texture
      // normals. Subtract the best-fit line to remove the overall grade.
      const stepM=1/32;
      const heightsM=Array.from({length:41},(_,i)=>
        view.groundAt(x-i*stepM*Math.sin(yaw),z-i*stepM*Math.cos(yaw)));
      if(!heightsM.every(Number.isFinite))throw Error('Missing ground');
      const mean=a=>a.reduce((s,n)=>s+n,0)/a.length;
      const mid=(heightsM.length-1)/2,avg=mean(heightsM);
      const slope=mean(heightsM.map((h,i)=>(h-avg)*(i-mid)))/
        (stepM*mean(heightsM.map((_,i)=>(i-mid)**2)));
      const residual=heightsM.map((h,i)=>h-avg-(i-mid)*stepM*slope);
      const profile={stepM,heightsM,slope,rmsMm:1000*Math.sqrt(mean(residual.map(h=>h*h))),
        rangeMm:1000*(Math.max(...residual)-Math.min(...residual))};
      const y=replay?.y??heightsM[0]+lift;
      const pitch=replay?.pitch??Math.atan(slope)-dip*Math.PI/180;
      if(!(y>0&&y>heightsM[0]))throw Error('Eye below surface');
      const look={x,z,yaw:yaw-landing.yaw,pitch:pitch-landing.pitch,footContact:false,
        observer:'human',thirdPerson:false,time:0,elapsed:0,weatherTime:0,fallTime:0,snowTime:0,faunaTime:0};
      // draw() places the human eye at walking height. Lower only the
      // exposed Three.js camera for this draw, respecting the reflected
      // pass. Physics, waterline checks and LOD still use the walker.
      const {camera}=view,position=camera.position;
      const original=Object.getOwnPropertyDescriptor(position,'y');
      let cameraY=position.y,frame;
      Object.defineProperty(position,'y',{configurable:true,enumerable:true,
        get:()=>cameraY,set:value=>{cameraY=value<0?-y:y;}});
      try{frame=view.draw(1,look);}
      finally{Object.defineProperty(position,'y',{...original,value:cameraY});}
      const {calls,triangles,under,split,growing,snowy,eyeY}=frame;
      if(!calls||!triangles||under||split)throw Error('Missing dry surface draw');
      const eye={x:position.x,y:position.y,z:position.z,yaw:camera.rotation.y,pitch:camera.rotation.x};
      if([eye.x-x,eye.y-y,eye.z-z,eye.yaw-yaw,eye.pitch-pitch].some(d=>!(Math.abs(d)<1e-7)))
        throw Error('Camera pose mismatch');
      // Read the default framebuffer before returning to the event loop.
      const png=canvas.toDataURL('image/png');
      if(gl.isContextLost()||gl.getError()||!png.startsWith('data:image/png;base64,'))
        throw Error('Missing WebGL capture');
      return {width,height,eye,clearanceM:y-heightsM[0],walkerEyeM:eyeY,
        dipDegrees:(Math.atan(slope)-pitch)*180/Math.PI,profile,calls,triangles,growing,snowy,png};
    },{x,z,yaw,lift,dip,landing,replay:before?.eye});
    return {...data,gpu};
  },location);
  if(before){
    const previous=before.profile;
    assert.equal(previous.stepM,report.profile.stepM);
    assert.equal(previous.heightsM.length,report.profile.heightsM.length);
    const delta=report.profile.heightsM.map((h,i)=>1000*(h-previous.heightsM[i]));
    report.change={from:resolve(poses,name+'.json'),maxAbsMm:Math.max(...delta.map(Math.abs)),
      rmsMm:Math.sqrt(delta.reduce((s,d)=>s+d*d,0)/delta.length)};
  }
  const file=resolve(out,name);
  writeFileSync(file+'.png',Buffer.from(png.split(',')[1],'base64'));
  writeFileSync(file+'.json',JSON.stringify({site:name,engine,location,gpu,...report},null,2)+'\n');
  console.log(file,{eye:report.eye,clearanceM:report.clearanceM,rmsMm:report.profile.rmsMm,
    rangeMm:report.profile.rangeMm,change:report.change});
}
