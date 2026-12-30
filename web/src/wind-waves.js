// Shared by the orbital descent and SceneV2's sea. The field stores
// signed slope spectra and the regional exposure channels.
export const waveFilterGLSL=/* glsl */`
// A long grazing footprint smears the surface across the short axis if
// reduced to one isotropic mip. Integrate both halves of the longer axis,
// including the projected change in texture scale of each component.
vec4 dayWaterWaves(sampler2D source,vec2 offset,mat2 footprint,vec2 period) {
  vec2 inv=1./period,uv=offset*inv;
  vec2 dx=footprint[0]*inv,dy=footprint[1]*inv;
  float x2=dot(dx,dx),y2=dot(dy,dy);
  float lo=min(x2,y2),hi=max(x2,y2);
  if(hi<=1.21*lo)return textureGrad(source,uv,dx,dy);
  // Join the isotropic case continuously when the longer axis switches.
  float split=lo>0.?.5*smoothstep(1.21*lo,4.*lo,hi):.5;
  vec2 major=y2>x2?dy:dx,minor=y2>x2?dx:dy;
  vec2 halfStep=.5*split*major;
  major*=1.-split;
  return .5*(textureGrad(source,uv-halfStep,major,minor)+textureGrad(source,uv+halfStep,major,minor));
}
`;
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
`
// Independent directional charts prevent a cap from repeating when the
// eye spans many wind tiles. Both are anchored to the material parcel.
export const seaNoiseGLSL=/* glsl */`
float seaNoise(vec2 p){
  mat2 basis=mat2(.83917,.54389,-.54389,.83917);
  vec2 a=textureLod(field,p/64.,2.).rg-128./255.;
  vec2 b=textureLod(field,basis*p/85.11+.317,2.).rg-128./255.;
  return clamp(.5+dot(a,vec2(1.47,1.08))+dot(b,vec2(-1.04,1.28)),0.,1.);
}
`;

// Shared material chart for the playable and orbital sea.
export const oceanDetailGLSL=/* glsl */`
vec2 oceanDetail(vec2 p,mat2 dp,float span,vec4 swell,vec3 history,vec2 orbit,
                 float gale,vec4 wake,vec2 eddy,float breaker,out vec2 oceanAir,out float broken){
  mat2 chart=swellAxes();
  vec2 parcel=(chart*(p-oceanChart.zw-orbit-eddy)).yx;
  vec3 chop=gale>0.?seaChop(parcel,span,seconds)*gale:vec3(0.);
  vec2 windSlope=swell.xy+chop.yx*chart;
  // The passing wave creates bubbles, the material chart carries
  // them away. Suppress capillary bubbles in unresolved troughs.
  vec4 compression=vec4(swell.w+.62*chop.z,history);
  compression+=breaker*vec4(.155,.12,.08,.05);
  oceanAir=seaFoam(parcel,span,seconds,oceanParams.y,compression,(chart*windSlope).yx);
  float cap=oceanAir.y;
  broken=max(cap,smoothstep(.011,.14,length(wake.xy)+.72*wake.a));
  mat2 windPixel=dp*(1.+.55*smoothstep(.06,.65,span));
  vec2 small=windFacets(p,windPixel,broken);
  if(span<6.7){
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
  }
  return windSlope+wake.xy+small;
}`;
