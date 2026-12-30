import {landscapeAirGLSL,landscapeTransportGLSL} from './air-transport.js';
import {waveFilterGLSL} from './wind-waves.js';
import {Color,DataTexture,LinearFilter,LinearMipmapLinearFilter,ShaderMaterial,Vector2,Vector3} from 'three';
import {bakeTerrainLight} from './terrain-light.js';
import {lunarGLSL} from './lunar-shader.js';

// Radiance in linear RGB throughout. The reflection pass and participating
// media must see the radiance *before* display encoding and highlight rolloff.
// The same optical path is available in vertex shaders for distant trees.
// Peak-normalised Henyey-Greenstein phase function for the aerosol lobe.
// Changing the viewing direction redistributes light without changing
// the extinction length of the atmosphere.
export const daylightAirGLSL=/* glsl */`
#ifndef NADIR_DAY_AIR
#define NADIR_DAY_AIR
uniform vec3 sun;
uniform vec3 moonDirection;
uniform vec3 lunarTint,solarTint,skyTint;
uniform float moonlight,solarEclipse;
vec3 dayLunarTint(){
  return lunarTint.x>0.?lunarTint:vec3(1.,.97,.91);
}
// Sky light persists during totality, but direct sunlight disappears.
float dayScatter(){return 1.-.965*solarEclipse;}
// Air mass through a spherical atmosphere, expressed relative to the
// existing high-sun reference. At grazing incidence the finite tangent
// chord reddens the direct beam independently of the diffuse sky.
vec3 daySolar(float elevation){
  float air=inversesqrt(.0013+elevation*elevation);
  vec3 extinction=exp(-vec3(.085,.186,.344)*max(0.,air-2.75));
  return vec3(2.20,1.81,1.42)*extinction*smoothstep(-.012,.013,elevation);
}
// Local extinction of the incident beam below a weather system.
// The unobstructed sun still lights the cloud tops via daySolar().
uniform float dayObscuration;
vec3 dayLocalSun(){
  vec3 beam=daySolar(sun.y);
  return solarTint.x>0.?beam.r*solarTint:beam;
}
#define dayBeam (dayLocalSun()*(1.-dayObscuration)*(1.-solarEclipse))
vec3 dayFill(float elevation){
  float twilight=smoothstep(-.212,.055,elevation);
  float daylight=smoothstep(-.04,.36,elevation);
  return dayScatter()*(mix(vec3(.020,.035,.069),vec3(.33,.46,.64),twilight)
        +daylight*vec3(.67,.54,.36))+moonlight*vec3(.024,.037,.060)*sqrt(dayLunarTint());
}
vec3 dayHorizonAt(vec3 ray,float elevation){
  float mu=clamp(dot(ray,sun),-1.,1.);
  float a=max(mu,0.);
  const float g=.82;
  const float peak=(1.-g)*(1.-g);
  float q=peak/(peak+2.*g*(1.-mu));
  float sky=smoothstep(-.224,.12,elevation);
  float ember=smoothstep(-.205,-.015,elevation)*(1.-smoothstep(.015,.33,elevation));
  vec3 horizon=mix(vec3(.007,.013,.030),vec3(.48,.638,.855),sky);
  // Warm dust scatters forward. The opposite horizon keeps the cooler
  // indirect spectrum even while the low solar disc colours the haze.
  horizon*=1.-ember*vec3(.42,.60,.69);
  horizon+=ember*vec3(.61,.159,.041)*(.16+.84*a*a);
  vec3 warmth=mix(vec3(.86,.388,-.175),vec3(1.47,.36,.065),ember);
  horizon+=sky*warmth*(a*a*a*a);
  return dayScatter()*horizon+(1.-solarEclipse)*daySolar(elevation)*vec3(2.36,1.895,1.14)*(q*sqrt(q));
}
vec3 dayHorizon(vec3 ray){return dayHorizonAt(ray,sun.y);}
vec3 dayTransmission(float metres) {
  return exp(-vec3(.000013,.000017,.000022)*max(metres,0.));
}
vec3 dayIndirect(vec3 n,vec3 vis) {
  vec3 sky=mix(vec3(.067,.064,.053),vec3(.195,.29,.45),.5+.5*n.y);
  return sky*dayFill(sun.y)*vis.g+dayBeam*vec3(.205,.172,.12)*vis.b;
}
vec3 dayAmbient(vec3 n,vec3 vis) {
  // Night-adapted display gain. The terrain sky view limits moonlight,
  // since the baked solar shadow map points in a different direction.
  vec3 reflected=vec3(.048,.073,.12)*dayLunarTint()*moonlight*max(0.,dot(n,moonDirection));
  return dayIndirect(n,vis)+reflected*vis.g;
}
// A submerged diffuse bed seen through a flat dielectric interface.
// Snell's law limits the in-water path even for a grazing view from air.
vec3 daySubmerged(vec3 bed,vec3 scatter,vec3 absorption,float depth,float cosine) {
  float path=max(0.,depth)*inversesqrt(1.-(1.-cosine*cosine)/1.777);
  return mix(scatter,bed,exp(-absorption*path));
}
#endif
`;
// A game uses site-relative coordinates, including when its camera
// rises high above the playable area. The terrain, sky and sea share a
// single extinction law and the same nine precipitation columns.
export const localAirGLSL=daylightAirGLSL+/* glsl */`
#ifndef NADIR_LOCAL_COLUMN
#define NADIR_LOCAL_COLUMN
${landscapeAirGLSL}
${landscapeTransportGLSL}
vec3 localAir(vec3 light,vec3 ray,float distanceLimit){
  vec3 weight,scatter;
  landscapeTransport(ray,distanceLimit,weight,scatter);
  return light*weight+scatter;
}
#endif
`;
// Visibility is also sampled by instanced geometry before rasterisation.
export const daylightFieldGLSL=daylightAirGLSL+/* glsl */`
uniform sampler2D lightMap;
uniform vec2 axis,dayCenter;
vec3 dayVisibility(vec2 p) {
  if(dot(axis,axis)==0.)return vec3(1.,1.,0.);
  p-=dayCenter;
  vec2 q=vec2(dot(p,axis),dot(p,vec2(-axis.y,axis.x)));
  return mix(texture2D(lightMap,q+.5).rgb,vec3(1.,1.,0.),smoothstep(.415,.5,max(abs(q.x),abs(q.y))));
}
`;
// Keep the same response in a linear HDR composite and in a direct
// draw. The caller applies the output transfer function only once.
export const dayToneGLSL=/* glsl */`
vec3 dayTone(vec3 radiance,float exposure){
  vec3 c=exposure*max(vec3(0.),radiance);
  // A continuous shoulder above diffuse white, identity below the knee.
  vec3 excess=max(vec3(0.),c-.60);
  return min(c,vec3(.60))+excess/(1.+2.5*excess);
}
`;

// These small angles must be resolved at eye resolution even when
// the clouds are projected into a lower resolution panorama.
export const dayDiscsGLSL=lunarGLSL+/* glsl */`
uniform vec3 moonPositionKm;
uniform float moonRadius,sunRadius,lunarEclipse;
vec3 dayDiscs(vec3 ray,float resolvedDisc,float resolvedMoon){
  float sky=smoothstep(-.188,.255,sun.y);
  // The unresolved solar beam has already been attenuated for a local
  // eclipse. The uncovered part of the resolved Sun keeps its radiance.
  vec3 direct=dayLocalSun()*(16.*resolvedDisc*(1.-dayObscuration));
  float moon=resolvedMoon*mix(1.75,.48,sky)*smoothstep(-.004,.095,moonDirection.y);
  vec3 c=resolvedDisc*solarCorona(ray,sun,moonDirection,sunRadius,moonRadius,solarEclipse);
  return c+lunarDiscs(ray,sun,moonDirection,moonRadius,sunRadius,lunarEclipse,direct,moon,moonPositionKm,dayLunarTint());
}
`;

export const daylightGLSL=daylightFieldGLSL+dayToneGLSL+dayDiscsGLSL+/* glsl */`
uniform float dayExposure;
vec3 daySky(vec3 ray,float resolvedDisc,float resolvedMoon) {
  float a=clamp(dot(ray,sun),0.,1.);
  float y=max(0.,ray.y);
  float sky=smoothstep(-.188,.255,sun.y);
  vec3 zenith=mix(vec3(.0012,.0038,.011),vec3(.012,.098,.276),sky);
  if(skyTint.b>0.)zenith=mix(zenith,skyTint*.235,.28*sky);
  vec3 c=mix(zenith*dayScatter(),dayHorizon(ray),exp(-y*5.58));
  // A small disc and a separate forward lobe. Keep the two in linear
  // radiance until after attenuation through clouds and water.
  c+=dayBeam*(vec3(.373,.304,.187)*pow(a,14.)+.30*pow(a,205.));
  if(moonRadius<=0.)return c+dayBeam*(16.*smoothstep(.999976,.999996,a)*resolvedDisc);
  return c+dayDiscs(ray,resolvedDisc,resolvedMoon);
}
vec3 daySky(vec3 ray,float resolvedDisc) {return daySky(ray,resolvedDisc,1.);}
vec3 daySky(vec3 ray) {return daySky(ray,1.);}
float dayFresnel(float cosine,float normal) {
  float f=1.-clamp(cosine,0.,1.);
  return normal+(1.-normal)*f*f*f*f*f;
}
// Isotropic GGX with height-correlated Smith visibility. The light is
// specified as irradiance divided by pi so the pi in D cancels.
// F0 describes the outer interface. Coverage is the projected share of
// the surface carrying the lobe, independent of pore saturation.
vec3 dayDielectric(vec3 base,vec3 n,vec3 view,float roughness,vec3 vis,float coverage,float f0) {
  float nl=max(0.,dot(n,sun)),facing=dot(n,view),nv=max(.001,facing);
  vec3 halfVector=(sun+view)*inversesqrt(max(.00001,2.+2.*dot(sun,view)));
  float nh=clamp(dot(n,halfVector),0.,1.);
  float a=max(.06,roughness*roughness),a2=a*a;
  float d=nh*nh*(a2-1.)+1.;
  float g=.5/max(.001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
  // A perturbed normal can turn away from the viewer on a visible
  // triangle. Clamping nv in Smith alone turns those facets into sparks.
  float f=coverage*dayFresnel(dot(view,halfVector),f0)*smoothstep(0.,.045,facing);
  return base*dayAmbient(n,vis)+dayBeam*(nl*vis.r)*((1.-f)*base+f*a2*g/(d*d));
}
vec3 dayCoated(vec3 base,vec3 n,vec3 view,float roughness,vec3 vis,float coverage) {
  return dayDielectric(base,n,view,roughness,vis,coverage,.035);
}
vec3 daySurface(vec3 base,vec3 n,vec3 view,float roughness,vec3 vis) {
  return dayCoated(base,n,view,roughness,vis,1.);
}
vec3 dayLinear(vec3 pigment) {
  vec3 c=max(pigment,vec3(0.));
  return c*(c*(c*.305306011+.682171111)+.012522878);
}
vec3 dayDisplay(vec3 radiance) {
  return sRGBTransferOETF(vec4(dayTone(radiance,dayExposure),1.)).rgb;
}
// Differentiate the intersection of a perspective pixel ray with a
// horizontal plane. stepX and stepY are the changes in the unnormalised
// world ray for one screen pixel. The ray has unit forward component.
// Unlike derivatives of a clipped hit point, these remain valid on the
// very last fragment before a bank, even in non-uniform control flow.
mat2 dayWaterFootprint(vec3 ray,vec3 stepX,vec3 stepY,float height) {
  float inv=1./max(.00001,-ray.y);
  vec2 slope=ray.xz*inv;
  return mat2(stepX.xz+slope*stepX.y,stepY.xz+slope*stepY.y)*(height*inv);
}
// Offset and footprint are in the same chart. Use a linear, mipmapped,
// repeating field. Do not let a dry neighbour select the wave bandwidth.
vec4 dayWaterSample(sampler2D source,vec2 offset,mat2 footprint,vec2 period) {
  vec2 inv=1./period;
  return textureGrad(source,offset*inv,footprint[0]*inv,footprint[1]*inv);
}
${waveFilterGLSL}
// Filter in metres on the water plane, independently of the apparent
// position of the terrain triangle seen by the unrefracted camera ray.
float dayBedDepth(sampler2D chart,vec2 p,mat2 footprint,vec3 spans,float fallback) {
  float radius=max(abs(p.x),abs(p.y));
  float outer=smoothstep(.41*spans.y,.49*spans.y,radius);
  if(outer>=1.)return fallback;
  float farWeight=smoothstep(.38*spans.x,.48*spans.x,radius);
  float a=0.,b=0.;
  if(farWeight<1.)a=dayWaterSample(chart,p+.5*spans.x,footprint,vec2(spans.x)).r;
  if(farWeight>0.)b=dayWaterSample(chart,p+.5*spans.y,footprint,vec2(spans.y)).g;
  return mix(spans.z*mix(a*a,b*b,farWeight),fallback,outer);
}
`;

const vertexShader=/* glsl */`
varying vec3 world,up;
void main(){
  world=(modelMatrix*vec4(position,1.)).xyz;
  up=(normalMatrix*normal)*mat3(viewMatrix);
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;
const fragmentShader=daylightGLSL+/* glsl */`
varying vec3 world,up;
uniform vec3 albedo;
uniform float roughness;
void main(){
  vec3 v=cameraPosition-world;
  vec3 eye=normalize(v);
  vec3 lit=daySurface(albedo,normalize(up),eye,roughness,dayVisibility(world.xz));
  gl_FragColor=vec4(dayDisplay(mix(dayHorizon(-eye),lit,dayTransmission(length(v)))),1.);
}`;

/** One static outdoor light field, shared across every tile of a landscape. */
export function createDaylight({height,sun={x:.748,y:.36,z:-.567},centerX=0,centerZ=0,
  exposure=1,roughness=.84,albedo=0x8b8679,...grid}={}) {
  if(![sun?.x,sun?.y,sun?.z,centerX,centerZ,roughness,exposure].every(Number.isFinite) ||
     sun.y<0 || !(Math.hypot(sun.x,sun.y,sun.z)>0) || roughness<0 || roughness>1 || exposure<=0)
    throw new RangeError('Expected finite daylight, positive exposure, roughness in [0,1] and sun above the horizon');
  const direction=new Vector3(sun.x,sun.y,sun.z).normalize();
  const axis=new Vector2();
  let map=null;
  if(height!==undefined) {
    const field=bakeTerrainLight({...grid,height,sun:direction,centerX,centerZ});
    axis.fromArray(field.axis);
    map=new DataTexture(field.data,field.size,field.size);
    map.generateMipmaps=true;
    map.magFilter=LinearFilter;
    map.minFilter=LinearMipmapLinearFilter;
    map.needsUpdate=true;
  }
  const uniforms={sun:{value:direction},axis:{value:axis},dayCenter:{value:new Vector2(centerX,centerZ)},
    moonDirection:{value:new Vector3()},moonPositionKm:{value:new Vector3()},moonRadius:{value:0},sunRadius:{value:0},
    moonlight:{value:0},solarEclipse:{value:0},lunarEclipse:{value:0},
    solarTint:{value:new Vector3()},lunarTint:{value:new Vector3()},skyTint:{value:new Vector3()},
    lightMap:{value:map},dayExposure:{value:exposure},albedo:{value:new Color(albedo)},roughness:{value:roughness}};
  const material=new ShaderMaterial({uniforms,vertexShader,fragmentShader,name:'Terrain daylight',toneMapped:false});
  return {uniforms,material,dispose(){map?.dispose();material.dispose();}};
}
