import {smooth} from '../../presentation/planet-rings.js';

// The packaged player and its terrain workers receive the same survey.
// Coordinates in the survey are relative to the crossroads, in metres.
const survey=typeof __NADIR_DISTRICT__==='undefined'?null:__NADIR_DISTRICT__;
export const districtSite=survey?{...survey,x:0,y:14.5,z:124}:null;

const plots=survey?.grading??[];
const entrance=(districtSite?.z??0)+Math.min(...plots.map(r=>r.z-r.halfZ));
const width=Math.max(...plots.map(r=>Math.abs(r.x)+r.halfX));
const end=(districtSite?.z??0)+Math.max(...plots.map(r=>r.z+r.halfZ));

// Distance outside the union of the two surveyed arms. Leave the woods
// and meadow intact in the corners between the streets.
export function districtDistance(x,z){
  if(!districtSite)return Infinity;
  x-=districtSite.x;
  z-=districtSite.z;
  let d=Infinity;
  for(const plot of plots){
    const dx=Math.max(0,Math.abs(x-plot.x)-plot.halfX);
    const dz=Math.max(0,Math.abs(z-plot.z)-plot.halfZ);
    d=Math.min(d,dx*dx+dz*dz);
  }
  return Math.sqrt(d);
}

// Grade the original terrain samples before ring generation, including
// the normals, shadows and collision mesh. Keep the inlet and the trail
// origin untouched. Ease the existing climb out onto the road with zero
// slope two metres before its edge. Beyond the survey, allow a full cell
// for the 8 m outer ring so no triangle can pierce the asphalt.
export function districtHeight(x,z,bed){
  if(z<=0||z>=end+90||Math.abs(x)>=width+90)return bed;
  const d=districtDistance(x,z);
  const road=districtSite.y-.02;
  const length=entrance-2,t=Math.min(1,z/length);
  const ramp=4.1+(road-4.1)*smooth(t)+.19*length*t*(1-t)*(1-t);
  // Narrow the tie-in at the trailhead to avoid cutting a ditch across
  // the existing bank on either side of the footpath.
  const approach=smooth((z-.24*Math.abs(x))/15);
  const weight=approach*(1-smooth((d-10)/80));
  return bed+(ramp-bed)*weight;
}

// Retain fine soil relief on the climb, but keep the steepest parts
// walkable, including for short steps on the 1/32 m contact grid.
export function districtDetail(x,z){
  if(z<=0||z>end+4||Math.abs(x)>width+4)return 1;
  const path=(1-smooth((Math.abs(x)-3)/3))*smooth(z/4)*(1-smooth((z-entrance)/3));
  return (1-.85*path)*smooth((districtDistance(x,z)-1)/3);
}
