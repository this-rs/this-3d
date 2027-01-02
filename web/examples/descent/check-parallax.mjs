// A reflected ray starts on the water. Near the foot of a hill, tracing
// from the virtual eye alone can expose bright sky under the dry bank.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

const result=await inBrowser(async(page,gpu)=>{
  const frames=await page.evaluate(()=>{
    const {view,gl}=window.fixture;
    view.resize(960,540);
    const pixels=new Uint8Array(115*59*4);
    return [0,.5,1.3,2.7].map(time=>{
      view.draw(1,{x:-95.5,z:-23,yaw:-2.59,pitch:.07,thirdPerson:true,time});
      gl.readPixels(0,540-240,115,59,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      if(gl.isContextLost()||gl.getError())throw Error('Missing reflection');
      let bright=0,rowMax=0,green=0,mean=0;
      for(let y=0;y<59;y++){
        let row=0;
        for(let x=0;x<115;x++){
          const k=4*(y*115+x),r=pixels[k],g=pixels[k+1],b=pixels[k+2];
          if(Math.min(r,g,b)>180)row++;
          if(g>r+6)green++;
          mean+=r+g+b;
        }
        bright+=row;
        rowMax=Math.max(rowMax,row);
      }
      return {time,bright,rowMax,green,mean:mean/(115*59*3)};
    });
  });
  return {gpu,frames};
},{orbitalStart:true});
console.log(result);
assert.ok(result.gpu.hdr,'The inverse range occupies the HDR mirror alpha channel');
for(const f of result.frames){
  assert.ok(f.mean>50&&f.mean<130&&f.green>500,'Lake colour missing');
  assert.ok(f.bright<50&&f.rowMax<16,'Sky visible through the bank');
}
