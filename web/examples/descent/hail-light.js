import {airScattering} from './hail-lens.js';

// Orthographic ray in the frame of a tumbling pellet. All relief and
// optical heterogeneity are attached to the ice, including at the limb.
export const pelletFieldGLSL=/* glsl */`
uniform float airProfile[12];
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
// Tetrahedral gradient of the same volume at both interfaces.
vec3 pelletNormal(vec3 p,vec3 seed,float relief,float stage,float stepSize){
  vec2 e=vec2(1.,-1.);
  return normalize(
    e.xyy*pelletField(p+stepSize*e.xyy,seed,relief,stage)+
    e.yyx*pelletField(p+stepSize*e.yyx,seed,relief,stage)+
    e.yxy*pelletField(p+stepSize*e.yxy,seed,relief,stage)+
    e.xxx*pelletField(p+stepSize*e.xxx,seed,relief,stage));
}
float airAt(float radius){
  float x=clamp(12.*radius-.5,0.,11.);
  int i=int(x);
  return mix(airProfile[i],airProfile[min(i+1,11)],fract(x));
}
`;
export const hailLightGLSL=pelletFieldGLSL+/* glsl */`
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
  float film=hailSurface.z;
  float relief=(.44+.56*hailSurface.x)*(1.-.55*film);
  float stage=smoothstep(.0,.68,accretion.x);
  vec3 hit,n;
  float mask;
  bool inspectStone=inspectHail>.5&&specimens>0.;
  float eps=max(.003,aa*.55);
  if(inspectStone){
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
    n=pelletNormal(hit,seed,relief,stage,eps);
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
  float grit=relief*(1.-.72*film);
  vec3 normal=normalize(frame*(n+grit*.35*(vec3(grainy,pores,frost)-.5)));
  normal=normalize(normal-d*max(0.,dot(normal,d)+.04));
  float index=mix(indices.x,indices.y,film);
  vec3 path=refract(d,normal,1./index);
  vec3 localPath=transpose(frame)*path;
  float chord=max(.0,-2.*dot(hit,localPath));
  vec3 back=normalize(hit+chord*localPath);
  // One model unit is roughly 2/3 of the volume-equivalent diameter.
  float metres=.67*medium.z;
  vec3 light=mat3(viewMatrix)*sun;
  vec3 skyLight=normalize(light+.62*viewMatrix[1].xyz);
  float air=accretion.y,spark=0.;
  if(inspectStone){
    // Solve the rear interface on the refracted ray. The bounding
    // sphere contains the entire stone; the near endpoint is inside.
    float lo=0.,hi=2.08;
    for(int i=0;i<8;i++){
      float t=.5*(lo+hi);
      if(pelletField(hit+localPath*t,seed,relief,stage)<0.)lo=t;
      else hi=t;
    }
    chord=.5*(lo+hi);
    back=pelletNormal(hit+localPath*chord,seed,relief,stage,eps);
    // Integrate the measured pore fractions through the volume.
    // Small air pockets follow the growing ice in physical metres.
    float total=0.;
    for(int i=0;i<8;i++){
      vec3 q=hit+localPath*(chord*(float(i)+.5)/8.);
      float offset=frostNoise(q*5.7-seed)-.5;
      float voids=airAt(length(q*vec3(.94,1.10,.99))/.731+.16*offset);
      float porous=frostNoise(q*13.+seed);
      total+=voids*clamp(1.+1.47*offset+1.18*(porous-.5),.09,2.);
      // Resolve the brightest inclusions in the front ice only.
      // Fade to bulk scattering once a bubble is smaller than a pixel.
      if(i<3&&voids>.015){
        vec3 cell=q*(metres/.00042)+seed;
        float key=dot(floor(cell),vec3(3.71,7.53,23.14));
        vec3 centre=.24+.52*hash3(key),variation=hash3(key+13.);
        vec3 delta=fract(cell)-centre;
        float z=dot(delta,localPath);
        vec3 across=delta-localPath*z;
        float r=length(across),radius=.055+.16*variation.x;
        float px=aa*metres/.00042;
        float rim=1.-smoothstep(.0,.042+px,abs(r-radius));
        float highlight=clamp(.43+dot(frame*across,skyLight)/max(.001,r),0.,1.);
        spark+=rim*highlight*(1.-smoothstep(.12,.26,abs(z)))*min(1.,5.*voids)*
          smoothstep(.3,.81,variation.y)*(1.-smoothstep(.55,1.8,px/radius))/(1.+float(i));
      }
    }
    air=.125*total;
  }
  vec3 inner=-frame*back;
  vec3 ray=refract(path,inner,index);
  vec3 mirror=reflect(d,normal);
  vec3 reflected=environment(mirror);
  vec3 transmitted=environment(reflect(path,inner));
  if(dot(ray,ray)>.5)
    transmitted=mix(background(ray),transmitted,fresnel(-dot(path,inner),index));
  float lengthMetres=metres*chord;
  transmitted*=exp(-iceAbsorption*lengthMetres);
  // The integrated air fraction determines transport optical depth.
  float scattering=${airScattering}*air;
  float cloud=1.-exp(-lengthMetres*scattering*hailSurface.w);
  float sky=clamp(.44+.44*dot(normal,viewMatrix[1].xyz)-.23*dot(normal,d),0.,1.);
  float occlusion=.68+.32*max(0.,dot(n,normalize(hit)));
  vec3 diffuse=dayFill(sun.y)*vec3(.78,.89,.98)*(.11+.92*sky*sky)
    +dayBeam*.31*max(0.,dot(normal,light));
  diffuse*=occlusion*(.85+.22*air+grit*(.24*(pores-.5)+.19*(grainy-.5)));
  float f=fresnel(-dot(normal,d),index);
  vec3 radiance=mix(mix(transmitted,diffuse,cloud),reflected,f);
  // Broad reflection of the brightest patch of overcast sky.
  float sheen=pow(max(0.,dot(mirror,skyLight)),mix(86.,16.,grit));
  radiance+=dayFill(sun.y)*(.24+.20*sky)*spark;
  radiance+=dayFill(sun.y)*dayObscuration*(.025+.58*film)*sheen;
  radiance+=dayBeam*pow(max(0.,dot(mirror,light)),mix(24.,150.,film))*(.12+.84*film);
  return vec4(sRGBTransferOETF(vec4(radiance,1.)).rgb,mask);
}
`;
