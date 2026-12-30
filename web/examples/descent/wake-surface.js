import {whitewaterGLSL} from '../../src/whitewater.js';
import {oceanGLSL} from '../../src/ocean.js';

// Short-crested gravity waves in metres. Nearby wave numbers interfere
// to form groups. Their envelopes move with the group velocity, half
// the phase speed in deep water. All directions are in lake coordinates.
// Rows: amplitude in mm, k in rad/m, angle from +Z, initial phase.
// Oblique modulation breaks the long parallel fronts. The maximum
// relative change in the local wave vector is 6*bend*hypot(along,cross).
const bend=1.36,along=.025,cross=.033;
const waves=[
  [9.4,.861,-.29,1.37], [8.7,1.047,.67,.18],
  [7.9,1.217,.16,3.71], [7,1.413,-.77,2.49],
  [6.1,1.673,.98,5.35], [5.25,1.946,-.14,.86],
  [4.3,2.391,-1.12,4.63], [3.8,3.071,.34,2.95],
].map(([mm,k,angle,phase])=>({
  a:mm*.001,kx:k*Math.sin(angle),kz:k*Math.cos(angle),phase,omega:Math.sqrt(9.81*k),
  maxK:k*(1+6*bend*Math.hypot(along,cross))
}));

// Include a millimetre of headroom for float rounding in the shore test.
export const windHeightBound=waves.reduce((sum,w)=>sum+Math.abs(w.a),.001);

export function createLake(wake,spectrum){
  let seconds=0;
  function sample(x,z){
    const water=wake.sample(x,z);
    if(spectrum)return spectrum.sample(x,z,seconds,water);
    let vertical=water.vertical??0;
    for(const {a,kx,kz,phase,omega} of waves){
      const carrier=kx*x+kz*z,travel=omega*seconds;
      const group=along*(carrier-.5*travel)+cross*(kx*z-kz*x)+phase;
      const t=2*(group-Math.floor(group))-1,v=2*Math.abs(t)-1;
      const angle=carrier+phase-travel+bend*v*(1.5-.5*v*v);
      const turn=6*bend*Math.sign(t)*(1-v*v);
      const slope=a*Math.cos(angle);
      water.wave+=a*Math.sin(angle);
      water.slopeX+=(kx+turn*(along*kx-cross*kz))*slope;
      water.slopeZ+=(kz+turn*(along*kz+cross*kx))*slope;
      vertical-=(1+.5*along*turn)*omega*slope;
    }
    water.vertical=vertical;
    return water;
  }
  return {sample,height:(x,z)=>sample(x,z).wave,set time(t){seconds=t;}};
}

// Generate vector constants once. Heights and forces use the same
// dispersion, phases and gradients on both sides of the interface.
function packet(i){
  const vector=key=>'vec4('+waves.slice(i,i+4).map(w=>w[key].toFixed(9)).join(',')+')';
  return `gravityWaves(p,${vector('kx')},${vector('kz')},${vector('a')}*waveGain(span*${vector('maxK')}),${vector('phase')},${vector('omega')})`;
}
export const lakeSurface=/* glsl */`
uniform sampler2D wakeSurface;
uniform vec3 wakeChart;
uniform float seconds;
uniform bool mirrorEye;
uniform float oceanDatum;
vec3 gravityWaves(vec2 p,vec4 kx,vec4 kz,vec4 a,vec4 phase,vec4 omega){
  const float along=${along},across=${cross},bend=${bend};
  vec4 carrier=kx*p.x+kz*p.y,travel=omega*seconds;
  vec4 t=2.*fract(along*(carrier-.5*travel)+across*(kx*p.y-kz*p.x)+phase)-1.;
  vec4 v=2.*abs(t)-1.,turn=6.*bend*sign(t)*(1.-v*v);
  vec4 angle=carrier+phase-travel+bend*v*(1.5-.5*v*v);
  vec4 slope=-a*cos(angle);
  return vec3(dot(kx+turn*(along*kx-across*kz),slope),
              dot(kz+turn*(along*kz+across*kx),slope),dot(a,sin(angle)));
}
${oceanGLSL}
#ifdef OCEAN_SURFACE
// Join the distant spherical receiver continuously. Fade the slopes
// and compression together with the geometric wave envelope.
float oceanEnvelope(vec2 p){
  float horizon=1.-smoothstep(1000.,2000.,length(p-cameraPosition.xz));
  float altitude=1.-smoothstep(950.,1800.,cameraPosition.y);
  return horizon*altitude;
}
#endif
vec3 windWave(vec2 p,float span){
  if(oceanParams.x>0.)return oceanWave(p,span).xyz;
  return ${packet(0)}+${packet(4)};
}
// Sample at the physical intersection, keeping the filtering footprint
// inside each band of the atlas. All charts have zero outer ghost cells.
vec4 shortWaves(vec2 uv){
  if(max(abs(uv.x),abs(uv.y))>=1./6.)return vec4(0.);
  const float border=.5-.5/128.;
  vec2 fine=vec2(3.*uv.x+.5,.5+clamp(3.*uv.y,-border,border)/3.);
  vec4 wave=textureLod(wakeSurface,fine,0.);
  if(max(abs(uv.x),abs(uv.y))<1./12.){
    vec2 drops=vec2(6.*uv.x+.5,(2.5+clamp(6.*uv.y,-border,border))/3.);
    wave.xyz+=textureLod(wakeSurface,drops,0.).xyz;
  }
  return wave;
}
vec4 contactWaves(vec2 uv,out float crest){
  crest=0.;
  float edge=max(abs(uv.x),abs(uv.y));
  if(edge>=.5)return vec4(0.);
  const float border=.5-.5/128.;
  vec4 wave=textureLod(wakeSurface,vec2(uv.x+.5,(.5+clamp(uv.y,-border,border))/3.),0.);
  vec4 detail=shortWaves(uv);
  wave.xyz+=detail.xyz;
  crest=detail.a;
  return wave;
}
vec4 contactWaves(vec2 uv){
  float crest;
  return contactWaves(uv,crest);
}
vec4 lakeContact(vec2 p){
  #ifndef WIND_ONLY
    if(wakeChart.z>0.)return contactWaves((p-wakeChart.xy)*wakeChart.z);
  #endif
  return vec4(0.);
}
vec4 lakeSample(vec2 p){
  return vec4(windWave(p,0.),0.)+lakeContact(p);
}
`;

// The lake mesh is the bed. Correct the ray's intersection with y=0
// using the actual local height field, from either side of the water.
// Damped tangent-plane iterations stay bounded on grazing rays and only
// run on the finite moving chart. The green channel is -dh/dz.
export const wakeIntersection=/* glsl */`
vec4 intersectWake(inout vec2 p,vec3 ray,out vec2 windSlope,out float crest,float span){
  crest=0.;
  // Match the shoreline's geometric envelope. Filter height and slope
  // together so a subpixel wave cannot shift the longer wave charts.
  float fade=1.-smoothstep(42.,116.,distance(cameraPosition,vec3(p.x,0.,p.y)));
  windSlope=vec2(0.);
  if(fade<=0.)return vec4(0.);
  vec3 wind=fade*windWave(p,span);
  windSlope=wind.xy;
  float side=ray.y>0.?1.:-1.;
  float approach=ray.y+dot(ray.xz,wind.xy);
  vec2 uv=(p-wakeChart.xy)*wakeChart.z;
  #ifdef WIND_ONLY
    p+=ray.xz*(wind.z*side/max(.095,side*approach));
    return vec4(0.,0.,wind.z,0.);
  #else
  if(wakeChart.z<=0.||max(abs(uv.x),abs(uv.y))>=.5){
    p+=ray.xz*(wind.z*side/max(.095,side*approach));
    return vec4(0.,0.,wind.z,0.);
  }
  vec4 wave=contactWaves(uv,crest);
  float t=0.;
  // Linearize the longer waves once over this short wake footprint.
  for(int i=0;i<2;i++){
    float gap=wind.z+wave.z-t*approach;
    if(abs(gap)<.0006)break;
    float derivative=approach+dot(ray.xz,wave.xy);
    t=clamp(t+.82*gap*side/max(.095,side*derivative),-.32,.32);
    wave=contactWaves(uv+t*ray.xz*wakeChart.z,crest);
  }
  p+=t*ray.xz;
  wave.z+=wind.z-t*dot(ray.xz,wind.xy);
  return wave;
  #endif
}
vec4 intersectWake(inout vec2 p,vec3 ray,out vec2 windSlope){
  float crest;
  return intersectWake(p,ray,windSlope,crest,0.);
}
`;

// Two incommensurate strains per tile. The norm of the sum of their
// Jacobian perturbations is bounded by 6 * sum(amplitude * |frequency|)
// < .54. The map can stretch but cannot fold over.
export const windWarp={along:.367684,across:.276369,amplitude:.1,
  second:{along:.162713,across:-.218621,amplitude:.16}};

// Shade one interface from either side. Only the pixel footprint depends
// on the observer. Filtered slopes must never displace another band:
// they vary with the camera, which would slide the ripples during zoom.
export const windOptics=/* glsl */`
vec2 windChart(vec2 q,vec2 period,vec2 phase,inout mat2 basis){
  const vec2 a=vec2(${windWarp.along},${windWarp.second.along});
  const vec2 b=vec2(${windWarp.across},${windWarp.second.across});
  const vec2 amp=vec2(${windWarp.amplitude},${windWarp.second.amplitude});
  vec2 uv=q/period;
  vec4 t=2.*fract(a.xyxy*uv.xxyy+b.xyxy*vec4(uv.yy,-uv.xx)+phase.xyyx)-1.;
  vec4 v=2.*abs(t)-1.;
  vec4 offset=amp.xyxy*v*(1.5-.5*v*v);
  vec4 d=6.*amp.xyxy*sign(t)*(1.-v*v);
  mat2 j=mat2(1.+dot(d.xy,a),-dot(d.zw,b)*period.y/period.x,
              dot(d.xy,b)*period.x/period.y,1.+dot(d.zw,a));
  basis=j*basis;
  return q+period*(offset.xz+offset.yw);
}
// RG stores a gradient in tile space. Convert both components of the
// same height field to metres before the transpose of the local basis.
vec2 windBand(vec2 p,mat2 dp,vec2 period,vec2 shift,vec2 phase,mat2 basis){
  vec2 q=windChart(basis*p+shift,period,phase,basis);
  vec2 slope=dayWaterWaves(field,q,basis*dp,period).rg-128./255.;
  return (slope/period)*basis;
}
vec2 windFacets(vec2 p,mat2 dp,float breaking){
  mat2 chart=swellAxes();
  p=chart*(p-oceanChart.zw);
  dp=chart*dp;
  mat2 a=mat2(.943858,-.33035,.33035,.943858);
  mat2 b=mat2(.78954,.61370,-.61370,.78954);
  mat2 c=mat2(.97134,.23769,-.23769,.97134);
  mat2 d=mat2(.66262,-.74896,.74896,.66262);
  vec2 gust=windBand(p,dp,vec2(167.3,112.6),-vec2(.76,.71)*seconds,vec2(.147,.287),a);
  vec2 longWave=windBand(p,dp,vec2(76.7,49.8),-vec2(.28,1.08)*seconds,vec2(.541,.952),b);
  vec2 ripple=windBand(p,dp,vec2(14.71,8.29),-vec2(.37,.45)*seconds,vec2(.806,.416),c);
  vec2 capillary=windBand(p,dp,vec2(3.77,2.38),vec2(.081,-.215)*seconds,vec2(.338,.695),d);
  // A wind front travels much faster than the short crests it excites.
  // The regional scalar channels are already available in the slope
  // texture. Sample once at a fixed metre scale for all three passes.
  vec2 weather=a*(p-vec2(1.11,2.43)*seconds);
  vec2 patches=textureLod(field,weather/vec2(433.7,217.3),2.).ba-.5;
  float exposure=smoothstep(-.31,.31,patches.x+.54*patches.y);
  vec2 slope=3.47642*gust+2.41028*longWave;
  slope+=(1.13375*mix(.56,1.38,exposure)+.95*breaking)*ripple;
  slope+=(.17694*mix(.33,1.51,exposure)+.48*breaking)*capillary;
  return oceanParams.x>0.?oceanParams.w*(slope*chart):slope;
}
`;

// Group the rain flux into short gravity-capillary packets outside
// the moving impact atlas. These only perturb the optical normal; the
// resolved solver owns displacement, spray and the lake's mass budget.
export const rainPacket={pitch:.26,period:.5,clock:64,short:.028,long:.052};
const rainOptics=/* glsl */`
uniform vec2 rainSurface; // liquid equivalent mm/h, seconds modulo 64
vec3 rainSeed(vec3 cell){
  vec3 q=fract(cell*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.xxy+q.yzz)*q.zyx);
}
vec2 rainSlopes(vec2 p,mat2 dp){
  const float pitch=${rainPacket.pitch},period=${rainPacket.period};
  vec2 grid=p/pitch,base=floor(grid);
  vec2 slope=vec2(0.);
  // Nearest four grid corners suffice: the centres can move .30
  // cells and the outermost crest dies before the next cell boundary.
  for(int i=0;i<4;i++){
    vec2 node=base+vec2(float(i%2),float(i/2));
    float tick=rainSurface.y/period+rainSeed(vec3(node,2.7)).x;
    float age=period*fract(tick);
    vec3 drop=rainSeed(vec3(node,mod(floor(tick),${rainPacket.clock/rainPacket.period}.)));
    vec2 v=pitch*(grid-node-.6*(drop.xy-.5));
    float r=length(v);
    if(r>.18)continue;
    vec2 radial=v/max(.001,r);
    float k=6.283185/mix(${rainPacket.short},${rainPacket.long},drop.z);
    float tension=.000073*k*k;
    float omega=sqrt(k*(9.81+tension));
    float group=(9.81+3.*tension)/(2.*omega);
    // The carrier travels at omega/k. The envelope travels at dω/dk.
    float offset=r-group*age;
    float packet=1.-smoothstep(.006,.043,abs(offset));
    float energy=smoothstep(0.,.042,age)*(1.-smoothstep(.21,period,age));
    // Project the pixel onto the local radial wave vector. A grazing
    // pixel may still resolve the sides of an otherwise narrow ring.
    vec2 phase=k*abs(radial*dp);
    float gain=1.-smoothstep(.46,3.141593,max(phase.x,phase.y));
    slope+=radial*(.21*energy*packet*gain*sin(k*r-omega*age));
  }
  return slope;
}
`;

export const lakeOptics=/* glsl */`
uniform sampler2D mirror;
uniform bool inspectWaves;
uniform bool inspectRipples;

// The disturbance alone, without wind elevation, bottom colour, glints
// or foam. Compress the height range to retain fading ripples.
vec3 waveDisplay(vec2 p){
  vec2 uv=(p-wakeChart.xy)*wakeChart.z;
  float dz=0.;
  if(wakeChart.z>0. && max(abs(uv.x),abs(uv.y))<.5)
    dz=inspectRipples?shortWaves(uv).z:contactWaves(uv).z;
  vec3 colour=dz>0.?vec3(1.,.46,.06):vec3(.008,.53,.85);
  float value=min(1.,abs(dz)*(inspectRipples?200.:20.));
  return mix(vec3(.006,.026,.043),colour,sqrt(value));
}

// Unresolved bubbles scatter light even at a few percent coverage.
// Use optical thickness along the view ray. The return vanishes as
// the last pocket dissolves and saturates within dense aerated water.
vec3 bubbleLight(float air,float facing,float sunlit){
  float thickness=4.2*air/max(.48,facing);
  return vec3(.19,.28,.266)*(1.-exp(-thickness))*facing*sunlit;
}
uniform mat4 projectionMatrix;
uniform vec2 size;
// The reflected eye has opposite pitch. Undo the vertical reflection
// before projecting the reflected world direction through the real camera.
// The mirror is premultiplied. Missing coverage in the clipped strip
// is sky unless the samples above confirm a continuous opposite bank.
vec4 bankTap(vec2 uv) {
  vec4 tap=textureLod(mirror,uv,0.);
  tap.a=min(tap.a,1.);
  return tap;
}
vec4 bankSample(vec3 r,float footprint,float distanceToWater) {
  vec3 v=mat3(viewMatrix)*vec3(r.x,-r.y,r.z);
  vec2 uv=.5+.5*vec2(projectionMatrix[0][0]*v.x,-projectionMatrix[1][1]*v.y)/max(.001,-v.z);
  // At grazing incidence the lower half of a bilinear footprint can
  // cross the waterline and see a completely unrelated distant slope.
  // Keep the full support on the visible side of the reflection.
  float texel=1./float(textureSize(mirror,0).y);
  uv.y+=texel*(1.-smoothstep(.0,.04,r.y));
  // The planar image has a finite field of view. A steep wave can
  // reflect a direction which was never on that image. Above the
  // skyline, sample the actual sky instead of extruding the last texel.
  float miss=max(abs(uv.x-.5),abs(uv.y-.5))-.5;
  float skyMix=smoothstep(.0,.08,miss)*smoothstep(.06,.32,r.y);
  if(skyMix>=1.)return vec4(0.,0.,0.,1.);
  vec4 bank=bankTap(uv);
  // A pixel spanning several centimetres sees a distribution of slopes,
  // especially near the reflected skyline. Integrate the unresolved
  // angular spread along its dominant (elevation) axis. Preserve the
  // coverage weight of each ray and stay above the waterline.
  // At 3.5 texels the three bilinear samples left gaps wider than a
  // texel. Keep their supports overlapping at every resolution. The
  // first projected rows can still straddle a clipped bank. Leave
  // those samples on the biased centre ray until both lobes fit.
  float room=.5*projectionMatrix[1][1]*r.y;
  float farWater=smoothstep(300.,720.,distanceToWater);
  if(footprint>.009 && room>2.5*texel){
    float angle=.009*smoothstep(.009,.17,footprint);
    float spread=min(1.33*texel,.5*projectionMatrix[1][1]*angle)*smoothstep(2.5*texel,5.*texel,room);
    vec2 axis=vec2(0.,spread);
    bank=.5*bank+.25*(bankTap(uv+axis)+bankTap(uv-axis));
  }
  // A pixel spanning tens of metres offshore can see a one-row
  // island. Only widen the filter over an isolated silhouette.
  float offshore=farWater*smoothstep(12.,60.,footprint)*(1.-smoothstep(.0,.04,r.y));
  if(bank.a<1. || offshore>0.) {
    // A one-row island is not a wall. Extending an isolated texel
    // downwards and then normalising it creates a dark rectangle.
    vec4 above=bankTap(uv+vec2(0.,1.5*texel));
    if(offshore>0. && above.a<.5){
      // The centre ray is already biased by a texel. Keep the
      // lower tap at or above the original ray as the bias fades.
      float bias=texel*(1.-smoothstep(.0,.04,r.y));
      vec4 lower=bankTap(uv-vec2(0.,bias));
      bank+=.25*offshore*(1.-smoothstep(0.,.5,above.a))*(above+lower-2.*bank);
    }
    // At short range the mirror clips below the water plane, leaving
    // an invalid strip, not a row of sky. Reconstruct the bank there.
    float fill=max(0.,1.-2.*bank.a)*(1.-farWater);
    if(farWater>0. && above.a>.5){
      float wall=min(above.a,bankTap(uv+vec2(0.,2.5*texel)).a);
      fill+=farWater*(1.-bank.a)*smoothstep(.5,1.,wall);
    }
    bank+=above*fill;
  }
  if(bank.a<=.001)return vec4(0.,0.,0.,1.);
  float covered=mix(1.,bank.a,farWater)*(1.-skyMix);
  return vec4(bank.rgb*(covered/bank.a),1.-covered);
}

vec3 reflectedBank(vec3 r){
  vec4 tap=bankSample(r,0.,0.);
  return tap.a>0.?tap.rgb+daySky(r)*tap.a:tap.rgb;
}

${wakeIntersection}
${windOptics}
${rainOptics}
#ifdef OCEAN_SURFACE
// Two channels of the existing periodic wind spectrum. The 64-cell mip
// gives correlated eddies without adding a sampler to the lake shader.
float seaNoise(vec2 p){
  vec2 rg=textureLod(field,p/64.,2.).rg-128./255.;
  return clamp(.5+dot(rg,vec2(1.95,1.58)),0.,1.);
}
${whitewaterGLSL}
vec2 oceanAir;
vec3 oceanFace;
#endif
vec3 waterFacet(inout vec2 p,vec3 ray,out mat2 dp,out vec4 wake,out float broken,out float crest){
  #ifdef OCEAN_SURFACE
  // The actual displaced mesh already gives the nearest hit, including
  // crests which occlude the horizon. Derivatives follow that same facet.
  dp=mat2(dFdx(p),dFdy(p));
  float span=sqrt(max(dot(dp[0],dp[0]),dot(dp[1],dp[1])));
  vec3 history;
  vec2 orbit;
  float envelope=oceanEnvelope(p);
  vec4 swell=oceanWave(p,span,history,orbit)*envelope;
  float gale=smoothstep(.78,1.68,oceanParams.w)*envelope;
  mat2 chart=swellAxes();
  vec2 parcel=(chart*(p-oceanChart.zw-orbit)).yx;
  vec3 chop=gale>0.?seaChop(parcel,span,seconds)*gale:vec3(0.);
  vec2 windSlope=swell.xy+chop.yx*chart;
  oceanFace=vec3(swell.xy,swell.w);
  wake=vec4(0.);
  crest=0.;
  if(wakeChart.z>0.)wake=contactWaves((p-wakeChart.xy)*wakeChart.z,crest);
  wake.z+=swell.z;
  // The passing wave creates bubbles, the material chart carries
  // them away. Suppress capillary bubbles in unresolved troughs.
  vec4 compression=vec4(swell.w+.62*chop.z,history*envelope);
  oceanAir=seaFoam(parcel,span,seconds,oceanParams.y,compression,(chart*windSlope).yx);
  float cap=oceanAir.y;
  broken=max(cap,smoothstep(.011,.14,length(wake.xy)+.72*wake.a));
  #else
  // A single screen pixel may cover hundreds of metres on the lake
  // near the horizon. Derive wave support from the eye, independently
  // of whether the neighbouring ray hits dry land or the bottom.
  vec2 pixel=2./(size*vec2(projectionMatrix[0][0],projectionMatrix[1][1]));
  vec3 dx=vec3(pixel.x,0.,0.)*mat3(viewMatrix);
  vec3 dy=vec3(0.,pixel.y,0.)*mat3(viewMatrix);
  vec3 beam=vec3((gl_FragCoord.xy-.5*size)*pixel,-1.)*mat3(viewMatrix);
  dp=dayWaterFootprint(beam,dx,dy,cameraPosition.y);
  float span=sqrt(max(dot(dp[0],dp[0]),dot(dp[1],dp[1])));
  vec2 windSlope;
  wake=intersectWake(p,ray,windSlope,crest,span);
  broken=smoothstep(.011,.14,length(wake.xy)+.72*wake.a);
  #endif
  // Reflection doubles the angular excursion of the surface normal.
  // Widen the existing wind mips at grazing footprints only. Keep the
  // original metric for bed, shadows, contact and the optical path.
  mat2 windPixel=dp*(1.+.55*smoothstep(.06,.65,span));
  vec2 small=windFacets(p,windPixel,broken);
  #ifdef OCEAN_SURFACE
    // At short range the resolved capillary spectrum breaks up the
    // reflected image and ruptures the film. Sample in the advected
    // material frame. Hardware mip filtering integrates unresolved pores.
    vec2 slip=parcel.yx-vec2(.11,.73)*seconds;
    mat2 sprayPixel=chart*dp;
    vec2 spraySlope=textureGrad(field,slip/6.7,sprayPixel[0]/6.7,sprayPixel[1]/6.7).xy-128./255.;
    small+=(.32+.54*broken)*gale*(spraySlope*chart);
    float pores=textureGrad(field,slip/2.1,sprayPixel[0]/2.1,sprayPixel[1]/2.1).r-128./255.;
    float burst=clamp(1.05+3.1*spraySlope.x+2.2*spraySlope.y+3.6*pores,0.,1.24);
    oceanAir.x*=burst;
  #endif
  vec2 slope=windSlope+wake.xy+small;
  if(rainSurface.x>0.){
    float rain=sqrt(rainSurface.x/(rainSurface.x+13.));
    float resolved=1.-smoothstep(.021,.062,span);
    // Resolved crowns supply the initial sheet. A surviving train of
    // ripples must also refract the lake right under the observer.
    float outer=mix(.76,1.,smoothstep(.2,3.9,length(p-cameraPosition.xz)));
    if(resolved*outer>0.)slope+=rainSlopes(p,dp)*(rain*resolved*outer);
    // Preserve the integrated slope variance in the broad solar lobe
    // as individual rings become subpixel. Never create foam this way.
    broken+=.29*rain*(1.-broken)*(1.-resolved)*(1.-smoothstep(.35,2.,span));
  }
  if(crest>.0001){
    // Capillary breakup only where the solved surface overturns.
    // Refract the footprint by the moving crest before sampling it.
    vec2 shift=vec2(.17,-.23)*seconds+.052*wake.xy;
    const vec2 period=vec2(.91,.67);
    mat2 basis=mat2(1.);
    vec2 q=windChart(p+shift,period,vec2(.983,.592),basis);
    vec2 jitter=(dayWaterSample(field,q,basis*dp,period).xy-128./255.)*basis;
    slope+=jitter*(.7*crest);
    crest*=clamp(.88+2.7*jitter.x+1.6*jitter.y,0.,1.5);
  }
  #ifdef OCEAN_SURFACE
    crest=max(crest,oceanAir.x);
  #endif
  return normalize(vec3(slope.x,1.,slope.y));
}
vec3 waterFacet(inout vec2 p,vec3 ray,out mat2 dp,out vec4 wake,out float broken){
  float crest;
  return waterFacet(p,ray,dp,wake,broken,crest);
}
`;
