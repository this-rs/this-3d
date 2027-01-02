import {sidewalkPaths,crowdPlan} from './sidewalk.js';
import {districtSite} from './district-site.js';
// Eye angles are offsets from the flight path, in radians. A missing
// heading lets the walker turn with the camera until they start moving.
const defaults={x:0,z:0,yaw:0,pitch:0,heading:undefined,detail:false,third:false,wetsuit:false,progress:1};
export const atlasRoute=/^#(monde|vol|sol|traversee-nuage)=(-?[0-9.]+),(-?[0-9.]+)(?:,(0\.\d+))?$/;
// Both slopes have the same low sun angle at the March equinox.
// Hours are at the reference meridian. The eye follows the safe spawn.
export const valleyViews=new Map([
  ['#contrejour',{lat:-53,lon:-100.27,hour:23.8855,yaw:1.403}],
  ['#pins',{lat:-57,lon:49.66,hour:13.8048,yaw:1.376}],
]);
// The reference angles are absolute camera pitches, nine degrees below
// the measured grade. The flight route already contributes -6° at rest.
const meadow={lat:0,lon:0,hour:12,day:80};
export const reliefViews=new Map([
  ['#relief-roche',{lat:-49.19686,lon:-29.55858,hour:13,day:355,x:0,z:-4,yaw:0,pitch:.6014236315039565}],
  ['#relief-terre',{...meadow,x:1,z:-4.5,yaw:0,pitch:-.281924476599002}],
  ['#relief-herbe',{...meadow,x:3.1,z:-4.9,yaw:0,pitch:-.29325159230001613}],
  ['#relief-sable',{...meadow,x:-10.4,z:-31.8,yaw:-.42,pitch:-.13621618148649675}],
  ['#relief-neige',{lat:-49,lon:-20.5,hour:12.8,day:355,x:0,z:-4,yaw:0,pitch:-.10945760462063503}],
]);
const contactYaw=Math.PI-.48;
const scenes={
  '#bourg':{progress:.725,pitch:.27,yaw:.24},
  '#arcades':{x:-52.5,z:2.5,yaw:.79,pitch:.16},
  '#visage':{x:-52.5,z:2.5,yaw:1.04,heading:-1.69,pitch:.205,detail:2,third:true},
  '#pont':{x:8,z:15,yaw:1.55,pitch:-.11},
  '#feuilles':{yaw:.03,pitch:.673,x:24.052,z:-25.533},
  '#nervures':{yaw:1.792,pitch:.402,x:-11.628,z:80.948},
  '#aiguilles':{yaw:-.677,pitch:.669,x:20.596,z:-40.108},
  '#epicea':{yaw:2.48,pitch:.4,x:24.5,z:-80.6},
  '#ramure':{yaw:2.11,pitch:.315,x:24.5,z:-80.6},
  '#sentier':{},
  '#rigoles':{z:-15,pitch:-.36},
  '#anneaux':{z:-49,pitch:-.32,yaw:2.79,wetsuit:true},
  '#foudre':{yaw:-1.34,pitch:.57},
  '#tornade':{yaw:-2.36,pitch:.69},
  '#averse':{z:-49,pitch:-.71,wetsuit:true},
  '#amont':{yaw:2.91,pitch:.18,z:3.5},
  '#cimes':{yaw:2.87,pitch:.56},
  '#approche-lisiere':{progress:.705},
  '#lisiere':{yaw:1.9,pitch:.24},
  '#portrait':{z:-34,heading:0,yaw:2.68,pitch:.02,detail:1.75,third:true,wetsuit:true},
  '#jogging':{x:1.55,z:-32.6,heading:-1.73,yaw:1.02,pitch:.16,detail:.18,third:true},
  '#plage':{z:-34.4,heading:.63,yaw:-.94,pitch:-.025,detail:.5,third:true},
  '#pente':{x:-49,z:120,heading:2.409,yaw:.838,pitch:.08,third:true,wetsuit:true},
  '#versant':{x:194.46,z:-87.32,heading:-2.8-Math.PI/2,yaw:-2.8-Math.PI/2,pitch:-.39,third:true,wetsuit:true},
  '#berge':{x:-95.5,z:-23,heading:Math.PI-2.59,yaw:-2.59,pitch:.07,third:true,wetsuit:true},
  '#plongee':{z:-61,heading:0,yaw:-.55,pitch:-.12,detail:.36,third:true,wetsuit:true},
  '#lac':{z:-44,pitch:-.12,third:true,wetsuit:true},
  // Face the bank while the camera looks out over the water.
  '#nage':{z:-47.2,heading:Math.PI,yaw:.75,pitch:.16,detail:true,third:true,wetsuit:true},
  '#horizon':{z:-61,yaw:-.81,pitch:.104,wetsuit:true},
  '#ilot':{x:-58,z:-8,yaw:1.47,pitch:.05,third:true},
  '#flore':{x:3.1,z:-4.9,pitch:-.68},
  '#racines':{x:4.16,z:5.86,pitch:-.51},
  '#sterne':{x:8.502,z:-37.835,yaw:1.661,pitch:-.895},
  '#tangara':{x:-.374,z:-59.881,yaw:2.014,pitch:-.12},
  '#oiseaux':{yaw:-.425,pitch:.615,time:22.125},
  '#foret':{x:-121,z:83,pitch:-.14},
  '#ile':{x:-264,z:-136,pitch:-.3},
  '#sable':{x:-10.4,z:-31.8,yaw:1.04,pitch:-.77},
  '#sortie':{z:-49.7,heading:Math.PI,yaw:Math.PI,pitch:-.11,third:true,wetsuit:true,detail:.72},
  '#rive':{z:-47.2,heading:Math.PI,yaw:Math.PI,pitch:-.11,third:true},
  '#contact':{x:1.55-.5*Math.cos(contactYaw)+2*Math.sin(contactYaw),
    z:-10.4+.5*Math.sin(contactYaw)+2*Math.cos(contactYaw),
    heading:contactYaw,yaw:contactYaw,pitch:-.13,third:true},
};

if(districtSite){
  const z=districtSite.z,heading=Math.PI;
  const start={x:0,z:-32.6,yaw:heading,heading,pitch:.115,third:true};
  const promenade=crowdPlan(districtSite,4)[0]?.route.path;
  if(promenade)scenes['#foule']={x:promenade.x,z:promenade.z,walkLength:promenade.length,
    yaw:Math.atan2(promenade.dx,promenade.dz)+Math.PI,pitch:-.085,time:0};
  const paths=sidewalkPaths(districtSite),first=paths[0];
  if(first){
    const other=paths[1];
    const pair=other&&Math.hypot(first.x-other.x,first.z-other.z)<2;
    scenes['#passants-ville']={
      x:pair?(first.x+other.x)/2:first.x,z:pair?(first.z+other.z)/2:first.z,
      yaw:Math.atan2(first.dx,first.dz)+Math.PI,pitch:-.08,time:0,
    };
  }
  Object.assign(scenes,{
    '#lac-ville':start,
    '#course-ville':{...start,runTo:z},
    '#entree-ville':{...start,z:21,pitch:.135},
    '#avenue':{x:1.75,z:z-32,yaw:3.37,heading,pitch:.13,third:true},
    '#carrefour':{x:2,z:z-6,yaw:2.28,heading,pitch:.045,third:true},
    '#portrait-ville':{x:2,z:z-3.5,yaw:-.62,heading:Math.PI-.53,pitch:.115,third:true,detail:2},
    '#peau-ville':{x:2,z:z-3.5,yaw:-.53,heading:Math.PI-.53,pitch:.255,third:true,detail:3},
    '#profil-ville':{x:2,z:z-3.5,yaw:-1.22,heading:Math.PI-.53,pitch:.22,third:true,detail:3},
    '#cou-ville':{x:2,z:z-3.5,yaw:Math.PI/2-.53,heading:Math.PI-.53,pitch:.22,third:true,detail:2.76},
  });
}

// Coordinates select the site separately. Its exact spawn is known only
// once the terrain and obstacles are ready. The thin client can still
// resolve the camera before the renderer receives the first frame.
export function sceneStart(hash,view){
  if(typeof hash!=='string')return;
  if(Object.hasOwn(scenes,hash))return {...defaults,...scenes[hash]};
  if(reliefViews.has(hash)){
    const {x,z,yaw,pitch}=reliefViews.get(hash);
    return {...defaults,x,z,yaw,pitch:pitch+Math.PI/30,grazing:true};
  }
  const route=atlasRoute.exec(hash)?.[1];
  const valley=valleyViews.get(hash);
  // A viewpoint never supplies a walk history. Face the untouched slope
  // ahead so that looking back after walking shows the actual route.
  if(hash==='#traces'||hash==='#cumul')return {...defaults,...view?.spawn,pitch:-.93,heading:0};
  if(valley||hash==='#neige'||hash==='#sol'||route==='sol'){
    const {x=0,z=0}=view?.spawn??{};
    if(valley)return {...defaults,x,z,yaw:valley.yaw,pitch:-.07,heading:valley.yaw,third:true};
    if(hash==='#neige')return {...defaults,x,z,pitch:-.52,heading:0,third:true};
    return {...defaults,x,z,third:true,wetsuit:view?.groundAt?.(x,z)<-1};
  }
  const clouds=/^#nuages(?:=(0\.\d+))?$/.exec(hash);
  const crossing=hash==='#traversee-nuage'||route==='traversee-nuage';
  if(clouds||crossing)return {...defaults,progress:crossing ? .454 : Number(clouds[1]??.274),
    cloud:true,autoplay:!clouds?.[1]};
}
