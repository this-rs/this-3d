// Optical distances in metres of clear air at sea level. For a layer
// of relative density (1+h/H)^-2 the mean along a straight segment is
// exactly 1/((1+h0/H)*(1+h1/H)). The second layer represents low haze,
// which separates foothills without putting a veil over high ridges.
export const landscapeAirGLSL=/* glsl */`
uniform mat3 showers;
uniform float showerStrength;
// Local extinction integrated from the observer to the first 3.2 km
// of the ray. The quadratic uses the same columns for land, mirror
// and sky, including grazing angles. A clear column costs no lookups.
float showerPath(vec3 ray,float distanceLimit){
  if(showerStrength<=0.)return 0.;
  float d=min(3200.,distanceLimit);
  vec2 q=ray.xz*(d/3200.);
  vec3 east=vec3(max(-q.x,0.),1.-abs(q.x),max(q.x,0.));
  vec3 south=vec3(max(-q.y,0.),1.-abs(q.y),max(q.y,0.));
  vec3 mid=vec3(0.,1.,0.);
  float a=showers[1][1];
  float b=dot(east,showers*south);
  float integral=(a+b+dot(east+mid,showers*(south+mid)))/6.;
  return 1.-exp(-.00057*d*integral);
}
float landscapePath(float metres,float start,float end){
  const vec2 invHeight=vec2(1./3400.,1./1100.);
  float a=abs(start),b=max(0.,end);
  vec2 mean=1./((1.+a*invHeight)*(1.+b*invHeight));
  // The virtual eye is below the water plane. Fold the ray there:
  // the two legs see the densest air at their shared endpoint.
  if(start<0.)mean*=1.+invHeight*(2.*a*b/max(.001,a+b));
  return metres*dot(mean,vec2(1.,.86));
}
`;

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
