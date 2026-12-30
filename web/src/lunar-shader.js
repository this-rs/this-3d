// Fragment helper shared by the sky and its reflections. Arguments use
// unit directions in one frame, angular radii in radians and linear RGB.
// Add its result to diffuse skylight *before* compositing clouds. Supply
// unobscured, horizon-attenuated disc radiances: the geometry below
// already accounts for the Moon's phase and occultation of the Sun.
// The optional final argument is the geocentric position of the Moon
// in km in the same frame. It resolves Earth's shadow across the disc.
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
// Fraction of the solar disc hidden by Earth, as seen from a point on
// the Moon. Project the two discs along the Earth–Sun axis and compute
// their overlap in the penumbra. All lengths are in km.
float lunarShadow(vec3 pointKm,vec3 toSun,float sunAngle){
  float z=-dot(pointKm,toSun);
  if(z<=0.)return 0.;
  float r=z*sin(sunAngle);
  float earth=6371.*(1.+r/695700.);
  float d=length(pointKm+z*toSun);
  if(d>=earth+r)return 0.;
  if(d<=earth-r)return 1.;
  float x=(d*d+r*r-earth*earth)/(2.*d);
  float y=sqrt(max(0.,r*r-x*x));
  float area=r*r*atan(y,x)+earth*earth*atan(y,d-x)-d*y;
  return clamp(area/(3.14159265*r*r),0.,1.);
}
vec3 lunarDiscs(vec3 ray,vec3 toSun,vec3 toMoon,float moonAngle,float sunAngle,
                float shadow,vec3 solarRadiance,float lunarRadiance,vec3 moonKm,vec3 tintMoon){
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
  // The geocentric position keeps the shadow fixed on the lunar surface
  // when parallax shifts the apparent disc. In the umbra only a little
  // red light filtered through Earth's atmosphere reaches the surface.
  if(dot(moonKm,moonKm)>0.&&sunAngle>0.)
    shadow=lunarShadow(moonKm+1737.4*normal,toSun,sunAngle);
  vec3 tint=mix(tintMoon,vec3(.11,.022,.008),shadow);
  // Twice reflected sunlight reveals the dark limb on crescent nights.
  // Fade out during conjunction so a solar eclipse keeps a dark silhouette.
  float phase=clamp(.5-.5*dot(toMoon,toSun),0.,1.);
  float earthshine=.009*(1.-phase)*(1.-phase)*smoothstep(.001,.065,phase)*(1.-smoothstep(.2,.48,phase));
  return direct+tint*((2.12*reflected+earthshine*facing)*lunarRadiance*limb);
}
vec3 lunarDiscs(vec3 ray,vec3 toSun,vec3 toMoon,float moonAngle,float sunAngle,
                float shadow,vec3 solarRadiance,float lunarRadiance,vec3 moonKm){
  return lunarDiscs(ray,toSun,toMoon,moonAngle,sunAngle,shadow,solarRadiance,lunarRadiance,moonKm,vec3(1.,.97,.91));
}
// Older consumers only provide an integrated umbral fraction.
vec3 lunarDiscs(vec3 ray,vec3 toSun,vec3 toMoon,float moonAngle,float sunAngle,
                float shadow,vec3 solarRadiance,float lunarRadiance){
  return lunarDiscs(ray,toSun,toMoon,moonAngle,sunAngle,shadow,solarRadiance,lunarRadiance,vec3(0.));
}
`;
