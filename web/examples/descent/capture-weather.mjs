// node examples/descent/capture-weather.mjs <directory> [--gpu]
// The offline player's optional recording. Each PNG comes from the same
// renderer as the live view. Only the simulation clock is accelerated.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

const directory=resolve(process.argv[2]??'.');
mkdirSync(directory,{recursive:true});
const fps=24,hold=7,travel=6;
await inBrowser(async(page,gpu)=>{
  console.log(gpu);
  async function capture(seconds,width,poster=false){
    const t=Math.max(0,(seconds-hold)/travel);
    const progress=.44+.07*t*t*(3-2*t);
    const data=await page.evaluate(({progress,width,weatherTime,poster})=>{
      const {view,canvas}=window.fixture;
      if(canvas.width!==width)view.resize(width,width*9/16);
      view.draw(progress,{weatherTime});
      return canvas.toDataURL(poster?'image/jpeg':'image/png',.96).split(',')[1];
    },{progress,width,weatherTime:seconds*30,poster});
    return Buffer.from(data,'base64');
  }
  writeFileSync(resolve(directory,'nadir-vent.jpg'),await capture(0,1440,true));
  writeFileSync(resolve(directory,'nadir-apres.jpg'),await capture(hold,1440,true));
  const encoder=spawn('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','image2pipe',
    '-framerate',String(fps),'-i','-','-an','-vcodec','libx264','-preset','veryfast','-crf','15',
    '-pix_fmt','yuv420p','-movflags','+faststart',resolve(directory,'nadir-vent.mp4')],
    {stdio:['pipe','ignore','inherit']});
  const done=once(encoder,'exit');
  try{
    for(let i=0;i<fps*(hold+travel);i++){
      if(!encoder.stdin.write(await capture(i/fps,832)))await once(encoder.stdin,'drain');
      if(i%fps===0)console.log(i/fps,'s');
    }
  }finally{encoder.stdin.end();}
  assert.equal((await done)[0],0);
});
