// CPU cost of the same approach, entry, dive and ascent as #traversee.
// No graphics context or frame pacing. Use benchmark-walk for rendered fps.
import {performance} from 'node:perf_hooks';
import {createSurfaceWake} from '../../src/surface-wake.js';
import {buildRings} from '../../presentation/planet-rings.js';
import {createCrossing,crossingDuration,createWaterExit,exitDuration} from './crossing.js';
import {elevation,grid} from './site.js';
import {createFooting} from './footing.js';
import {createTread} from './tread.js';
import {createShore} from './shore.js';
import {createLake} from './wake-surface.js';
import {createAvatar} from './avatar.js';
import {createRunoff} from './runoff.js';
import {createFroth} from './froth.js';
import {createSplash} from './splash.js';
import {createSwimmer} from './swimmer.js';

const probe=createFooting(grid,buildRings({...grid,height:elevation}));
const lod={level:0,blend:1},tread=createTread((x,z)=>probe(x,z,lod)),groundAt=tread.height;
const onAir=(...args)=>froth.emit(...args);
const splash=createSplash({groundAt,surfaceAt:(x,z)=>lake.height(x,z),
  onLand:(...args)=>wake.impact(...args),onAir});
const band=()=>new Float32Array(4*128*128);
const wake=createSurfaceWake({span:9,surfaceData:band(),rippleData:band(),dropData:band(),
  groundAt,onImpact:splash.impact,onAir}),lake=createLake(wake);
const shore=createShore({groundAt,lake,exchange:wake.exchange});
const froth=createFroth({sample:wake.sample});
const avatar=createAvatar({height:groundAt,light:{uniforms:{}}});
const runoff=createRunoff({groundAt,surfaceAt:lake.height,sampleAt:lake.sample,onImpact:wake.impact});
const simulate=createSwimmer({groundAt,avatar,wake,lake,shore,runoff,splash,froth,upload:()=>{},
  close:()=>true,viewportHeight:()=>720});
const samples=[];
let wet=false;
const view={groundAt,walkHeight:groundAt,obstacles:[],simulate(input){
  const state=simulate(input);
  const floor=groundAt(state.x,state.z);
  if(floor>-.7)tread.move(state.x,state.z);
  wet=state.wet;
  splash.update(input.elapsed,true,720);
  froth.update(true,720);
  return state;
}};
try{
  const exit=process.argv.includes('--exit');
  const duration=exit?exitDuration:crossingDuration;
  for(let pass=0;pass<2;pass++){
    const advance=exit?createWaterExit(view):createCrossing(view);
    for(let i=0;i<duration*60;i++){
      const start=performance.now();
      advance(i/60);
      if(pass&&wet)samples.push(performance.now()-start);
    }
  }
  samples.sort((a,b)=>a-b);
  const at=q=>samples[Math.ceil(samples.length*q)-1];
  if(!samples.length||!Number.isFinite(at(1)))throw Error('Missing immersion samples');
  console.log(JSON.stringify({driver:process.version,route:exit?'#gouttes':'#traversee',simulationHz:60,wetSteps:samples.length,
    scope:'Controller, pose, loads, current, wake, runoff, spray, bubbles, tread and shore. No WebGL draw.',
    medianMS:at(.5),p95MS:at(.95),maxMS:at(1)},null,2));
}finally{
  shore.dispose();
  tread.geometry.dispose();
  runoff.dispose();
  splash.dispose();
  froth.dispose();
  avatar.dispose();
}
