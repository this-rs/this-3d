import {windshieldOptics} from './optics.mjs';
export default /* glsl */ `
varying vec2 q;
varying vec2 uvGlass;
varying vec3 params;
varying vec4 frame;
uniform sampler2D street;
uniform vec3 wetLights[12];
${windshieldOptics}
const float indexWater=1.333;
vec3 around(vec2 p,float softness){return textureLod(street,vec2(p.x,1.-p.y),softness).rgb;}

void main(){
  float speed=params.y,seed=params.z*73.;
  bool trail=speed<0.;
  // The height field is a spherical cap on a pinned, noncircular footprint.
  // Differentiate the same deformation used for coverage to orient the rays.
  float taper=.065-.23*max(0.,speed);
  float sag=.12+.055*sin(seed);
  float phase=3.1*q.y+seed;
  vec2 a=vec2(q.x*(1.+q.y*taper)+.073*sin(phase),q.y-sag*q.x*q.x);
  vec2 grad=vec2(a.x*(1.+q.y*taper)-2.*sag*q.x*a.y,
                 a.x*(q.x*taper+.2263*cos(phase))+a.y);
  float sinAngle=.55+.23*fract(seed);
  if(trail){
    // A draining rivulet is nearly cylindrical across its width. Its
    // curvature decreases as the retained water runs out of the film.
    a=vec2(q.x+.08*q.y,q.y);
    grad=vec2(a.x,.08*a.x);
    sinAngle=.265*(-speed);
  }
  float rad2=dot(a,a);
  // Radius is measured on the 1280-wide glass. Derive a sensor pixel
  // on that grid even when the street and glass render targets differ.
  float pixel=1280.*fwidth(uvGlass.x);
  float span=pixel/params.x;
  float aa=clamp(.55*span*max(.68,length(grad*frame.zw)),.03,1.3);
  float coverage=1.-smoothstep(1.-aa,1.+aa,sqrt(rad2));
  coverage*=1.62/max(1.62,span*span);
  if(coverage<.004)discard;

  // Screen coordinates point right and down. Parallel glass faces cancel in
  // Snell's law, leaving the incident air-to-water ray and the curved exit.
  vec3 ray=normalize(vec3((uvGlass-.5)*sensor,1.));
  vec3 axis=windshieldNormal(uvGlass);
  vec3 inWater=refract(ray,-axis,1./indexWater);
  mat2 tilt=mat2(frame.xy,vec2(-frame.y,frame.x));
  vec2 slope=tilt*(grad*frame.zw)*sinAngle;
  // Project the screen-space gradient into the tangent plane.
  vec3 tangent=vec3(slope,-dot(slope,ray.xy)/ray.z);
  tangent-=axis*dot(axis,tangent);
  vec3 N=normalize(axis*sqrt(1.-sinAngle*sinAngle*min(rad2,1.))+tangent);
  float ci=clamp(dot(inWater,N),0.,1.);
  float ct=sqrt(max(0.,1.-indexWater*indexWater*(1.-ci*ci)));
  vec3 outgoing=indexWater*inWater+(ct-indexWater*ci)*N;
  vec2 uv=.5+outgoing.xy/max(.14,outgoing.z)/sensor;
  vec2 clip=abs(uv-.5)-.5;
  float visible=1.-smoothstep(-.015,.08,max(clip.x,clip.y));
  // Fresnel power transmission of the water-air interface, zero past the
  // critical angle. The dark cabin is the fallback for internal reflection.
  vec2 i=vec2(indexWater*ci,ci),t=vec2(ct,indexWater*ct);
  vec2 f=(i-t)/max(vec2(.001),i+t);
  float transmit=(1.-.5*dot(f,f))*smoothstep(.0,.13,ct);
  // A tiny cap compresses many street pixels into one sensor pixel. Average
  // that footprint in linear HDR, including reflections from wet pavement.
  float sourceWidth=float(textureSize(street,0).x);
  float lodOffset=log2(sourceWidth/1280.);
  // Patch angle per pixel, projected back onto the source in texels.
  float scale=(indexWater-1.)*sinAngle*span*sourceWidth/sensor.x;
  float lod=log2(max(2.,.7*scale*(1.+.47*rad2)));
  vec3 scene=around(uv,lod);
  // Resolve compact emitters lost to minification. Inverse Snell gives
  // the normal that would send this ray to each light. Integrate the
  // strongest lobe over the pixel, sampling the actual visible HDR source.
  if(!trail){
    float sigma=.39*sinAngle*span;
    float variance=.0032+sigma*sigma;
    float weight=0.;
    vec2 sampleUV=uv;
    for(int k=0;k<12;k++){
      vec3 lamp=wetLights[k];
      float edge=.5-max(abs(lamp.x-.5),abs(lamp.y-.5));
      if(lamp.z<=0.||edge<=0.)continue;
      vec3 direction=normalize(vec3((lamp.xy-.5)*sensor,1.));
      vec3 normal=normalize(indexWater*inWater-direction);
      if(dot(normal,direction)<=0.)continue;
      vec3 delta=N-normal;
      float w=lamp.z*smoothstep(0.,.024,edge)*exp(-.5*dot(delta,delta)/variance);
      if(w>weight){weight=w;sampleUV=lamp.xy;}
    }
    if(weight>.004){
      vec3 source=around(sampleUV,3.8+lodOffset);
      // Recover only energy missing from the filtered image.
      scene=max(scene,source*(.0022*weight/variance));
    }
  }
  vec3 ambient=around(uvGlass,5.5+lodOffset);
  vec3 color=mix(ambient*.18,scene,visible)*transmit+.024*ambient;
  // Blend unresolved coverage into the meniscus. Fast runoff leaves a
  // translucent trail which drains progressively into the surrounding film.
  float alpha=trail?.47*(-speed):mix(.78,.96,smoothstep(.86,3.8,params.x));
  gl_FragColor=vec4(color,coverage*alpha);
}
`;
