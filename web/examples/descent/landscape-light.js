import {Vector2} from 'three';
import {daylightFieldGLSL} from '../../src/daylight.js';

// Optical distances in metres of clear air at sea level. For a layer
// of relative density (1+h/H)^-2 the mean along a straight segment is
// exactly 1/((1+h0/H)*(1+h1/H)). The second layer represents low haze,
// which separates foothills without putting a veil over high ridges.
export const landscapeAirGLSL=/* glsl */`
uniform mat3 showers;
uniform float showerStrength,showerBase;
// Local extinction integrated from the observer to the first 3.2 km
// of the ray. The quadratic uses the same columns for land, mirror
// and sky, including grazing angles. A clear column costs no lookups.
float showerPath(vec3 ray,float distanceLimit){
  if(showerStrength<=0.)return 0.;
  // Stop at cloud base on a rising line of sight. Beyond the survey
  // continue the last density with a 1.6 km decorrelation length.
  float top=max(0.,showerBase-abs(cameraPosition.y));
  float reach=ray.y>0.?min(distanceLimit,top/ray.y):distanceLimit;
  float d=min(3200.,reach);
  vec2 q=ray.xz*(d/3200.);
  vec3 east=vec3(max(-q.x,0.),1.-abs(q.x),max(q.x,0.));
  vec3 south=vec3(max(-q.y,0.),1.-abs(q.y),max(q.y,0.));
  vec3 mid=vec3(0.,1.,0.);
  float a=showers[1][1];
  float b=dot(east,showers*south);
  float integral=(a+b+dot(east+mid,showers*(south+mid)))/6.;
  float tail=1600.*(1.-exp((d-reach)/1600.));
  return 1.-exp(-d*integral-b*tail);
}
vec2 landscapeColumns(float metres,float start,float end){
  const vec2 invHeight=vec2(1./3400.,1./1100.);
  float a=abs(start),b=max(0.,end);
  vec2 mean=1./((1.+a*invHeight)*(1.+b*invHeight));
  // The virtual eye is below the water plane. Fold the ray there:
  // the two legs see the densest air at their shared endpoint.
  if(start<0.)mean*=1.+invHeight*(2.*a*b/max(.001,a+b));
  return metres*mean;
}
float landscapePath(float metres,float start,float end){
  return dot(landscapeColumns(metres,start,end),vec2(1.,.86));
}
`;

// Apply the same segment of air to a hillside, a crown and its reflection.
// Only the attenuated surface term depends on leaf density. The foreground
// column is already integrated, including the light scattered towards us.
export const landscapeTransportGLSL=/* glsl */`
uniform float clearance;
vec3 showerLight(vec3 ray,vec3 horizon){
  // Scattered skylight and a broad forward lobe in the solar direction.
  float up=.5+.5*ray.y;
  float mu=max(0.,dot(ray,sun));
  return horizon*(.32+.25*up)+dayFill(sun.y)*(.105+.12*up)
    +dayBeam*(.085*mu*mu*mu*mu);
}
void landscapeTransport(vec3 ray,float d,out vec3 transmittance,out vec3 scatter){
  float path=landscapePath(d,cameraPosition.y,cameraPosition.y+ray.y*d);
  vec3 haze=dayHorizon(ray);
  vec3 beam=vec3(0.);
  // At low angles, backlit haze is cut by the same hills as the
  // direct beam. The local lobe tapers into the horizon term over
  // 1.65 km. A hard distance cap puts several ridges in the same light.
  float forward=dot(ray,sun);
  if(forward>.71 && sun.y>0. && sun.y<.34 && clearance<700.){
    float grazing=smoothstep(.71,.985,forward)*(1.-smoothstep(.15,.34,sun.y));
    float reach=d*inversesqrt(1.+d*d/(1650.*1650.));
    mat2 chart=mat2(axis.x,-axis.y,axis.y,axis.x);
    vec2 start=chart*(cameraPosition.xz-dayCenter);
    vec2 span=chart*(ray.xz*reach);
    // Widen the penumbra filter as the three samples spread apart.
    float mip=.8+log2(max(1.,reach/600.));
    float visible=0.;
    for(int i=0;i<3;i++){
      float f=(float(i)+.5)/3.;
      vec2 point=start+span*f;
      float outside=smoothstep(.40,.49,max(abs(point.x),abs(point.y)));
      float shaft=dot(axis,axis)==0.?1.:textureLod(lightMap,point+.5,mip+1.5*f).r;
      visible+=mix(shaft,1.,outside);
    }
    // The local aerosol lobe follows the low layer, including its
    // decreasing concentration up the slope. A fixed sea-level column
    // would wash out backlit foliage in a high valley.
    float column=landscapeColumns(reach,cameraPosition.y,cameraPosition.y+ray.y*reach).y;
    float thickness=(1.-exp(-.000122*column))*(1.-smoothstep(80.,700.,clearance));
    beam=dayBeam*grazing*thickness*(visible/3.);
  }
  vec3 air=dayTransmission(path);
  float rain=showerPath(ray,d);
  transmittance=air*(1.-rain);
  scatter=mix(mix(haze,beam,air),showerLight(ray,haze),rain);
}
`;

// The two forest representations share the terrain field. Standalone
// vegetation without a chart sees the open sky.
export function treeAirUniforms(sun,light={}){
  return {
    ...light.lunar,
    sun:{value:sun},lightMap:{value:light.map??null},axis:{value:light.axis??new Vector2()},
    dayObscuration:light.dayObscuration??{value:0},dayCenter:light.dayCenter??{value:new Vector2()},dayExposure:light.dayExposure??{value:1},
    clearance:light.clearance??{value:0},showers:light.showers??{value:new Float32Array(9)},
    showerBase:light.showerBase??{value:5300},showerStrength:light.showerStrength??{value:0},
  };
}

export const treeAirGLSL=daylightFieldGLSL+landscapeAirGLSL+landscapeTransportGLSL;

export const landscapeLightGLSL=/* glsl */`
// The brighter patch of sky around the sun favours slopes facing it.
// Redistribute its share of sky light around a level, open receiver.
// The baked B channel already integrates incident sun over visible
// terrain. Scale the mean return from rock to snow above the snowline;
// this term survives even on a face in cast shadow.
vec3 reliefLight(vec3 vis,float facing,float elevation,float snow){
  float sky=1.+.42*(max(0.,facing)*vis.r-elevation);
  return vis*vec3(1.,sky,1.+2.45*snow);
}
// A projected branch blocks the solar disc much more efficiently than
// the whole sky. Keep light returned by visible slopes in those shadows.
vec3 groundVisibility(vec3 vis,float beam,float sky){
  return vis*vec3(beam,sky,sky);
}
`;
