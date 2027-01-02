// Compare the real transition and underwater passes with full-frame
// references at the same physical time. No saved frames or screen overlays.
import assert from 'node:assert/strict';
import {Vector4} from 'three';
import {inBrowser} from './harness.mjs';
import {waterlineScissors} from './waterline.js';
import {seesUnderwaterMirror} from './underwater.js';

const {frames,gpu}=await inBrowser(async(page,gpu)=>{
  const frames=await page.evaluate(()=>{
    const {view,gl}=window.fixture;
    const output=[],pose={x:0,z:-61,dive:1,wetsuit:true,pitch:.1};
    const floor=view.groundAt(pose.x,pose.z);
    // Locate the lens on its actual buoyancy trajectory.
    const marks=[.09,.01,-.06,-.55,-1.15];
    for(let i=0;i<180&&marks.length;i++){
      pose.elapsed=pose.time=i/60;
      const state=view.simulate(pose);
      const eye=state.base+1.7+state.dive*(.55*Math.sin(state.pitch)-.21);
      if(eye-(state.depth+floor)>marks[0])continue;
      const mark=marks.shift();
      const w=mark===.01?251:256,h=mark===.01?141:144;
      view.resize(w,h);
      pose.pitch=mark===-.55?-.86:mark===-1.15?.48:.1;
      function draw(clipWaterline){
        const stats=view.draw(1,{...pose,clipWaterline});
        const rgba=new Uint8Array(w*h*4);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
        return {stats,rgba};
      }
      const {stats,rgba}=draw(true),full=draw(false);
      let error=0;
      for(let k=0;k<rgba.length;k++)error=Math.max(error,Math.abs(rgba[k]-full.rgba[k]));
      output.push({w,h,error,split:stats.split,under:stats.under,calls:stats.calls,
        triangles:stats.triangles,fullTriangles:full.stats.triangles,
        fullCalls:full.stats.calls,y:stats.eyeY,tilt:view.camera.rotation.x,
        fov:view.camera.fov*Math.PI/180,lens:stats.eyeY-view.inspectWater().level(pose.x,pose.z)});
    }
    return output;
  });
  return {frames,gpu};
});

for(const frame of frames){
  const {w,h,y,tilt,lens,fov}=frame;
  const target=()=>({width:w,height:h,scissor:new Vector4()});
  const air=target(),water=target();
  waterlineScissors(air,water,lens,tilt,fov);
  if(frame.split)frame.rows=[water.scissor.w,air.scissor.w];
  frame.mirror=seesUnderwaterMirror(Math.min(-.035,y),tilt,fov,frame.split?water.scissor.w/h:1);
}
console.log(JSON.stringify({gpu,frames},null,2));
assert.equal(frames.length,5);
assert.ok(frames.filter(f=>f.split&&f.rows[0]+f.rows[1]<2*f.h&&f.triangles<f.fullTriangles).length>=2);
assert.ok(frames.some(f=>!f.split&&f.under&&!f.mirror&&f.calls<f.fullCalls));
assert.ok(frames.some(f=>!f.split&&f.under&&f.mirror));
for(const frame of frames)assert.equal(frame.error,0,'Clipping changed a pixel');
