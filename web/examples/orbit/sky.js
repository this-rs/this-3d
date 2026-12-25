import {noise3D} from './textures.js';

// These terms are constant for an entire view. Compute them at the four
// vertices rather than repeating the same work at every sky sample.
const viewTerms = /* glsl */`
varying vec2 coord;
uniform mat3 orientation;
uniform vec2 lens;
uniform float pixel, spin;
uniform vec3 planet, pole, sun;
uniform vec4 moon;
flat varying vec3 eastAxis, equatorAxis, planetDirection;
flat varying float moonDistance, sunSlope, sunVisibility;
flat varying vec3 localSun;

`;

export const skyVertex = /* glsl */`
${viewTerms}
void main(){
  coord=uv;
  eastAxis=normalize(cross(pole,vec3(0.,0.,1.)));
  equatorAxis=cross(eastAxis,pole);
  planetDirection=normalize(planet-moon.xyz);
  moonDistance=length(moon.xyz);
  sunSlope=dot(pole,sun);
  float closest=max(0.,dot(planet,sun));
  sunVisibility=smoothstep(.979,1.021,length(planet-sun*closest));
  localSun=transpose(orientation)*sun;
  gl_Position=vec4(position.xy,1.,1.);
}`;

export const skyFragment = /* glsl */`
${viewTerms}
uniform sampler2D clouds, rings, rock;
${noise3D}

vec2 surface(vec3 n){
  return .5+vec2(.15915494*atan(n.z,n.x),.31830989*asin(clamp(n.y,-1.,1.)));
}

vec3 stars(vec2 p,float width){
  vec3 h=fract(floor(p).xyx*vec3(.1031,.1030,.0973));
  h+=dot(h,h.yxz+33.33);
  h=fract((h.xxy+h.yzz)*h.zyx);
  vec2 q=fract(p)-.2-.60*h.xy;
  float h3=h.z*h.z*h.z;
  float h6=h3*h3;
  float luminosity=h6*h6;
  float r=max(width*.59,.022+luminosity*.033);
  float x=dot(q,q)/(r*r);
  float k=exp(-x)+luminosity*.06*exp(-x*.097);
  return mix(vec3(1.,.72,.44),vec3(.54,.77,1.),h.x)*k*luminosity*min(1.7,.002/(r*r));
}

vec3 deepSpace(vec3 ray){
  vec2 p=ray.xy/max(.001,1.-ray.z);
  float g=dot(ray,vec3(.53,.79,-.025));
  float dust=turbulence(ray*9.)-.49;
  float k=max(0.,.61+1.5*dust);
  float nebula=exp(-abs(g+.13*dust)*11.)*(k*k*k);
  vec3 sky=vec3(.003,.005,.011)+vec3(.003,.008,.015)*(.7+dust);
  sky+=mix(vec3(.016,.052,.11),vec3(.13,.062,.032),smoothstep(.02,.45,dust))*nebula;
  return sky + stars(p*93.,pixel*46.5)*.8
             + stars(p*246.,pixel*123.)*(.29+.48*nebula);
}

// Ray-plane intersection in units of the equatorial radius of the planet.
float crossing(vec3 p,vec3 ray){
  float slope=dot(pole,ray);
  return abs(slope)<.00001 ? -1. : -dot(pole,p)/slope;
}
vec3 profile(float radius){
  return texture2D(rings,vec2((radius-1.)/1.5,.5)).rgb;
}
float transmittance(vec3 p){
  float t=abs(sunSlope)<.00001 ? -1. : -dot(pole,p)/sunSlope;
  float radius=length(p+sun*t);
  vec3 dust=profile(radius);
  return t>0. && radius>=1. && radius<=2.5 ? exp(-2.*dust.r/max(.03,abs(sunSlope))) : 1.;
}

vec3 giant(vec3 n,vec3 ray){
  vec3 local=vec3(dot(n,eastAxis),dot(n,pole),dot(n,equatorAxis));
  vec3 albedo=texture2D(clouds,surface(local)+vec2(spin,0.)).rgb;
  float light=dot(n,sun);
  float incidence=max(0.,-dot(ray,n));
  float ringShadow=transmittance(n);
  float lit=pow(max(0.,light),.72)*(.075+.925*ringShadow);
  vec3 bounce=vec3(.012,.025,.048)*(.56+.44*abs(local.y));
  vec3 diffuse=albedo*(lit*vec3(1.19,1.05,.84)+bounce);
  float grazing=1.-clamp(incidence,0.,1.);
  float horizon=(grazing*grazing)*(grazing*grazing);
  vec3 air=vec3(.25,.58,1.)*smoothstep(-.25,.25,light)*(.14+.86*ringShadow);
  return diffuse*(1.-.39*horizon)+air*(.45*horizon+.067);
}

vec3 lightRings(vec3 background,vec3 ray,vec3 p,vec3 dust){
  float slope=sunSlope, tilt=dot(pole,-ray);
  float towards=max(0.,-dot(p,sun));
  float shadow=smoothstep(.988,1.012,length(p+sun*towards));
  float transmission=exp(-1.35*dust.r/max(.025,abs(tilt)));
  float reflection=.68*sqrt(abs(slope));
  // Backlit grains: narrow forward scattering lobe and extinction in dense rings.
  float sunlit=reflection;
  if(tilt*slope<=0.){
    float c=max(dot(ray,sun),0.);
    float c3=c*c*c, c6=c3*c3;
    float scatter=.16+.72*(c6*c6*c);
    sunlit=scatter*exp(-1.9*dust.r);
  }
  vec3 ice=mix(vec3(.55,.38,.26),vec3(.93,.92,.88),dust.b);
  vec3 col=ice*(.16+.96*dust.g)*(vec3(.013,.026,.057)+shadow*sunlit);
  return mix(col,background,transmission);
}

// At low altitude a single atlas texel can cover several pixels. Reproject
// the same terrain at two finer scales and add its tangent-plane slopes,
// keeping the local horizon and the direction of the incident light.
vec3 satellite(vec3 n,vec3 ray){
  const bool closeUp=NEAR_MOON==1;
  mat3 basis=closeUp ? mat3(1.,0.,0.,0.,.77,.63804,0.,-.63804,.77) : mat3(1.);
  vec3 local=basis*n;
  vec2 uv=surface(local);
  float incidence=max(.03,-dot(ray,n));
  float footprint=pixel*(moonDistance-moon.w*incidence)/moon.w;
  float level=log2(max(.01,footprint*244./sqrt(incidence)));
  vec4 terrain=textureLod(rock,uv,level);
  vec3 normal=normalize(2.*terrain.gba-1.);
  if(closeUp){
    vec3 east=normalize(vec3(-local.z,0.,local.x));
    vec3 north=cross(east,local);
    for(int i=0;i<2;++i){
      float scale=i==0 ? 4. : 11.;
      vec2 angle=(uv-.5)*scale*vec2(6.2831853,3.14159265);
      vec3 smallEast=vec3(-sin(angle.x),0.,cos(angle.x));
      vec3 patchDir=vec3(cos(angle.x)*cos(angle.y),sin(angle.y),sin(angle.x)*cos(angle.y));
      vec3 smallNorth=cross(smallEast,patchDir);
      vec4 patchData=textureLod(rock,surface(patchDir),level+log2(scale));
      vec3 slope=normalize(patchData.gba*2.-1.);
      normal+=(i==0 ? .43 : .25)*(east*dot(slope,smallEast)+north*dot(slope,smallNorth));
      terrain.r*=.84+.32*patchData.r;
    }
  }
  normal=normalize(transpose(basis)*normal);
  float light=max(0.,dot(normal,sun))*smoothstep(-.09,.12,dot(n,sun));
  float planetshine=.035+.076*max(0.,dot(normal,planetDirection));
  return terrain.r*(light*vec3(.60,.59,.56)+planetshine*vec3(.5,.71,1.));
}
const vec3 warmth=vec3(1.,.66,.35);

// Keep implicit LOD for the thin transparent rings in uniform control flow.
// The sky itself only needs the base level of the noise lattice.
vec3 background(vec3 ray,float d){
  float t=dot(planet,ray);
  vec3 v=t*ray-planet;
  float impact=length(v);
  float edge=max(.00001,.48*pixel*t);
  float nearT=t-sqrt(max(0.,1.-impact*impact));
  vec3 col=vec3(0.);
  if(t<=0. || impact>1.-edge){
    col=deepSpace(ray);
    col+=warmth*9.*(1.-smoothstep(.008,.010,d));
  }
  if(t>0. && impact<1.+edge){
    vec3 n=normalize(nearT*ray-planet);
    col=mix(col,giant(n,ray),1.-smoothstep(1.-edge,1.+edge,impact));
  }
  // At this distance even the broader halo contributes less than 4e-14.
  if(abs(impact-1.)<.6){
    float phase=smoothstep(-.42,.5,dot(normalize(v),sun));
    float limb=exp(-abs(impact-1.)*95.);
    col+=vec3(.21,.6,1.)*limb*phase*(.8+1.5*exp(-5.*d));
    col+=warmth*exp(-7.*d)*phase*exp(-abs(impact-1.)*53.)*2.;
  }
  float planeT=crossing(-planet,ray);
  vec3 ringHit=ray*planeT-planet;
  float r=length(ringHit);
  vec3 dust=profile(r);
  if(r>1. && r<2.5 && planeT>0. && (impact>=1. || planeT<nearT)){
    col=lightRings(col,ray,ringHit,dust);
  }
  return col;
}
void main(){
  vec3 ray=orientation*normalize(vec3((2.*coord-1.)*lens,-1.));
  float d=length(ray-sun);
  float m=dot(moon.xyz,ray);
  vec3 relative=m*ray-moon.xyz;
  float b=length(relative);
  float w=max(.00001,.5*pixel*m);
  // A guard band leaves the background derivatives intact at the silhouette.
  vec3 col=vec3(0.);
  if(m<=0. || b>moon.w-6.*w)col=background(ray,d);
  if(m>0. && b<moon.w+w){
    vec3 n=normalize(relative-ray*sqrt(max(0.,moon.w*moon.w-b*b)));
    col=mix(col,satellite(n,ray),1.-smoothstep(moon.w-w,moon.w+w,b));
  }
  float visible=sunVisibility;
  vec3 glare=vec3(1.,.59,.24)*visible*(.00085/max(.00005,d*d));
  float flare=0.;
  if(localSun.z<=0. && visible>0.){
    vec2 offset=(2.*coord-1.)*lens-localSun.xy/max(.01,-localSun.z);
    for(int i=0;i<4;i++){
      float a=3.141593*float(i)*.25;
      flare+=exp(-abs(dot(offset,vec2(cos(a),sin(a))))*730.-d*23.);
    }
  }
  col+=glare+warmth*visible*flare*.38;
  gl_FragColor=vec4(col,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
