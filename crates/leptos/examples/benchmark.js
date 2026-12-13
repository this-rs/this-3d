// Measure a real lens edit through the final canvas, not just draw submission.
// No automation round-trip, image hashing, reporting or shader warm-up is timed.
import {mountGpuOptics} from '../../../web/src/optics-gpu.js';

const byId=id=>document.getElementById(id);
const select=name=>[...document.querySelectorAll('main button')].find(b=>b.textContent===name).click();
const current=()=>document.querySelector('main canvas');
const step=()=>byId('step').click();
const settle=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const N=600*400;
function read(canvas,webgl) {
  if(!canvas||canvas.width!==600||canvas.height!==400)throw Error('Expected the 600 × 400 demo');
  if(!webgl)return canvas.getContext('2d').getImageData(0,0,600,400).data;
  const gl=canvas.getContext('webgl2');
  const bytes=new Uint8Array(N*4);
  gl.readPixels(0,0,600,400,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
  if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw Error('WebGL readback failed');
  return bytes;
}
function compare(top,other,flipped) {
  let changed=0;
  for(let y=0;y<400;y++){
    const row=(flipped?399-y:y)*600;
    for(let x=0;x<600;x++){
      const i=4*(y*600+x),j=4*(row+x);
      if(top[i]!==other[j]||top[i+1]!==other[j+1]||top[i+2]!==other[j+2]||top[i+3]!==other[j+3])changed++;
    }
  }
  return changed;
}

export async function benchmark(progress=()=>{},doc) {
  const source=doc ? structuredClone(doc) : await (await fetch('../../../web/examples/optics/scene.json')).json();
  const lens=source.nodes.find(n=>n.id==='lens');
  const nativeCanvas=document.createElement('canvas');
  const threeGpu=mountGpuOptics(nativeCanvas);
  const channel=new MessageChannel();
  // Let Leptos flush signal writes without a timer clamp or waiting for vsync.
  const flushed=()=>new Promise(resolve=>{
    channel.port1.onmessage=()=>resolve();
    channel.port2.postMessage(null);
  });
  const strict=[],gpu=[];
  const series=[
    {mode:'Rust · CPU',base:strict,activate:()=>select('Rust'),webgl:false},
    {mode:'Three.js · Rust',base:strict,activate:()=>select('Three'),webgl:true},
    {mode:'Rust · GPU',base:gpu,activate:()=>byId('gpu').click(),webgl:true},
    {mode:'Three.js · GPU (detached canvas)',base:gpu,activate:()=>{},webgl:true,direct:true},
  ].map(spec=>({...spec,ms:[],changed:0}));
  try {
    select('Reset');
    await settle();
    // Two passes in opposite order. Each block contains one warm-up pair and
    // four actual changes. Every block ends in the initial position.
    for(const [index,run] of [...series,...series.toReversed()].entries()) {
      progress(run.mode,index);
      run.activate();
      await settle();
      const canvas=run.direct?nativeCanvas:current();
      for(let i=0;i<6;i++) {
        const pose=i%2;
        const start=performance.now();
        if(run.direct) {
          lens.position[0]=pose===0 ? 0.8 : 0;
          threeGpu.render(source,600,400,{samples:4});
        } else step();
        await flushed();
        if(!run.direct&&current()!==canvas)throw Error('Unexpected canvas remount');
        const bytes=read(canvas,run.webgl);
        const elapsed=performance.now()-start;
        if(i>=2)run.ms.push(elapsed);
        const old=run.base[pose];
        if(!old)run.base[pose]=bytes;
        else run.changed=Math.max(run.changed,compare(old,bytes,run.base===strict&&run.webgl));
      }
      if(compare(run.base[0],run.base[1],false)<1000)throw Error('The lens did not move');
    }
    return series.map(({mode,ms,changed})=>{
      const sorted=ms.toSorted((a,b)=>a-b);
      return {mode,ms,changed,median:(sorted[3]+sorted[4])/2,max:sorted[7]};
    });
  } finally {
    channel.port1.close();
    channel.port2.close();
    threeGpu.dispose();
  }
}
