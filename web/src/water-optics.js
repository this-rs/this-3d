// One half-vector distribution for a local water mesh, a distant sea
// and the whole globe. Separate numerator and denominator so subpixel
// glints stay finite on the lunar shoulder at grazing incidence.
export const waterOpticsGLSL=/* glsl */`
vec2 waterSpecular(vec3 n,vec3 view,vec3 source,float nv,float rough){
  float nl=max(0.,dot(n,source));
  vec3 h=source+view;
  h*=inversesqrt(max(.000001,dot(h,h)));
  float nh=clamp(dot(n,h),0.,1.),a2=rough*rough;
  float d=nh*nh*(a2-1.)+1.;
  float g=.5/max(.001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
  float x=1.-clamp(dot(h,source),0.,1.);
  float f=.0204+.9796*x*x*x*x*x;
  return vec2(nl*f*a2*g,d*d);
}
`;

export const gameGlintGLSL=waterOpticsGLSL+/* glsl */`
float gameGlint(vec3 n,vec3 view,vec3 source,float nv,float rough){
  if(source.y<=0.||nv<=0.)return 0.;
  vec2 response=waterSpecular(n,view,source,nv,rough);
  return min(1.6,.0037*response.x/response.y)*smoothstep(0.,.04,nv);
}
`;

// The local eye resolves the direct solar disc and the broad lobe
// from rough facets independently. In orbit the slope distribution
// takes over the entire disc as the pixel footprint grows.
export const lunarStrength=.078;
export const seaLightingGLSL=/* glsl */`
#ifndef NADIR_SEA_LIGHT
#define NADIR_SEA_LIGHT
float waterGlint(vec3 n,vec3 ray,vec3 source,float nv,float rough){
  vec2 response=waterSpecular(n,-ray,source,nv,rough);
  float power=${lunarStrength}*response.x;
  return smoothstep(0.,.04,nv)*power/(response.y+power/1.65);
}
float lunarSlope(float wind,float span,float broken){
  return .012+wind*(.018+.046*smoothstep(.03,2.4,span))+.042*broken;
}

// Linear RGB. The incoming beam and the path back towards the eye
// traverse the bed at different refracted angles.
const vec3 seaSigma=vec3(.36,.096,.112);
const vec3 seaAbyss=vec3(.0026,.051,.072);
const vec3 seaSilt=vec3(.073,.108,.107);
vec3 seaBottom(vec3 bed,float depth){
  float sunPath=depth*inversesqrt(1.-(1.-sun.y*sun.y)/1.777);
  return bed*exp(-seaSigma*sunPath);
}
vec3 seaReturn(vec3 bottom,vec3 deep,float depth,float facing){
  vec3 water=daySubmerged(bottom,deep+vec3(.002,.024,.016)*exp(-depth*.044),seaSigma,depth,facing);
  return mix(water,deep,smoothstep(34.,55.,depth));
}
float solarGlint(vec3 n,vec3 ray,vec3 reflected,vec3 source,float nv,float broken,float crest){
  float glint=pow(max(0.,dot(reflected,source)),1650.);
  if(broken>.02){
    float rough=.028+.039*broken+.081*crest;
    vec2 response=waterSpecular(n,-ray,source,nv,rough);
    glint=mix(glint,min(1.7,.063*response.x/response.y),.78*smoothstep(.02,.85,broken));
  }
  return glint;
}
vec3 crestLight(vec3 n,vec3 vis){
  return dayAmbient(n,vis)+dayBeam*vis.r*max(0.,dot(n,sun));
}
#endif
`;
