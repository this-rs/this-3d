// Orthographic ray in the frame of a tumbling pellet. All relief and
// optical heterogeneity are attached to the ice, including at the limb.
export const hailLightGLSL=/* glsl */`
float frostNoise(vec3 p){
  vec3 u=fract(p);
  u=u*u*(3.-2.*u);
  vec4 a=dot(floor(p),vec3(1.,57.,137.))+vec4(0.,1.,57.,58.);
  vec4 b=fract((a+137.)*.1031);
  a=fract(a*.1031);
  a*=a+33.33;
  b*=b+33.33;
  vec4 h=mix(fract(a*a*2.),fract(b*b*2.),u.z);
  return mix(mix(h.x,h.y,u.x),mix(h.z,h.w,u.x),u.y);
}
float lobe(float d,vec3 p,float radius){
  float b=length(p)-radius;
  float neck=max(.115-abs(d-b),0.);
  return min(d,b)-neck*neck/(4.*.115);
}
float pelletField(vec3 p,vec3 seed,float relief,float stage){
  float d=length(p*vec3(.94,1.10,.99))-.731;
  // Different exposure to intercepted droplets. Individual protrusions
  // emerge at different sizes, then the wet film fills their hollows.
  float a=relief*smoothstep(.04,.54,stage);
  float b=relief*smoothstep(.38,.96,stage);
  d=lobe(d,p-vec3(.48,.36,.19),.126+.18*a);
  d=lobe(d,p-vec3(-.57,.14,.29),.092+.21*b);
  d=lobe(d,p-vec3(.13,-.39,.48),.10+.17*a);
  d=lobe(d,p-vec3(.33,.0,-.57),.093+.20*b);
  d=lobe(d,p-vec3(-.23,-.52,-.21),.115+.19*a);
  d=lobe(d,p-vec3(-.29,.49,-.28),.087+.20*b);
  return d-relief*(.195*(frostNoise(p*3.6+seed)-.5)
                 +.069*(frostNoise(p*9.3-seed)-.5));
}
vec4 hailLight(vec2 p,float aa){
  vec3 d=incident,right=normalize(cross(d,vec3(0.,1.,0.)));
  vec3 up=cross(right,d);
  float spin=medium.w;
  mat2 pitch=rotation(spin*.47+identity*4.),turn=rotation(spin*.69);
  mat3 frame=mat3(right,up,-d);
  frame=frame*mat3(vec3(turn[0],0.),vec3(turn[1],0.),vec3(0.,0.,1.))
             *mat3(vec3(1.,0.,0.),vec3(0.,pitch[0]),vec3(0.,pitch[1]));
  vec3 eye=transpose(frame)*(-d),origin=transpose(frame)*(right*p.x+up*p.y);
  vec3 seed=hash3(82.*identity)*13.;
  float film=hailSurface.z,dry=hailSurface.y;
  float relief=(.44+.56*hailSurface.x)*(1.-.55*film);
  float stage=smoothstep(.0,.68,accretion.x);
  vec3 hit,n;
  float mask;
  if(inspectHail>.5&&specimens>0.){
    float z=sqrt(max(0.,1.-dot(p,p)));
    float gap=1.;
    for(int i=0;i<56;i++){
      vec3 samplePoint=origin+eye*z;
      float delta=pelletField(samplePoint,seed,relief,stage);
      if(delta<gap){gap=delta;hit=samplePoint;}
      if(delta<.27*aa||z<-.5)break;
      z-=max(.72*aa,.65*delta);
    }
    mask=1.-smoothstep(.27*aa,1.3*aa,gap);
    if(mask<=0.)return vec4(0.);
    vec2 e=vec2(max(.003,aa*.55),0.);
    n=normalize(vec3(
      pelletField(hit+e.xyy,seed,relief,stage)-pelletField(hit-e.xyy,seed,relief,stage),
      pelletField(hit+e.yxy,seed,relief,stage)-pelletField(hit-e.yxy,seed,relief,stage),
      pelletField(hit+e.yyx,seed,relief,stage)-pelletField(hit-e.yyx,seed,relief,stage)));
  }else{
    // A single relief sample retains the rolling silhouette in flight.
    // Avoid marching rays for an entire shower of tiny stones.
    float radius=.74+relief*(.12+.09*stage)*(frostNoise(3.6*origin+seed)-.5);
    mask=1.-smoothstep(radius-aa,radius+aa,length(p));
    if(mask<=0.)return vec4(0.);
    hit=origin+eye*sqrt(max(0.,radius*radius-dot(p,p)));
    n=normalize(hit);
  }
  float frost=frostNoise(7.*hit+seed);
  float grainy=frostNoise(hit*(24.+2100.*medium.z)-seed);
  float pores=frostNoise(85.*hit+seed);
  vec3 normal=normalize(frame*(n+relief*.28*(vec3(grainy,pores,frost)-.5)));
  normal=normalize(normal-d*max(0.,dot(normal,d)+.04));
  float index=mix(indices.x,indices.y,film);
  vec3 path=refract(d,normal,1./index);
  vec3 entry=frame*hit;
  float chord=max(.0,-2.*dot(entry,path));
  vec3 ray=refract(path,-normalize(entry+chord*path),index);
  vec3 mirror=reflect(d,normal);
  vec3 reflected=environment(mirror);
  vec3 transmitted=reflected;
  if(dot(ray,ray)>.5)
    transmitted=background(ray)*exp(-iceAbsorption*(.67*medium.z*chord));
  // Air trapped during dry growth scatters much more than clear ice.
  float bubbles=clamp(.055+.33*dry+1.5*accretion.y+.46*(frost-.5)+.40*(grainy-.5)+.24*(pores-.5),0.,1.);
  float cloud=1.-exp(-chord*(.35+2.7*bubbles)*hailSurface.w);
  vec3 light=mat3(viewMatrix)*sun;
  float sky=clamp(.44+.44*dot(normal,viewMatrix[1].xyz)-.23*dot(normal,d),0.,1.);
  float occlusion=.68+.32*max(0.,dot(n,normalize(hit)));
  vec3 diffuse=dayFill(sun.y)*vec3(.78,.89,.98)*(.11+.92*sky*sky)
    +dayBeam*.31*max(0.,dot(normal,light));
  diffuse*=occlusion*(.74+.39*bubbles+.19*(pores-.5));
  float f=fresnel(-dot(normal,d),index)*(.47+.53*film);
  vec3 radiance=mix(mix(transmitted,diffuse,cloud),reflected,f);
  // Broad reflection of the brightest patch of overcast sky.
  vec3 skyLight=normalize(light+.62*viewMatrix[1].xyz);
  float sheen=pow(max(0.,dot(mirror,skyLight)),32.);
  radiance+=dayFill(sun.y)*dayObscuration*(.025+.58*film)*sheen;
  radiance+=dayBeam*pow(max(0.,dot(mirror,light)),mix(24.,150.,film))*(.12+.84*film);
  return vec4(sRGBTransferOETF(vec4(radiance,1.)).rgb,mask);
}
`;
