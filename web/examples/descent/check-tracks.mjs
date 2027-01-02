// Render a short walk, wait one dry hour, then compare the same view
// at three deposition levels. Keep time and lighting fixed and disable flakes for readback.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

await inBrowser(async(page,gpu)=>{
  const summary=await page.evaluate(()=>{
    const {view,gl,beach,snowWalk}=window.fixture;
    const w=768,h=432;
    view.resize(w,h);
    // A spectator can inspect the same slope before anybody has walked
    // through it. Replaying a moving camera must not load a boot.
    const end=snowWalk(view,beach,{preview:true});
    const camera={...end,yaw:Math.PI,pitch:-.84,footContact:false};
    const blank=view.draw(1,camera);
    const fresh=new Uint8Array(4*w*h);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,fresh);
    const start=view.draw(1,{footContact:true});
    const p=snowWalk(view,beach);
    const pose={...p,yaw:Math.PI,pitch:-.84,thirdPerson:false};
    function stage(t,snowfall=.005){
      view.draw(1,{...pose,snowTime:t,snowfall});
      const stats=view.draw(1,{...pose,snowTime:t});
      const pixels=new Uint8Array(4*w*h);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return {pose:stats,pixels};
    }
    const a=stage(0),dry=stage(3600,0),b=stage(3605),c=stage(3620);
    function difference({pixels}){
      let visible=0,loss=0;
      for(let i=0;i<pixels.length;i+=4){
        const d=Math.abs(pixels[i]-c.pixels[i]);
        if(d>18)visible++;
        loss+=d;
      }
      return {visible,loss};
    }
    const identical=a.pixels.every((value,i)=>value===dry.pixels[i]);
    // Reset the observer's gait and height history, just as on arrival.
    view.draw(1,{...view.spawn,footContact:false});
    view.draw(1,camera);
    const after=new Uint8Array(fresh.length);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,after);
    const recovered=fresh.every((value,i)=>value===after[i]);
    return {identical,blank:blank.footprints,recovered,start:start.footprints,newtons:start.foot?.force,
      slope:start.foot?.slope,bank:start.foot?.bank,metres:p.distance,
      prints:a.pose.footprints,dry:dry.pose.footprints,dryCover:dry.pose.cover,buried:c.pose.footprints,cover:c.pose.cover,
      fresh:difference(a),held:difference(dry),filling:difference(b)};
  });
  console.log({gpu,...summary});
  assert.equal(summary.blank,0);
  assert.ok(summary.recovered,'the covered trail should match the undisturbed patch');
  assert.equal(summary.start,2);
  // Only the component normal to the planted sole loads the snow.
  const projected=Math.cos(summary.slope)*Math.cos(summary.bank);
  assert.ok(projected>.98&&projected<=1);
  assert.ok(Math.abs(summary.newtons-projected*73*9.81/2)<.01);
  assert.ok(summary.metres>4&&summary.prints>=8&&summary.prints<=13);
  assert.ok(summary.identical);
  assert.equal(summary.dry,summary.prints);
  assert.equal(summary.dryCover,0);
  assert.deepEqual(summary.held,summary.fresh);
  assert.equal(summary.buried,0);
  assert.ok(Math.abs(summary.cover-.1)<1e-8);
  assert.ok(summary.fresh.visible>800&&summary.filling.visible>150);
  assert.ok(summary.fresh.loss>summary.filling.loss);
},{lat:-49,lon:-20.5});
