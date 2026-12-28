import {rippleMap} from '../../presentation/sea-noise.js';
import {smooth} from '../../presentation/planet-rings.js';
import {radius} from './site.js';

const clamp=x=>Math.min(1,Math.max(0,x));

// BA are the immutable channels of the wind texture. The wind builder
// replaces only RG on its own copy. Workers and the fallback use the
// same two cuts through a planetary field, independent of the landing.
let bytes;
export function coverField(){
  return bytes??=rippleMap().image.data;
}

// Match WebGL REPEAT and LINEAR at texel centres, including negative UV.
function sample(u,v,c){
  const data=coverField();
  u=u*256-.5;v=v*256-.5;
  const i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j;
  const x=4*(i&255)+c,y=4*((i+1)&255)+c,z=1024*(j&255),w=1024*((j+1)&255);
  return ((1-b)*((1-a)*data[z+x]+a*data[z+y])+b*((1-a)*data[w+x]+a*data[w+y]))/255;
}

export function climateBands(X,Y,Z){
  // Winds cross the basin on a different bearing from the drainage.
  // A slow displacement breaks the repeat of the fine cut without
  // creating a longitude seam or a periodic lattice of clearings.
  const u=119.17*X-56.34*Y+43.61*Z,v=37.42*X+84.81*Y-95.29*Z;
  const rain=sample(u,v,2),shelter=sample(u,v,3);
  const a=2141*X+1867*Y-751*Z+.64*rain;
  const b=-1073*X+727*Y+2591*Z+.53*shelter;
  return {rain,basin:sample(a,b,2),patch:sample(a,b,3)};
}

export function growingSeason(Z,y){
  return clamp(1.09-.86*Math.abs(Z)-.00067*Math.max(0,y));
}

// The grade vector points downhill in the original stereographic chart.
// The equator is toward negative Z in the south and positive Z in the
// north. Neither the camera nor the current sun selects the species.
export function niche(point,local,grade){
  const {X,Y,Z,u,v}=point,{y,trees,grass,wet}=local;
  const {slope,down}=grade;
  const inv=1/Math.sqrt(1+slope*slope);
  const dz=Math.sin(down)*(1-Z*v/(2*radius))-Math.cos(down)*Z*u/(2*radius);
  const exposure=-Math.max(-1,Math.min(1,3*Z))*dz*slope*inv;
  const {rain,basin,patch}=climateBands(X,Y,Z);
  const warmth=growingSeason(Z,y);
  const stress=smooth((1-inv-.028)/.265);
  const damp=clamp(.27*wet+.33*rain+.4*basin-.2*exposure-.17*stress);
  // Open gaps on eroded slopes and in young or water-stressed stands.
  // The regional stand, projected crowns and grove use the same gaps.
  const vigor=smooth((damp+.41*(patch-.5)-.27)/.38);
  const cover=trees*(1-stress)*(.075+.925*vigor);
  const leaf=.88*smooth((warmth+.18*exposure-.16)/.59)*smooth((damp+.27*(basin-.5)-.27)/.3);
  const pine=(1-leaf)*smooth((.68+.21*exposure+.15*stress-damp-.06)/.34);
  return {cover,leaf,pine,damp,warmth,vigor,stress,grass:grass*(1-stress)*(.5+.5*damp)};
}

// Same geographical masks for the regional and orbital passes. Filter
// the cuts before mixing, so unresolved stands converge to their mean.
export const ecologyGLSL=/* glsl */`
const vec3 windU=vec3(119.17,-56.34,43.61),windV=vec3(37.42,84.81,-95.29);
const vec3 basinU=vec3(2141.,1867.,-751.),basinV=vec3(-1073.,727.,2591.);
vec3 climateBands(vec3 p){
  vec2 winds=vec2(dot(p,windU),dot(p,windV));
  vec2 weather=texture2D(field,winds).ba;
  vec2 drainage=vec2(dot(p,basinU),dot(p,basinV));
  return vec3(weather.x,texture2D(field,drainage+weather*vec2(.64,.53)).ba);
}
float growingSeason(float z,float altitude){
  return clamp(1.09-.86*abs(z)-.00067*max(0.,altitude),0.,1.);
}
struct Habitat {
  float damp;
  float vigor;
  float leaf;
  float pine;
};
// The projected area of a tangent patch in either cut is proportional
// to |p.(U x V)|. Near grazing incidence the texture retains contrast
// in just one direction. For unresolved crowns draw on the independent
// catchment samples already filtered by the terrain pass. Mix values,
// never UVs, so zooming cannot sweep the pattern across the surface.
vec2 grazingCuts(vec3 p,float metres){
  vec2 area=abs(vec2(dot(p,normalize(cross(windU,windV))),
                     dot(p,normalize(cross(basinU,basinV)))));
  return smoothstep(4.,38.,metres)*(1.-smoothstep(vec2(.15),vec2(.5),area));
}
Habitat forestHabitat(vec3 p,vec3 face,float altitude,float wet,vec3 catchment,float metres){
  vec3 bands=mix(climateBands(p),catchment,grazingCuts(p,metres).xyy);
  float pitch=clamp(dot(face,p),0.,1.);
  float stress=smoothstep(.028,.293,1.-pitch);
  float exposure=clamp(3.*p.z,-1.,1.)*(pitch*p.z-face.z);
  float damp=clamp(.27*wet+.33*bands.x+.4*bands.y-.2*exposure-.17*stress,0.,1.);
  float vigor=smoothstep(.27,.65,damp+.41*(bands.z-.5));
  float season=growingSeason(p.z,altitude);
  float leaf=.88*smoothstep(.16,.75,season+.18*exposure)*smoothstep(.27,.57,damp+.27*(bands.y-.5));
  float pine=(1.-leaf)*smoothstep(.06,.4,.68+.21*exposure+.15*stress-damp);
  return Habitat(damp,vigor,leaf,pine);
}
Habitat forestHabitat(vec3 p,vec3 face,float altitude,float wet){
  return forestHabitat(p,face,altitude,wet,vec3(0.),0.);
}
vec3 standColour(Habitat stand){
  vec3 spruce=vec3(.084,.145,.117);
  return spruce+vec3(.109,.126,-.019)*stand.leaf+vec3(.086,.048,-.035)*stand.pine;
}
`;
