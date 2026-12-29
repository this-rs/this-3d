import {radius} from './site.js';
import {ecologyGLSL} from './ecology.js';
import {smooth} from '../../presentation/planet-rings.js';

// Two oblique cuts across the prevailing flow around the polar axis.
// The long axes are orthogonal so both charts cannot flatten together.
const poleLength=Math.hypot(.32,.33,1);
const pole=[.32,.33,-1].map(x=>x/poleLength);
const meridian=[1,0,.32].map(x=>x/Math.hypot(1,.32));
const transverse=[pole[1]*meridian[2],pole[2]*meridian[0]-pole[0]*meridian[2],-pole[1]*meridian[0]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const periods=[1,1,53,317];
// Metres per axis of the regional relief field. Use the same basis on
// either side of the date line, keeping sub-metre offsets out of ECEF.
export const basinSpans=Object.freeze([571,743,653]);
const basinEdge=.44;
function project(v) {
  const a=dot(v,meridian),b=dot(v,transverse),c=dot(v,pole);
  // Do not project both near-field channels almost along the same
  // meridian. A grazing chart would stretch grains into long streaks.
  return [b/112+a/287,c/82+a/542,a/8.3+b/16,c/6.4-b/11];
}

// Subtract whole UV periods in double precision before handing the
// tangent frame to the GPU. Nearby landings share the same snow ridges.
export function snowChart({basis}) {
  const up=project(basis.slice(3,6));
  return {
    basinOrigin:{value:new Float32Array(basis.slice(3,6).map((x,i)=>{
      const uv=radius*x/basinSpans[i];
      return uv-Math.round(uv);
    }))},
    snowOrigin:{value:new Float32Array(up.map((x,i)=>radius*x-periods[i]*Math.round(radius*x/periods[i])))},
    snowEast:{value:new Float32Array(project(basis.slice(0,3)))},
    snowUp:{value:new Float32Array(up)},
    snowSouth:{value:new Float32Array(project(basis.slice(6,9)))},
  };
}

// The warm belt is widest where the geographic tropics intersect the
// planet's tilted ice equator. This is a long-term climatic offset in
// metres, shared by contacts, the freezing level and both renderers.
export function snowlineLift(x,y,z){
  const axial=x*pole[0]+y*pole[1]+z*pole[2];
  return 1560*(1-smooth(Math.abs(z)/.58))*(1-smooth(Math.abs(axial)/.29));
}

// Approximate the mean cover for ground contacts on level snow, using
// the scene's default solar elevation and no local wind shelter.
export function flatSnow({basis},height) {
  const axis=basis[3]*pole[0]+basis[4]*pole[1]+basis[5]*pole[2];
  const polar=smooth((axis-.63)/.26)*smooth(height/2);
  if(height<=740)return polar;
  return Math.max(polar,smooth((height-740-snowlineLift(basis[3],basis[4],basis[5]))/268));
}

// The rear chart needs a different offset to break the mirror symmetry.
// In stereographic metres q, s=|q|/(2R), the gradient of geographic.y
// has length 2s/(R*(1+s²)²), maximised at s=1/sqrt(3). Bound the added
// shear to 9.5% so it cannot cancel a chart axis and stretch snow into
// streaks. Bake the offsets once, without another texture lookup.
function chartOffset(x,z) {
  const scale=Math.min(1,.095*8*radius/(3*Math.sqrt(3)*Math.hypot(x,z)));
  return 'vec2('+[x,z].map(v=>(v*scale).toFixed(1)).join(',')+')';
}

// Snow lies on the same geographic slopes in the orbit, ridge and mirror
// passes. The packed wind field already has filtered terrain data in BA.
export const biomeGLSL=/* glsl */`
${ecologyGLSL}
const vec3 basinMetres=vec3(${basinSpans.map(n=>n+'.').join(',')});
const float basinCutoff=${basinEdge};
const vec2 snowBasin=vec2(${periods[2]}.,${periods[3]}.);
// Primitive of smoothstep(0,1,x), extended linearly above the band.
float coverIntegral(float x){
  float t=clamp(x,0.,1.);
  return t*t*t*(1.-.5*t)+max(0.,x-1.);
}
// Average coverage across the pixel's elevation range. In particular a
// pixel centred below the snowline may still contain snow at its high end.
float snowBand(float deposits,float span){
  float x=(deposits-840.)/268.;
  if(span<2.)return smoothstep(0.,1.,x);
  float d=span*(.5/268.);
  if(x-d>=1.)return 1.;
  if(x+d<=0.)return 0.;
  return (coverIntegral(x+d)-coverIntegral(x-d))/(2.*d);
}
vec2 biomeChart(vec3 geographic,vec2 offset){
  vec2 q=2.*R*geographic.xz/(1.+abs(geographic.y));
  return q+min(0.,geographic.y)*offset;
}
vec2 orbitalChart(vec3 geographic){
  return biomeChart(geographic,${chartOffset(4831900,-7964100)});
}
// Combine two oblique cuts of the immutable BA channels. Neither
// translation of the unit tile maps the other cut back to itself.
// Independent offsets keep a fold in one cut from stretching both.
// Sum squared gains ~1 preserves contrast as the chart is minified.
const mat2 crossGrain=mat2(.787,.673,-.673,.787);
vec4 brokenGrain(vec2 uv,vec2 offset){
  vec4 a=texture2D(field,uv);
  vec2 b=texture2D(field,crossGrain*uv+offset).ba;
  a.ba=clamp(.5+.76*(a.ba-.5)+.65*(b-.5),0.,1.);
  return a;
}
vec4 biomeFold(vec3 geographic,float altitude){
  vec2 p=biomeChart(geographic,${chartOffset(730931,445347)});
  vec2 fold=vec2(p.x-.41*p.y+.24*altitude,p.y+.35*p.x+.58*altitude);
  // Bend successive outcrops along much larger faults. Only BA carries
  // planet-fixed noise; the wind slopes in RG change with the landing.
  vec2 faults=mat2(.826,.563,-.563,.826)*p/vec2(131300.,165700.);
  vec2 shift=texture2D(field,faults).ba-.5;
  return brokenGrain((fold+vec2(2100.,1300.)*shift)/2670.,.37-.81*shift.yx);
}
const vec3 snowAxis=normalize(vec3(.32,.33,-1.));
// Match treeEstablishment and niche after filtering the moisture field.
// A projected stand fades into its own pigment as its crowns disappear.
float treeCover(vec3 p,float altitude,float wet,Habitat stand){
  float soil=.16+.84*smoothstep(.19,.68,wet);
  float thaw=1.-smoothstep(.63,.89,dot(p,snowAxis));
  float trees=thaw*stand.woodland*(1.-smoothstep(260.,670.,altitude+213.*(.5-wet)))*
    mix(soil,1.,.64*stand.tropical);
  return trees*smoothstep(.15,4.,altitude)*(.075+.925*stand.vigor);
}
float bareCover(float altitude,float wet){
  return smoothstep(417.,815.,altitude+388.*(wet-.5));
}
// Same polar transition and shoreline exclusion as flatSnow. The cap
// is independent of the grass/rock blend and the mesh specialisation.
float snowlineLift(vec3 geographic){
  return 1560.*(1.-smoothstep(0.,.58,abs(geographic.z)))*
               (1.-smoothstep(0.,.29,abs(dot(geographic,snowAxis))));
}
float polarSnow(vec3 geographic,float altitude){
  return smoothstep(.63,.89,dot(geographic,snowAxis))*smoothstep(0.,2.,altitude);
}
float snowLedge(float slope,float pitch,float shelter,float lee){
  // A wind-scoured spur can lose its cover well before a sheltered
  // couloir at the same grade. Keep flats and cliffs unambiguous.
  float grade=.86*slope+.14*pitch;
  float transport=(.33*shelter+.135*lee)*(1.-smoothstep(.88,1.,grade));
  return smoothstep(.55,.925,grade+transport);
}
float snowCover(vec3 geographic,vec3 face,vec3 light,float altitude,float span,
                float pitch,float shelter,float grain){
  float slope=dot(face,geographic);
  // A windward face sheds loose powder onto the lee. Aspect is measured
  // against the same planet-fixed wind for the walking and orbital views.
  float lee=dot(face,cross(snowAxis,geographic));
  float solar=max(0.,dot(face,light));
  float deposits=altitude-snowlineLift(geographic)+315.*shelter+329.*(slope-.54)-142.*solar+155.*lee;
  float ledge=snowLedge(slope,pitch,shelter,lee);
  float polar=polarSnow(geographic,altitude);
  return max(polar,snowBand(deposits+95.*(grain-.5),span))*ledge;
}
const vec3 snowAlbedo=vec3(.85,.892,.958);
// The grid stores derivatives in the tangent chart at the landing
// site. Transport both chart axes to the sample and undo stereographic
// magnification. In particular flat ground must face the local zenith
// even on the limb of the globe.
vec3 planetNormal(vec3 up,vec3 n){
  float k=1./max(.0001,1.+up.y);
  vec3 slope=vec3(n.x,0.,n.z);
  slope-=dot(slope,up)*k*(up+vec3(0.,1.,0.));
  return normalize(up*n.y+2.*k*slope);
}
vec4 orbitalBiome(vec3 geographic,vec3 up,vec3 n,float altitude,vec3 light,
                  vec4 climate,vec4 detail,vec4 valleys,vec4 cuts){
  vec4 mass=biomeFold(geographic,altitude);
  float wet=.46*valleys.b+.31*mass.a+.23*detail.b;
  float slope=dot(up,n);
  float width=R*max(length(dFdx(geographic)),length(dFdy(geographic)));
  Habitat stand=forestHabitat(geographic,planetBasis*n,altitude,wet,vec3(cuts.a,mass.ba),width);
  float trees=treeCover(geographic,altitude,wet,stand);
  float rock=max(1.-smoothstep(.51,.87,slope),bareCover(altitude,wet));
  vec3 turf=mix(vec3(.379,.304,.151),vec3(.16,.274,.14),smoothstep(.24,.63,stand.damp));
  vec3 heath=mix(soilPigment(turf,stand),standColour(stand),trees);
  float weathering=clamp(.65*climate.b+.35*mass.b+.45*(.5-stand.damp),0.,1.);
  vec3 mineral=mix(vec3(.218,.235,.25),vec3(.526,.482,.398),weathering);
  vec3 base=mix(heath,mineral,rock)*(.47+.54*detail.a+.28*valleys.b+.26*mass.a);
  // At this footprint broad folds and valleys replace the unresolved
  // individual fissures. Keep the same aspect, snowline and ledge test.
  float shelter=.38*(mass.a-.5)+.28*(valleys.b-.5)+.19*(cuts.a-cuts.b);
  // One projected pixel can contain both a ridge and its gullies.
  // Widen the integrated elevation band smoothly as these become
  // unresolved. Use the same filtered folds as the exposed ground.
  float unresolved=smoothstep(42.,420.,width);
  float span=length(vec2(fwidth(altitude),unresolved*(690.+530.*smoothstep(360.,3500.,width))));
  float ridges=dot(valleys.ba-.5,vec2(.52,-.62))+dot(cuts.ba-.5,vec2(.91,.53));
  float drift=unresolved*(1.-smoothstep(3800.,12000.,width))*ridges;
  float snow=snowCover(geographic,planetBasis*n,light,altitude+756.*drift,span,
                       slope,shelter,detail.b);
  // Resolve the cold side of large snow gullies even on a continuous
  // cap. The same filtered folds set the snow line and the lee pocket.
  float hollow=smoothstep(.04,.44,-ridges)*(1.-smoothstep(2300.,9400.,width));
  vec3 ice=snowAlbedo-vec3(.136,.117,.086)*hollow;
  return vec4(mix(base,ice,snow),snow);
}
`;
