import {windshieldOptics} from './optics.mjs';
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
// The scatter and aperture kernels are specified on a 1280-pixel film
// gate. When a still is oversampled, the mip footprints scale with it.
float filmLod(){return log2(float(textureSize(street,0).x)/1280.);}
vec3 world(vec2 p,float lod){return textureLod(street,vec2(p.x,1.-p.y),max(0.,lod+filmLod())).rgb;}
${windshieldOptics}
uniform float focus,radius;
${hood}
uniform sampler2D depth;
uniform vec2 clipPlanes;
// HDR aperture integration before display conversion. Depth comes only from
// the outdoor pass. The windshield and dashboard occupy separate focal planes.
vec3 lens(vec2 p){
 float z=texture2D(depth,vec2(p.x,1.-p.y)).r;
 float invZ=mix(1./clipPlanes.x,1./clipPlanes.y,z);
 float r=radius*abs(1.-focus*invZ);
 float pixels=r*1280.;
 if(pixels<.63)return world(p,.11);
 float lod=max(.16,log2(max(.01,pixels*.39)));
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
 // Light scattered in the objective and wet glass. Estimate the local
 // highlight excess over the surround before redistributing radiance.
 // A uniform grey field keeps its exposure at every focus distance.
 vec3 wide=soft(uv,6.43);
 vec3 fine=soft(uv,2.52),medium=soft(uv,3.98),broad=soft(uv,5.21);
 vec3 excess=max(vec3(0.),medium-wide-.025);
 vec3 halo=.13*fine+.083*medium+.056*broad+.031*wide;
 float scatter=.58+.42*rain;
 c=mix(c,halo/.30,.24*scatter);
 c+=scatter*(.072*excess+.057*max(broad-wide-.04,vec3(0.)));
 if(outside<.5&&uv.y>.535&&uv.y<.79)c=hoodPaint(uv,c);
 if(rain<.5)return c;
 // The slanted windshield is closer to the eye at its upper edge.
 // Its vergence changes linearly along a projected plane. Integrate both
 // the premultiplied glass and its coverage, using the same focus as the street.
 vec2 st=vec2(v.x,1.-v.y);
 float blur=radius*abs(1.-focus*windshieldInvZ(v));
 float lod=max(0.,filmLod()+log2(max(1.35,.76*blur*1280.)));
 // An overlapping disc avoids copies of isolated highlights at the corners
 // of a square filter. Integrate in HDR before applying the sensor curve.
 vec2 support=vec2(1.,1.777778)*max(.00054,.84*blur);
 vec2 axis=vec2(1.,0.);
 vec4 water=textureLod(glass,st,lod);
 for(int i=1;i<=8;i++){
   axis=mat2(-.73737,.67549,-.67549,-.73737)*axis;
   water+=textureLod(glass,st+support*axis*sqrt(float(i)/8.),lod);
 }
 water/=9.;
 c=c*(1.-water.a)+water.rgb+halo*water.a*.22;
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
// Retain the colour of the lamp through the midtones, then let each
// channel approach saturation independently. The linear part of the sRGB
// transfer preserves a dark interior without raising black to a constant.
vec3 sensorResponse(vec3 radiance){
 vec3 x=max(vec3(0.),radiance);
 // Residual black level and short-range charge spill in the red channel.
 x.gb+=vec2(.004,.002)*max(0.,x.r-max(x.g,x.b)*1.48-.12);
 vec3 toe=.00173+x*(1.+.25/(1.+12.*x));
 vec3 film=toe*(1.+.024*toe)/(1.+1.1*toe);
 film=clamp(film,0.,1.);
 return mix(12.92*film,1.055*pow(film,vec3(1./2.4))-.055,step(vec3(.0031308),film));
}
void main(){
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
 c=c*(1.-interior.a)+interior.rgb*.605;
 // Lens falloff and a single exposure are applied after compositing.
 c*=exposure*(.984-.49*dot(v-.5,v-.5));
 c*=vec3(1.038,1.,.977);
 c=sensorResponse(c);
 c*=1.-.265*interior.a*(1.-smoothstep(.0,.21,max(c.r,max(c.g,c.b))));
 gl_FragColor=vec4(c,1.);
}
`;
