import hood from './hood.glsl.js';
export default /* glsl */ `
varying vec2 v;
uniform sampler2D street,glass,cabin,ridge;
uniform float ridgeSpan;
uniform float outside,time,blade,clearing,outward,rain,exposure;
float hash(vec2 p){
 vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
 q+=dot(q,q.yzx+33.33);
 return fract((q.x+q.y)*q.z);
}
vec3 world(vec2 p,float lod){return textureLod(street,vec2(p.x,1.-p.y),lod).rgb;}
${hood}
uniform sampler2D depth;
uniform float focus,radius;
uniform vec2 clipPlanes;
// HDR aperture integration before display conversion. Depth comes only from
// the outdoor pass. The windshield and dashboard occupy separate focal planes.
vec3 lens(vec2 p){
 float z=texture2D(depth,vec2(p.x,1.-p.y)).r;
 float invZ=mix(1./clipPlanes.x,1./clipPlanes.y,z);
 float r=radius*abs(1.-focus*invZ);
 float pixels=r*float(textureSize(street,0).x);
 if(pixels<.63)return world(p,.11);
 float lod=max(.28,log2(max(.01,pixels*.48)));
 vec2 axis=vec2(1.,0.);
 vec3 col=world(p,lod);
 for(int i=1;i<=12;i++){
   axis=mat2(-.73737,.67549,-.67549,-.73737)*axis;
   vec2 offset=axis*sqrt(float(i)/12.)*vec2(r,r*1.777778);
   col+=world(p+offset,lod);
 }
 return col/13.;
}
vec3 soft(vec2 uv,float lod){
 vec2 s=exp2(lod)*vec2(.00039,.000694);
 return .25*(world(uv+s,lod)+world(uv-s,lod)+world(uv+s*vec2(-1.,1.),lod)+world(uv+s*vec2(1.,-1.),lod));
}
float striae(float d){
 float k=d*.286,f=hash(vec2(floor(k),13.1));
 return f*f*f*(1.-smoothstep(.0,.44,abs(fract(k)-.5)));
}
vec3 windshield(){
 vec2 uv=v;
 vec2 p=uv*vec2(1280.,720.);
 vec2 arm=vec2(p.x-300.,1250.-p.y);
 float theta=atan(arm.x,arm.y);
 float d=length(arm);
 float delta=theta-blade;
 float wet=rain*exp(-clearing*1.17)*mix(1.,step(0.,delta),outward);
 float u=d+.7*sin(theta*15.)+1.35*sin(.025*d+.3*time);
 float film=wet*striae(u)*smoothstep(.14,.97,.57*sin(d*.052+theta*1.1)+.46*cos(.022*d-theta*2.)+.2*sin(12.*theta+.006*d)+.2);
 uv+=vec2(.0008,-.00165)*film;

 vec3 c=lens(uv);
 vec3 halo=.174*soft(uv,2.57)+.107*soft(uv,3.84)+.054*soft(uv,5.4)+.034*soft(uv,6.84);
 c=c*.79+halo;
 // Forward scattering in the wet windshield. Preserve the sharp base image
 // and add a much weaker, broad lobe for the brightest light sources.
 if(rain>.5){
   vec3 bloom=max(vec3(.0),soft(uv,5.86)-vec3(.075));
   c+=.072*bloom+.016*soft(uv+vec2(.002,-.008),7.2);
 }
 if(outside<.5&&uv.y>.535&&uv.y<.79)c=hoodPaint(uv,c);
 if(rain<.5)return c;
 vec4 water=textureLod(glass,vec2(v.x,1.-v.y),clamp(.24+1.97*abs(v.y-.345)+1.55*max(0.,1.-1.55/focus),0.,2.8));
 c=c*(1.-water.a)+water.rgb+halo*water.a*.39;
 c*=1.-min(.31,.39*film);
 // Integrate the blade footprint over a short shutter interval. The
 // tip is narrower than the driver arm, with a folded joint near the base.
 float across=sin(delta)*d;
 float travel=clamp((1.16-blade)/1.81,0.,1.);
 float span=1.6+.0026*d*sqrt(4.*travel*(1.-travel))*4.94;
 float joint=1.-smoothstep(37.,53.,abs(d-982.));
 float armWidth=13.+7.5*joint+9.*(1.-smoothstep(858.,1010.,d));
 // Refract the view across the advancing water ridge. Its width
 // depends on the drops collected locally during this particular wipe.
 if(abs(across)<armWidth+48.){
   float width=textureLod(ridge,vec2(d/ridgeSpan,.5),0.).r;
   float leading=across*(1.-2.*outward)-armWidth;
   float r=width*(8.4+1.6*sin(.21*d+.8*time));
   float edge=leading-r;
   float coverage=1.-smoothstep(-span,span,abs(edge)-r);
   vec2 axis=vec2(cos(blade),sin(blade))/vec2(1280.,720.);
   vec3 through=world(uv-axis*38.*clamp(edge/(r+1.),-1.,1.),2.1);
   c=mix(c,.77*through+halo*.32,coverage*min(1.,2.*r/span));
   c+=.36*halo*width*exp(-abs(edge-r)*.22);
 }
 float casing=1.-smoothstep(-span-3.,span+3.,abs(across)-armWidth);
 float tip=1.-smoothstep(1435.,1450.,d);
 vec3 rubber=vec3(.0014,.0012,.0014);
 rubber+=vec3(.004,.003,.0035)*(joint+.32*abs(across)/armWidth);
 rubber+=.031*halo*(.32+.67*joint);
 c=mix(c,rubber,casing*tip*rain*min(1.,armWidth/span));
 c+=.13*exp(-abs(across+armWidth)*.235)*world(uv,2.)*rain*tip;
 return c;
}
void main(){
 float noise=hash(gl_FragCoord.xy+fract(time)*122.);
 vec4 interior=vec4(0.);
 vec3 c=vec3(0.);
 if(outside<.5){
   vec2 px=vec2(1./1280.,1./720.);
   vec2 a=px*vec2(.73,.32),b=px*vec2(-.32,.73);
   vec2 t=vec2(v.x,1.-v.y);
   interior=textureLod(cabin,t,0.)*.28+.18*(textureLod(cabin,t-a,0.)+textureLod(cabin,t+a,0.)+textureLod(cabin,t-b,0.)+textureLod(cabin,t+b,0.));
 }
 // Skip outdoor lens integration under opaque trim and dashboard.
 if(interior.a<.999){
   c=windshield();
   // Double reflection of the illuminated instruments in laminated glass.
   vec2 reflected=vec2(v.x*.92+.054,v.y*1.68-.822+.045*sin(v.x*7.));
   float dashReflection=smoothstep(.467,.533,v.y)*(1.-smoothstep(.59,.64,v.y));
   if(outside<.5)c+=textureLod(cabin,reflected,0.).rgb*vec3(.023,.026,.032)*dashReflection;
 }
 c=c*(1.-interior.a)+interior.rgb*.72;
 c*=exposure*(1.025-.57*dot(v-.5,v-.5));
 c=max(c-vec3(.0019,.00186,.00194),vec3(.0006,.00055,.0007));
 // A red photosite near saturation spills into adjacent channels.
 float red=max(0.,c.r-max(c.b,c.g)*1.32);
 c.gb+=vec2(.006,.011)*red;
 // Toe and per-channel shoulder retain the saturated stop-lamp cores.
 c=c*(1.+c*.028)/(1.+c);
 c=pow(c,vec3(.491,.493,.493));
 // Keep sensor grain independent of the motion of the glass.
 float chroma=hash(gl_FragCoord.yx+fract(time)*73.7);
 c+=vec3(.003,.002,.006)+.016*(noise-.5)+.008*(chroma-.5)*vec3(.85,-.25,1.);
 gl_FragColor=vec4(c,1.);
}
`;
