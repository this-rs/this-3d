// node examples/descent/capture.mjs /tmp/nadir [--walk | --lake | --swim | --dive | --clouds] [--movie]
// node examples/descent/capture.mjs /tmp/nadir --survey
// PNGs and a manifest of deterministic camera samples. Optional silent H.264
// export requires ffmpeg. Never use encoding time as a playback benchmark.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {duration} from './site.js';
import {views as viewpoints} from './views.js';
import {inBrowser} from './harness.mjs';

const lake=process.argv.includes('--lake');
const walking=process.argv.includes('--walk');
const survey=process.argv.includes('--survey');
const swim=process.argv.includes('--swim');
const dive=process.argv.includes('--dive');
const clouds=process.argv.includes('--clouds');
const movie=process.argv.includes('--movie');
assert.ok([lake,walking,survey,swim,dive,clouds].filter(Boolean).length<=1,'Choose one route');
assert.ok(!(survey&&movie),'--survey only supports stills');
const surveyShots=[
  ['orbite',0],['archipel',.19],['frontNuageux',.32],['relief',.46],
  ['lac',.54],['criques',.62],['plongee',.685],
  ['rive',1,{x:0,z:-44,pitch:-.57}],['ciel',1,{pitch:1.04}],['sentier',1,{}],
  ['clairiere',1,{x:17,z:7,yaw:-1.14,pitch:.085}],
  ['marcheur',1,{x:.1,z:-4,yaw:-.23,pitch:.02}],
];
const banks={
  ...viewpoints,pine:{yaw:.58,pitch:.16},close:{x:-2.6,z:-2.8,yaw:.45,pitch:.2},
  look:{pitch:-.88},brush:{x:15,z:-2.2,yaw:-1.06,pitch:.035},
  water:{x:1,z:-18},hill:{x:17,z:-8,yaw:-1.57,pitch:.1},
};
// Pan away from the spruce. Keep the opposite bank in view throughout
// the shot so a change of a single pixel at the waterline stays visible.
function lakeside(t) {
  const turn=t*t*(3-2*t);
  return {x:.74*Math.sin(.82*Math.PI*t)**2,z:-8.5*t,
    yaw:.58-.66*turn,pitch:.16-.209*turn};
}
const views={
  front:{},look:{pitch:-.88},turn:{yaw:-.86,pitch:-.42},shore:{x:1,z:-15,pitch:-.24},
  left:{x:-2,z:-1.6,yaw:.45,pitch:-.42},far:{x:17,z:-8,yaw:-1.57,pitch:-.18},
  back:{yaw:Math.PI,pitch:-.18},low:{z:-4.8,pitch:-.72},stroll:{x:1,z:-5,pitch:-.25},
};
// A deterministic tracking shot over the trail. The same ground probe
// as interactive walking sets the camera height at every sample.
function follow(t) {
  const pulse=Math.sin(Math.PI*t)**2;
  const z=-9.3*(t-.055*Math.sin(2*Math.PI*t));
  const x=.88*Math.sin(.82*Math.PI*t)**2;
  const yaw=.32*Math.sin(2*Math.PI*t)*pulse-.14*Math.sin(Math.PI*t);
  const pitch=-.57*Math.sin(Math.PI*t**.8)**4+.042*t;
  return {x,z,yaw,pitch};
}

const out=resolve(process.argv[2]??'nadir');
mkdirSync(out,{recursive:true});
await inBrowser(async(page,gpu)=>{
  const capture=async (t,width,height,pose={})=>{
    const {image,...stats}=await page.evaluate(({t,width,height,pose})=>{
      const {view,canvas,gl}=window.fixture;
      if(canvas.width!==width||canvas.height!==height)view.resize(width,height);
      const stats=view.draw(t,pose);
      const image=canvas.toDataURL('image/png').split(',')[1];
      if(gl.getError()||gl.isContextLost())throw Error('WebGL');
      return {image,...stats};
    },{t,width,height,pose});
    const png=Buffer.from(image,'base64');
    assert.equal(png.readUInt32BE(16),width);
    assert.equal(png.readUInt32BE(20),height);
    return {png,stats:{t,...pose,...stats}};
  };
  const manifest={...gpu,width:1920,height:1080,stills:[]};
  // Advance the actual walking controller at 60 Hz. The wave integrator
  // fills in the ticks between captures, even when exporting stills only.
  const swimmer={z:dive?-51:-42.7,x:0,yaw:0,pitch:-.075,distance:0,elapsed:0,thirdPerson:true,run:true,moving:true,wetsuit:true};
  const advance=async time=>{
    const sample=await page.evaluate(({state,time,dive})=>{
      const {walk,view}=window.fixture;
      if(state.elapsed===0)view.simulate(state);
      while(state.elapsed<time-1e-8){
        const dt=Math.min(1/60,time-state.elapsed);
        const {x,z}=state;
        state.yaw=dive?0:-.14*Math.sin(.93*state.elapsed);
        state.moving=walk(state,{forward:1,run:true},dt);
        state.distance+=Math.hypot(state.x-x,state.z-z);
        state.elapsed+=dt;
        if(dive)state.dive=state.elapsed>1.48&&state.elapsed<=3.64?1:state.elapsed>4.9?-1:0;
        if(state.elapsed<time-1e-8)view.simulate(state);
      }
      return state;
    },{state:swimmer,time,dive});
    Object.assign(swimmer,sample,{time});
    if(!dive)return swimmer;
    // The camera arcs independently of the heading. Only the control
    // input is scripted; the vertical path comes entirely from the solver.
    const ease=v=>{const t=Math.max(0,Math.min(1,v));return t*t*(3-2*t);};
    const orbit=ease((time-1.1)/3.35)-ease((time-5.3)/2.63);
    const pitch=.018-.24*ease((time-.92)/1.8)+.53*ease((time-2.7)/2.05)-.28*ease((time-5.6)/1.72);
    return {...swimmer,heading:0,yaw:.22+1.07*orbit,pitch};
  };
  const shots={orbite:0,continent:.173,peninsule:.262,massif:.415,vallee:.497,
    baie:.579,approche:.676,sentier:.801,pins:.902,sol:1};
  const stills=lake?banks:walking?views:null;
  const cloudShots=[.301,.339,.461,.485,.500].map(t=>['nuages-'+Math.round(t*1000),t]);
  const samples=swim||dive?[]:survey?surveyShots:clouds?cloudShots:Object.entries(stills??shots).map(([name,value])=>
    stills?[name,1,value]:[name,value]);
  if(dive) {
    for(const [name,time,pose] of [
      ['rive',0,{x:0,z:-44,wetsuit:true,thirdPerson:true,pitch:-.12}],
      ['equipement',0,{x:0,z:-43.7,wetsuit:true,thirdPerson:true,heading:0,yaw:2.52,pitch:.014}],
      ['crawl',1.18,{yaw:.73,pitch:.03}],['sillage',1.65,{yaw:-.23,pitch:-.19}],
      ['canard',2.74,{yaw:.98,pitch:.05}],['descente',3.2,{}],['profil',4.24,{}],
      ['fond',4.6,{thirdPerson:false,yaw:-.51,pitch:-.33}],
      ['fenetre',4.88,{thirdPerson:false,yaw:-.94,pitch:1.04}],
      ['lumiere',5.28,{yaw:1.9,pitch:.62}],['remontee',6.21,{yaw:1.24,pitch:.36}],
      ['miroir',6.46,{yaw:.45,pitch:.34}],['surface',7.9,{}]
    ]) {
      const camera=time?{...await advance(time),...pose}:pose;
      const {png,stats}=await capture(1,1920,1080,camera);
      writeFileSync(join(out,name+'.png'),png);
      manifest.stills.push({name,...stats});
      console.log(name,stats.eyeY,stats.submersion,stats.buoyancy,stats.triangles);
    }
    assert.ok(manifest.stills.some(p=>p.under && p.submersion>2)&&!manifest.stills.at(-1).under);
    Object.assign(swimmer,{x:0,z:-51,yaw:0,elapsed:0,distance:0,dive:0});
  }else if(swim) {
    // Prime the controller and water surface before entering the lake.
    await page.evaluate(()=>window.fixture.view.resize(1920,1080));
    for(const [name,time] of [['rive',0],['pas',.85],['entree',1.45],['nage',2.45],['sillage',3.86],['large',5.35]]) {
      const {png,stats}=await capture(1,1920,1080,await advance(time));
      writeFileSync(join(out,name+'.png'),png);
      manifest.stills.push({name,...stats});
    }
    assert.ok(!manifest.stills[0].wet && manifest.stills.at(-1).swimming);
    Object.assign(swimmer,{x:0,z:-42.7,yaw:0,elapsed:0,distance:0});
  }
  for(const [name,t,pose] of samples){
    const {png,stats}=await capture(t,manifest.width,manifest.height,pose);
    writeFileSync(join(out,name+'.png'),png);
    manifest.stills.push({name,...stats});
    console.log(name,stats.clearance,stats.spacing);
  }
  writeFileSync(join(out,'stills.json'),JSON.stringify(manifest,null,2)+'\n');
  if(!movie)return;
  const fps=clouds?18:swim||dive?24:30;
  const frames=clouds?120:(dive?8:lake?5:walking||swim?6:duration)*fps;
  const width=clouds?896:dive?960:swim?768:1280,height=width*9/16,timeline=[];
  const child=spawn('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','image2pipe',
    '-framerate',String(fps),'-c:v','png','-i','-','-an','-vcodec','libx264','-threads','2',
    '-crf','15','-preset','fast','-pix_fmt','yuv420p','-movflags','+faststart',join(out,clouds?'nuages.mp4':dive?'immersion.mp4':swim?'nage.mp4':lake?'lac.mp4':walking?'marche.mp4':'nadir.mp4')],
    {stdio:['pipe','ignore','inherit']});
  const finished=once(child,'close');
  try {
    for(let i=0;i<frames;i++) {
      const t=i/(frames-1);
      const position=.274+.258*t;
      const {png,stats}=clouds?await capture(position,width,height):
        swim||dive?await capture(1,width,height,await advance(i/fps)):
        await capture(stills?1:t,width,height,{...(lake?lakeside(t):walking?follow(t):{}),time:i/fps});
      if(!child.stdin.write(png))await once(child.stdin,'drain');
      timeline.push(stats);
      if(i%30===0)console.log(i,stats.level,stats.triangles,new Date().toISOString());
    }
  } finally {
    child.stdin.end();
    assert.deepEqual(await finished,[0,null]);
  }
  writeFileSync(join(out,'timeline.json'),JSON.stringify({...gpu,fps,width,height,timeline},null,2)+'\n');
});
