// A picture that is gathered from small frames, beside one that is drawn in
// full: from one place, in the wind, while the head turns, after a jump to
// another view, and with a new context.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

await inBrowser(async page=>{
  const got=await page.evaluate(async()=>{
    const {fixture}=window,{canvas,gl,view}=fixture,W=640,H=360,w=340,h=191;
    const pose={yaw:1.9,pitch:.24,x:0,z:0,weatherTime:0,time:0};
    const read=()=>{
      const pixels=new Uint8Array(4*W*H);
      gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return pixels;
    };
    const near=(a,b)=>{
      let sum=0;
      for(let i=0;i<a.length;i++)if(i%4<3)sum+=(a[i]-b[i])**2;
      return -10*Math.log10(sum/(.75*a.length)/255**2);
    };
    const full=at=>{view.resize(W,H);view.draw(1,at);return read();};
    // `path`: where the eye is in each of the frames.
    const gathered=(n,path)=>{
      let state;
      view.resize(w,h,{width:W,height:H});
      for(let k=0;k<n;k++)state=view.draw(1,path(k));
      return {pixels:read(),settling:state.settling};
    };
    const grown=()=>{
      view.resize(w,h);
      for(let k=0;k<400&&view.draw(1,pose).growing;k++);
    };
    const out={};
    grown();
    const still=full(pose);
    const one=gathered(1,()=>pose),many=gathered(16,()=>pose);
    out.still=[near(one.pixels,still),near(many.pixels,still)];
    out.settling=[many.settling,gathered(25,()=>pose).settling];
    const wind=k=>({...pose,time:k/60});
    out.wind=[near(gathered(1,()=>wind(9)).pixels,full(wind(9))),near(gathered(10,wind).pixels,full(wind(9)))];
    const turn=k=>({...pose,yaw:1.9+.01*k});
    out.turn=[near(gathered(1,()=>turn(9)).pixels,full(turn(9))),near(gathered(10,turn).pixels,full(turn(9)))];
    // Nothing of the old view may stay in one that looks elsewhere.
    const away={...pose,yaw:-1.2,pitch:.05};
    const jump=gathered(8,k=>k<7?pose:away);
    const there=full(away);
    out.jump=[near(gathered(1,()=>away).pixels,there),near(jump.pixels,there)];
    out.error=gl.getError();
    const loss=fixture.loss??=gl.getExtension('WEBGL_lose_context');
    const event=name=>new Promise(done=>canvas.addEventListener(name,done,{once:true}));
    canvas.addEventListener('webglcontextlost',e=>e.preventDefault(),{once:true});
    const gone=event('webglcontextlost'),back=event('webglcontextrestored');
    gathered(2,()=>pose);
    loss.loseContext();await gone;
    await new Promise(done=>setTimeout(done,100));
    loss.restoreContext();await back;
    for(let k=0;k<200&&view.waiting;k++)await new Promise(done=>setTimeout(done,50));
    grown();
    out.again=near(gathered(16,()=>pose).pixels,many.pixels);
    out.lost=gl.getError();
    return out;
  });
  console.log(got);
  assert.equal(got.error,0);
  assert.equal(got.lost,0);
  assert.ok(got.still[1]>got.still[0]+1,'sixteen frames give no more than one');
  assert.ok(got.wind[1]>got.wind[0]-.1,'leaves that move leave a trail');
  assert.ok(got.turn[1]>got.turn[0]+.6,'nothing is gathered while the head turns');
  assert.deepEqual(got.settling,[true,false]);
  assert.ok(got.jump[1]>got.jump[0]-.3,'the view before shows through');
  assert.ok(got.again>30,'not the same picture in a new context');
},{orbitalStart:true});
