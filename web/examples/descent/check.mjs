// Render both sides of every mesh handoff and compare with unculled
// references. This is intentionally separate from the timing harness.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';
import {grid,route,fov,selectTerrain} from './site.js';
import {views} from './views.js';

const width=704,height=396,focal=height*.5/Math.tan(fov*Math.PI/360);
const transitions=[];
for(let level=grid.levels-1;level>0;--level) {
  let a=0,b=1;
  for(let i=0;i<48;i++) {
    const t=(a+b)/2;
    if(selectTerrain(route(t).clearance,focal).level>=level)a=t;
    else b=t;
  }
  transitions.push({level,t:(a+b)*.5});
}

const summary=await inBrowser(async(page,gpu)=>{
  assert.equal(await page.evaluate(()=>window.fixture.gl.getContextAttributes().alpha),false,
    'MSAA foliage coverage must not be composited a second time over the page');
  const result=await page.evaluate(({width,height,transitions,views})=>{
    const {view,gl}=window.fixture;
    view.resize(width,height);
    const pixels=width*height;
    function frame(t,options={}) {
      const stats=view.draw(t,options),rgba=new Uint8Array(4*pixels);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      return {stats,rgba};
    }
    function compare(a,b) {
      let total=0,large=0,max=0;
      for(let i=0;i<4*pixels;i+=4) {
        let delta=0;
        for(let j=i;j<i+3;j++) {
          const d=Math.abs(a.rgba[j]-b.rgba[j]);
          delta=Math.max(delta,d);
          total+=d;
        }
        max=Math.max(max,delta);
        if(delta>16)large++;
      }
      return {mean:total/(3*pixels),max,over16:large/pixels};
    }
    const seams=transitions.map(({t,level})=>{
      const a=frame(t-1e-10),b=frame(t+1e-10);
      if(a.stats.level!==level || b.stats.level!==level-1)throw Error('Missing transition '+level);
      return {level,...compare(a,b)};
    });
    const shots=[0,.12,.27,.39,.5,.61,.725,.814,.92,1];
    const walks=[
      views.sun,views.glade,views.wall,
      {x:1,z:-15,pitch:-.24},{x:17,z:-8,yaw:-1.57,pitch:-.18},
      {x:-2.6,z:-2.8,yaw:.45,pitch:.2},{x:1,z:-18},{yaw:.58,pitch:.16},
      {x:17,z:-8,yaw:-1.57,pitch:.1},
      {x:-2,z:-1.6,yaw:.45,pitch:-.42},{z:-4.8,pitch:-1.2},{yaw:Math.PI},
    ];
    const angles=shots.concat([.1,.55,.72,1]);
    const culling=angles.concat(walks.map(()=>1)).map((t,i)=>{
      const look=walks[i-angles.length]??(i<shots.length ? {} : {yaw:i*1.72,pitch:-.27});
      const a=frame(t,look), b=frame(t,{...look,cull:false});
      return {t,look,triangles:a.stats.triangles,all:b.stats.triangles,...compare(a,b)};
    });
    const first=frame(1);
    frame(0);
    const seek=compare(first,frame(1));
    const bank=frame(1,{z:-12});
    const breeze=frame(1,{z:-12,time:1.15});
    frame(1,{yaw:1.5});
    const fresh=frame(1,{z:-12,time:1.15});
    const wind={motion:compare(bank,breeze),cached:compare(breeze,fresh),
      coldCalls:fresh.stats.calls,warmCalls:breeze.stats.calls};
    function skyMotion(t,look) {
      const first=frame(t,look);
      // A detour at the same time leaves a valid mirror under a new
      // pose key. The next weather tick must refresh that mirror too.
      if(t===1){frame(.44);frame(t,look);}
      const live=frame(t,{...look,weatherTime:120});
      frame(t,{...look,yaw:1.55,weatherTime:200});
      const fresh=frame(t,{...look,weatherTime:120});
      const back=frame(t,look);
      return {motion:compare(first,live),rebuilt:compare(live,fresh),
        replay:compare(first,back),savedCalls:fresh.stats.calls-live.stats.calls};
    }
    const weather={flight:skyMotion(.44,{}),shore:skyMotion(1,{z:-12,pitch:.42})};
    return {seams,culling,seek,wind,weather};
  },{width,height,transitions,views});
  return {width,height,...gpu,...result};
});
console.log(JSON.stringify(summary,null,2));
for(const pair of summary.seams) {
  assert.ok(pair.mean<.1 && pair.over16<.001,'Visible jump at level '+pair.level);
}
for(const pair of summary.culling) {
  assert.equal(pair.max,0,'Culling changed pixels at '+pair.t);
  assert.ok(pair.triangles<=pair.all);
}
assert.equal(summary.seek.max,0,'Revisiting the site must reproduce the image');

assert.ok(summary.wind.motion.mean>.01,'Time must move water and foliage');
assert.ok(summary.wind.coldCalls>summary.wind.warmCalls,'Fixed camera must reuse the reflection');
assert.equal(summary.wind.cached.max,0,'Cached mirror must match a fresh render');
for(const [view,test] of Object.entries(summary.weather)){
  assert.ok(test.motion.mean>.01,view+' must animate clouds at a fixed camera');
  assert.equal(test.rebuilt.max,0,view+' moving clouds must match an uncached render');
  assert.equal(test.replay.max,0,view+' weather must be independent of view history');
}
assert.ok(summary.weather.shore.savedCalls>0,'An evolving sky should keep opaque mirror geometry');
