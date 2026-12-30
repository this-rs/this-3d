import {capacityOptions} from './exertion.js';
import {hailPlayback} from './hail-playback.js';
import {buildName} from './version.js';
import {planetKernel,preparePlanet} from './planet-kernel.js';
import {panLanding} from '../../presentation/planet-navigation.js';
import {duration as seconds,flightClearance,radius} from './site.js';
import {createGpuTimer} from '../../authoring/world-profile.js';
import {weatherClock,surfaceClock} from './weather-clock.js';
import {summarize} from './timing.js';
import {invertedWheel,wheelTravel,stepPan,stepZoom} from './zoom.js';
import {lunarSky} from '../../src/lunar-sky.js';
import {solarDirection} from '../../src/solar-position.js';
import {createDescent} from './flight.js';
import {watchContext,explanation,rendererInfo,checkDevice,standardWebGL} from './render-support.js';
import {createGpuCadence} from './gpu-cadence.js';
import {createRenderScale,frameSize} from './render-scale.js';
import {stepSite,stepTour} from './step-tour.js';
import {measureTour,tourRoute} from './gpu-tour.js';
import {showShaderProbe,lastProbe} from './shader-probe.js';
import {createWalker,resetMotion,advanceWalker} from './walk.js';
import {atlasRoute,reliefViews,sceneStart} from './scene-start.js';
import {forestSun,forestViews} from './forest-views.js';
import {createCrossing,crossingDuration,createWaterExit,exitDuration} from './crossing.js';
import {views} from './views.js';
import {worldFrame as createFrame} from './world.js';
import {createApproach} from './site-jobs.js';
import {createOrbit} from './orbit.js';

const deviceOnly=typeof __NADIR_DEVICE__==='undefined'||__NADIR_DEVICE__;
const $=q=>document.querySelector(q);
let canvas=$('canvas');
const play=$('#play'), seek=$('#seek'), direction=$('#direction');
const speed=$('#speed'), status=$('#status'), rate=$('#rate'), fps=$('#fps');
const profile=$('#observer'),person=$('#person'),lake=$('#lake'),outfit=$('#outfit');
const down=$('#dive'),up=$('#rise'),reading=$('#height').previousElementSibling;
const vertical=new Map();
const height=$('#height'), spacing=$('#spacing'), spawn=$('#spawn'), stick=$('#stick');
const nub=stick.querySelector('span');
const duration=seconds*1000,breeze=$('#breeze');
const weatherRate=$('#weather-rate');
const solarPanel=$('#solar-panel');
const skyParams=new URLSearchParams(location.search);
// Additional equipment borne by the soles, independent of stored water.
const walkerMass=73+Math.max(0,Math.min(35,Number(skyParams.get('charge'))||0));
function option(key,lo,hi,fallback){
  const value=skyParams.get(key);
  return value?.trim()&&Number.isFinite(+value)&&+value>=lo&&+value<=hi?+value:fallback;
}
const capacity=capacityOptions(skyParams);
const generation=Math.trunc(option('generation',0,0xffffffff,0));
const worldFrame=(lat,lon)=>createFrame(lat,lon,generation);
let solarHour=option('heure',0,24,7.6),solarDay=option('jour',1,365,172),relighting;
const dayHours=h=>((h%24)+24)%24;
const epoch=option('meteo',0,604800,0),falling=surfaceClock();
const precipitationLabel=$('#precipitation');
let weather;
function setWeatherRate(rate){
  const now=performance.now(),wasRunning=weather.running;
  weather.setRate(rate,now);
  // Both changes can occur between two presented frames on a busy GPU.
  if(wasRunning!==weather.running&&progress<1&&!tour&&!driving()){
    if(wasRunning)wind.advance(now,true);
    wind.advance(now,weather.running);
  }
  weatherRate.value=String(rate);
  if(wasRunning!==weather.running){
    if(wasRunning)falling.advance(now,true);
    falling.advance(now,weather.running);
  }
  // With two frames in flight the first RAF after a pause can still
  // report the old flux. Expose only the time actually sent to WebGL.
  precipitationLabel.toggleAttribute('data-frozen',!weather.running&&shownWeather===epoch+weather.at(now));
  schedule();
}
const crossing=$('#crossing'),cloth=$('#wet-cloth'),atlas=$('#atlas'),coords=$('#coords');
const transfer=$('#transfer'),cancel=$('#cancel-transfer');
const snowPanel=$('#snow-controls'),tracks=$('#tracks'),snow=$('#snow'),snowDepth=$('#snow-depth');
let snowMode=0,lastSnow,returnView;
function setSnow(mode){
  snowMode=mode;
  snow.ariaPressed=String(!!mode);
  snow.textContent=mode?'Neige ×'+mode:'Neige';
  lastSnow=undefined;
}
const orbitalLimit=.11;
function destination(){
  const hash=(deviceOnly&&tourRoute(location.hash)?.scene)||location.hash;
  const site=forestViews.get(hash)??reliefViews.get(hash);
  if(site)return worldFrame(site.lat,site.lon);
  if(hash==='#neige'||hash==='#traces')return worldFrame(-49,-20.5);
  if(hash==='#cumul')return worldFrame(-47,2);
  if(hash==='#ilot')return worldFrame(-19.7789168,12.5719098);
  if(hash==='#tornade')return worldFrame(18,69);
  if(hash==='#tangara')return worldFrame(4,122);
  const match=atlasRoute.exec(hash);
  if(match){
    const lat=Number(match[2]),lon=Number(match[3]);
    if(Math.abs(lat)<=90&&Math.abs(lon)<=180)return worldFrame(lat,lon);
  }
  return worldFrame();
}
function coordinates({lat,lon}){
  return Math.abs(lat).toFixed(2)+'° '+(lat<0?'S':'N')+' · '+Math.abs(lon).toFixed(2)+'° '+(lon<0?'O':'E');
}
const cruise=$('#cruise'),overhead=$('#overhead'),waves=$('#waves'),scale=$('#wave-scale');
let tour,tourTime,tourEnd,exitRate=1,cloudFlight=false;
let previousSpeed;
function leaveCloudFlight(){
  if(!cloudFlight)return;
  if(speed.value==='.25')speed.value=previousSpeed;
  cloudFlight=false;
}
let cruiseHeading,runTo;
const wind=surfaceClock();
let lastContact;
const unit=x=>Math.max(0,Math.min(1,x));
const formats=[0,1,2].map(maximumFractionDigits=>new Intl.NumberFormat('fr-FR',{maximumFractionDigits}));
function distance(metres){
  const [x,suffix]=metres>=1000?[metres/1000,'km']:metres>=1?[metres,'m']:[metres*100,'cm'];
  return formats[x>=100?0:x>=10?1:2].format(x)+' '+suffix;
}

let view,walk,observer,closed=false,running=false,request,lastTime;
let suspended=false,stopContext,zoom,routeTimer;
let orbit,orbitVersion,center,pending,aim,panTime;
const aimCoords=$('#aim-coords'),reticle=$('#aim');
// End a drag above the walking camera and the near-water reflection.
const aerialLimit=.73;
function clearAim(){
  aim=panTime=undefined;
  aimCoords.hidden=true;
  reticle.removeAttribute('style');
  aimCoords.removeAttribute('style');
  document.body.classList.remove('steering');
}
// Resolve coverage only when a zoom needs it. A trackpad can send many
// fresh destinations before the renderer is able to present one frame.
function panLimit({x,z}){
  const distance=Math.hypot(x,z);
  if(distance<=flightClearance(aerialLimit)*1.5)return aerialLimit;
  let lo=progress,hi=aerialLimit;
  for(let i=0;i<14;i++){
    const mid=(lo+hi)/2;
    if(flightClearance(mid)*1.5>=distance)lo=mid;
    else hi=mid;
  }
  return lo;
}
function zoomGoal(t){
  if(drag?.globe||pending&&(!pending.aerial||pending.globe))return Math.min(t,orbitalLimit);
  if(!aim&&!drag?.right)return t;
  // Do not fly below the coverage of the chart still on screen. The
  // requested target survives and resumes once the new chart is bound.
  const limit=aim?(aim.limit??=panLimit(aim)):aerialLimit;
  return Math.max(orbitalLimit+.00001,Math.min(t,limit));
}
const approach=createApproach(async({lat,lon},signal)=>view.travel(worldFrame(lat,lon),{signal}));
const orientation=[];
let width,heightPx,shownSize,cssHeight,progress=0,sign=1,drag,joystick,lastMove;
const orbital=()=>progress<=orbitalLimit&&(!pending||pending.globe)&&!running&&(!zoom||zoom.target<=orbitalLimit||drag?.globe||pending?.globe);
const look={yaw:0,pitch:0,x:0,z:0,observer:profile.value,thirdPerson:false,grazing:false,detail:false,wetsuit:false,
  elapsed:0,distance:0,moving:false,run:false,snowTime:0};
const hailPlayer=hailPlayback($('#hail-track'),look,()=>{shown=undefined;schedule();},formats);
const lens=skyParams.get('loupe');
const moonLens=$('#moon-lens');
moonLens.onclick=()=>{look.moonLens=false;invalidate();};
look.inspectFall=lens==='gouttes'?'rain':lens==='cristaux'?'snow':lens==='grele'?'hail':undefined;
precipitationLabel.addEventListener('click',()=>{
  look.inspectFall=look.inspectFall?undefined:precipitationLabel.dataset.phase;
  shown=undefined;
  schedule();
});
const flightAim={yaw:0,pitch:0},walkAim={yaw:0,pitch:0};
// Keep short presses through GPU warm-up and site handoffs. Only a
// simulation step on the destination terrain can consume them.
const firstSteps=new Set(),keys=new Set(),pad={forward:0,right:0,run:false};
const samples=[],intervals=[],result=$('#result');
let lastStep,cadence,phase,driverName;
const releaseFile=/\/(?:nadir|webgl)-(vol\d+-)?([a-f0-9]{7,40})\.html$/i.exec(location.pathname);
const revision=releaseFile?.[2];
const release=revision?buildName+' · '+revision:buildName;
document.title=release+' · this-3d';
let backendRetried=false;
function finishWalk(){
  if(lastStep===undefined)return;
  // Suppress reports for a tap. Do not mix idle time into the next walk.
  if(intervals.length>=24)report();
  lastStep=undefined;
}
function report(){
  const stats=cadence?cadence.snapshot():summarize(intervals);
  if(!stats.frames)return;
  if(cadence)result.title='Dernière seconde · images WebGL terminées et P95 des intervalles entre confirmations';
  result.textContent=width+' × '+heightPx+' · '+formats[1].format(stats.fps)+' i/s · P95 '+formats[1].format(stats.p95MS)+' ms';
  result.hidden=false;
}
function resetReport(){
  result.hidden=true;
  intervals.length=0;
  lastStep=undefined;
}

let lastReadout,gpuTimer,gpuDue=0,measureGpu=false;
let adaptive,blockedTicks=0;
const gpuRate=$('#gpu-rate'),gpuCost=$('#gpu-cost');
// Time one frame per quarter second, never block on a query. Callback
// cadence remains available when the browser restricts timing queries.
function measure(now){
  gpuTimer??=createGpuTimer(view.context,{keep:5,pending:2});
  if(now<gpuDue)return;
  gpuDue=now+250;
  const blocked=blockedTicks>=2;
  blockedTicks=0;
  if(!gpuTimer.supported){
    if(adaptive?.sample(now,undefined,blocked))resize(false);
    return;
  }
  if(gpuTimer.poll()){
    const {median}=gpuTimer.report().passes.frame;
    gpuCost.textContent=formats[1].format(median)+' ms';
    gpuRate.hidden=false;
    if(adaptive?.sample(now,median))resize(false);
  }
  measureGpu=true;
}

// Keep the swimmer's course in world space while the camera orbits.
function setCruise(enabled,destination){
  if(runTo!==undefined||destination!==undefined){
    runTo=enabled?destination:undefined;
    crossing.ariaPressed=String(runTo!==undefined);
    crossing.textContent=runTo!==undefined?'Piloter':location.hash==='#course-ville'?'Rejouer':'Traversée';
  }
  cruiseHeading=enabled?(look.heading??look.yaw):undefined;
  cruise.ariaPressed=String(enabled);
  cruise.querySelector('span').textContent=enabled?'Arrêter la nage':'Nage auto';
  cruise.title=enabled?'Arrêter la nage automatique (N)':'Nager dans la direction du personnage (N)';
}

function setRunning(value){
  if(value===running)return;
  if(value){zoom=undefined;setCruise(false);releaseControls();}
  if(!value&&tour){
    // Keep solved momentum and heading when the player takes over.
    tour=undefined;
    document.body.classList.remove('exiting');
    look.handFocus=0;
    crossing.ariaPressed='false';
    crossing.textContent=location.hash==='#gouttes'||stepSite(location.hash)?'Rejouer · R':'Traversée';
    walkAim.yaw=look.yaw;
    walkAim.pitch=look.pitch;
    look.dive=0;
    if(progress===1)setDirection(-1);
    direction.disabled=progress===0||progress===1;
    schedule();
  }
  running=value;
  if(value){atlas.hidden=true;document.body.classList.remove('planet');}
  play.ariaLabel=play.title=running?'Pause':'Lecture';
  lastTime=undefined;
  samples.length=0;
  rate.hidden=true;
  if(running)resetReport();
  schedule();
}

function setDirection(next){
  sign=next;
  const label=sign>0?'Descente':'Remontée';
  direction.querySelector('span').textContent=label;
  direction.classList.toggle('up',sign<0);
  direction.ariaLabel=label+'. Inverser le trajet';
}

// The GPU-only player waits for confirmation on a later tick. Legacy
// builds count newly submitted frames. Neither counts control-only ticks.
function sample(now){
  if(cadence){
    cadence.submit(now,phase,view.gpuState());
    if(rate.hidden||now-lastReadout>=250){
      const {fps:hz,frames}=cadence.snapshot(phase);
      if(hz===null||frames/hz<.48){rate.hidden=true;return;}
      rate.querySelector('dt').textContent=phase;
      fps.textContent=formats[1].format(hz)+' i/s';
      rate.hidden=false;
      lastReadout=now;
    }
    return;
  }
  samples.push(now);
  while(samples.length>2 && samples[1]<now-1000)samples.shift();
  const elapsed=now-samples[0];
  if(elapsed>=500 && (rate.hidden || now-lastReadout>=250)){
    const hz=1000*(samples.length-1)/elapsed;
    fps.textContent=formats[hz>=100?0:1].format(hz)+' i/s';
    lastReadout=now;
    rate.hidden=false;
  }
}

// Keep the explored position and heading when reversing the flight. The
// on-foot heading eases away above the trail without rotating the orbit.
function updateLook(){
  if(progress===0 || progress===1)leaveCloudFlight();
  if(orbital())flightAim.yaw=flightAim.pitch=0;
  const t=unit((progress-.7)/.3), weight=t*t*(3-2*t);
  look.yaw=flightAim.yaw+weight*walkAim.yaw;
  look.pitch=flightAim.pitch+weight*walkAim.pitch;
}
function turn(dx,dy){
  if(dx||dy){look.groundCamera=undefined;look.moonLens=false;}
  const aim=progress===1?walkAim:flightAim;
  if(dx)aim.yaw=Math.atan2(Math.sin(aim.yaw+dx),Math.cos(aim.yaw+dx));
  if(!dy)return;
  const offset=progress===1?flightAim.pitch:0;
  aim.pitch=Math.max(-Math.PI/2,Math.min(Math.PI/2,offset+aim.pitch+dy))-offset;
}

let shownWeather,shown,yaw,pitch,x,z,moving,wet=false,swash=false,draining=false,drying=false,growing=false,dryTimer;
function invalidate(){
  resetReport();
  samples.length=0;
  // Wheel events can arrive more often than draws. Only changing
  // phase, site or size should reset a continuous GPU measurement.
  if(!cadence)rate.hidden=true;
  lastTime=lastContact=shown=undefined;
  schedule();
}
// Resolve geography, terrain and camera rotation at most once per presented
// frame. Pointer events accumulate metres against the exact goal meanwhile.
function panFrame({x,z}){
  const {lat,lon}=view.origin.location(x,radius-(x*x+z*z)/(4*radius),z);
  return worldFrame(+lat.toFixed(7),+lon.toFixed(7));
}
function advanceAim(now){
  if(!aim){look.aim=undefined;return;}
  const span=2*flightClearance(progress)/view.camera.projectionMatrix.elements[5];
  const step=stepPan(look.aim,aim,panTime===undefined?1000/60:now-panTime,span,cssHeight);
  panTime=now;
  const frame=step===aim?(aim.frame??=panFrame(aim)):panFrame(step);
  orbit.focus(frame);
  const point=look.aim?.point??view.camera.position.clone();
  look.aim=Object.assign(step,{frame,rotation:orbit.pose.clone(),point,altitude:Math.max(0,frame.height(0,0))});
}
function draw(force=false,now=performance.now()){
  if(!tour)updateLook();
  if(progress!==1||look.moving||look.dive||look.thirdPerson||look.groundCamera)look.moonLens=false;
  if(moonLens.hidden===!!look.moonLens){moonLens.hidden=!look.moonLens;force=true;}
  const choosing=orbital();
  if(look.aim!==aim){advanceAim(now);force=true;}
  if(atlas.hidden===choosing||choosing&&orbitVersion!==orbit.version)force=true;
  if(!force && shownWeather===look.weatherTime && shown===progress && yaw===look.yaw && pitch===look.pitch &&
    x===look.x && z===look.z && moving===look.moving)return false;
  const movedAlongPath=progress!==shown;
  look.time=wind.time;
  const held=key=>Number(keys.has(key)||vertical.has(key));
  if(!tour)look.dive=held('c')-held(' ');
  down.classList.toggle('held',look.dive>0);
  up.classList.toggle('held',look.dive<0);
  look.orbit=orbital()||pending?orbit.pose.toArray(orientation):undefined;
  look.inspectWaves=waves.ariaPressed==='true';
  look.inspectRipples=scale.ariaPressed==='true';
  look.footContact=progress===1;
  look.snowfall=snowMode/60000; // m/s, 6 cm/h at normal speed
  const stats=measureGpu?gpuTimer.time('frame',()=>view.draw(progress,look)):view.draw(progress,look);
  if(look.aim){
    // Project the landing surface, not the centre of an oblique lens.
    const {point,altitude,rotation}=look.aim;
    point.set(0,radius+altitude,0).applyQuaternion(rotation);
    point.y-=radius;
    point.project(view.camera);
    const visible=Math.abs(point.x)<=1&&Math.abs(point.y)<=1&&Math.abs(point.z)<=1;
    reticle.style.visibility=visible?'visible':'hidden';
    reticle.style.left=(50+50*point.x)+'%';
    reticle.style.top=(50-50*point.y)+'%';
    aimCoords.style.left='clamp(112px,'+(visible?50+50*point.x:50)+'%,100% - 112px)';
    aimCoords.style.top='clamp(80px,'+(visible?50-50*point.y:50)+'% + 24px,100% - 100px)';
  }
  const next=progress===1?(stats.swimming?'Nage':'Sol'):choosing?'Globe':'Vol';
  if(cadence&&next!==phase)rate.hidden=true;
  phase=next;
  if(!suspended&&!status.hidden)status.hidden=true;
  measureGpu=false;
  // The nearest trees are made a little with each image: ask for the next.
  // Nor is a picture whole that is gathered from several.
  growing=!!stats.growing||!!stats.settling;
  if(growing)schedule();
  const rateWater=stats.rain+stats.snow+stats.hail;
  const showFall=!stats.under&&(!!stats.hailSample||rateWater>=.1)&&!snowMode;
  precipitationLabel.hidden=!showFall;
  if(!showFall)look.inspectFall=undefined;
  if(showFall){
    const mix=stats.rain>.1&&stats.snow>.1;
    const phase=stats.hail>.1||stats.hail>Math.max(stats.rain,stats.snow)?'hail':
      stats.rain>=stats.snow?'rain':'snow';
    const type=phase==='hail'?(mix?'Pluie, neige et grêle':stats.rain>.1?'Pluie et grêle':
      stats.snow>.1?'Neige et grêle':'Grêle'):mix?'Neige mêlée':phase==='rain'?'Pluie':'Neige';
    if(look.inspectFall&&!stats.hailSample&&stats[look.inspectFall]<=0)look.inspectFall=undefined;
    precipitationLabel.dataset.phase=phase;
    const label=look.inspectFall==='rain'?'Gouttes · 1 / 3 / 5 mm':
      look.inspectFall==='hail'?'Grêle · Fermer la loupe':
      look.inspectFall==='snow'?'Agrégats · 3 / 6 / 9 mm':type+' · '+formats[1].format(rateWater)+' mm/h';
    precipitationLabel.ariaPressed=String(!!look.inspectFall);
    precipitationLabel.title=look.inspectFall?'Fermer la loupe et reprendre la chute':
      phase==='hail'?'Suivre la formation d’un grêlon dans le nuage':
      'Examiner trois tailles de '+(phase==='rain'?'gouttes':'flocons agrégés')+' à la loupe';
    if(precipitationLabel.textContent!==label)precipitationLabel.textContent=label;
  }
  hailPlayer.show(look.inspectFall==='hail'?stats.hailSample:null);
  snowPanel.hidden=progress!==1||!stats.snowy||stats.wet;
  if(snowPanel.hidden){
    if(snowMode)setSnow(0);
    if(returnView){returnView=undefined;tracks.ariaPressed='false';}
  }else{
    const amount='+'+formats[1].format(100*stats.cover)+' cm';
    if(snowDepth.textContent!==amount)snowDepth.textContent=amount;
  }
  scale.hidden=!look.inspectWaves||!stats.swimming||stats.under;
  if(orbital()){
    orbitVersion=orbit.version;
    orbit.project(view.camera);
    const picked=view.pick(0,0)??view.origin;
    // At a pole all longitudes name the same spot. Round at the route
    // precision so sub-nanometre noise cannot flip the hemisphere label.
    const lat=Number(picked.lat.toFixed(7));
    center={lat,lon:Math.abs(lat)===90?0:Number(picked.lon.toFixed(7))};
    const text=coordinates(center);
    if(coords.value!==text)coords.value=text;
    const pole=$('#pole'),label=lat>0?'Pôle Sud':'Pôle Nord';
    if(pole.textContent!==label)pole.textContent=pole.title=label;
  }
  // Expose the presented position, including the first partial stride.
  if(progress===1&&(shown!==1||x!==look.x||z!==look.z)){
    canvas.dataset.walkX=look.x.toFixed(4);
    canvas.dataset.walkZ=look.z.toFixed(4);
  }else if(progress!==1&&canvas.hasAttribute('data-walk-x')){
    delete canvas.dataset.walkX;
    delete canvas.dataset.walkZ;
  }
  shownWeather=look.weatherTime;
  if(!weather.running)precipitationLabel.toggleAttribute('data-frozen',shownWeather===epoch+weather.at(now));
  shown=progress;
  yaw=look.yaw;
  pitch=look.pitch;
  x=look.x;
  z=look.z;
  moving=look.moving;
  const above=distance(stats.under?-stats.eyeY:stats.clearance), step=distance(stats.spacing);
  const label=stats.under?'Profondeur':'Hauteur sol';
  if(reading.textContent!==label)reading.textContent=label;
  if(height.textContent!==above){
    height.textContent=above;
    seek.setAttribute('aria-valuetext',above+(stats.under?' sous la surface':' au-dessus du sol'));
  }
  if(spacing.textContent!==step)spacing.textContent=step;
  const ground=progress===1;
  wet=ground && !!stats.wet;
  swash=ground && stats.swash;
  if(cruiseHeading!==undefined && (!ground || (runTo!==undefined?look.z>=runTo:!stats.swimming)))setCruise(false);
  draining=ground && !!stats.draining;
  drying=ground && !wet && !draining && stats.hydro.drying;
  cloth.hidden=!ground||!stats.hydro.drying||stats.swimming;
  if(!cloth.hidden){
    const label=(look.wetsuit?'Néoprène':'Tenue')+' · '+Math.max(1,Math.round(stats.hydro.wetness*100))+' % humide';
    if(cloth.value!==label)cloth.value=label;
  }
  if(atlas.hidden===choosing){
    atlas.hidden=!choosing;
    document.body.classList.toggle('planet',choosing);
  }
  // Use the last solved immersion, contact and stroke on the next step.
  look.hydro=ground?stats.hydro:undefined;
  document.body.classList.toggle('wet',wet);
  document.body.classList.toggle('swimming',ground && !!stats.swimming);
  document.body.classList.toggle('under',!!stats.under);
  document.body.classList.toggle('lakeside',ground && (wet || Math.hypot(x,z+44)<5));
  const atStart=!ground || (x===(view.spawn?.x??0) && z===(view.spawn?.z??0));
  if(spawn.hidden!==atStart)spawn.hidden=atStart;
  if(movedAlongPath){
    document.body.classList.toggle('landed',ground);
    const position=pending?.target??progress;
    seek.valueAsNumber=Math.round(position*seek.max);
    seek.style.setProperty('--done',100*position+'%');
  }
  const end=!!tour || progress===0 || ground;
  if(direction.disabled!==end)direction.disabled=end;
  if(!tour&&((ground && sign>0) || (progress===0 && sign<0))){
    if(running){report();setRunning(false);}
    setDirection(-sign);
    if(progress===0){shown=undefined;schedule();}
  }
  return true;
}

// The rate selector controls simulation time in the lake. Keep the
// camera and the frame-rate readout on the real animation clock.
function waterStep(delta){
  const rate=wet&&!running?Number(speed.value):1;
  return Math.min(.1,Math.min(.1,delta)*rate);
}
function advance(now){
  const wall=lastMove===undefined?1/60:Math.min(.1,Math.max(0,(now-lastMove)/1000));
  lastMove=now;
  const held=k=>Number(keys.has(k)||firstSteps.has(k));
  if(orbital()){
    if(!drag)orbit.turn((held('arrowright')-held('arrowleft'))*wall,
      (held('arrowup')-held('arrowdown'))*wall);
    return;
  }
  turn((held('arrowleft')-held('arrowright'))*1.95*wall,
    (held('arrowup')-held('arrowdown'))*1.5*wall);
  if(progress!==1)return;
  const dt=waterStep(wall);
  updateLook();
  const auto=cruiseHeading!==undefined,run=auto || keys.has('shift') || pad.run;
  advanceWalker(walk,look,{
    forward:auto?Math.cos(look.yaw-cruiseHeading):pad.forward+Math.max(held('w'),held('z'))-held('s'),
    right:auto?Math.sin(look.yaw-cruiseHeading):pad.right+held('d')-Math.max(held('a'),held('q')),
    run,sprint:!auto&&keys.has('e'),
  },dt);
  if(dt>0&&firstSteps.size)firstSteps.clear();
}
function driving(){
  return cruiseHeading!==undefined || firstSteps.size>0 || keys.size>Number(keys.has('shift'))+Number(keys.has('e')) || pad.forward!==0 || pad.right!==0;
}
function controlsChanged(){
  if(driving()){
    look.groundCamera=undefined;
    setRunning(false);
    if(lastStep===undefined)resetReport();
    schedule();
  }else if(lastMove!==undefined){
    if(look.coasting)schedule();
    else if(look.moving){
      look.moving=look.run=false;
      schedule();
    }
    finishWalk();
    if(!look.coasting)lastMove=undefined;
    samples.length=0;
    rate.hidden=true;
  }
}
function resetStick(){
  pad.forward=pad.right=0;
  pad.run=false;
  joystick=undefined;
  nub.style.transform='';
}
function releaseControls(){
  keys.clear();
  firstSteps.clear();
  vertical.clear();
  if(drag?.right){
    clearTimeout(drag.timer);
    if(!pending)clearAim();
  }
  drag=undefined;
  orbit?.stop();
  resetStick();
  resetMotion(look);
  controlsChanged();
  if(document.pointerLockElement===canvas)document.exitPointerLock();
}

// Wind and shoreline motion continue by default even if the player stops.
function schedule(){
  clearTimeout(dryTimer);
  if(!closed&&!suspended)request??=requestAnimationFrame(frame);
}
function updateClock(now){
  let orienting=false;
  if(pending?.aerial&&!pending.globe){
    if(pending.ready&&look.aim===aim)pending.commit();
  }else if(pending){
    const {from,to,start,duration}=pending;
    const t=duration?unit((now-start)/duration):1;
    orbit.pose.slerpQuaternions(from,to,t*t*(3-2*t));
    orienting=t<1;
    if(pending.ready&&(!orienting||pending.target===1)){
      pending.commit();
      orienting=false;
    }
  }
  if(running){
    if(lastTime!==undefined){
      intervals.push(now-lastTime);
      if(tour){
        const rate=tourEnd===exitDuration?exitRate:Number(speed.value);
        tourTime=Math.min(tourEnd,tourTime+rate*Math.min(.2,(now-lastTime)/1000));
      }else{
        // Do not skip whole cloud banks when a slow frame or a shader
        // compilation interrupts playback. Manual seeking is unrestricted.
        const delta=Number(speed.value)*(now-lastTime);
        const crossingClouds=progress>=.45 && progress<=.532;
        const step=cloudFlight?Math.min(delta,crossingClouds?20:100):delta;
        const next=unit(progress+sign*step/duration);
        if(cloudFlight && progress<.532 && next>=.532){
          progress=.532;
          report();
          setRunning(false);
        }else progress=zoomGoal(next);
      }
    }
    lastTime=now;
  }
  return orienting;
}
// The loss bit is synchronous. The cancelable event may not arrive
// until after a failed draw or resize has unwound.
function lossPending(){
  if(!stopContext||!view.context.isContextLost())return false;
  stopContext.suspend();
  return true;
}
function frame(now){
  request=undefined;
  if(suspended||closed||lossPending())return;
  try{
    cadence?.poll(now);
    // Keep at most two unfinished scene draws. Input is still coalesced
    // into the next tick. Do not advance a camera for an unsent image.
    if(cadence&&(cadence.busy()||(cadence.pending&&!cadence.ready))){
      if(cadence.ready)blockedTicks++;
      schedule();
      return;
    }
    // A linked observation samples its stated epoch even if GPU
    // preparation takes seconds. Live weather resumes on the next frame.
    look.weatherTime=!phase&&look.inspectFall==='hail'?epoch:epoch+weather.at(now);
    falling.advance(now,weather.running);
    look.fallTime=falling.time;
    let orienting=updateClock(now);
    if(tour){
      const {progress:position,look:pose}=tour(tourTime);
      progress=position;
      Object.assign(look,pose);
    }
    // Never draw the old terrain past the shared planetary portion of flight.
    const goal=zoom&&zoomGoal(zoom.target);
    const target=zoom?stepZoom(view,zoom,progress,now,goal,.5/seek.max,look,weather.running&&progress===shown):
      view.waiting(progress,progress,look)?undefined:progress;
    if(target===undefined){
      lastTime=lastContact=lastMove=undefined;
      rate.hidden=true;
      if(!phase){
        const label=view.gpuState().preparing;
        if(label)$('#render-state').textContent=buildName+' · Préparation · '+label;
      }
      schedule();
      return;
    }
    if(zoom){
      progress=target;
      if(progress===zoom.target)zoom=undefined;
      else if(progress!==goal)orienting=true;
    }
    // Do not open a timing query around shader creation or first use.
    if(cadence?.ready||(!cadence&&phase))measure(now);
    if(tour){
      wind.seek(tourTime,now);
      lastContact=now;
      draw(true);
      sample(now);
      if(tourTime>=tourEnd){report();setRunning(false);}
      else schedule();
      return;
    }
    const drive=driving(),stepping=drive||look.coasting;
    if(orbital())orbit.tick(now);
    if(cruiseHeading!==undefined && shown===undefined)lastMove=now;
    else if(!running&&stepping)advance(now);
    // Continue the simulation after key-up until momentum and runoff
    // have both settled. Only user input contributes to the walk report.
    if(snowMode){
      if(lastSnow!==undefined)look.snowTime+=Math.max(0,now-lastSnow)*.001;
      lastSnow=now;
    }
    // Weather can be accelerated while wind waves keep their own pace.
    // Freeze the aerial scene together. On foot the breeze switch only
    // applies at rest, and the swimmer always retains a live surface.
    const ground=progress===1;
    const relaxing=ground&&(view.trampling.relaxing||view.pebbles.moving);
    const recovering=ground&&look.exertion?.ventilation>.01;
    const live=ground&&(recovering || relaxing || wet || draining || !!snowMode || breeze.ariaPressed==='true');
    const active=live || drying || drive || look.coasting || !!drag;
    wind.advance(now,ground?active:weather.running||drive,ground&&wet?waterStep:undefined);
    // Moist fibres can keep drying between drops. Decouple their slow
    // colour change from full-rate animation while standing on shore.
    if(ground&&active) {
      if(lastContact!==undefined){
        const delta=Math.max(0,(now-lastContact)/1000);
        const dt=drying&&!look.moving?delta:waterStep(delta);
        if(look.exertion&&!stepping&&!running)walk(look,{},dt);
        if((recovering || relaxing || wet || draining || drying || (swash&&live)) && !look.moving)look.elapsed+=dt;
      }
      lastContact=now;
    }else lastContact=undefined;
    // The last substep can stop after a short displacement. Preserve
    // its elapsed time and draw a resting pose before going idle.
    if(!drive && !look.coasting){
      lastMove=undefined;
      look.moving=look.run=false;
    }
    if(pending?.explain){
      // The old chart is still interactive. A background handoff needs
      // no banner unless the camera is actually waiting at its edge.
      if(pending.aerial){
        const blocked=zoom?progress===goal:running&&progress===zoomGoal(sign>0?1:0);
        transfer.hidden=!blocked;
      }else transfer.hidden=running&&progress<orbitalLimit;
    }
    const drawn=draw(hailPlayer.advance(now)||live||drying||growing||!!pending&&(!pending.aerial||pending.globe),now);
    if(drawn)sample(now);
    // Keep a held grab across the globe/flight boundary and long trackpad
    // sweeps. Only request a new chart if the old one runs out of coverage.
    if(drag?.right&&zoom&&!pending&&goal<aerialLimit&&zoom.target>goal)
      drag.extend();
    if(!pending){
      const stopped=orbital()&&!zoom&&!drag&&!orbit.active&&center;
      approach.anticipate(!relighting&&stopped&&(center.lat!==view.origin.lat||center.lon!==view.origin.lon)?center:null);
    }
    if(orienting||orbit.active||look.aim!==aim||pending?.ready||
      (running&&!(pending&&sign>0&&progress===orbitalLimit)))schedule();
    else if(drive && drawn){
      if(progress===1) {
        if(lastStep===undefined)resetReport();
        else {
          intervals.push(now-lastStep);
          if(intervals.length>600)intervals.shift();
        }
        lastStep=now;
      }
      schedule();
    }else if(!document.hidden && (look.coasting || live || hailPlayer.active || weather.running)){
      schedule();
    }else if(drying){
      rate.hidden=true;
      dryTimer=setTimeout(schedule,230);
    }else if(!drawn){
      finishWalk();
      cadence?.reset();
      samples.length=0;
      rate.hidden=true;
    }
  }catch(error){if(!lossPending())fail(error);}
}

function resize(animate=true){
  const {clientWidth:w,clientHeight:h}=canvas;
  if(!w||!h||closed||suspended)return;
  cssHeight=h;
  if(adaptive)adaptive.most=frameSize(w,h,devicePixelRatio).most;
  const scale=adaptive?.ratio??1;
  const frame=frameSize(w,h,devicePixelRatio,scale),{width:x,height:y}=frame;
  // A run that is measured shows what it draws, as it always did.
  const full=adaptive?.gathers?frame.shown:undefined;
  if(x===width&&y===heightPx&&shownSize?.width===full?.width&&shownSize?.height===full?.height)return;
  cadence?.reset();
  width=x;heightPx=y;shownSize=full;
  view.resize(width,heightPx,shownSize);
  if(adaptive){
    canvas.dataset.renderScale=String(scale);
    rate.title='Images WebGL confirmées par le GPU · '+width+' × '+heightPx+' calculés'+(full?', '+full.width+' × '+full.height+' affichés':'');
  }
  if(animate)invalidate();
}

function bind(next){
  cadence?.reset();
  const controller=createWalker(next.walkHeight,next.obstacles,{...capacity,swim:true,inertia:true,contact:next.contact});
  const globe=createOrbit(next.origin);
  view=next;
  orbit=globe;
  orbitVersion=center=undefined;
  walk=controller;
  look.x=next.spawn?.x??0;
  look.z=next.spawn?.z??0;
  look.hydro=undefined;
}

function clearTransfer(){
  clearTimeout(pending?.timer);
  clearTimeout(pending?.startTimer);
  pending=undefined;
  transfer.hidden=true;
  canvas.ariaBusy='false';
}
function abortTransfer(keepAim=false){
  if(!pending)return;
  const trip=pending;
  if(trip.aerial&&!keepAim)clearAim();
  clearTransfer();
  trip.controller?.abort();
  trip.ready?.dispose();
}

function seekTo(position){
  look.groundCamera=undefined;
  zoom=undefined;
  clearTimeout(routeTimer);
  setCruise(false);
  releaseControls();
  setRunning(false);
  progress=unit(position);
  orbit.focus();
  look.elapsed=look.distance=0;
  look.heading=undefined;
  wet=draining=drying=false;
  invalidate();
}
function pan(dx,dy){
  if(lastStep===undefined)resetReport();
  setRunning(false);
  const gain=(progress===1?-1:1)*1.6/canvas.clientHeight;
  turn(dx*gain,dy*gain);
  schedule();
}

function dispose(){
  if(closed)return;
  closed=true;
  relighting?.abort();
  starting.abort();
  stopContext?.();
  clearTimeout(routeTimer);
  approach.cancel();
  abortTransfer();
  clearTimeout(dryTimer);
  clearTimeout(routeTimer);
  releaseControls();
  setRunning(false);
  cancelAnimationFrame(request);
  observer?.disconnect();
  cadence?.dispose();
  gpuTimer?.dispose();
  view?.dispose();
}
function showError(error){
  // Hide all live controls, including the atlas and swimming panels.
  for(const element of status.parentElement.children)element.toggleAttribute('hidden',element!==status);
  status.classList.add('replay');
  status.querySelector('h1').hidden=status.querySelector('.actions').hidden=false;
  $('#render-state').textContent=explanation(error);
  status.querySelector('pre').textContent=String(error?.message||error).slice(0,2048);
  const previous=location.hash==='#diagnostic'&&lastProbe(buildName);
  if(previous)status.querySelector('pre').textContent+='\nDernier essai dans cet onglet\n'+previous;
  status.querySelector('button').onclick=()=>location.reload();
}
function showDeviceError(error){
  showError(error);
  status.classList.add('device-error');
  const absent=error?.kind==='disabled'||error?.kind==='unavailable';
  const blocked=absent||['software','unverified','quality'].includes(error?.kind);
  const heading=status.querySelector('h1');
  heading.textContent=blocked?'Nadir · WebGL 2 indisponible':'Nadir · Rendu interrompu';
  const online=/^https?:$/.test(location.protocol);
  const note=$('#video-note');
  if(blocked){
    const details=status.querySelector('pre');
    const onMac=/Macintosh/.test(navigator.userAgent);
    const chrome=/Chrome|Edg|Chromium/.test(navigator.userAgent);
    let guidance;
    const embedded=window.self!==window.top;
    const context=embedded?'Vue intégrée':online?'Page web':'Fichier local';
    const checks=document.createElement('div');
    checks.id='gpu-checks';
    note.before(checks);
    function record(label,value){
      const row=document.createElement('div');
      row.textContent=label+' · '+value;
      checks.append(row);
      details.textContent+='\n'+row.textContent;
    }
    details.textContent=buildName+' · '+context+'\n'+details.textContent;
    if(backendRetried)details.textContent+='\nCréation différée · seconde tentative effectuée';
    if(absent){
      // A failure message may belong to a single rejected preference.
      // Compare with a fresh canvas before drawing any conclusion.
      const plain=standardWebGL(document.createElement('canvas'),message=>{
        details.textContent+='\nTest standard · '+message.slice(0,1024);
      });
      const label={available:'disponible',software:'logiciel',absent:'indisponible',
        disabled:'désactivé par le navigateur',lost:'contexte créé puis perdu',
        exception:'exception à la création',unreadable:'contexte créé, capacités illisibles'};
      record('WebGL 2 standard',label[plain]);
      record('WebGL 2 avec les réglages de Nadir',error.creationThrew?'exception à la création':'refusé');
      const refused=plain==='absent'||plain==='disabled';
      const state=$('#render-state');
      if(refused){
        state.textContent=plain==='disabled'?
          'Le navigateur signale que le rendu graphique est désactivé pour cette page. Aucun contexte WebGL 2 n’a été créé, même sur un canevas vide.':
          'Le navigateur ne crée aucun contexte WebGL 2 dans cette fenêtre, même sur un canevas vide.';
        if(chrome&&!embedded){
          const browser=/Edg/.test(navigator.userAgent)?'edge':'chrome';
          guidance='Dans '+browser+'://gpu, consulte Problems Detected et GPU process crash count. '+
            'Si le seuil de plantages est atteint, ferme les onglets 3D, quitte le navigateur'+
            (onMac?' avec ⌘Q':' complètement')+' puis relance-le. '+
            'Sinon, vérifie l’accélération graphique dans '+browser+'://settings/system.';
        }
      }else if(plain==='lost'){
        heading.textContent='Nadir · Contexte WebGL 2 perdu';
        state.textContent='Le navigateur a créé le contexte de test puis l’a perdu avant le premier dessin.';
      }else if(plain==='exception'||plain==='unreadable'){
        heading.textContent='Nadir · Test WebGL 2 interrompu';
        state.textContent='Le test standard a déclenché une erreur. Consulte le diagnostic technique.';
      }else{
        heading.textContent='Nadir · Profil de rendu indisponible';
        state.textContent='WebGL 2 répond au test standard. Les réglages de Nadir ne permettent pas de démarrer la scène.';
      }
      if(refused&&navigator.gpu?.requestAdapter){
        // A separate graphics API may be available even when WebGL is
        // not. This checks availability only and never requests a device.
        Promise.resolve().then(()=>navigator.gpu.requestAdapter()).then(adapter=>{
          record('WebGPU',adapter?'adaptateur disponible (Nadir utilise WebGL 2)':'aucun adaptateur');
        }).catch(()=>record('WebGPU','non vérifiable'));
      }
    }else if(error.kind==='software'){
      heading.textContent='Nadir · Rendu logiciel détecté';
      record('Profil de Nadir','GPU local requis');
    }else if(error.kind==='quality'){
      heading.textContent='Nadir · Profil de rendu indisponible';
      record('Contexte obtenu',error.message);
    }else if(error.kind==='unverified'){
      heading.textContent='Nadir · Pilote non identifié';
    }
    if(embedded)note.textContent='Copie ce lien dans un navigateur sur ton appareil pour sortir de la vue intégrée.';
    else if(guidance)note.textContent=guidance;
    else if(onMac)note.textContent=chrome?
      'Quitte complètement le navigateur avec ⌘Q, puis relance-le. '+(online?
        'Tu peux aussi ouvrir le lien directement dans Safari.':'Tu peux aussi ouvrir ce fichier dans Safari.'):
      'Sur Mac, compare avec Chrome. Dans chrome://gpu, vérifie la ligne WebGL2 et la section Problems Detected.';
    else note.textContent='Vérifie l’accélération graphique dans les paramètres système de ton navigateur puis relance-le.';
  }
  const actions=document.createElement('div');
  actions.className='device-links';
  status.querySelector('.actions').before(actions);
  const url=new URL(location.href);
  // Keep the requested scene and build, not temporary host parameters.
  const version=url.searchParams.get('v');
  const scene=url.searchParams;
  const selected=['heure','jour','meteo','generation','loupe','age','veines','expression'].filter(key=>scene.has(key))
    .map(key=>[key,scene.get(key)]);
  url.search='';
  if(version&&/^[a-f0-9]+$/i.test(version))url.searchParams.set('v',version);
  for(const [key,value] of selected)url.searchParams.set(key,value);
  const link=document.createElement('a');
  link.href=url.href;
  link.target='_blank';
  link.rel='noopener noreferrer';
  link.textContent='Ouvrir dans un onglet';
  const copy=document.createElement('button');
  copy.textContent='Copier le lien';
  const field=document.createElement('input');
  field.type='text';
  field.readOnly=true;
  field.hidden=true;
  field.value=url.href;
  field.setAttribute('aria-label','Adresse de la scène à copier');
  copy.onclick=async()=>{
    try{
      await navigator.clipboard.writeText(url.href);
      copy.textContent='Lien copié';
    }catch{
      field.hidden=false;
      field.focus();
      field.select();
      copy.textContent='Copier manuellement';
    }
  };
  if(online)actions.append(link,copy);
  const log=status.querySelector('pre');
  const report=document.createElement('button');
  report.textContent='Copier le diagnostic';
  report.onclick=async()=>{
    try{
      await navigator.clipboard.writeText(log.textContent);
      report.textContent='Diagnostic copié';
    }catch{
      log.closest('details').open=true;
      const range=document.createRange();
      range.selectNodeContents(log);
      const selection=getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      log.focus();
    }
  };
  actions.append(report);
  if(!online)return;
  if(typeof __NADIR_DEVICE__!=='undefined'&&__NADIR_DEVICE__&&typeof __NADIR_DESKTOP__==='undefined'){
    // Download the original offline page without host-injected scripts.
    const preview=typeof __NADIR_PREVIEW__!=='undefined'&&__NADIR_PREVIEW__;
    const file=document.createElement('a');
    file.textContent=preview?'Télécharger la démo (.zip)':'Télécharger la démo autonome';
    // Vol previews share one download endpoint. Include the revision in
    // its URL so switching releases cannot hit an earlier cached archive.
    const sharedArchive=!!releaseFile?.[1];
    const archive=revision&&!sharedArchive?'nadir-gpu-'+revision+'.zip':'nadir-gpu.zip';
    file.href=preview?new URL(archive,url).href:url.href.split('#')[0];
    if(preview&&sharedArchive)file.search='?v='+revision;
    file.download=preview?archive:'nadir-gpu.html';
    actions.append(file);
  }
  actions.append(field);
}
function fail(error){
  if(closed)return;
  console.warn(error);
  try{dispose();}catch(reason){console.error(reason);}
  if(typeof __NADIR_DEVICE__==='undefined'||__NADIR_DEVICE__){
    showDeviceError(error);
  }else{
    import('./fallback.js').then(({fallback})=>fallback(error,center??view?.origin??destination(),destination,showError,{solarHour,solarDay}))
      .catch(reason=>{console.error(reason);showError(error);});
  }
}

function connect(){
  const timeInput=$('#solar-hour'),season=$('#solar-day'),notice=$('#solar-state');
  const applySun=solarPanel.querySelector('[type=submit]');
  const dayNumber=$('#solar-number'),aimMoon=$('#moon-aim');
  const date=new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'long',timeZone:'UTC'});
  const dates=Array.from(season.options);
  let longitude=0,localFrame;
  function showDay(day){
    // Retain the seasonal shortcuts and at most one custom date.
    if(season.options.length>dates.length)season.remove(dates.length);
    if(!dates.some(o=>+o.value===day))
      season.add(new Option(date.format(Date.UTC(2025,0,Math.floor(day))),day));
    season.value=String(day);
  }
  function previewMoon(){
    const day=dayNumber.valueAsNumber;
    if(!timeInput.value||!dayNumber.validity.valid)return;
    const hour=dayHours(timeInput.valueAsNumber/3600000-longitude/15);
    const a=lunarSky(day,hour,localFrame,solarDirection(hour,day));
    const {fraction,waxing,moon,solarEclipse,lunarEclipse}=a;
    const name=fraction<.01?'Nouvelle lune':fraction>.99?'Pleine lune':
      Math.abs(fraction-.5)<.035?(waxing?'Premier quartier':'Dernier quartier'):
      (fraction>.5?'Gibbeuse ':'Lune ')+(waxing?'croissante':'décroissante');
    const event=solarEclipse?'Éclipse solaire':lunarEclipse&&moon[1]>0?'Éclipse lunaire':'';
    $('#lunar-phase').textContent=(event||name)+' · '+Math.round(100*(event?solarEclipse||lunarEclipse:fraction))+' %';
    const angle=Math.asin(Math.min(1,Math.max(-1,moon[1])))*180/Math.PI;
    const azimuth=(Math.round(Math.atan2(moon[0],-moon[2])*180/Math.PI)+360)%360;
    $('#lunar-position').textContent=angle<0?'Lune sous l’horizon':'Hauteur '+Math.round(angle)+'° · Azimut '+azimuth+'°';
    const cm=Math.round(100*a.tide.height);
    $('#lunar-tide').textContent='Marée d’équilibre '+(cm>0?'+':'')+cm+' cm';
    const disc=$('#lunar-disc'),arc=20*(2*fraction-1);
    disc.setAttribute('d','M0 -20 A20 20 0 0 1 0 20 A'+Math.abs(arc)+' 20 0 0 '+Number(arc>0)+' 0 -20Z');
    disc.setAttribute('transform',waxing?'scale(1 1)':'scale(-1 1)');
    disc.setAttribute('fill',lunarEclipse?'#d8815b':'#fff5dc');
    aimMoon.parentElement.hidden=progress!==1||moon[1]<0;
    if(aimMoon.parentElement.hidden)aimMoon.checked=false;
  }
  season.onchange=()=>{dayNumber.value=season.value;previewMoon();};
  dayNumber.oninput=()=>{if(dayNumber.validity.valid)showDay(dayNumber.valueAsNumber);previewMoon();};
  timeInput.oninput=previewMoon;
  function pointAtMoon(){
    const [x,y,z]=view.astronomy.moon;
    if(progress!==1||y<0)return;
    setRunning(false);
    setCruise(false);
    setPerson(false);
    walkAim.yaw=Math.atan2(-x,-z)-flightAim.yaw;
    // The ground route already pitches the eye six degrees down.
    walkAim.pitch=Math.asin(Math.min(1,y))+Math.PI/30-flightAim.pitch;
    look.moonLens=true;
    invalidate();
  }
  $('#sun-control').onclick=()=>{
    if(suspended||closed)return;
    const site=selectedSite();
    longitude=site.lon;
    $('#solar-site').textContent=coordinates(site);
    const minutes=Math.round(dayHours(solarHour+longitude/15)*60)%1440;
    timeInput.value=String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
    localFrame=worldFrame(site.lat,site.lon).basis;
    dayNumber.value=String(solarDay);
    showDay(solarDay);
    aimMoon.checked=!!look.moonLens;
    previewMoon();
    notice.textContent='';
    solarPanel.showModal();
  };
  $('#solar-cancel').onclick=()=>solarPanel.close();
  solarPanel.onclose=()=>{
    relighting?.abort();
    relighting=undefined;
    applySun.disabled=false;
  };
  solarPanel.querySelector('form').onsubmit=async event=>{
    event.preventDefault();
    if(relighting||closed||suspended)return;
    if(pending||aim||drag){
      notice.textContent='Attends que le déplacement se termine.';
      return;
    }
    const [hour,minute]=timeInput.value.split(':').map(Number);
    const nextHour=dayHours(hour+minute/60-longitude/15),day=dayNumber.valueAsNumber;
    if(day===solarDay&&Math.round(dayHours(solarHour+longitude/15)*60)%1440===hour*60+minute){
      if(aimMoon.checked)pointAtMoon();
      else if(look.moonLens){look.moonLens=false;invalidate();}
      solarPanel.close();
      return;
    }
    setRunning(false);
    zoom=undefined;
    setCruise(false);
    approach.cancel();
    const source=view,controller=new AbortController();
    relighting=controller;
    applySun.disabled=true;
    notice.textContent='Calcul des ombres…';
    let ready;
    try{
      ready=await source.travel(source.origin,{signal:controller.signal,solarHour:nextHour,solarDay:day});
      if(controller.signal.aborted||closed||suspended||!solarPanel.open)return;
      if(view!==source||pending||drag||aim||zoom||running){
        notice.textContent='La position a changé. Applique à nouveau la lumière.';
        return;
      }
      ready.resize(width,heightPx,shownSize);
      const controllerNext=createWalker(ready.walkHeight,ready.obstacles,{...capacity,swim:true,inertia:true,contact:ready.contact});
      // Keep the eye, the geographic orbit and all movement clocks.
      approach.cancel();
      walk=controllerNext;
      view=ready;
      ready=undefined;
      source.dispose();
      solarHour=nextHour;
      solarDay=day;
      look.moonLens=false;
      if(aimMoon.checked)pointAtMoon();
      cadence?.reset();
      invalidate();
      solarPanel.close();
      const url=new URL(location.href);
      url.searchParams.set('heure',String(+solarHour.toFixed(8)));
      url.searchParams.set('jour',String(day));
      history.replaceState(null,'',url);
    }catch(error){
      if(!controller.signal.aborted){
        console.error(error);
        notice.textContent='Éclairage indisponible. Réessaie dans un instant.';
      }
    }finally{
      ready?.dispose();
      if(relighting===controller){
        relighting=undefined;
        applySun.disabled=false;
      }
    }
  };
  const viewpoints=$('#views'),names=Object.keys(views);
  const labels={sun:'Contre-jour',glade:'Clairière',wall:'Falaise',front:'Sentier'};
  let next=0;
  function labelView(){
    viewpoints.ariaLabel=viewpoints.title='Vues au sol · '+labels[names[next]]+' ('+(next+1)+'/'+names.length+')';
  }
  labelView();
  profile.onchange=()=>{
    look.observer=profile.value;
    invalidate();
  };
  function setPerson(third){
    look.groundCamera=undefined;
    look.moonLens=false;
    look.thirdPerson=third;
    look.grazing=false;
    look.detail=false;
    person.ariaPressed=String(third);
    person.querySelector('span').textContent=third?'3e pers.':'1re pers.';
    person.title=third?'Première personne (V) · Plan rapproché (B)':'Passer en troisième personne (V) · Vue rasante (B)';
  }
  tracks.onclick=()=>{
    if(returnView){
      const {yaw,pitch,third,detail,grazing}=returnView;
      Object.assign(walkAim,{yaw,pitch});
      setPerson(third);
      look.detail=detail;
      look.grazing=grazing;
      returnView=undefined;
    }else{
      returnView={...walkAim,third:look.thirdPerson,detail:look.detail,grazing:look.grazing};
      walkAim.yaw=(look.heading??look.yaw)+Math.PI-flightAim.yaw;
      walkAim.pitch=-.84-flightAim.pitch;
      setPerson(false);
    }
    tracks.ariaPressed=String(!!returnView);
    invalidate();
  };
  snow.onclick=()=>{
    setSnow(snowMode===0?300:snowMode===300?1:0);
    invalidate();
  };
  function toggleDetail(){
    if(tour)setRunning(false);
    if(look.thirdPerson)look.detail=Number(look.detail)<.5;
    else look.grazing=!look.grazing;
    invalidate();
  }
  person.onclick=()=>{
    if(tour)setRunning(false);
    setPerson(!look.thirdPerson);
    invalidate();
  };
  let lakeSuit=true;
  outfit.onchange=()=>{
    if(tour)setRunning(false);
    // Keep the current immersion, stroke and camera for direct comparison.
    outfit.blur();
    lakeSuit=look.wetsuit=outfit.value==='wetsuit';
    invalidate();
  };
  function jump({x=0,z=0,yaw=0,pitch=0,heading,detail=false,grazing=false},third=false,wetsuit=false){
    if(pending)cancelTrip();
    setCruise(false);
    seekTo(1);
    flightAim.yaw=flightAim.pitch=0;
    walkAim.yaw=yaw;
    walkAim.pitch=pitch;
    look.x=x;
    look.z=z;
    look.heading=heading;
    look.wetsuit=wetsuit;
    outfit.value=wetsuit?'wetsuit':'hiking';
    setPerson(third);
    look.detail=detail;
    look.grazing=grazing;
  }
  function startScene(hash){
    const pose=sceneStart(hash,view);
    if(!pose)return false;
    if(hash==='#nage')lakeSuit=true;
    jump(pose,pose.third,hash==='#lac'?lakeSuit:pose.wetsuit);
    if(pose.runTo!==undefined)setCruise(true,pose.runTo);
    if(pose.cloud){
      cloudFlight=true;
      previousSpeed=speed.value;
      seekTo(pose.progress);
      setDirection(1);
      speed.value='.25';
      if(pose.autoplay)setRunning(true);
    }else if(pose.progress<1){
      seekTo(pose.progress);
      flightAim.yaw=pose.yaw;
      flightAim.pitch=pose.pitch;
      walkAim.yaw=walkAim.pitch=0;
    }else if(pose.time!==undefined)wind.seek(pose.time);
    return true;
  }
  function homeScene(hash){
    if(view.origin.home)startScene(hash);
    else location.hash=hash;
  }
  lake.onclick=()=>homeScene('#lac');
  $('#swimmer').onclick=()=>homeScene('#nage');
  function startWake(){
    // Prime the real solver without drawing the lead-in. Preserve the
    // stroke, fluid field and momentum of this exact frame on handover.
    seekTo(1);
    setDirection(-1);
    setPerson(true);
    lakeSuit=true;
    outfit.value='wetsuit';
    // Prime the wake without stamping a hidden approach across the bank.
    const {look:pose}=createCrossing(view,{footContact:false})(13.68);
    // Oblique incidence makes the ripples readable in the sky reflection.
    Object.assign(pose,{yaw:-1.16,pitch:-.1,detail:.36});
    Object.assign(look,pose);
    wind.seek(pose.time);
    flightAim.yaw=flightAim.pitch=0;
    walkAim.yaw=pose.yaw;
    walkAim.pitch=pose.pitch;
    setCruise(true);
  }
  cruise.onclick=()=>{
    if(tour)setRunning(false);
    setCruise(cruiseHeading===undefined);
    controlsChanged();
    canvas.focus({preventScroll:true});
  };
  function setRipples(fine){
    scale.ariaPressed=String(fine);
    const unit=fine?'mm':'cm';
    scale.querySelector('b').textContent='−5 '+unit;
    scale.querySelector('strong').textContent='+5 '+unit;
    scale.querySelector('span').textContent=fine?'Rides de contact':'Sillage hors vent';
  }
  scale.onclick=()=>{
    setRipples(waves.ariaPressed!=='true'||scale.ariaPressed!=='true');
    waves.ariaPressed='true';
    canvas.focus({preventScroll:true});
    invalidate();
  };
  waves.onclick=()=>{
    setRipples(false);
    waves.ariaPressed=String(waves.ariaPressed!=='true');
    canvas.focus({preventScroll:true});
    invalidate();
  };
  overhead.onclick=()=>{
    if(tour)setRunning(false);
    setPerson(true);
    flightAim.yaw=flightAim.pitch=0;
    look.heading??=look.yaw;
    walkAim.yaw=(cruiseHeading??look.heading)+.23;
    walkAim.pitch=-.995;
    canvas.focus({preventScroll:true});
    invalidate();
  };
  function startSteps(site){
    if(!view.origin.home||pending)return;
    const pass=stepTour(view,site);
    jump(pass(0).look,true);
    tour=pass;
    tourEnd=pass.duration;
    tourTime=0;
    crossing.ariaPressed='true';
    crossing.textContent='Piloter';
    setRunning(true);
    Object.assign(look,tour(0).look);
  }
  function startExit(){
    if(!view.origin.home||pending)return;
    jump({},true,true);
    lakeSuit=true;
    waves.ariaPressed='false';
    setRipples(false);
    tour=createWaterExit(view);
    tourEnd=exitDuration;
    tourTime=0;
    document.body.classList.add('exiting');
    crossing.ariaPressed='true';
    crossing.textContent='Piloter';
    setRunning(true);
    // Be ready for a manual takeover before the first frame arrives.
    Object.assign(look,tour(0).look);
  }
  $('#exit-replay').onclick=startExit;
  $('#exit-manual').onclick=()=>setRunning(false);
  $('#exit-rate').onclick=()=>{
    exitRate=exitRate===1?.5:1;
    $('#exit-rate').textContent=exitRate===1?'Ralenti':'Vitesse normale';
  };
  function startCrossing(){
    if(!view.origin.home){location.hash='traversee';return;}
    if(pending)cancelTrip();
    seekTo(0);
    setDirection(1);
    setPerson(true);
    outfit.value='wetsuit';
    lakeSuit=true;
    flightAim.yaw=flightAim.pitch=walkAim.yaw=walkAim.pitch=0;
    tour=createCrossing(view);
    tourEnd=crossingDuration;
    tourTime=0;
    crossing.ariaPressed='true';
    crossing.textContent='Piloter';
    setRunning(true);
  }
  crossing.onclick=()=>{
    if(runTo!==undefined)setCruise(false);
    else if(location.hash==='#course-ville'&&view.origin.home&&startScene(location.hash))invalidate();
    else if(tour)setRunning(false);
    else if(stepSite(location.hash)&&view.origin.home)startSteps(stepSite(location.hash));
    else if(location.hash==='#gouttes'&&view.origin.home)startExit();
    else startCrossing();
  };
  function applyRoute(){
    leaveCloudFlight();
    if(stepSite(location.hash)){startSteps(stepSite(location.hash));return;}
    if(location.hash==='#gouttes'){startExit();return;}
    crossing.textContent='Traversée';
    if(location.hash==='#survol'){
      // Keep the normal flight path, lens and controls above open water.
      // The ground endpoint is the same lake column after a wheel zoom.
      jump({z:-116},true,true);
      seekTo(.795);
      flightAim.pitch=.27;
      setDirection(1);
      breeze.ariaPressed='true';
      waves.ariaPressed='false';
      setRipples(false);
      return;
    }
    if(startScene(location.hash))return;
    if(location.hash==='#meteo'){
      jump({});
      seekTo(.44);
      setDirection(1);
      setWeatherRate(30);
      return;
    }
    if(location.hash==='#approche'){
      jump({});
      seekTo(.45);
      setDirection(1);
      setRunning(true);
    }
    if(!location.hash||location.hash.startsWith('#monde'))seekTo(0);
    if(location.hash.startsWith('#vol=')){
      const paused=atlasRoute.exec(location.hash)?.[4];
      seekTo(Number(paused??0));
      look.x=view.spawn?.x??0;
      look.z=view.spawn?.z??0;
      flightAim.yaw=flightAim.pitch=walkAim.yaw=walkAim.pitch=0;
      setDirection(1);
      setPerson(true);
      look.wetsuit=submergedStart();
      outfit.value=look.wetsuit?'wetsuit':'hiking';
      if(!paused)setRunning(true);
    }
    if(location.hash==='#traversee')startCrossing();
    if(location.hash==='#sillage'||location.hash==='#impacts'){
      const fine=location.hash==='#impacts';
      startWake();
      waves.ariaPressed=String(fine);
      setRipples(fine);
      if(fine)overhead.click();
    }
  }
  function submergedStart(){
    return sceneStart('#sol',view).wetsuit;
  }
  function cancelTrip(){
    if(!pending)return;
    const aerial=pending.aerial;
    zoom=undefined;
    clearTimeout(routeTimer);
    releaseControls();
    abortTransfer();
    setRunning(false);
    if(aerial){
      orbit.focus();
      history.replaceState(null,'',siteHash(view.origin,'vol',progress));
      invalidate();
      return;
    }
    progress=0;
    setDirection(1);
    // Keep the globe at its current attitude so the user can immediately
    // drag elsewhere. The terrain beneath it is still the previous site.
    history.replaceState(null,'',view.origin.home?'#monde':siteHash(view.origin,'monde'));
    invalidate();
  }
  cancel.onclick=cancelTrip;

  // The old tangent frame renders the globally sampled planet until the
  // new local mesh, solver and contact data can take over together.
  function prepare(next,aerial=false,light){
    const from=orbit.pose.clone();
    if(!aerial)seekTo(orbital()?progress:0);
    orbit.focus(next);
    const to=orbit.pose.clone();
    orbit.pose.copy(from);
    if(!aerial)flightAim.yaw=flightAim.pitch=walkAim.yaw=walkAim.pitch=0;
    const trip=pending={light,aerial,globe:aerial&&drag?.globe,next,from,to,start:performance.now(),
      duration:Math.min(540,320*from.angleTo(to)),commit};
    canvas.ariaBusy='true';
    transfer.hidden=true;
    cancel.title=aerial?'Annuler la nouvelle destination (Échap)':'Retour à l’orbite (Échap)';
    transfer.querySelector('span').textContent='Préparation du relief…';
    cancel.hidden=false;
    trip.timer=setTimeout(()=>{
      if(pending!==trip)return;
      trip.explain=true;
      schedule();
    },aerial?1200:240);
    if(aerial){
      trip.controlled=true;
      schedule();
    }else planTransfer();
    function commit(){
      const previous=view;
      try{
        trip.ready.resize(width,heightPx,shownSize);
        bind(trip.ready);
        if(light)({solarHour,solarDay}=light);
      }catch(error){failed(error);return;}
      if(aerial){
        if(drag?.right){
          drag.globe=false;
          drag.previous=undefined;
        }
        clearAim();
        // A shader can delay the first draw after bind. A new grab in
        // that interval must not interpolate from the old chart's metres.
        look.aim=undefined;
        look.elapsed=look.distance=0;
        look.heading=undefined;
        const t=zoom?.target??progress;
        const route=t===1?siteHash(next,'sol'):t===0?siteHash(next,'monde'):siteHash(next,'vol',t);
        history.replaceState(null,'',route);
      }
      clearTransfer();
      previous.dispose();
      if(trip.controlled){
        if(!zoom)progress=trip.target??progress;
        setPerson(true);
        look.wetsuit=submergedStart();
        outfit.value=look.wetsuit?'wetsuit':'hiking';
        lastMove=undefined;
      }else applyRoute();
      // Do not charge a stall at the orbital limit to the flight clock.
      lastTime=lastContact=shown=undefined;
    }
    function failed(error){
      if(pending!==trip)return;
      console.error(error);
      cancelTrip();
      transfer.querySelector('span').textContent='Relief indisponible. Choisis un autre lieu.';
      cancel.hidden=true;
      transfer.hidden=false;
      setTimeout(()=>{if(!pending)transfer.hidden=true;},4500);
    }
    async function load(){
      clearTimeout(trip.startTimer);
      trip.startTimer=undefined;
      try{
        // An anticipated site contains shadows baked for the previous sun.
        // Prepare the new site and its light together, then commit both.
        let ready;
        if(light){
          approach.cancel();
          trip.controller=new AbortController();
          ready=await view.travel(next,{signal:trip.controller.signal,...light});
        }else{
          const job=approach.take(next);
          trip.controller=job.controller;
          ready=await job.promise;
        }
        if(pending!==trip){ready?.dispose();return;}
        trip.ready=ready;
        schedule();
      }catch(error){failed(error);}
    }
    // The preview already follows the hand. Coalesce successive grabs
    // before allocating terrain workers. A held zoom at the edge of the
    // current chart has already waited for a quiet interval in extendAim.
    if(aerial&&!drag&&(!zoom||zoom.target===zoomGoal(zoom.target))){
      trip.load=load;
      trip.startTimer=setTimeout(load,320);
    }else load();
  }
  function planTransfer(){
    const route=atlasRoute.exec(location.hash);
    pending.controlled=route?.[1]==='vol'||route?.[1]==='sol';
    setDirection(1);
    if(route?.[1]==='vol'&&!route[4]){
      pending.target=undefined;
      setRunning(true);
    }else{
      setRunning(false);
      preview(route?.[1]==='sol'?1:Number(route?.[4]??0));
    }
  }
  function preview(t){
    zoom=undefined;
    pending.target=t;
    progress=Math.min(orbitalLimit,t);
    invalidate();
  }
  function followHash(usePreset=true){
    if(closed)return;
    if(location.hash==='#diagnostic'||(deviceOnly&&tourRoute(location.hash))){location.reload();return;}
    const next=destination();
    const preset=usePreset&&forestSun(location.hash,new URLSearchParams(location.search));
    const light=preset&&(Math.abs(preset.solarHour-solarHour)>1e-8||preset.solarDay!==solarDay)?preset:undefined;
    if(pending&&!pending.aerial&&pending.next.lat===next.lat&&pending.next.lon===next.lon&&
      pending.light?.solarHour===light?.solarHour&&pending.light?.solarDay===light?.solarDay){
      planTransfer();
      return;
    }
    abortTransfer();
    leaveCloudFlight();
    if(next.lat!==view.origin.lat||next.lon!==view.origin.lon)prepare(next,false,light);
    else if(light)prepare(view.origin,false,light);
    else applyRoute();
  }
  addEventListener('hashchange',()=>followHash());
  followHash();
  if(skyParams.get('viser')==='lune')pointAtMoon();
  $('#offshore').onclick=()=>{
    if(view.origin.home)jump({z:-61,pitch:.028},true,look.wetsuit);
    else location.hash='nage';
  };
  for(const [button,key] of [[down,'c'],[up,' ']]) {
    button.onpointerdown=e=>{
      e.preventDefault();
      if(tour)setRunning(false);
      button.setPointerCapture(e.pointerId);
      vertical.set(key,e.pointerId);
      schedule();
    };
    button.onpointerup=button.onlostpointercapture=button.onpointercancel=e=>{
      if(vertical.get(key)===e.pointerId)vertical.delete(key);
    };
    button.oncontextmenu=e=>e.preventDefault();
  }
  viewpoints.onclick=()=>{
    if(!view.origin.home){location.hash='monde';return;}
    jump(views[names[next]]);
    next=(next+1)%names.length;
    labelView();
  };
  weatherRate.onchange=()=>setWeatherRate(Number(weatherRate.value));
  $('#forest-site').onchange=({target})=>{
    const value=target.value;
    target.value='';
    target.blur();
    if(forestViews.has(value))return visit(value,true);
    const [lat,lon]=value.split(',').map(Number);
    // Keep the framing for comparisons. From orbit start above the
    // canopy, where individual crowns can already be distinguished.
    visit(progress>=1?siteHash({lat,lon},'sol'):siteHash({lat,lon},'vol',progress>=.54?progress:.82),true);
  };
  $('#through-cloud').onclick=()=>{
    const site=selectedSite();
    if(site.lat||site.lon)return choose(site,'traversee-nuage');
    if(location.hash==='#traversee-nuage')applyRoute();
    else location.hash='traversee-nuage';
  };
  breeze.onclick=()=>{
    breeze.ariaPressed=String(breeze.ariaPressed!=='true');
    schedule();
  };
  // The first input creates one history entry. Further wheel or scrub
  // samples update that same destination without restarting preparation.
  function siteHash(site,mode,position){
    const lat=site.lat.toFixed(7),lon=site.lon.toFixed(7);
    return '#'+mode+'='+lat+','+lon+(position===undefined?'':','+position.toFixed(8));
  }
  function choose(site,mode='vol',position){
    // Ordinary travel keeps the planetary clock, even across a forest site.
    visit(siteHash(site,mode,position),false);
  }
  function visit(route,usePreset){
    releaseControls();
    if(location.hash!==route)history.pushState(null,'',route);
    followHash(usePreset);
  }
  function selectedSite(){
    if(pending)return pending.next;
    if(!orbital())return view.origin;
    if(orbitVersion===orbit.version&&center)return center;
    // Input can arrive before the first draw after a rotation. At nadir
    // the centre ray intersects the sphere along the rotated local up.
    const {x,y,z}=view.camera.up.clone().applyQuaternion(orbit.pose);
    return view.origin.location(x,y,z);
  }
  function movedCenter(site){
    return orbital()&&
      (Math.abs(site.lat-view.origin.lat)>=1e-7||Math.abs(site.lon-view.origin.lon)>=1e-7);
  }
  function descend(){
    const site=selectedSite();
    if(movedCenter(site))return choose(site);
    orbit.focus();
    setDirection(1);
    setRunning(true);
  }
  function travel(position,animate=false){
    const t=unit(position),site=selectedSite();
    const start=progress,time=zoom?.time??performance.now();
    const continuous=animate?!!zoom:seek.matches(':active');
    clearTimeout(routeTimer);
    if(drag?.right||pending?.aerial){
      zoom={target:t,time};
      if(pending?.startTimer!==undefined&&t!==zoomGoal(t))pending.load();
      schedule();
      return;
    }
    if(t<=orbitalLimit&&(orbital()||pending)){
      // The globe already covers this range. Changing its scale should
      // neither reset its orientation nor turn it north-up at a new site.
      if(pending)cancelTrip();
      orbit.stop();
      progress=animate?start:t;
      zoom=animate?{target:t,time}:undefined;
      invalidate();
      return;
    }
    if(pending){
      if(!t){cancelTrip();return;}
      setRunning(false);
      releaseControls();
      pending.controlled=true;
      preview(t);
    }else if(t>0&&movedCenter(site)){
      if(t===1)choose(site,'sol');
      else choose(site,'vol',t);
    }else if(animate&&continuous&&!running&&!drag){
      // A stream of wheel samples only changes the remaining distance.
      // Preserve the last presented pose, the steering state and the clock.
      schedule();
    }else seekTo(t);
    const current=location.hash;
    if(pending||atlasRoute.test(current)){
      const route=t===1?siteHash(site,'sol'):t===0?siteHash(site,'monde'):siteHash(site,'vol',t);
      // High-rate trackpads can exhaust browser history quotas. Update
      // navigation immediately, but coalesce intermediate URL writes.
      const replace=()=>{if(current===location.hash)history.replaceState(null,'',route);};
      if(route!==current){
        if(continuous)routeTimer=setTimeout(replace,120);
        else replace();
      }
    }
    // Keep the requested position separate from the current frame. The
    // next wheel tick composes with the target even during a site handoff.
    if(animate){
      progress=start;
      zoom={target:t,time};
    }
  }
  function zoomBy(amount){
    look.groundCamera=undefined;
    const from=zoom?.target??pending?.target??progress;
    const to=unit(from+amount);
    if(to!==from)travel(to,true);
  }
  play.onclick=()=>{
    if(pending){
      if(!running){
        pending.controlled=true;
        if(pending.target<=orbitalLimit)pending.target=undefined;
      }
      setRunning(!running);
    }else if(orbital()&&(progress===0||movedCenter(selectedSite())))descend();
    else setRunning(!running);
  };
  $('#land-here').onclick=()=>choose(selectedSite());
  direction.onclick=()=>{
    setDirection(-sign);
    if(pending){pending.target=undefined;schedule();}
  };
  seek.onpointerdown=()=>{
    orbit.stop();
    setRunning(false);
  };
  seek.oninput=()=>travel(seek.valueAsNumber/seek.max);
  $('#orbit').onclick=()=>{
    if(pending){cancelTrip();return;}
    if(orbital()){travel(0);return;}
    flightAim.yaw=flightAim.pitch=0;
    seekTo(0);
  };
  $('#rotate').onclick=()=>{
    orbit.focus(worldFrame(0,(selectedSite().lon+630)%360-180));
    schedule();
  };
  $('#pole').onclick=()=>{
    orbit.focus(worldFrame(selectedSite().lat>0?-90:90,0));
    schedule();
  };
  function pointer(e){
    const box=canvas.getBoundingClientRect();
    return [2*(e.clientX-box.left)/box.width-1,1-2*(e.clientY-box.top)/box.height];
  }
  $('#ground').onclick=()=>travel(1);
  $('#home').onclick=()=>{
    if(tour)setRunning(false);
    if(orbital())orbit.focus();
    flightAim.yaw=flightAim.pitch=walkAim.yaw=walkAim.pitch=0;
    schedule();
  };
  spawn.onclick=()=>{
    jump(view.spawn??{});
    canvas.focus({preventScroll:true});
  };
  $('#save').onclick=()=>{
    releaseControls();
    setRunning(false);
    try{
      // WebGL can discard the drawing buffer after the previous presentation.
      draw(true);
      const link=document.createElement('a');
      link.download='nadir-'+seek.value+'.png';
      link.href=canvas.toDataURL('image/png');
      link.click();
    }catch(error){fail(error);}
  };
  const wheelButton=$('#wheel-direction'),wheelKey='nadir.invertWheel';
  let saved;
  try{saved=localStorage.getItem(wheelKey);}catch{/* Storage may be disabled for local files. */}
  let inverted=invertedWheel(navigator,saved);
  function showWheel(){
    wheelButton.ariaPressed=String(inverted);
    wheelButton.title='Zoom avant par défilement vers le '+(inverted?'haut':'bas')+' · Cliquer pour inverser';
  }
  showWheel();
  wheelButton.onclick=()=>{
    inverted=!inverted;
    showWheel();
    try{localStorage.setItem(wheelKey,String(inverted));}catch{/* Keep the in-session preference. */}
  };
  canvas.addEventListener('wheel',e=>{
    if(e.ctrlKey&&!drag?.right)return;
    e.preventDefault();
    zoomBy(wheelTravel(e,cssHeight,inverted));
  },{passive:false});
  let touch=false,lastTap,pinch;
  const span=(a,b)=>Math.max(8,Math.hypot(a.x-b.x,a.y-b.y));
  function finishPinch(e){
    if(!pinch||!pinch.has(e.pointerId))return false;
    pinch=undefined;
    return true;
  }
  function updateAim(dx,dy){
    if(!dx&&!dy)return;
    const clearance=flightClearance(progress);
    const offset=panLanding(aim??{},{dx,dy,height:cssHeight,
      focal:view.camera.projectionMatrix.elements[5],clearance,radius,
      yaw:look.yaw,pitch:view.camera.rotation.x});
    aim=offset;
    showAim(view.origin.location(offset.x,offset.up,offset.z));
  }
  function showAim({lat,lon}){
    aimCoords.dataset.lat=lat.toFixed(7);
    aimCoords.dataset.lon=lon.toFixed(7);
    aimCoords.value=aimCoords.dataset.lat+', '+aimCoords.dataset.lon;
    aimCoords.hidden=false;
    document.body.classList.add('steering');
  }
  function extendAim(){
    if(drag.timer!==undefined)return;
    const grab=drag;
    grab.timer=setTimeout(()=>{
      grab.timer=undefined;
      if(drag!==grab||pending||!zoom||zoom.target<=zoomGoal(zoom.target))return;
      if(grab.globe){
        const site=selectedSite();
        if(movedCenter(site))prepare(worldFrame(site.lat,site.lon),true);
        else{orbit.focus();grab.globe=false;schedule();}
      }else if(aim)prepare(aim.frame??=panFrame(aim),true);
    },120);
  }
  function finishAim(cancel=false){
    clearTimeout(drag.timer);
    const {globe,previous}=drag;
    drag=undefined;
    orbit.stop();
    // Escape on a second grab goes back to the last release, even if its
    // terrain had not arrived yet. The preview is still in the same frame.
    if(cancel&&previous){
      if(pending&&pending.next!==previous.frame)abortTransfer(true);
      if(!pending){
        aim=previous;
        showAim(previous.frame);
        prepare(previous.frame,true);
      }
      schedule();
      return;
    }
    if(pending?.aerial){
      if(cancel)cancelTrip();
      else schedule();
      return;
    }
    if(aim&&!cancel)aim.frame??=panFrame(aim);
    if(cancel){
      clearAim();
      zoom=undefined;
      if(!globe)orbit.focus();
    }else if(aim&&(aim.frame.lat!==view.origin.lat||aim.frame.lon!==view.origin.lon)){
      prepare(aim.frame,true);
    }else{
      clearAim();
      if(zoom){
        const {target}=zoom;
        zoom=undefined;
        travel(target,true);
      }
    }
    schedule();
  }
  canvas.oncontextmenu=e=>{
    if(drag?.right||progress<=aerialLimit)e.preventDefault();
  };
  function capture(e){
    // Some trackpads release the native button before a busy renderer
    // gets pointerdown. Window listeners still see the queued pointerup.
    try{canvas.setPointerCapture(e.pointerId);}
    catch(error){
      if(error.name!=='NotFoundError'&&error.name!=='InvalidStateError')throw error;
    }
  }
  function endGrab(){
    // Capture loss, a system gesture or a focus change can replace the
    // final pointerup. Keep the last real sample, never synthesize a tap.
    if(drag?.right)finishAim();
    else if(drag){orbit.stop();drag=lastTap=undefined;}
  }
  canvas.onpointerdown=e=>{
    if(pinch||document.pointerLockElement===canvas)return;
    if(e.pointerId===drag?.id)endGrab();
    const right=e.button===2||e.button===0&&e.ctrlKey;
    if(right){
      if(drag||progress>aerialLimit||tour||!view||!phase)return;
      e.preventDefault();
      setRunning(false);
      clearTimeout(routeTimer);
      const globe=progress<=orbitalLimit;
      // An unchanged press can reuse the previous release, even if its
      // worker has already started. Only movement supersedes the target.
      if(pending&&!pending.aerial)abortTransfer();
      capture(e);
      touch=false;
      // Control-click can be reported as primary or secondary on macOS.
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,right:true,buttons:e.ctrlKey?3:2,
        globe,previous:aim,travel:0,threshold:2,extend:extendAim};
      if(globe){
        orbit.project(view.camera);
        orbit.press(...pointer(e),e.timeStamp);
      }
      schedule();
      return;
    }
    if(e.button!==0)return;
    if(drag){
      if(!touch||e.pointerType!=='touch'||e.pointerId===drag.id)return;
      capture(e);
      pinch=new Map([[drag.id,drag],[e.pointerId,{x:e.clientX,y:e.clientY}]]);
      orbit.stop();
      drag=lastTap=undefined;
      return;
    }
    if(progress===0&&orbitVersion===undefined)return;
    setRunning(false);
    zoom=undefined;
    if(pending&&progress<=orbitalLimit){
      const current=progress;
      cancelTrip();
      progress=current;
    }
    capture(e);
    touch=e.pointerType==='touch';
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,travel:0,start:e.timeStamp,
      threshold:touch?7:3,braking:orbit.active};
    if(orbital()){
      orbit.project(view.camera);
      orbit.press(...pointer(e),e.timeStamp);
    }
  };
  function moveGrab(e){
    if(pinch?.has(e.pointerId)){
      const [a,b]=pinch.values(),point=pinch.get(e.pointerId),before=span(a,b);
      point.x=e.clientX;
      point.y=e.clientY;
      // The flight path is logarithmic in altitude. A reversal of the
      // same pinch therefore undoes the zoom, independent of event rate.
      zoomBy(Math.log(span(a,b)/before)/14);
      return;
    }
    if(e.pointerId!==drag?.id || document.pointerLockElement===canvas)return;
    if(drag.right){
      if(e.clientX===drag.x&&e.clientY===drag.y)return;
      // Keep fractional motion until the first intentional displacement.
      if(!drag.travel&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<drag.threshold)return;
      clearTimeout(drag.timer);
      drag.timer=undefined;
      if(pending?.aerial){
        abortTransfer(true);
        // Preparing a globe transfer stopped the arcball. Anchor it to
        // the previous cursor location if the grab resumes meanwhile.
        if(drag.globe)orbit.press(...pointer({clientX:drag.x,clientY:drag.y}),e.timeStamp);
      }
    }
    drag.travel+=Math.hypot(e.clientX-drag.x,e.clientY-drag.y);
    if(orbital()){
      if(drag.travel>=drag.threshold){
        orbit.move(...pointer(e),e.timeStamp);
        schedule();
      }
    }else if(drag.right){
      if(drag.travel>=drag.threshold)updateAim(e.clientX-drag.x,e.clientY-drag.y);
      schedule();
    }else pan(e.clientX-drag.x,e.clientY-drag.y);
    drag.x=e.clientX;
    drag.y=e.clientY;
  }
  addEventListener('pointermove',e=>{
    if(e.pointerId===drag?.id&&e.pointerType!=='touch'&&!(e.buttons&(drag.buttons??1))){
      endGrab();
      return;
    }
    if(drag||pinch)moveGrab(e);
  });
  // Touch browsers do not consistently synthesize a double-click.
  addEventListener('pointerup',e=>{
    if(finishPinch(e)||e.pointerId!==drag?.id)return;
    if(e.clientX!==drag.x||e.clientY!==drag.y)moveGrab(e);
    if(drag.right){
      finishAim();
      return;
    }
    if(orbital()){
      if(drag.travel>=drag.threshold){
        orbit.release(e.timeStamp);
        schedule();
      }else{
        orbit.stop();
        // A press that stops inertia, or a hold, is not a landing tap.
        if(!drag.braking&&e.timeStamp-drag.start<350){
          const site=view.pick(...pointer(e));
          if(site)choose(site);
        }
      }
      drag=undefined;
      return;
    }
    if(progress<.21&&drag.travel<drag.threshold&&e.timeStamp-drag.start<350){
      const site=view.pick(...pointer(e));
      if(site){drag=undefined;choose(site);return;}
    }
    const tap=touch && progress===1 && look.thirdPerson && drag.travel<12 && e.timeStamp-drag.start<300;
    drag=undefined;
    if(tap && lastTap && e.timeStamp-lastTap.time<350 &&
      Math.hypot(e.clientX-lastTap.x,e.clientY-lastTap.y)<28){
      toggleDetail();
      lastTap=undefined;
    }else lastTap=tap?{x:e.clientX,y:e.clientY,time:e.timeStamp}:undefined;
  });
  const interrupted=e=>{
    if(!finishPinch(e)&&e.pointerId===drag?.id)endGrab();
  };
  canvas.onlostpointercapture=interrupted;
  addEventListener('pointercancel',interrupted);
  canvas.ondblclick=async e=>{
    if(progress!==1 || touch || !canvas.requestPointerLock)return;
    try{await canvas.requestPointerLock();}catch{/* Drag remains available in restricted viewers. */}
  };
  document.addEventListener('mousemove',e=>{
    if(document.pointerLockElement===canvas)pan(e.movementX,e.movementY);
  });
  document.addEventListener('pointerlockchange',()=>{
    document.body.classList.toggle('locked',document.pointerLockElement===canvas);
  });

  // Independent pointer captures let one thumb steer while the other looks.
  function steer(e){
    if(e.pointerId!==joystick?.id)return;
    const dx=e.clientX-joystick.x,dy=e.clientY-joystick.y;
    const length=Math.hypot(dx,dy), radius=joystick.radius;
    const amount=unit((length/radius-.11)/.89);
    const scale=length?Math.min(radius/length,1):0;
    nub.style.transform='translate('+dx*scale+'px,'+dy*scale+'px)';
    pad.run=unit((amount-.8)/.2);
    const travel=Math.min(1,amount/.8);
    pad.right=length?dx*travel/length:0;
    pad.forward=length?-dy*travel/length:0;
    controlsChanged();
  }
  stick.onpointerdown=e=>{
    if(joystick || e.button!==0 || progress!==1)return;
    if(cruiseHeading!==undefined)setCruise(false);
    const box=stick.getBoundingClientRect();
    stick.setPointerCapture(e.pointerId);
    joystick={id:e.pointerId,x:box.left+box.width/2,y:box.top+box.height/2,radius:box.width*.36};
    steer(e);
  };
  stick.onpointermove=steer;
  stick.onpointerup=stick.onpointercancel=stick.onlostpointercapture=e=>{
    if(e.pointerId===joystick?.id){resetStick();controlsChanged();}
  };

  function explore(key,shift,held=true){
    if(drag?.right)finishAim();
    if(zoom||(progress!==1&&pending?.target!==1)){
      const site=selectedSite();
      leaveCloudFlight();
      travel(1);
      if(!pending){
        setPerson(true);
        if(look.x===(view.spawn?.x??0)&&look.z===(view.spawn?.z??0)&&submergedStart()){
          look.wetsuit=true;
          outfit.value='wetsuit';
        }
        if(!location.hash.startsWith('#sol='))history.replaceState(null,'',siteHash(site,'sol'));
      }
    }
    if(cruiseHeading!==undefined)setCruise(false);
    if(document.activeElement!==canvas)canvas.focus({preventScroll:true});
    if(shift)keys.add('shift');
    if(held)keys.add(key);
    firstSteps.add(key);
    controlsChanged();
  }
  // Take over taps and held keys from the initial terrain and WASM load.
  starting.abort();
  if(pressedAtStart.get('e'))keys.add('e');
  for(const [key,held] of pressedAtStart)if(key!=='shift'&&key!=='e')explore(key,pressedAtStart.get('shift'),held);
  pressedAtStart.clear();
  const arrows=['arrowleft','arrowright','arrowup','arrowdown'];
  addEventListener('keydown',e=>{
    if(solarPanel.open)return;
    if(closed || suspended || e.metaKey || e.ctrlKey || e.altKey || e.isComposing)return;
    const key=e.key.toLowerCase();
    if(movement.includes(key)&&!e.target.matches?.('textarea,input:not([type=range]),[contenteditable]')){
      e.preventDefault();
      if(!e.repeat)explore(key,e.shiftKey);
      return;
    }
    if(e.target===speed)return;
    if(key==='r'&&stepSite(location.hash)&&view.origin.home&&!pending){
      e.preventDefault();
      if(!e.repeat)startSteps(stepSite(location.hash));
      return;
    }
    if(key==='r'&&location.hash==='#gouttes'&&!pending){
      e.preventDefault();
      if(!e.repeat)startExit();
      return;
    }
    if(drag?.right&&key==='escape'){e.preventDefault();finishAim(true);return;}
    if(pending&&key==='escape'){e.preventDefault();cancelTrip();return;}
    if(document.body.classList.contains('swimming') && (key==='n'||key==='h'||key==='o'||key==='i')){
      e.preventDefault();
      if(!e.repeat)(key==='n'?cruise:key==='o'?waves:key==='i'?scale:overhead).click();
      return;
    }
    if(!snowPanel.hidden && (key==='t'||key==='f')){
      e.preventDefault();
      if(!e.repeat)(key==='t'?tracks:snow).click();
      return;
    }
    if(key==='b' && progress===1){
      e.preventDefault();
      if(!e.repeat)toggleDetail();
      return;
    }
    if(e.target===outfit && (key===' '||arrows.includes(key)))return;
    if(wet && (key==='c'||key===' ')){
      e.preventDefault();
      if(tour)setRunning(false);
      keys.add(key);
      schedule();
      return;
    }
    if(key==='v' && progress===1){
      e.preventDefault();
      if(!e.repeat)person.click();
      return;
    }
    if((e.target===seek || e.target===profile) && key!=='shift')return;
    if(key==='e'&&!e.target.matches?.('textarea,input,select,[contenteditable]')){
      e.preventDefault();
      if(!e.repeat)keys.add(key);
      return;
    }
    if(((progress===1||pending?.target===1) && key==='shift') || arrows.includes(key)){
      if(key!=='shift')e.preventDefault();
      if(!e.repeat){
        keys.add(key);
        controlsChanged();
      }
      return;
    }
    switch(e.key){
      case ' ': if(e.target!==canvas)return; if(!e.repeat)play.click();break;
      case 'Home': $('#home').click();break;
      case 'PageUp': zoomBy(-.05);break;
      case 'PageDown': zoomBy(.05);break;
      default:return;
    }
    e.preventDefault();
  });
  addEventListener('keyup',e=>{
    const key=e.key.toLowerCase();
    // A quick tap can end before the browser delivers its first frame.
    if(lastMove===undefined && arrows.includes(key) && keys.has(key))advance(performance.now());
    if(keys.delete(key))controlsChanged();
  });
  function pauseControls(){
    pinch=undefined;
    endGrab();
    releaseControls();
  }
  addEventListener('blur',pauseControls);
  document.addEventListener('visibilitychange',()=>{
    lastSnow=undefined;
    if(document.hidden){approach.cancel();cadence?.reset();pauseControls();setRunning(false);}
    else invalidate();
  });
  observer=new ResizeObserver(()=>{
    try{if(!lossPending())resize();}catch(error){if(!lossPending())fail(error);}
  });
  observer.observe(canvas);
}

function recoveryStatus(stage,slow,reason){
  const actions=status.querySelector('.actions');
  actions.querySelector('button').textContent='Relancer la 3D';
  $('#render-state').textContent=slow?'WebGL 2 reste indisponible. La reprise automatique reste active.':
    'Rétablissement du rendu 3D…';
  actions.hidden=!slow;
  if(slow){
    const describe=(label,info)=>{
      if(!Number.isFinite(info?.progress))return;
      const height=info.height??info.clearance;
      return label+' · '+(100*info.progress).toFixed(2)+' % · '+
        (height<100?height.toFixed(2):Math.round(height))+' m · '+info.pass+
        (info.clouds?' + nuages':'')+(info.mirror?' + miroir':'')+(info.effects?' + contacts':'');
    };
    const current=view?.gpuState(),confirmed=cadence?.confirmed();
    const details=[buildName,'Étape · '+stage,'Surface · '+canvas.width+' × '+canvas.height,
      canvas.dataset.gpuProfile,driverName,reason,
      confirmed?describe('Dernière image confirmée par le GPU',confirmed):cadence&&'Aucune image confirmée par le GPU',
      'Position demandée · '+(100*progress).toFixed(2)+' %',
      confirmed&&[confirmed.programs+' programmes',confirmed.textures+' textures',confirmed.geometries+' géométries'].join(' · '),
      describe('Dernière image demandée',current),
      current?.firstDraw&&'Premiers dessins demandés · '+current.firstDraw,
      current?.preparing&&'Préparation en cours · '+current.preparing,
      current&&'Site · '+coordinates(view.origin),
    ].filter(Boolean);
    status.querySelector('pre').textContent=details.join('\n');
    actions.querySelector('details').open=true;
    actions.querySelector('button').onclick=()=>location.reload();
  }
  status.hidden=false;
}

// A restored Chrome session may open several tabs while the GPU process
// is still starting. Do not allocate a renderer or a terrain worker for a
// document the user has not visited yet.
function waitUntilVisible(){
  return new Promise(resolve=>{
    function check(){
      if(document.hidden&&!closed)return;
      document.removeEventListener('visibilitychange',check);
      starting.signal.removeEventListener('abort',check);
      resolve();
    }
    document.addEventListener('visibilitychange',check);
    starting.signal.addEventListener('abort',check,{once:true});
    check();
  });
}
async function retryBackend(){
  backendRetried=true;
  $('#render-state').textContent='Le navigateur ne fournit pas encore WebGL 2. Nouvel essai…';
  await new Promise(resolve=>setTimeout(resolve,1200));
  if(document.hidden&&!closed)await waitUntilVisible();
  if(closed)throw new DOMException('Page closed','AbortError');
}
async function initialise(){
  // Standalone builds already initialized the embedded kernel. Keep
  // WebGL creation in the same task as the historical standalone player.
  if(typeof __NADIR_RUST_PLANET__==='undefined')await preparePlanet();
  canvas.dataset.terrain=planetKernel?'rust-wasm':'js';
  if(document.hidden)await waitUntilVisible();
  if(closed)return;
  const diagnostic=location.hash==='#diagnostic';
  const measurement=deviceOnly&&tourRoute(location.hash);
  let probeRenderer;
  const origin=diagnostic?worldFrame():destination();
  const preset=forestSun(measurement?.scene||location.hash,skyParams);
  if(measurement?.epoch!=null){
    solarHour=measurement.hour;
    solarDay=measurement.day;
  }else if(preset){
    ({solarHour,solarDay}=preset);
  }else if(!origin.home&&!atlasRoute.test(location.hash)&&!skyParams.has('heure')){
    solarHour=dayHours(9.5-origin.lon/15);
    if(!skyParams.has('jour'))solarDay=80;
  }
  let trackStorage;
  // The comparison routes open an undisturbed patch at every load.
  // Replay accumulates in this tab, and cannot overwrite a real hike.
  try{if(!measurement&&!diagnostic&&!stepSite(location.hash))trackStorage=localStorage;}catch{/* The session journal still works. */}
  const skin={age:option('age',26,86,undefined),veins:option('veines',0,2,1),
    expression:skyParams.get('expression')};
  const initial=await createDescent(canvas,origin,{walkerMass,skin,trackStorage,solarHour,solarDay,gpuOnly:deviceOnly,onRecovery:recoveryStatus,
    onRenderer:diagnostic?r=>{probeRenderer=r;}:undefined,
    onBackendRetry:deviceOnly?retryBackend:undefined,orbitalStart:true});
  if(closed){initial.dispose();return;}
  if(deviceOnly&&measurement!==tourRoute(location.hash)){initial.dispose();location.reload();return;}
  canvas=initial.canvas;
  weather=weatherClock(performance.now());
  bind(initial);
  const gl=initial.context;
  const {name,software,compatibility}=rendererInfo(gl);
  driverName=name;
  canvas.dataset.renderer=software?'WebGL 2 · Logiciel local':'WebGL 2 · Local';
  const brand=$('.brand span');
  brand.textContent=canvas.dataset.renderer;
  brand.title=release;
  if(diagnostic){
    resize(false);
    starting.abort();
    addEventListener('hashchange',()=>location.reload(),{once:true});
    return showShaderProbe(view,probeRenderer,buildName);
  }
  if(deviceOnly){
    const mode=compatibility?'Profil d’origine':'Profil strict';
    canvas.dataset.gpuProfile=compatibility?'original':'strict';
    brand.title=[buildName,name,mode,canvas.dataset.terrain,'HDR · MSAA 4×'].join(' · ');
    if(measurement){
      resize(false);
      status.hidden=true;
      return measureTour(view,gl,canvas,name+' · '+mode,measurement);
    }
  }
  if(deviceOnly||(typeof __NADIR_WEBGL_ONLY__!=='undefined'&&__NADIR_WEBGL_ONLY__)){
    cadence=createGpuCadence(gl,{maxPending:2});
    rate.title='Images WebGL confirmées par le GPU sur une seconde';
    // Both the scripted benchmark and the diagnostic have returned above.
    if(!software&&skyParams.get('natif')!=='1')adaptive=createRenderScale();
  }
  let lastLoss=-Infinity,repeatedLoss=false;
  function resumeScene(){
    if(closed||gl.isContextLost())return;
    if(deviceOnly)checkDevice(gl);
    suspended=false;
    status.hidden=true;
    lastSnow=lastMove=lastTime=lastContact=undefined;
    resize();
    invalidate();
  }
  stopContext=watchContext(canvas,{
    pause(){
      const now=performance.now();
      repeatedLoss=now-lastLoss<120000;
      lastLoss=now;
      suspended=true;
      cancelAnimationFrame(request);
      request=undefined;
      releaseControls();
      measureGpu=false;
      rate.hidden=gpuRate.hidden=true;
      recoveryStatus(phase??'première image',false);
    },
    slow(reason){
      recoveryStatus(phase??'première image',true,reason);
      if(repeatedLoss)$('#render-state').textContent='Deux interruptions graphiques rapprochées. En attente de WebGL 2. La reprise de la scène demandera une confirmation.';
    },
    resume(){
      if(!repeatedLoss)return resumeScene();
      // Replaying the same first draw on every restore can consume
      // Chromium's GPU restart budget for every tab in the browser.
      recoveryStatus(phase??'première image',true);
      $('#render-state').textContent='Deux interruptions graphiques rapprochées. WebGL 2 est rétabli. La scène reste en pause pour éviter une boucle de plantages.';
      const button=status.querySelector('.actions button');
      button.textContent='Reprendre la scène';
      button.onclick=()=>{
        button.textContent='Relancer la 3D';
        try{resumeScene();}catch(error){if(!lossPending())fail(error);}
      };
    },
    fail,
  });
  resize();
  connect();
  $('#render-state').textContent=buildName+' · Préparation de la scène…';
}
// Inspect the scene at native output size without any overlays. Keep
// status and transfer failures visible, even while the controls are off.
addEventListener('keydown',e=>{
  if(solarPanel.open)return;
  if(e.ctrlKey||e.altKey||e.metaKey||e.repeat||tourRoute(location.hash)||location.hash==='#diagnostic')return;
  if(e.target.matches?.('input,select,textarea,[contenteditable]'))return;
  if(deviceOnly&&e.key.toLowerCase()==='p'&&!closed){location.hash='mesure';return;}
  if(e.key.toLowerCase()!=='m')return;
  const canvas=document.querySelector('main canvas');
  if(!canvas||canvas.hidden)return;
  document.body.classList.toggle('clean-view');
  canvas.focus({preventScroll:true});
  e.preventDefault();
});
const movement=['w','a','s','d','z','q'];
const pressedAtStart=new Map(),starting=new AbortController();
addEventListener('keydown',e=>{
  if(solarPanel.open)return;
  if(e.ctrlKey||e.altKey||e.metaKey||e.isComposing||e.repeat)return;
  const key=e.key.toLowerCase();
  if(movement.includes(key)||key==='shift'||key==='e')pressedAtStart.set(key,true);
},{signal:starting.signal});
addEventListener('keyup',e=>{
  const key=e.key.toLowerCase();
  if(pressedAtStart.has(key))pressedAtStart.set(key,false);
},{signal:starting.signal});
addEventListener('blur',()=>pressedAtStart.clear(),{signal:starting.signal});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden&&!closed)view?.saveGround();
});
addEventListener('pagehide',e=>{
  if(e.persisted){releaseControls();setRunning(false);}
  else dispose();
});
initialise().catch(fail);
