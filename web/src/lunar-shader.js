// Fragment helper shared by the sky and its reflections. Arguments use
// unit directions in one frame, angular radii in radians and linear RGB.
// Add its result to diffuse skylight *before* compositing clouds. Supply
// unobscured, horizon-attenuated disc radiances: the geometry below
// already accounts for the Moon's phase and occultation of the Sun.
export const lunarGLSL=/* glsl */`
// A faint annulus becomes visible when the photosphere is hidden.
// Keep it outside the lunar limb, independent of direct irradiance.
vec3 solarCorona(vec3 ray,vec3 sunDir,vec3 moonDir,float rs,float rm,float eclipse){
  if(eclipse<=.97)return vec3(0.);
  float height=max(0.,length(ray-sunDir)/rs-1.);
  float edge=smoothstep(-.02,.02,length(ray-moonDir)/rm-1.);
  return vec3(.54,.62,.75)*edge*smoothstep(.97,1.,eclipse)*
    (.72*exp(-16.*height)+.28*exp(-3.8*height));
}
// Procedural dark plains and lighter highlands for the telescope view.
float lunarGrain(vec2 cell){
  vec3 p=fract(cell.xyx*.1031);
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
float lunarNoise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(lunarGrain(i),lunarGrain(i+vec2(1.,0.)),f.x),
             mix(lunarGrain(i+vec2(0.,1.)),lunarGrain(i+1.),f.x),f.y);
}
vec3 lunarDiscs(vec3 ray,vec3 toSun,vec3 toMoon,float moonAngle,float sunAngle,
                float shadow,vec3 solarRadiance,float lunarRadiance){
  // Distances between unit vectors retain precision for a half-degree
  // disc. One pixel softens the limb, including a subpixel crescent.
  float width=clamp(.65*max(length(dFdx(ray)),length(dFdy(ray))),.000001,.004);
  vec3 offset=ray-toMoon;
  float limb=smoothstep(-width,width,moonAngle-length(offset));
  float solar=smoothstep(-width,width,sunAngle-length(ray-toSun));
  // Difference of coverages avoids a bright seam at exact totality.
  vec3 direct=solarRadiance*max(0.,solar-limb);
  if(limb==0.)return direct;
  // Closest point of the viewing ray to the Moon's centre, in lunar
  // radii. The nearer intersection with the sphere faces the observer.
  vec3 p=(offset-ray*dot(ray,offset))/moonAngle;
  float facing=sqrt(max(0.,1.-dot(p,p)));
  vec3 normal=p-facing*ray;
  float light=clamp(dot(normal,toSun),0.,1.);
  // Lommel-Seeliger scattering keeps the limb bright at full moon.
  float reflected=light/(.12+light+facing);
  if(width<.12*moonAngle){
    vec3 side=normalize(cross(toMoon,abs(toMoon.z)<.99?vec3(0.,0.,1.):vec3(1.,0.,0.)));
    vec2 uv=vec2(dot(side,p),dot(cross(toMoon,side),p))*3.8+17.3;
    float plains=.58*lunarNoise(uv)+.27*lunarNoise(uv*2.7)+.15*lunarNoise(uv*7.1);
    float albedo=.45+.50*smoothstep(.31,.59,plains)+.13*lunarNoise(uv*13.7);
    reflected*=mix(albedo,1.,smoothstep(.05,.12,width/moonAngle));
  }
  // In the Earth's shadow a little red light crosses the atmosphere.
  vec3 tint=mix(vec3(1.,.97,.91),vec3(.11,.022,.008),shadow);
  return direct+tint*(2.12*reflected*lunarRadiance*limb);
}
`;
