// node examples/descent/capture-exit.mjs /tmp/exit [--movie | --preview | --field] [--hiking] [--detail | --track | --crossing]
// Returning to shore, with the same controller, rig and solver as the player.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';
import {crossingDuration} from './crossing.js';

const out=resolve(process.argv[2]??'exit');
const movie=process.argv.includes('--movie'),preview=process.argv.includes('--preview');
const hiking=process.argv.includes('--hiking'),detail=process.argv.includes('--detail');
const field=process.argv.includes('--field'),track=process.argv.includes('--track');
const crossing=process.argv.includes('--crossing');
assert.ok(!(crossing&&(hiking||field||detail||track)),'The crossing uses its own camera and suit');
const width=movie||field?(crossing?640:768):preview?512:1920,height=width*9/16,fps=crossing?20:30;
mkdirSync(out,{recursive:true});
await inBrowser(async(page,gpu)=>{
  await page.evaluate(({width,height,hiking,detail,track})=>{
    const {view}=window.fixture;
    view.resize(width,height);
    window.dry=new Map();
    window.path={x:0,z:-56,distance:0,elapsed:0,yaw:Math.PI,
      thirdPerson:true,wetsuit:!hiking,detail,track,moving:false,step:-1};
  },{width,height,hiking,detail,track});
  const timeline=[];
  async function capture(frame,name){
    const {image,...stats}=await page.evaluate(({frame,field,crossing})=>{
      const {view,beach,gl,canvas}=window.fixture;
      if(crossing){
        const {progress,look}=window.fixture.crossing(frame/60);
        const state=view.draw(progress,look);
        const image=canvas.toDataURL('image/png').split(',')[1];
        if(gl.getError()||gl.isContextLost())throw Error('WebGL');
        return {image,progress,...look,...state};
      }
      const p=window.path;
      const ease=n=>{const t=Math.max(0,Math.min(1,n));return t*t*(3-2*t);};
      while(p.step<frame){
        const t=++p.step/60;
        const {x,z}=p;
        p.dive=t<1.46?1:t>=1.9&&t<4.2?-1:0;
        p.elapsed=t;
        p.moving=t>0&&beach(p,{run:1-ease((t-5.67)/.66),forward:1},1/60);
        const travel=Math.hypot(p.x-x,p.z-z);
        p.distance+=travel;
        p.pace=travel*60;
        p.hydro=view.simulate(p).hydro;
      }
      const t=p.elapsed;
      const yaw=1.5-.54*ease((t-2.7)/3.2)-.33*ease((t-6.1)/3);
      const pitch=.2-.113*ease((t-2.4)/1.8)+.055*ease((t-5)/2);
      const pose={...p,heading:p.yaw,time:t,yaw,pitch};
      if(p.track){
        pose.detail=.43+.53*ease((t-2.8)/1.46)-.62*ease((t-6.25)/1.9);
        pose.yaw=1.53-.25*ease((t-3.1)/1.32)-.66*ease((t-5.22)/2.51)+.26*ease((t-7.9)/1.5);
        pose.pitch=.19-.076*ease((t-2.7)/1.8)+.065*ease((t-5.26)/2.31);
      }
      if(field){
        const {points,heights,cx,cz,size,span,sample}=view.inspectWater();
        const step=span/size,cells=new Uint8Array(heights.length);
        let peakMM=0;
        for(let i=0;i<cells.length;i++){
          const ix=Math.round(cx/step)+i%size,iz=Math.round(cz/step)+Math.floor(i/size);
          const key=ix+iz*65536;
          if(!window.dry.has(key))window.dry.set(key,
            view.groundAt((ix-(size-1)/2)*step,(iz-(size-1)/2)*step)>=0);
          // 128 is rest. One byte step is half a millimetre. Reserve
          // zero for land, masked using the walking mesh at this cell.
          cells[i]=window.dry.get(key)?0:Math.min(255,Math.max(1,128+Math.round(heights[i]*2000)));
          if(cells[i]&&Math.abs(i%size+.5-size/2)<size/4&&Math.abs(Math.floor(i/size)+.5-size/2)<size/4)
            peakMM=Math.max(peakMM,Math.abs(heights[i])*1000);
        }
        const grid=btoa(String.fromCharCode(...cells));
        // Signed millimetres per second over the central 6 m, +X
        // rightwards and +Z upwards on the diagnostic plan view.
        const flow=[];
        for(let j=0;j<16;j++)for(let i=0;i<16;i++){
          const v=sample(cx+(i-7.5)*span/32,cz+(7.5-j)*span/32);
          flow.push(Math.round(1000*(v.currentX??0)),Math.round(1000*(v.currentZ??0)));
        }
        return {...pose,cx,cz,span,size,points,grid,peakMM,flow};
      }
      const stats=view.draw(1,pose);
      const image=canvas.toDataURL('image/png').split(',')[1];
      if(gl.getError()||gl.isContextLost())throw Error('WebGL');
      return {image,...pose,...stats};
    },{frame,field,crossing});
    if(field){timeline.push(stats);return;}
    const png=Buffer.from(image,'base64');
    if(name)writeFileSync(join(out,name+'.png'),png);
    timeline.push({name,...stats});
    if(name||frame%60===0)console.log(name??frame,stats.elapsed,stats.eyeY,stats.split,stats.hydro.support,new Date().toISOString());
    return png;
  }
  if(field){
    for(let i=detail?330:108;i<(detail?450:588);i+=2)await capture(i);
    writeFileSync(join(out,'field.json'),JSON.stringify({fps,timeline}));
    return;
  }
  if(movie){
    const child=spawn('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','image2pipe',
      '-framerate',String(fps),'-c:v','png','-i','-','-an','-vcodec','libx264','-threads','2',
      '-crf','15','-preset','fast','-pix_fmt','yuv420p','-movflags','+faststart',join(out,crossing?'traversee.mp4':'emergence.mp4')],
      {stdio:['pipe','ignore','inherit']});
    const finished=once(child,'close');
    try{
      for(let i=crossing?0:detail?330:108;i<(crossing?60*crossingDuration:detail?450:588);i+=60/fps){
        if(!child.stdin.write(await capture(i)))await once(child.stdin,'drain');
      }
    }finally{
      child.stdin.end();
      assert.deepEqual(await finished,[0,null]);
    }
  }else{
    const shots=crossing?[[0,'orbite'],[62,'nuages'],[157,'vallee'],[272,'sentier'],[392,'marche'],
      [504,'course'],[564,'entree'],[633,'taille'],[768,'aplomb'],[1011,'immersion'],[1161,'retour']]:
      track?[[160,'plongee'],[222,'surface'],[265,'souffle'],[278,'coude'],[286,'main'],
      [305,'battement'],[351,'appui'],[399,'buste'],[477,'genoux'],[553,'rive']]:detail?[[338,'appui'],[352,'buste'],[369,'bras'],[387,'mains'],[409,'marche'],[545,'terre']]:[[154,'remontee'],[187,'approche'],[223,'passage'],[225,'ligne'],[230,'air'],
      [245,'souffle'],[286,'nage'],[317,'transition'],[338,'appui'],[356,'debout'],
      [393,'taille'],[463,'genoux'],[506,'chevilles'],[552,'rive']];
    for(const [frame,name] of shots)await capture(frame,name);
  }
  writeFileSync(join(out,movie?'timeline.json':'stills.json'),
    JSON.stringify({...gpu,fps:movie?fps:undefined,width,height,timeline},null,2)+'\n');
  if(crossing)assert.ok(timeline[0].progress===0&&timeline.some(f=>f.under)&&timeline.at(-1).wet&&!timeline.at(-1).under);
  else if(detail)assert.ok(timeline[0].wet&&timeline.some(f=>f.hydro.carried>0));
  else assert.ok(timeline[0].under&&timeline.some(f=>f.split)&&!timeline.at(-1).wet);
});
