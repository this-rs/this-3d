import {waterOpticsGLSL} from '../../src/water-optics.js';
import {lunarSky,observerFrame} from '../../src/lunar-sky.js';
import {lightSpectrum,lunarExtinction} from '../../src/light-spectrum.js';
import {oceanSpectrum} from '../../src/ocean.js';
import {smooth} from '../../presentation/planet-rings.js';

// Local moonlight includes extinction at the landing site. In orbit
// the same Moon can be high above a sea when it is below that horizon.
// Evaluate the calendar directly under the Moon once per instant, then
// restore distance and extinction at the actual reflecting surface.
export function waterMoon(day,hour,solar,sea='auto'){
  // Use an explicit reference meridian. A site east of Greenwich
  // can still be on the previous UTC evening at local New Year.
  const {positionKm:[x,y,z],distanceKm}=lunarSky(day,hour,observerFrame(),solar);
  const deg=180/Math.PI;
  const basis=observerFrame(-deg*Math.atan2(z,Math.hypot(x,y)),deg*Math.atan2(x,y));
  const direct=lunarSky(day,hour,basis,solar).moonlight;
  const wind=oceanSpectrum(sea==='auto'?'swell':sea).params[3];
  return {power:direct*((distanceKm-6371)/384400)**2,wind,positionKm:[x,y,z]};
}

// Table in sqrt(sine of elevation), with most samples in the red band
// near the horizon. Both renderers use the same 41-wavelength observer.
const last=24;
export const moonAtSea=new Float32Array(3*(last+1));
for(let i=1;i<=last;i++){
  const up=(i/last)**2,flux=lunarExtinction(up);
  const {lunarTint}=lightSpectrum({sun:[0,1,0],moon:[0,up,0]});
  for(let j=0;j<3;j++)moonAtSea[3*i+j]=flux*lunarTint[j];
}

export function lunarSlope(wind,span,broken=0){
  return .012+wind*(.018+.046*smooth((span-.03)/2.37))+.042*broken;
}

// Isotropic GGX with height-correlated Smith masking. Integrate the
// same source over the short slopes in a resolved crest or over a
// whole pixel of distant water. Angles are cosines in the water frame.
// Night-adapted display gain, fixed through the entire approach. A
// smooth shoulder limits subpixel flashes on nearly tangent facets.
const strength=.078;
export function waterGlint(nl,nv,nh,lh,rough){
  if(nl<=0||nv<=0||nh<=0)return 0;
  const a2=rough*rough,d=nh*nh*(a2-1)+1;
  const g=.5/Math.max(.001,nl*Math.sqrt(nv*nv*(1-a2)+a2)+nv*Math.sqrt(nl*nl*(1-a2)+a2));
  const f=.0204+.9796*Math.max(0,1-lh)**5;
  const power=strength*nl*f*a2*g;
  return smooth(nv/.04)*power/(d*d+power/1.65);
}

// Canvas counterpart of broadMoon. Directions and points are global;
// no horizon, lunar angle or tint from the centre of the frame is used.
export function broadMoon(out,source,sun,x,y,z,dx,dy,dz,rough){
  const night=1-smooth((x*sun[0]+y*sun[1]+z*sun[2]+.16)/.185);
  const nv=-(x*dx+y*dy+z*dz);
  if(night===0||nv<=0||source.power<=0)return false;
  const a=source.positionKm[0]-6371*x,b=source.positionKm[1]-6371*y,c=source.positionKm[2]-6371*z;
  const range2=a*a+b*b+c*c,inv=1/Math.sqrt(range2);
  const nl=(a*x+b*y+c*z)*inv;
  if(nl<=0)return false;
  const h=Math.sqrt(Math.max(.000001,2-2*(a*dx+b*dy+c*dz)*inv));
  const path=waterGlint(nl,nv,Math.min(1,(nl+nv)/h),h*.5,rough);
  const flux=source.power*night*(384400**2/range2)*path;
  if(flux<1e-6)return false;
  const u=last*Math.sqrt(Math.min(1,nl)),i=Math.min(last-1,Math.floor(u));
  for(let j=0;j<3;j++){
    const k=3*i+j;
    out[j]=flux*(moonAtSea[k]+(u-i)*(moonAtSea[k+3]-moonAtSea[k]));
  }
  return true;
}

export const moonGlitterGLSL=waterOpticsGLSL+/* glsl */`
float waterGlint(vec3 n,vec3 ray,vec3 source,float nv,float rough){
  vec2 response=waterSpecular(n,-ray,source,nv,rough);
  float power=${strength}*response.x;
  return smoothstep(0.,.04,nv)*power/(response.y+power/1.65);
}
float lunarSlope(float wind,float span,float broken){
  return .012+wind*(.018+.046*smoothstep(.03,2.4,span))+.042*broken;
}
#if !defined(LAKE) && !defined(LITTORAL)
uniform float lunarPower,seaWind;
uniform vec3 moonAtSea[${last+1}];
vec3 broadMoon(vec3 up,vec3 ray,float rough){
  float night=1.-smoothstep(-.16,.025,dot(up,sun));
  vec3 delta=moonPositionKm-6371.*up;
  float nv=dot(up,-ray);
  if(lunarPower<=0.||night<=0.||nv<=0.||dot(up,delta)<=0.)return vec3(0.);
  float inv=inversesqrt(dot(delta,delta));
  vec3 source=delta*inv;
  float u=${last}.*sqrt(sat(dot(up,source)));
  int i=min(${last-1},int(u));
  vec3 beam=mix(moonAtSea[i],moonAtSea[i+1],u-float(i));
  float distanceFactor=384400.*inv;
  float path=waterGlint(up,ray,source,nv,rough);
  return beam*(lunarPower*night*distanceFactor*distanceFactor*path);
}
#endif
`;
