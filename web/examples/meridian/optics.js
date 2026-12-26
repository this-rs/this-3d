// Rectangular diffusers and black flags in world space, shared by the
// metal, the crystal and its rounded lip. Dimensions are millimetres.
export const lighting=/* glsl */`
float strip(float x,float width,float blur){
  return 1.-smoothstep(width-blur,width+blur,abs(x));
}
vec3 studio(vec3 p,vec3 r,vec2 blur){
  // A finite overhead bank produces a gradient even on a flat face.
  vec2 q=(p.xy+r.xy*((92.-p.z)/max(.12,r.z)))/92.;
  float b=blur.x;
  vec3 c=vec3(.023,.026,.036)+vec3(.13,.15,.19)*max(0.,r.z);
  float tilt=q.x-.26*q.y;
  float key=strip(tilt+.62,.235,.026+b)*strip(q.y-.34,.77,.13+blur.y);
  float seam=strip(tilt+.451,.009,.006+b);
  float fill=strip(q.y+.13*q.x-.88,.17,.055+blur.y)*strip(q.x-.17,.86,.16+b);
  float rim=strip(q.x+.34*q.y-.49,.057,.032+b)*strip(q.y-.31,.58,.13+blur.y);
  c+=smoothstep(.15,.43,r.z)*(
    vec3(1.48,1.34,1.14)*rim+
    vec3(3.8,3.54,3.21)*key*(.91-.28*q.y-.36*seam)
    +vec3(1.,1.21,1.57)*fill*(.85+.22*q.x));
  // Narrow grazing lights pick out chamfers.
  float side=r.x+.18*p.x/45.;
  float edge=smoothstep(-.44,.15,r.z);
  c+=vec3(5.1,4.2,3.4)*strip(side-.803,.061,.012+b)*edge;
  c+=vec3(1.6,1.78,2.1)*strip(side-.688,.012,.008+b)*edge;
  c+=vec3(2.6,2.,1.45)*strip(r.y+.04*p.y/25.+.81,.12,.02+blur.y)*smoothstep(-.4,.51,r.x);
  return c;
}

// Unpolarised Fresnel terms for sapphire. The cosine in air comes first
// at either interface by reciprocity. Approximate the residual blue coating.
const float ior=1.76;
vec3 coatedFace(float cosI,float cosT){
  float rs=(cosI-ior*cosT)/(cosI+ior*cosT);
  float rp=(ior*cosI-cosT)/(ior*cosI+cosT);
  float f=.5*(rs*rs+rp*rp);
  return f*mix(vec3(.069,.10,.157),vec3(1.),pow(1.-cosI,3.));
}
// Parallel faces at the rounded lip.
vec3 reflectance(float cosI,float cosT){
  vec3 coated=coatedFace(cosI,cosT);
  return 2.*coated/(1.+coated);
}`;

// Refract at both surfaces of the concentric cap. Reproject to the depth
// of the visible watch surface, without another scene pass or CPU readback.
export const glass=lighting+/* glsl */`
uniform mat3 toWorld;
uniform vec3 eye;
uniform vec4 projection;
varying vec3 sight;
vec3 throughGlass(inout vec2 uv,out vec3 transmission){
  transmission=vec3(1.);
  const float radius=292.;
  const float inner=radius-.48;
  const vec3 centre=vec3(0.,0.,4.04-radius);
  vec3 incident=normalize(sight);
  vec3 toCentre=centre-eye;
  float b=dot(incident,toCentre);
  float h=b*b-dot(toCentre,toCentre)+radius*radius;
  if(h<=0.||b<=0.)return vec3(0.);
  vec3 hit=eye+incident*(b-sqrt(h));
  float r=length(hit.xy);
  if(r>=21.7)return vec3(0.);

  vec3 normal=(hit-centre)/radius;
  float cosI=clamp(-dot(incident,normal),0.,1.);
  vec3 inside=refract(incident,normal,1./ior);
  float cosT=-dot(inside,normal);
  // Rationalised near root avoids subtracting two nearly equal lengths.
  float c=radius*cosT;
  float delta=radius*radius-inner*inner;
  float travel=delta/(c+sqrt(c*c-delta));
  vec3 back=hit+travel*inside;
  vec3 start=transpose(toWorld)*(back-eye);
  float z=1./inverseZ(uv);
  float coverage=(1.-smoothstep(21.52,21.7,r))*smoothstep(.0,.08,z+start.z);
  if(coverage<=0.)return vec3(0.);

  // Unlike a parallel plate, the inner surface can totally reflect the
  // transmitted ray. No forward screen sample exists then. Bound the
  // return by the front reflection and occlude only the covered fraction.
  vec3 innerNormal=normalize(back-centre);
  float innerCos=clamp(-dot(inside,innerNormal),0.,1.);
  float k=1.-ior*ior*(1.-innerCos*innerCos);
  float exitCos=sqrt(max(0.,k));
  vec3 exitRay=ior*inside+(ior*innerCos-exitCos)*innerNormal;
  vec3 ray=transpose(toWorld)*exitRay;
  vec3 reflection=studio(hit,reflect(incident,normal),vec2(.007));
  if(k<=0.||ray.z>=-.001){
    transmission=vec3(1.-coverage);
    return coverage*reflection;
  }
  vec3 target=start+ray*((-z-start.z)/ray.z);
  vec2 refracted=.5+.5*(projection.xy*target.xy/z-projection.zw);
  vec2 border=min(uv,1.-uv)/pixel;
  float edge=smoothstep(0.,1.+length((refracted-uv)/pixel),min(border.x,border.y));
  uv=mix(uv,refracted,coverage*edge);
  // Sum the two different face reflectances. As exitCos goes to zero
  // the back face reflects all the light, continuously closing the path.
  vec3 front=coatedFace(cosI,cosT),rear=coatedFace(exitCos,innerCos);
  vec3 pass=(1.-front)*(1.-rear)/max(vec3(1e-6),1.-front*rear);
  transmission=mix(vec3(1.),pass*exp(-travel*vec3(.012,.006,.003)),coverage);
  return coverage*(1.-pass)*reflection;
}`;
