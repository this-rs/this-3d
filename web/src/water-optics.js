// One half-vector distribution for a local water mesh, a distant sea
// and the whole globe. Return the numerator and denominator separately
// to let the flight and the game keep their different display shoulders.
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
