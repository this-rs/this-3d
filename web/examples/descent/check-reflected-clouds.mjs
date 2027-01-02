// The same states through both paths of the reflected sky. The direct path
// drawn twice is the control of every comparison, in colour and in time.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

const gpu=process.argv.includes('--gpu'),[width,height]=gpu?[3840,2160]:[320,180];
// A software driver takes seconds for a frame: fewer poses, same paths.
const poses=gpu?12:5;
const result=await inBrowser(async(page,driver)=>{
  const data=await page.evaluate(({width,height,gpu,poses})=>{
    const {view,gl}=window.fixture,sky=view.reflectedClouds;
    if(!sky)throw Error('Run bash wasm/build.sh --sky first');
    view.resize(width,height);
    const shot=()=>{
      const pixels=new Uint8Array(width*height*4);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return pixels;
    };
    const compare=(a,b)=>{
      let max=0,above=0,square=0;
      for(let k=0;k<a.length;k++){
        const e=Math.abs(a[k]-b[k]);
        max=Math.max(max,e);
        above+=e>4;
        square+=e*e;
      }
      return {max,above,psnr:square?10*Math.log10(65025*a.length/square):Infinity};
    };
    const walk=(weather,turn)=>Array.from({length:poses},(_,i)=>({x:1+.1*i,z:-18-.55*i,
      yaw:turn*i,pitch:.05,time:i/9,weatherTime:weather+i/9,faunaTime:0}));
    const draw=(state,enabled)=>{sky.enabled=enabled;view.draw(1,state);};
    const scenes={calm:walk(0,.02),turning:walk(0,.35),storm:walk(96400,.02),
      ...gpu?{front:walk(172800,.02),later:walk(432000,-.05)}:{}};
    const images=Object.entries(scenes).map(([name,states])=>{
      const before={...sky.stats};
      sky.invalidate();
      for(const state of states)draw(state,true);
      const last=states.at(-1),stats={...sky.stats};
      draw(last,true);
      const held=shot();
      draw(last,false);
      const direct=shot();
      draw(last,false);
      return {name,...compare(held,direct),control:compare(direct,shot()).max,
        frames:stats.frames-before.frames,direct:stats.direct-before.direct,
        drawn:(stats.drawn-before.drawn)/Math.max(1,stats.visible-before.visible)};
    });
    const pairs=[];
    if(gpu){
      const pixel=new Uint8Array(4);
      const time=enabled=>{
        draw(scenes.calm[0],enabled);
        gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        const start=performance.now();
        for(const state of scenes.calm.slice(1)){
          draw(state,enabled);
          gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        }
        return (performance.now()-start)/(scenes.calm.length-1);
      };
      time(true);time(false);
      for(let n=0;n<12;n++){
        const order=n%2?[false,true,false].reverse():[false,true,false];
        const [a,held,b]=order.map(time);
        pairs.push({held:held/Math.sqrt(a*b),control:n%2?a/b:b/a,ms:Math.sqrt(a*b)});
      }
    }
    return {images,pairs};
  },{width,height,gpu,poses});
  return {width,height,...driver,...data};
},{residentReflection:true});
const median=(list)=>[...list].sort((a,b)=>a-b)[list.length>>1];
if(gpu)result.time={directMs:median(result.pairs.map(p=>p.ms)),heldOverDirect:median(result.pairs.map(p=>p.held)),
  control:median(result.pairs.map(p=>p.control))};
console.log(JSON.stringify(result,null,2));
for(const {name,max,above,psnr,frames,direct,drawn} of result.images){
  assert.ok(frames>0,name+': the mirror was never drawn');
  if(name==='storm'){
    assert.equal(direct,frames,'An active cell must be integrated directly');
    continue;
  }
  assert.equal(direct,0,name+': unexpected fallback');
  assert.ok(drawn<1,name+': nothing was reused');
  assert.ok(psnr>=80&&max<=16&&above<width*height*4e-5,name+': the reflection drifted, '+JSON.stringify({max,above,psnr}));
}
