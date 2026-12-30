import {DataArrayTexture,DataTexture,FloatType,LinearFilter,RepeatWrapping} from 'three';
import {createSurfaceWake} from '../../src/surface-wake.js';
import {observerFrame} from '../../src/lunar-sky.js';
import {basinWidth,createOceanCurrents,readOceanCurrents,localCurrent} from '../../src/ocean-currents.js';
import {windAxisAt,meanWindAxis} from './weather.js';
import {globalHeight} from './world.js';

export const gameWeatherEpoch=41200;
// Group velocity of the wind sea (roughly 6 m/s at 14 m/s fetch wind).
// Long pressure fronts use the separate atmospheric clock.
export const groupSpeedRatio=.44;
let field;
function circulation(){
  if(field)return field;
  if(typeof __NADIR_CURRENTS__!=='undefined'){
    const raw=atob(__NADIR_CURRENTS__),bytes=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
    field=readOceanCurrents(basinWidth,new Float32Array(bytes.buffer));
  }else{
    field=createOceanCurrents({width:basinWidth,sampleCoasts:true,height:(x,y,z)=>globalHeight(x,y,z,'orbit')});
  }
  return field;
}

// One immutable array for every landing site in this renderer.
// Filterable half floats are part of WebGL2. No per-frame map upload.
export function currentMap(){
  const {responses,width,height}=circulation();
  const map=new DataArrayTexture(responses,width,height,3);
  map.type=FloatType;
  map.internalFormat='RGBA16F';
  map.minFilter=map.magFilter=LinearFilter;
  map.wrapS=RepeatWrapping;
  map.needsUpdate=true;
  return map;
}

function localWind(basis,[a,b,c]){
  const [x,y,z]=basis.slice(3,6);
  return localCurrent(basis,[b*z-c*y,c*x-a*z,a*y-b*x]);
}

export function createSeaFlow(basis,epoch=0){
  const project=circulation().localResponse(basis);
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

export function connectSeaFlow(effects,id,latitude,longitude){
  const flow=createSeaFlow(observerFrame(latitude,longitude),gameWeatherEpoch);
  effects.setWaterFlow(id,flow.sample,true);
  // Reuse Nadir's pressure, diffusion and entrained-air solve in the
  // moving frame. Allocate its small patch only on first contact.
  const size=64,span=6;
  let wake,map,last,distance=0;
  function update(t,x,z,yaw,depth,swim,speed){
    if(!depth&&!wake?.active)return;
    if(!wake){
      const surfaceData=new Float32Array(size*size*4);
      wake=createSurfaceWake({size,span,surfaceData});
      map=new DataTexture(surfaceData,size,size);
      map.type=FloatType;
      map.internalFormat='RGBA16F';
      map.minFilter=map.magFilter=LinearFilter;
    }
    const {offsetX,offsetZ}=flow.sample(t);
    if(last!==undefined&&t>last&&t-last<.5)distance+=speed*(t-last);
    last=t;
    if(wake.update({x:x-offsetX,z:z-offsetZ,yaw,depth,swim,speed,elapsed:t,distance}))
      map.needsUpdate=true;
    effects.setWaterWake(id,wake.active?map:null,wake.centerX+offsetX,wake.centerZ+offsetZ,span);
    if(!depth&&!wake.active)last=undefined;
  }
  return {update,dispose(){
    effects.setWaterWake(id,null);
    effects.setWaterFlow(id,null);
    map?.dispose();
  }};
}

export function seaWindDirection(latitude,longitude){
  const wind=localWind(observerFrame(latitude,longitude),windAxisAt(gameWeatherEpoch));
  // SceneV2 advances +omega*t, so its wind vector points upwind.
  return Math.atan2(-wind.south,-wind.east)*180/Math.PI;
}
