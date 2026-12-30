// All radiances are linear. The capture holds only light leaving the
// swimmer. It has no information about the final ray through the wave.
export const swimmerPathGLSL=/* glsl */`
// Effective attenuation in m^-1. Red is absorbed fastest. The diffuse
// field decays a little more slowly than a collimated beam because part
// of the scattered light stays in the downward hemisphere.
const vec3 suitExtinction=vec3(.36,.138,.108);
const vec3 suitDiffuse=.78*suitExtinction;
vec3 swimmerSky(){
  float twilight=smoothstep(-.215,.035,sun.y);
  float source=mix(.72*moonlight,1.,twilight);
  return dayFill(sun.y)*source*(1.-.56*dayObscuration);
}
vec3 swimmerPath(vec3 lit,vec3 visibility,float depth,float eyeDepth,float path,float bubbles){
  // Integrate single scattering along a straight segment. Depth varies
  // linearly from the lens (or exit) to the body, even when both are
  // below a moving crest. The source fades with downwelling light.
  vec3 tau=(suitExtinction+vec3(3.8*bubbles))*path;
  vec3 through=exp(-tau);
  vec3 start=suitDiffuse*eyeDepth,end=suitDiffuse*depth;
  vec3 a=exp(-start),b=through*exp(-end);
  vec3 q=abs(tau+end-start);
  // The divided difference tends to the endpoint value for equal
  // optical depths. Avoid cancellation on a skin touching the surface.
  vec3 mean=mix(.5*(a+b),abs(a-b)/max(q,vec3(.001)),step(vec3(.001),q));
  vec3 source=mix(vec3(.008,.102,.124),vec3(.016,.14,.151),bubbles);
  return lit*through+swimmerSky()*visibility*source*tau*mean;
}
`;

export const swimmerLightGLSL=swimmerPathGLSL+/* glsl */`
// Refraction shortens the projected footprint of a beam entering at
// low incidence. Transport flux across the boundary before evaluating
// the material. The immersed water/cloth interface has little contrast.
vec3 immersedLight(vec3 base,vec3 n,vec3 view,float roughness,vec3 vis,
    vec3 surface,float depth,float focus){
  vec3 l=-refract(-sun,surface,1./1.333);
  float incident=max(0.,dot(sun,surface));
  float entry=(1.-dayFresnel(incident,.0204))*incident/max(.5,dot(l,surface));
  float nl=max(0.,dot(n,l)),nv=max(.001,dot(n,view));
  vec3 halfVector=(l+view)*inversesqrt(max(.00001,2.+2.*dot(l,view)));
  float nh=clamp(dot(n,halfVector),0.,1.);
  float a=max(.24,roughness*roughness),a2=a*a;
  float d=nh*nh*(a2-1.)+1.;
  float g=.5/max(.001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
  float f=.26*dayFresnel(dot(view,halfVector),.0017)*smoothstep(0.,.09,nv);
  vec3 beam=dayBeam*exp(-suitExtinction*depth/max(.35,l.y));
  vec3 direct=beam*(entry*focus*vis.r*nl)*((1.-f)*base+f*a2*g/(d*d));
  // The upper hemisphere subtends Snell's window. Downward normals
  // receive only weak scattered light. In particular no sky reflection
  // or air-side clothing highlight survives below the boundary.
  float sky=.12+.88*max(0.,n.y*.72+.28);
  vec3 diffuse=swimmerSky()*vec3(.103,.178,.234)*sky*exp(-suitDiffuse*depth);
  return direct+base*diffuse*vis.g;
}
`;
