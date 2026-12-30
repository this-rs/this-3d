import {DataArrayTexture,DataTexture,FloatType,LinearFilter} from 'three';
import {createSurfaceWake} from '../../src/surface-wake.js';
import {observerFrame} from '../../src/lunar-sky.js';
import {createPlanetCurrents,readPlanetCurrents,localCurrent,windSlab} from '../../src/ocean-currents.js';
import {windAxisAt,meanWindAxis} from './weather.js';
import {gameBathymetry} from './game-bathymetry.js';
import {lakeWind} from './lake-wind.js';
import {coastalSite,oceanSpectrum} from '../../src/ocean.js';
import {createCoastalFlow} from '../../src/coastal-flow.js';
import {createSurf,shoreSpectrum} from '../../src/surf.js';
import {habitatSeed} from './site.js';
import {worldFrame,globalHeight} from './world.js';
import {currentBed} from './planet-kernel.js';

export const gameWeatherEpoch=0;
// Group velocity of the wind sea (roughly 6 m/s at 14 m/s fetch wind).
// Long pressure fronts use the separate atmospheric clock.
export const groupSpeedRatio=.44;
let field;
function circulation(){
  if(field)return field;
  if(typeof __NADIR_CURRENTS__!=='undefined'){
    const raw=atob(__NADIR_CURRENTS__),bytes=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
    field=readPlanetCurrents(new Uint16Array(bytes.buffer));
  }else{
    field=createPlanetCurrents({height:currentBed(globalHeight)});
  }
  return field;
}

// One immutable array for every landing site in this renderer.
// Filterable half floats are part of WebGL2. No per-frame map upload.
export function currentMap(){
  const {data,width,height}=circulation().atlas();
  const map=new DataArrayTexture(data,width,height,3);
  map.type=FloatType;
  map.internalFormat='RGBA16F';
  map.minFilter=map.magFilter=LinearFilter;
  map.needsUpdate=true;
  return map;
}

function localWind(basis,[a,b,c]){
  const [x,y,z]=basis.slice(3,6);
  return localCurrent(basis,[b*z-c*y,c*x-a*z,a*y-b*x]);
}

export function createSeaFlow(basis,epoch=0,localDepth=0){
  // A level may explicitly create a sea in a dry valley. Apply the
  // local rotating wind stress there, without borrowing ocean transport
  // from across a land bridge. Ordinary dry land has no incident flow.
  const project=circulation().localResponse(basis)??(w=>{
    if(!localDepth)return {east:0,south:0};
    const {east,south}=localWind(basis,w);
    return windSlab(east,south,basis[5],localDepth);
  });
  // A swell keeps the bearing of its fetch. Rotating an entire ocean
  // with every gust would accelerate distant crests around the observer.
  const wind=localWind(basis,windAxisAt(epoch));
  const length=Math.hypot(wind.east,wind.south);
  const axis=length>1e-6?[wind.east/length,wind.south/length]:[0,1];
  const advance=transportClock(epoch);
  let anchor,stamp,state;
  function sample(t){
    if(t===stamp)return state;
    const weather=anchor?anchor.weather+t-anchor.t:epoch+t;
    const drift=project(windAxisAt(weather));
    const mean=project(meanWindAxis(anchor?.weather??epoch,weather));
    const dt=t-(anchor?.t??0);
    stamp=t;
    return state={currentX:drift.east,currentZ:drift.south,
      offsetX:(anchor?.offsetX??0)+dt*mean.east,offsetZ:(anchor?.offsetZ??0)+dt*mean.south};
  }
  function setWeather(t,weather){
    if(anchor?.t===t&&anchor.weather===weather)return anchor.travel;
    const travel=advance(t,weather);
    const {east,south}=project(travel);
    anchor={t,weather,travel,offsetX:east,offsetZ:south};
    stamp=undefined;
    return travel;
  }
  return {axis,sample,setWeather};
}

// Integrate over wave seconds with the weather rate on each interval.
// Never multiply the instantaneous current by the age of the world.
function transportClock(epoch){
  let anchor;
  return (t,weather)=>{
    if(anchor?.t===t&&anchor.weather===weather)return anchor.travel;
    const previous=anchor&&t>=anchor.t?anchor:null;
    const mean=meanWindAxis(previous?.weather??epoch,weather);
    const dt=t-(previous?.t??0);
    const travel=mean.map((v,i)=>(previous?.travel[i]??0)+dt*v);
    anchor={t,weather,travel};
    return travel;
  };
}

export function softwareTransport(){
  const advance=transportClock(0);
  let field,previous;
  function set(t,weather){
    const travel=advance(t,weather);
    if(travel!==previous){
      previous=travel;
      field?.set(travel);
    }
  }
  function at(x,y,z,out){
    if(!field){
      field=circulation().displacementField();
      field.set(previous);
    }
    return field.at(x,y,z,out);
  }
  return {set,at,get travel(){return previous;}};
}

export function siteSpectrum(origin,sea,flow){
  const spectrum=oceanSpectrum(sea,flow);
  if(!coastalSite(origin))return spectrum;
  const coast=createCoastalFlow({width:512,size:160,height:origin.height});
  return coast?shoreSpectrum(spectrum,coast,flow):spectrum;
}

export function coastalTexture(data,size){
  const map=new DataTexture(data,size,size);
  map.type=FloatType;
  map.internalFormat='RGBA16F';
  map.minFilter=map.magFilter=LinearFilter;
  map.needsUpdate=true;
  return map;
}

export function connectSeaFlow(effects,id,latitude,longitude,options){
  const flow=createSeaFlow(observerFrame(latitude,longitude),gameWeatherEpoch,options?.spec?.depth??2);
  let surf;
  if(options?.state){
    const {state,spec}=options;
    const coast=gameBathymetry(spec,options);
    surf=createSurf(state,spec,flow,coast);
    const origin=worldFrame(latitude,longitude);
    surf.field=lakeWind(habitatSeed(origin));
    if(coast){
      surf.bed=coastalTexture(coast.bathymetry,coast.size);
      surf.response=coastalTexture(coast.data,coast.size);
    }
  }
  effects.setWaterFlow(id,flow.sample,true,surf);
  // Reuse Nadir's pressure, diffusion and entrained-air solve in the
  // moving frame. Allocate its small patch only on first contact.
  const size=64,span=6;
  const contacts=[],reactions=[];
  const [originX,,originZ]=options?.spec?.position??[0,0,0];
  let wake,map,last,lastLevel,distance=0;
  function reset(){
    wake?.reset();
    last=lastLevel=undefined;
    distance=0;
    effects.setWaterWake(id,null);
  }
  // The rig measures absolute points in skeleton metres. The patch
  // travels with the mean flow and rides the crest under the swimmer.
  // Convert into separate buffers: the joints still need the original
  // pressure vectors and lever arms on the next physics step.
  function project(rig,flow,dt){
    const {scale,level}=rig;
    const ox=originX+flow.offsetX,oz=originZ+flow.offsetZ;
    const rise=lastLevel!==undefined&&dt>0?(level*scale-lastLevel)/dt:0;
    contacts.length=rig.contacts.length;
    reactions.length=rig.reactions.length;
    for(let i=0;i<rig.contacts.length;i++){
      const p=rig.contacts[i],q=contacts[i]??={};
      q.x=p.x*scale-ox;q.y=(p.y-level)*scale;q.z=p.z*scale-oz;
      q.nx=p.nx;q.ny=p.ny;q.nz=p.nz;
    }
    for(let i=0;i<rig.reactions.length;i++){
      const p=rig.reactions[i],q=reactions[i]??={};
      q.x=p.x*scale-ox;q.z=p.z*scale-oz;
      q.depth=p.depth*scale;q.radius=p.radius*scale;q.extent=p.extent*scale;
      // Same mass, displaced litres and newtons at every avatar size.
      q.volume=p.volume;q.fx=p.fx;q.fy=p.fy;q.fz=p.fz;
      q.offsetX=p.offsetX===undefined?undefined:p.offsetX*scale;
      q.offsetZ=p.offsetZ===undefined?undefined:p.offsetZ*scale;
    }
    function surface(x,z){
      const p=rig.surface((x+ox)/scale,(z+oz)/scale);
      if(!p.waterDepth)return {wave:0,waterDepth:0};
      const s=wake.sample(x,z);
      s.wave+=(p.wave-level)*scale;
      s.vertical=(s.vertical??0)+p.vertical*scale+p.slopeX*flow.currentX+p.slopeZ*flow.currentZ-rise;
      s.currentX=(s.currentX??0)+p.currentX*scale-flow.currentX;
      s.currentZ=(s.currentZ??0)+p.currentZ*scale-flow.currentZ;
      s.slopeX+=p.slopeX;s.slopeZ+=p.slopeZ;
      return s;
    }
    return {contacts,reactions,surface,submersion:rig.submersion*scale};
  }
  function update(t,x,z,yaw,depth,swim,speed,rig){
    if(rig)depth=rig.submersion*rig.scale>1.6?0:rig.depth*rig.scale;
    if(!depth&&!wake?.active){
      if(last!==undefined)reset();
      return;
    }
    if(!wake){
      const surfaceData=new Float32Array(size*size*4);
      wake=createSurfaceWake({size,span,surfaceData});
      map=new DataTexture(surfaceData,size,size);
      map.type=FloatType;
      map.internalFormat='RGBA16F';
      map.minFilter=map.magFilter=LinearFilter;
    }
    const drift=flow.sample(t),{offsetX,offsetZ}=drift;
    if(last!==undefined&&t>last&&t-last<.5)distance+=speed*(t-last);
    const pose=depth&&rig?project(rig,drift,t-last):undefined;
    lastLevel=pose?rig.level*rig.scale:undefined;
    last=t;
    if(wake.update({x:x-offsetX,z:z-offsetZ,yaw,depth,swim,speed,elapsed:t,distance,...pose}))
      map.needsUpdate=true;
    effects.setWaterWake(id,wake.active?map:null,wake.centerX+offsetX,wake.centerZ+offsetZ,span);
    if(!depth&&!wake.active)last=undefined;
  }
  return {update,surf,reset,dispose(){
    effects.setWaterWake(id,null);
    effects.setWaterFlow(id,null);
    map?.dispose();
    surf?.field.dispose();
    surf?.bed?.dispose();
    surf?.response?.dispose();
  }};
}

export function seaWindDirection(latitude,longitude){
  const wind=localWind(observerFrame(latitude,longitude),windAxisAt(gameWeatherEpoch));
  // SceneV2 advances +omega*t, so its wind vector points upwind.
  return Math.atan2(-wind.south,-wind.east)*180/Math.PI;
}
