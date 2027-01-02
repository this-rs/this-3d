// The same transported condensate and vertical velocity used by
// precipitation, sampled at fixed geographical nodes around the site.
// These are diagnostics for organised convection, not forecasts.
import {planetClimate} from '../../src/planet-climate.js';
import {radius} from './site.js';
import {snowlineLift,flatSnow} from './biome.js';

const clamp=x=>Math.min(1,Math.max(0,x));
function ramp(a,b,x){
  const u=clamp((x-a)/(b-a));
  return u*u*(3-2*u);
}
const radians=Math.PI/180;
function random(n){
  n=Math.imul(n^(n>>>16),0x21f0aaad);
  n=Math.imul(n^(n>>>15),0x735a2d97);
  return ((n^(n>>>15))>>>0)/4294967296;
}

export function stormPotential({depth,updraft,condensate,top,freezing}){
  // Charge transfer needs graupel, ice and liquid together. Require
  // a substantial layer between the -10 and -38 °C levels.
  const mixed=Math.min(top,freezing+38/.0065)-Math.max(top-depth,freezing+10/.0065);
  return ramp(450,1650,mixed)*ramp(2450,3650,depth)*ramp(10,25,updraft)*ramp(1500,2650,condensate);
}

export function vortexPotential({strength,latitude,ocean,temperature,coverage,shear,rotation,moisture,updraft}){
  const lat=Math.abs(latitude);
  // Warm ocean fetch, rotation away from the equator, coherent moist
  // convection and weak vertical shear favour a tropical circulation.
  const cyclone=ocean?strength*ramp(5,9,lat)*ramp(26.5,28,temperature)*
    ramp(.48,.78,coverage)*(1-ramp(9,12,shear)):0;
  // A local rotating updraft instead needs strong shear, stretching
  // and a humid inflow. In particular high lift alone is insufficient.
  const tornado=ocean?0:ramp(.6,.95,strength)*ramp(24,30,updraft)*
    ramp(14,19,shear)*ramp(.42,.85,rotation)*ramp(.78,.97,moisture);
  return {cyclone,tornado};
}

export function stormField(columns,site){
  const {basis:b,lat,lon}=site;
  const climate=planetClimate(b[3],b[4],b[5],0);
  const freezing=1030+snowlineLift(b[3],b[4],b[5])-1450*flatSnow(site,2);
  const spacing=3100,step=spacing/radius/radians;
  const rows=Math.max(6,Math.round(360*Math.cos(lat*radians)/step));
  const dx=360/rows;
  const nodes=[];
  for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++){
    const latitude=Math.round(lat/step+j)*step*radians;
    const longitude=Math.round(lon/dx+i)*dx*radians;
    const a=radius*Math.cos(latitude);
    const X=a*Math.sin(longitude),Y=a*Math.cos(longitude),Z=-radius*Math.sin(latitude);
    const x=X*b[0]+Y*b[1]+Z*b[2],z=X*b[6]+Y*b[7]+Z*b[8];
    const weight=1-ramp(2250,7150,Math.hypot(x,z));
    if(weight>0)nodes.push({X,Y,Z,x,z,weight});
  }
  // Remove the weighted centroid: a spatially uniform updraft must
  // have exactly zero cross-flow gradient even off a lattice node.
  const mass=nodes.reduce((sum,n)=>sum+n.weight,0);
  const cx=nodes.reduce((sum,n)=>sum+n.x*n.weight,0)/mass;
  const cz=nodes.reduce((sum,n)=>sum+n.z*n.weight,0)/mass;
  const sea=site.relief(0,0)<-5;
  const ocean=sea&&[[30000,0],[-30000,0],[0,30000],[0,-30000]].every(([x,z])=>site.relief(x,z)<0);
  // Approximate warm-season sea surface temperature by the local
  // climate normal with a damped seasonal excursion.
  const temperature=climate.temperature+.6*climate.amplitude;
  const cache=new Map();
  function sample(t){
    if(cache.has(t))return cache.get(t);
    let sum=0,x=0,z=0,base=0,top=0,updraft=0,peak=0,cover=0;
    let east=0,south=0,gradientX=0,gradientZ=0;
    for(const n of nodes){
      const cell=columns.column(n.X,n.Y,n.Z,t);
      const {condensate,wind}=cell;
      const charge=stormPotential({...cell,depth:cell.top-cell.base,freezing});
      const w=n.weight*charge**3;
      sum+=w;
      x+=w*n.x;z+=w*n.z;base+=w*cell.base;top+=w*cell.top;updraft+=w*cell.updraft;
      peak=Math.max(peak,n.weight*charge);
      cover+=n.weight*ramp(950,2650,condensate);
      east+=n.weight*(wind[0]*b[0]+wind[1]*b[1]+wind[2]*b[2]);
      south+=n.weight*(wind[0]*b[6]+wind[1]*b[7]+wind[2]*b[8]);
      gradientX+=n.weight*(n.x-cx)*cell.updraft;
      gradientZ+=n.weight*(n.z-cz)*cell.updraft;
    }
    east/=mass;south/=mass;
    const speed=Math.hypot(east,south);
    const w=Math.max(sum,1e-12);
    x/=w;z/=w;
    // Horizontal gradient of vertical motion across the inflow. Its
    // cross-flow component estimates streamwise horizontal vorticity.
    const cross=(east*gradientZ-south*gradientX)/(mass*spacing*Math.max(speed,1));
    const rotation=Math.abs(cross)/6;
    const coverage=cover/mass;
    const strength=peak*ramp(.04,.34,sum/mass);
    const shear=Math.hypot(.74*speed,1.85*cross);
    const moisture=coverage*(1-.45*climate.aridity);
    const potential=vortexPotential({strength,latitude:lat,ocean,temperature,coverage,
      shear,rotation,moisture,updraft:updraft/w});
    const result={strength,x,z,base:base/w,top:top/w,updraft:updraft/w,
      east,south,shear,rotation,moisture,coverage,...potential};
    if(cache.size>=3)cache.delete(cache.keys().next().value);
    cache.set(t,result);
    return result;
  }
  return seconds=>{
    const start=Math.floor(seconds/10)*10,a=sample(start),b=sample(start+10),s={};
    const u=(seconds-start)/10;
    for(const k in a)s[k]=a[k]+(b[k]-a[k])*u;
    const slot=Math.floor((seconds+.12)/12);
    const seed=slot^Math.imul(Math.round(lat*2),73856093)^Math.imul(lon===180?-360:Math.round(lon*2),19349663);
    const epoch=slot*12+Math.floor(11*random(seed+3)),age=seconds-epoch;
    // One leader and one weaker return stroke; no accumulated frame state.
    const flash=Math.max(0,1-Math.abs(age)/.12,.65-Math.abs(age-.19)/.14);
    s.lightning=flash*ramp(.07,.45,s.strength-.62*random(seed));
    s.seed=seed;
    // Fix the channel at inception so seeking directly into the
    // return stroke and playing the whole leader give the same path.
    if(s.lightning>0){
      const t=Math.floor(epoch/10)*10,first=sample(t),next=sample(t+10);
      const at=k=>first[k]+(next[k]-first[k])*(epoch-t)/10;
      const arc=2*Math.PI*random(seed+4),wall=17000*at('cyclone');
      s.chargeX=at('x')+wall*Math.sin(arc);
      s.chargeZ=at('z')+wall*Math.cos(arc);
      s.chargeBase=at('base');
      s.strikeX=s.chargeX+4400*(random(seed+1)-.5);
      s.strikeZ=s.chargeZ+4400*(random(seed+2)-.5);
    }else s.strikeX=s.strikeZ=null;
    const pulse=.74+.17*Math.sin(seconds*1.76)+.09*Math.sin(seconds*.79);
    const distance=Math.max(300,Math.hypot(s.x,s.z));
    const outflow=.52*s.updraft*s.strength*pulse;
    // Rankine core, then angular momentum conservation outside.
    const spin=(lat>=0?1:-1)*(42*s.cyclone*Math.min(distance/16000,16000/distance)+
      58*s.tornado*Math.min(distance/300,300/distance));
    s.east=.26*s.east-(outflow*s.x+spin*s.z)/distance;
    s.south=.26*s.south-(outflow*s.z-spin*s.x)/distance;
    s.gust=Math.hypot(s.east,s.south);
    s.kind=s.cyclone>.12?'cyclone':s.tornado>.12?'tornado':s.strength>.08?'storm':'clear';
    return s;
  };
}
