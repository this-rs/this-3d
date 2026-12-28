// From engine: node web/examples/descent/check-surface-detail.mjs [--site=roche|neige|pont|sable|all] [--gpu]
// The neighbour differences below detect missing spatial signal. They
// also respond to edges, shadows and noise, so they cannot rank materials.
import assert from 'node:assert/strict';
import {parseArgs} from 'node:util';
import {inBrowser} from './harness.mjs';
import {sceneStart} from './scene-start.js';
import {forestViews} from './forest-views.js';
import {tourRoute} from './gpu-tour.js';

const {values:{site}}=parseArgs({options:{site:{type:'string',default:'all'},gpu:{type:'boolean'}}});
const cases={roche:'paroi',neige:'poudre',pont:'pont',sable:'sable'};
if(site!=='all'&&!Object.hasOwn(cases,site))throw Error('Use --site=roche, neige, pont, sable or all');

for(const name of site==='all'?Object.keys(cases):[site]){
  const {scene:hash,hour:solarHour,day:solarDay}=tourRoute('#mesure-'+cases[name]);
  const [lat,lon]=hash.startsWith('#sol=')?hash.slice(5).split(',').map(Number):
    hash==='#neige'?[-49,-20.5]:[forestViews.get(hash)?.lat??0,forestViews.get(hash)?.lon??0];
  const location={lat,lon,solarHour,solarDay};
  const started=performance.now();
  await inBrowser(async(page,gpu)=>{
    console.log({site:name,hash,...location,...gpu,setupMS:Math.round(performance.now()-started)});
    // The safe spawn depends on the loaded terrain and its obstacles.
    const spawn=await page.evaluate(()=>window.fixture.view.spawn);
    const pose=sceneStart(hash,{spawn});
    assert.equal(pose.third,name==='roche'||name==='neige');
    const report=await page.evaluate(({pose,bridge})=>{
      const {view,gl}=window.fixture;
      const width=960,height=540;
      view.resize(width,height);
      if(gl.drawingBufferWidth!==width||gl.drawingBufferHeight!==height)
        throw Error('Unexpected framebuffer size');
      const look={...pose,thirdPerson:pose.third,observer:'human',footContact:false,
        time:0,weatherTime:0,elapsed:0,fallTime:0,snowTime:0,faunaTime:0};
      // readPixels starts at the lower left. Keep the two hillside
      // samples clear of the backpack, legs and their projected shadow.
      // The centre of the first-person bridge view contains the boards.
      const patches=bridge?[[376,166,208,104]]:[[116,58,162,112],[676,58,162,112]];
      function difference(a,b,[left,bottom,w,h],dx=0,dy=0){
        let sum=0;
        for(let y=bottom;y<bottom+h-dy;y++)for(let x=left;x<left+w-dx;x++){
          const i=4*(y*width+x),j=i+4*(dy*width+dx);
          for(let c=0;c<3;c++)sum+=Math.abs(a[i+c]-b[j+c]);
        }
        return sum/(3*(w-dx)*(h-dy));
      }
      const frames=[],full=[0,0,width,height];
      let first,initialEye;
      for(const progress of [1,.90,.82,1]){
        const bytes=new Uint8Array(width*height*4);
        const start=performance.now();
        const {calls,triangles,under,growing}=view.draw(progress,look);
        const submitted=performance.now();
        // Force completion before stopping the clock. This includes
        // readback, possible compilation and queue waits on this driver.
        gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
        const end=performance.now();
        if(gl.isContextLost()||gl.getError()||under||!calls||!triangles)
          throw Error('Missing surface draw at '+progress);
        const eye=view.camera.position;
        first??=bytes;
        initialEye??=eye.clone();
        const frame={progress,calls,triangles,growing,drawMS:submitted-start,
          drawAndReadMS:end-start,travelM:eye.distanceTo(initialEye),
          rgbFromStart:difference(first,bytes,full)};
        if(progress===1)frame.patches=patches.map(box=>({
          box,dx1:difference(bytes,bytes,box,1),dy1:difference(bytes,bytes,box,0,1),
          dx4:difference(bytes,bytes,box,4),dy4:difference(bytes,bytes,box,0,4),
          rgbFromStart:difference(first,bytes,box),
        }));
        frames.push(frame);
      }
      return {width,height,look,frames};
    },{pose,bridge:name==='pont'});
    const {frames}=report;
    console.log({size:[report.width,report.height],look:report.look});
    console.table(frames.map(({patches,...row})=>row));
    console.log('Mean absolute RGB differences in 8-bit codes. Boxes are [left,bottom,width,height].');
    console.table(frames.flatMap(({patches},i)=>patches?.map(p=>({frame:i, ...p,box:p.box.join(',')}))??[]));
    const first=frames[0],last=frames.at(-1);
    // Guard only against flat/missing patches and a stale or unstable
    // framebuffer. A large contrast value can also indicate aliasing.
    for(const patch of first.patches){
      assert.ok(patch.dx1+patch.dy1>.05&&patch.dx4+patch.dy4>.1,
        name+' flat surface in '+patch.box);
    }
    for(const frame of frames.slice(1,-1)){
      assert.ok(frame.travelM>.2&&frame.rgbFromStart>1,name+' missed the pullback');
    }
    assert.ok(last.travelM<.001,name+' camera did not return');
    assert.ok(last.rgbFromStart<.5,name+' frozen frame changed after pullback');
    for(const patch of last.patches)assert.ok(patch.rgbFromStart<.5,name+' changed patch '+patch.box);
  },location);
}
