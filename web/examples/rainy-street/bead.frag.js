export default /* glsl */ `
varying vec2 q;
varying vec2 center;
varying vec3 params;
uniform sampler2D street;
uniform vec3 wetLights[11];
vec3 around(vec2 p,float softness){return textureLod(street,vec2(p.x,1.-p.y),softness).rgb;}
float spot(vec2 p,vec2 size){vec2 b=p/size;return exp(-dot(b,b));}
void main() {
  float r=params.x;
  float speed=params.y;
  float seed=params.z*73.;
  vec2 c=center/vec2(1280.,720.);
  if(speed<0.){
    float ridge=q.x+.11*q.y;
    float wet=(1.-smoothstep(.26,1.,ridge*ridge+q.y*q.y))*(-speed);
    vec3 trace=around(c+vec2(-.136*ridge,.012*q.y)*wet,2.4);
    gl_FragColor=vec4(trace,.43*wet);
    return;
  }
  vec2 a=q;
  a.x+=.048*sin(6.6*q.y+seed*3.)+.067*q.y*q.x;
  a.x+=.09*sin(seed+3.1*q.y)+.07*sin(3.76*q.x+seed*3.)*q.y;
  a.y+=.078*sin(3.15*q.x+seed*3.1)-.146*q.x*q.x+.048*sin(6.2*q.x+seed);
  a.x*=1.-.24*a.y*speed;
  float radius=length(a);
  float aa=.72/max(1.,.71*r);
  float alpha=1.-smoothstep(1.-aa,1.+aa,radius);
  if(alpha<.005) discard;
  // From the cabin to the outside, the parallel faces of the glass cancel.
  // Trace the remaining planar entry and curved water / air exit by Snell's law.
  vec2 sensor=vec2(1.5092,.84895);
  vec3 airRay=normalize(vec3((c-.5)*sensor,1.));
  vec3 axis=normalize(vec3(.21*(c.x-.5),-.36,1.));
  vec3 waterRay=refract(airRay,-axis,1./1.333);
  vec3 N=normalize(axis+vec3(a,-dot(a,axis.xy)/axis.z)*(.94+.28*fract(seed)));
  vec3 outgoing=refract(waterRay,-N,1.333);
  vec2 uv=.5+outgoing.xy/max(.2,outgoing.z)/sensor;
  vec2 clip=abs(uv-.5)-.5;
  float inView=smoothstep(.04,.20,outgoing.z)*(1.-smoothstep(.0,.06,max(clip.x,clip.y)));
  vec3 env=around(uv,2.1)*inView;
  vec3 local=around(c,3.);
  vec2 h=a+vec2(.13*sin(seed),.17*cos(seed));
  float edge=smoothstep(.51,1.01,radius);
  vec3 color=vec3(.001)+env*(.53+.54*fract(seed))+.024*local;
  color*=1.-.83*edge;
  // Solve inverse refraction for each visible emitter. The normal must
  // be parallel to the change in optical momentum across the interface.
  float phase=fract(seed*7.31);
  vec3 radiance=vec3(0.);
  for(int i=0;i<11;i++){
    vec3 lamp=wetLights[i];
    vec2 shift=lamp.xy-c;
    if(lamp.z<=0.||abs(shift.x)>.53||abs(shift.y)>.82)continue;
    vec3 direction=normalize(vec3((lamp.xy-.5)*sensor,1.));
    vec3 normal=normalize(waterRay*1.333-direction);
    float facing=dot(axis,normal);
    if(facing<=.2)continue;
    vec2 at=(normal.xy/facing-axis.xy)/(.94+.28*fract(seed));
    vec2 dist=h-at;
    float intensity=spot(dist,vec2(.262,.161)*(.93+.48/max(r,1.)));
    float narrow=spot(dist,vec2(.14,.105));
    vec3 tint=i<4?vec3(1.,.017,.027):i==4?vec3(1.,.83,.56):vec3(.76,.85,1.);
    radiance+=tint*lamp.z*(intensity+.71*narrow);
  }
  color+=radiance*(.26+.73*phase)*(.92-.53*edge);
  vec3 upper=around(vec2(.485,.135)+.4*(c-.5)+.19*vec2(sin(seed),cos(3.*seed)),4.27);
  color+=upper*(spot(h-vec2(-.34,.41),vec2(.23,.18))*5.2+.22*edge);
  color+=local*(.125+.62*max(0.,-a.x))*edge;
  gl_FragColor=vec4(min(color,vec3(3.)),alpha*.94);
}
`;
