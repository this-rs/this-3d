// Lose the context while the next site is being made, and then change
// over to it. What the old context held must not be deleted from the new
// one: a view listens only once it is whole, its parts from the start.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

await inBrowser(async page=>{
  const foreign=[];
  page.on('console',message=>{if(/does not belong to this context/.test(message.text()))foreign.push(message.text());});
  // `first`: there is no context from before it is begun, and it is made so
  // fast that nothing waits for one. `drawn`: the context goes with the
  // first thing that is drawn for the new site.
  for(const when of ['first','drawn']){
    const state=await page.evaluate(async when=>{
      const {fixture}=window,{canvas,gl}=fixture;
      const loss=fixture.loss??=gl.getExtension('WEBGL_lose_context');
      const event=name=>new Promise(done=>canvas.addEventListener(name,done,{once:true}));
      canvas.addEventListener('webglcontextlost',event=>event.preventDefault(),{once:true});
      const gone=event('webglcontextlost'),back=event('webglcontextrestored');
      if(when==='first'){
        const now=performance.now();
        performance.now=()=>now;
        loss.loseContext();
      }
      else{
        gl.clear=function(...args){
          delete gl.clear;
          gl.clear(...args);
          loss.loseContext();
        };
      }
      const making=fixture.view.travel(fixture.worldFrame(4,4));
      await gone;
      // Long enough for all that does not wait for a context.
      await Promise.race([making,new Promise(done=>setTimeout(done,4000))]);
      delete performance.now;
      loss.restoreContext();
      await back;
      const next=await making;
      fixture.view.dispose();
      fixture.view=next;
      next.resize(480,270);
      const {triangles}=next.draw(1,{time:0,yaw:2.9,pitch:.1,x:0,z:0,weatherTime:0});
      const seen={triangles,error:gl.getError()};
      // Once more, for what the new one has kept.
      fixture.view=await next.travel(fixture.worldFrame(0,0));
      next.dispose();
      return seen;
    },when);
    console.log(when,state);
    assert.ok(state.triangles>0);
    assert.equal(state.error,0,'Lost '+when);
    assert.deepEqual(foreign,[],'Lost '+when);
  }
},{orbitalStart:true});
