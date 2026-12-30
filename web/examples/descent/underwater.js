import {printGLSL,farPrintGLSL} from './tracks.js';
import {lakeSurface,wakeIntersection,windOptics} from './wake-surface.js';
import {bodyShadow} from './body-shadow.js';
import {daylightGLSL} from '../../src/daylight.js';
import {weatherGLSL} from './weather.js';
import {causticLight} from './caustics.js';
import {sedimentGLSL} from './sediment.js';

const mirrorReach=12;

// For the axis-aligned perspective camera the maximum positive vertical
// component occurs on the central meridian, at the uppermost visible
// row or at the zenith. A ray beyond the optical fade uses the bed only.
export function seesUnderwaterMirror(y,tilt,fov,visibleTop=1){
  const top=tilt+Math.atan((2*visibleTop-1)*Math.tan(fov*.5));
  const rise=Math.max(.0001,Math.sin(Math.min(Math.PI*.5,top)));
  return -y<mirrorReach*rise+.0001;
}

// Only used for a real submerged eye. The virtual eye of the air-side
// mirror is also below zero, but still sees the unattenuated landscape.
const water=daylightGLSL+sedimentGLSL+causticLight+/* glsl */`
${lakeSurface}
uniform float oceanLevel;
uniform sampler2D field;
${bodyShadow}
float sat(float v){return clamp(v,0.,1.);}
const vec3 extinction=vec3(.26,.095,.071);
vec3 lakeScatter(){return dayFill(sun.y)*vec3(.008,.102,.124);}
vec3 sunlight() {
  // Reverse the refracted incident ray so it points towards the source.
  return -refract(-sun,vec3(0.,1.,0.),1./1.333);
}
vec3 pathLight(vec3 light,vec3 ray,float distanceToHit){
  vec3 axis=sunlight();
  float deep=abs(cameraPosition.y-oceanLevel);
  float limit=min(24.,distanceToHit);
  vec2 slope=axis.xz/max(.35,axis.y);
  vec2 start=cameraPosition.xz+slope*deep;
  vec2 stepXZ=(ray.xz-slope*ray.y)*limit/5.;
  // Sample irradiance along the eye ray in sun space. A shaft stays
  // attached to the ripples when the camera turns.
  float shaft=0.;
  if(sun.y>0.)for(int i=0;i<5;i++){
    vec2 p=start+(float(i)+.5)*stepXZ;
    vec2 uv=(p-fluxChart.xy)*fluxChart.z;
    float loss=smoothstep(.35,.47,max(abs(uv.x),abs(uv.y)));
    shaft+=mix(textureLod(flux,.5+uv,1.3).r*2.5,.5,loss);
  }
  float forward=pow(max(0.,dot(ray,axis)),5.);
  float lightPath=max(0.,deep-.37*ray.y*limit);
  vec3 column=vec3(.008,.102,.124)*exp(-lightPath*.078);
  vec3 inscatter=column*dayFill(sun.y)*(.63+.44*ray.y)
      +dayBeam/vec3(2.2,1.81,1.42)*(column*(.148*shaft)
        +vec3(.16,.29,.26)*forward*max(.02,shaft*.36-.51));
  return mix(inscatter,light,exp(-extinction*distanceToHit));
}
`;

export const lakeFloorFragment=water+printGLSL+farPrintGLSL+/* glsl */`
centroid varying vec3 site,vSlope;
uniform vec3 treadChart;
void main(){
  #ifndef TREAD
    // Also works in the submerged mirror and split targets without
    // stencil. The undeformed rings must not fill a depression.
    vec2 gap=abs(site.xz-treadChart.xy);
    if(max(gap.x,gap.y)<treadChart.z)discard;
  #endif
  if(site.y>.5)discard;
  vec3 ray=site-cameraPosition;
  float dist=length(ray);
  float depth=(site.y>-.5?lakeSample(site.xz).z*(1.-smoothstep(42.,116.,dist)):0.)-site.y;
  if(depth<0.)discard;
  ray/=dist;
  vec3 n=normalize(vSlope);
  vec2 p=site.xz;
  mat2 dp=mat2(dFdx(p),dFdy(p));
  vec4 bed=sedimentBars(p,dp,field);
  vec2 bend=p+.21*(bed.ba-.5),detail;
  vec3 gravel=sediment(p,dp,true,detail);
  float cut=printDepth(p),fine;
  gravel=bedSediment(p,dp,bed,gravel,depth,cut,fine);
  vec4 silt=grainSample(mat2(.26,.17,-.31,.45)*bend);
  float settling=smoothstep(.24,.81,bed.r+.48*(silt.r-.5))*smoothstep(.72,.99,n.y);
  n=normalize(n+vec3(detail.x,0.,detail.y)*(.86-.54*settling)*(1.-.84*fine));
  vec3 albedo=mix(gravel,vec3(.135,.108,.086)*(.68+.7*silt.g),.63*settling*(1.-fine));
  albedo=(.036+albedo)*mix(vec3(1.34,1.03,.82),vec3(.98,1.,1.02),fine)
      *mix(.63+.68*bed.g+.31*(silt.b-.5),1.,fine);
  albedo*=bedImprint(p,cut,n);
  vec3 l=sunlight();
  vec3 transmission=exp(-extinction*depth/max(.35,l.y));
  vec3 beam=dayBeam*transmission*focusedSun(site)*max(.08,dot(n,l));
  vec3 amb=dayFill(sun.y)*vec3(.092,.24,.31)*(.6+.4*n.y);
  float occlusion=swimmerShadow(p,site.y);
  vec3 bottom=albedo*(beam*(1.-.77*occlusion)+amb*(1.-.25*occlusion));
  vec3 colour=pathLight(bottom,ray,dist);
  gl_FragColor=vec4(mirrorEye?colour:dayDisplay(colour),1.);
}`;

// A background primitive at far depth fills precisely the rays which
// didn't hit the submerged triangles. No near-plane hole at eye level.
export const undersideFragment=water+weatherGLSL+/* glsl */`
#ifdef OCEAN_SURFACE
centroid varying vec3 site;
#else
varying vec3 sight;
#endif
uniform sampler2D bathymetry;
uniform sampler2D mirror;
uniform mat4 projectionMatrix;
uniform vec3 waterSpans;
${wakeIntersection}
${windOptics}
void main(){
  #ifdef OCEAN_SURFACE
  vec3 ray=site-cameraPosition;
  float distanceToTop=length(ray);
  ray/=distanceToTop;
  vec2 p=site.xz;
  mat2 dp=mat2(dFdx(p),dFdy(p));
  float span=sqrt(max(dot(dp[0],dp[0]),dot(dp[1],dp[1])));
  vec2 windSlope=oceanWave(p,span).xy;
  vec4 wake=lakeContact(p);
  #else
  vec3 ray=normalize(sight);
  if(oceanParams.x>0.){
    // Rays missing the underwater surface mesh see an open water column.
    gl_FragColor=vec4(dayDisplay(pathLight(lakeScatter(),ray,96.)),1.);
    return;
  }
  float distanceToTop=-cameraPosition.y/max(.0001,ray.y);
  vec2 p=cameraPosition.xz+ray.xz*min(96.,distanceToTop);
  mat2 dp=mat2(dFdx(p),dFdy(p));
  vec2 windSlope;
  vec4 wake=intersectWake(p,ray,windSlope);
  #endif
  float breaking=smoothstep(.011,.14,length(wake.xy)+.72*wake.a);
  vec2 slope=windFacets(p,dp,breaking)+windSlope+wake.xy;
  vec3 normal=-normalize(vec3(slope.x,1.,slope.y));
  // Snell's window. Outside the critical angle the ray stays in the lake.
  vec3 above=refract(ray,normal,1.333);
  vec3 bounce=reflect(ray,normal);
  // The virtual eye has travelled the full path in water. Remove its
  // foreground segment before applying the common transmission below.
  float mirrorWeight=0.;
  vec3 nearby=vec3(0.);
  if(distanceToTop<${mirrorReach}.){
    vec3 v=mat3(viewMatrix)*vec3(bounce.x,-bounce.y,bounce.z);
    vec2 ref=.5+.5*vec2(projectionMatrix[0][0]*v.x,-projectionMatrix[1][1]*v.y)/max(.001,-v.z);
    float border=2.*max(abs(ref.x-.5),abs(ref.y-.5));
    if(border<1.){
      vec4 reflected=textureLod(mirror,ref,0.);
      float coverage=(1.-smoothstep(.93,1.,border))*reflected.a;
      mirrorWeight=coverage*(1.-smoothstep(8.,${mirrorReach}.,distanceToTop));
      vec3 tc=exp(-extinction*min(10.,distanceToTop));
      nearby=max((reflected.rgb-lakeScatter()*(1.-tc))/tc,vec3(0.));
    }
  }
  // A fully covered mirror ray already sees the real bed. The fallback
  // uses explicit gradients from above, even on a partially covered quad.
  vec3 colour=nearby;
  if(mirrorWeight!=1.){
    float depth=dayBedDepth(bathymetry,p,dp,waterSpans,18.);
    vec2 offset=bounce.xz/max(.055,-bounce.y);
    float corrected=dayBedDepth(bathymetry,p+offset*depth,dp,waterSpans,depth);
    float below=mix(depth,corrected,.74);
    vec2 bed=p+offset*below;
    vec2 unusedSlope;
    vec3 soil=sediment(bed,dp,false,unusedSlope)*dayFill(sun.y)*vec3(.62,.85,.67);
    vec3 distant=mix(lakeScatter(),soil,exp(-extinction*(below+below/max(.02,-bounce.y))));
    colour=mix(distant,nearby,mirrorWeight);
  }
  if(above.y>.001){
    vec4 clouds=cloudLayer(above,180000.);
    vec3 daylight=clouds.rgb+clouds.a*daySky(above);
    // Exact unpolarized Fresnel at the water/air interface, including
    // the rapid increase just inside the edge of the transmission cone.
    float ci=clamp(-dot(normal,ray),0.,1.),ct=max(0.,-dot(normal,above));
    float rs=(1.333*ci-ct)/max(.001,1.333*ci+ct);
    float rp=(ci-1.333*ct)/max(.001,ci+1.333*ct);
    colour=mix(daylight,colour,.5*(rs*rs+rp*rp));
  }
  float travel=ray.y>0.||oceanParams.x>0.?min(96.,distanceToTop):96.;
  gl_FragColor=vec4(dayDisplay(pathLight(colour,ray,travel)),1.);
}`;
