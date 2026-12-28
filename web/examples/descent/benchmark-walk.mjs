// Fixed camera sequence without frame export. The elapsed time includes
// completion of the last frame. Submit times measure only the JS call.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

const width=Number(process.argv[2]??1280),height=width*9/16;
assert.ok(Number.isInteger(width) && width>=320 && width<=1920 && width%16===0);
const result=await inBrowser(async(page,gpu)=>{
  const samples=await page.evaluate(async({width,height,water})=>{
    const {gl,view}=window.fixture;
    view.resize(width,height);
    const pixel=new Uint8Array(4),drain=()=>gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    const frame=()=>new Promise(r=>requestAnimationFrame(r));
    const report={};
    for(const mode of water?['swim','dive']:['turn','walk','down','swim']){
      const aquatic=mode==='swim'||mode==='dive';
      const seq=Array.from({length:24},(_,i)=>aquatic?{
        x:0,z:(mode==='swim'?-54:-61)-1.9*i/60,yaw:0,pitch:-.075,time:i/60,
        elapsed:(mode==='dive'?1.5:0)+i/60,wetsuit:true,
        thirdPerson:true,moving:true,run:true,distance:1.9*i/60,
      }:({
        yaw:.57*Math.sin(.11*i-.85),time:i/60,
        pitch:mode==='down'?-1:-.09+.085*Math.cos(.16*i),
        z:mode==='walk'?-i*.19:0,
      }));
      if(mode==='dive') {
        for(let i=0;i<90;i++)view.simulate({...seq[0],elapsed:i/60,dive:1});
      }
      for(const pose of mode==='dive'?[seq[0],seq[0],seq[0]]:seq.slice(0,3))view.draw(1,pose);
      drain();
      let last=await frame();
      const t0=performance.now(),dt=[],draw=[];
      let triangles=0,calls=0;
      for(const pose of seq){
        const now=performance.now(),s=view.draw(1,pose);
        if(aquatic&&(!s.swimming||s.under!==(mode==='dive')))throw Error('Wrong immersion in benchmark');
        draw.push(performance.now()-now);
        triangles+=s.triangles;
        calls+=s.calls;
        const time=await frame();
        dt.push(time-last);
        last=time;
      }
      drain();
      const elapsed=performance.now()-t0,n=seq.length;
      const quant=(a,f)=>a.slice().sort((a,b)=>a-b)[Math.ceil(f*n)-1];
      report[mode]={n,fps:n*1e3/elapsed,median:quant(dt,.5),p95:quant(dt,.95),
        over16_7:dt.filter(x=>x>16.7).length,submitMedian:quant(draw,.5),submit95:quant(draw,.95),triangles:Math.round(triangles/n),calls:calls/n};
    }
    return report;
  },{width,height,water:process.argv.includes('--water')});
  return {...gpu,width,height,...samples};
});
console.log(JSON.stringify(result,null,2));
