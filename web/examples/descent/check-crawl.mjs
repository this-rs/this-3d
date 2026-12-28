// Verify the ordinary optical pass, with identical spray and animation
// in both pictures. A height-colour overlay would invalidate the test.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

const result=await inBrowser(async(page,gpu)=>{
  const frames=await page.evaluate(()=>{
    const {view,gl,crossing}=window.fixture;
    const width=800,height=450;
    view.resize(width,height);
    const data=[];
    const modes=['left hand','right hand','left foot','right foot'];
    const eye=view.camera.position.clone();
    const seen=new Set(),previous=[];
    // Use the real trajectory. Keep advancing at 60 Hz even on slow
    // machines. Locate actual entries instead of scripting their times.
    for(let i=12*60;i<=14.45*60&&seen.size<4;i++){
      const time=i/60;
      const pose=crossing(time).look;
      const snapshot=view.inspectWater();
      for(let index=0;index<4;index++){
        const point=snapshot.points[index];
        const gap=point.y-snapshot.level(point.x,point.z);
        const hit=previous[index]>0&&gap<=0;
        previous[index]=gap;
        if(!hit||seen.has(index))continue;
        seen.add(index);
        const look={...pose,yaw:index%2===0?-1.15:1.15,pitch:-.29,detail:.28,inspectWaves:false};
        function draw(cull=true){
          const state=view.draw(1,{...look,cull});
          if(!state.swimming||state.under)throw Error('Expected the crawl from above');
          const bytes=new Uint8Array(width*height*4);
          gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
          return bytes;
        }
        const original=draw();
        const reference=snapshot.withoutRipples(draw);
        const full=draw(false);
        eye.copy(point).project(view.camera);
        const x=(eye.x+1)*width/2,y=(eye.y+1)*height/2;
        let pixels=0,peak=0,maxError=0;
        for(let j=0,k=0;j<height;j++)for(let i=0;i<width;i++,k+=4){
          let delta=0;
          for(let c=k;c<k+3;c++){
            maxError=Math.max(maxError,Math.abs(original[c]-full[c]));
            delta=Math.max(delta,Math.abs(original[c]-reference[c]));
          }
          if((i-x)**2+(j-y)**2<45**2){
            if(delta>=10)pixels++;
            peak=Math.max(peak,delta);
          }
        }
        data.push({member:modes[index],time,pixels,peak,maxError});
      }
    }
    return data;
  });
  return {gpu,frames};
});
console.log(JSON.stringify(result,null,2));
assert.equal(result.frames.length,4,'each extremity must reach the surface');
for(const {member,pixels,peak,maxError} of result.frames){
  assert.equal(maxError,0,'scissoring changed the image near '+member);
  assert.ok(pixels>40&&peak>30,'no visible short waves near '+member);
}
