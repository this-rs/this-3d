import {noise3D,ringWidth} from './textures.js';

// Equatorial radii and radians, shared with the probe's eclipse calculation.
export const polarRadius=.925, sunRadius=.0065;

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
flat varying float moonDistance, sunSlope;
flat varying vec3 stretchedPlanet, stretchedSun;
uniform float sunVisibility;
const float solarRadius=${sunRadius};
vec3 stretch(vec3 v){
  return v+pole*(dot(v,pole)*${1/polarRadius-1});
}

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
  stretchedPlanet=stretch(planet);
  stretchedSun=normalize(stretch(sun));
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
  // At daylight exposure only the brightest points are resolved.
  float dust=noise3(ray*19.)-.5;
  float veil=exp(-abs(g+.13*dust)*14.)*(.72+dust);
  vec3 sky=vec3(.0011,.0015,.0022)+vec3(.0019,.0024,.0032)*veil;
  return sky + stars(p*93.,pixel*46.5)*.24
             + stars(p*246.,pixel*123.)*(.034+.058*veil);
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
  // A finite source blurs the shadow progressively away from the rings.
  float penumbra=max(1.,t*solarRadius*(${ringWidth}./1.5)/max(.06,abs(sunSlope)));
  float tau=textureLod(rings,vec2((radius-1.)/1.5,.5),log2(penumbra)).r;
  return t>0. && radius>=1. && radius<=2.5 ? exp(-1.6*tau/max(.025,abs(sunSlope))) : 1.;
}

vec3 giant(vec3 point,vec3 ray){
  // Transform the hit and its normal out of stretched sphere space.
  vec3 n=normalize(stretch(point));
  vec3 p=point+pole*(dot(point,pole)*(${polarRadius}-1.));
  vec3 local=vec3(dot(point,eastAxis),dot(point,pole),dot(point,equatorAxis));
  vec3 albedo=texture2D(clouds,surface(local)+vec2(spin,0.)).rgb;
  float light=dot(n,sun);
  float shadow=transmittance(p);
  // A transit casts a moving umbra in the same space as the visible moon.
  vec3 toMoon=moon.xyz-planet-p;
  float along=dot(toMoon,sun);
  if(along>0.){
    float width=along*solarRadius+.5*pixel*length(planet+p);
    float separation=length(toMoon-along*sun);
    shadow*=smoothstep(moon.w-width,moon.w+width,separation);
  }
  float daylight=max(light,0.)*(.054+.946*shadow);
  float grazing=1.-clamp(-dot(ray,n),0.,1.);
  float path=grazing*grazing;
  float haze=.07+.61*path*path;
  vec3 diffuse=albedo*(daylight*vec3(1.17,1.08,.94)+vec3(.007,.012,.021));
  vec3 air=vec3(.26,.41,.61)*(.10+.90*shadow)*sqrt(max(0.,light+.035));
  return mix(diffuse,air,haze);
}

vec3 lightRings(vec3 background,vec3 ray,vec3 p,vec3 dust){
  float tilt=dot(pole,-ray);
  // The ring plane is invariant under the polar stretch.
  float towards=max(0.,-dot(p,stretchedSun));
  float width=max(.0001,towards*solarRadius);
  float shadow=smoothstep(1.-width,1.+width,length(p+stretchedSun*towards));
  float tau=1.6*dust.r;
  float mu=max(.025,abs(tilt)),mu0=max(.025,abs(sunSlope));
  float transmission=exp(-tau/mu);
  // Backlit grains: narrow forward scattering lobe and extinction in dense rings.
  float sunlit=mu0/(mu0+mu)*(.58+.32*mu0);
  if(tilt*sunSlope<=0.){
    float c=max(dot(ray,sun),0.);
    float c3=c*c*c, c6=c3*c3;
    float scatter=.13+1.6*(c6*c6*c);
    sunlit=scatter*(.064+exp(-tau*.58/mu0));
  }
  vec3 ice=mix(vec3(.40,.305,.215),vec3(.74,.745,.79),dust.b);
  vec3 col=ice*(.26+.83*dust.g)*(vec3(.009,.013,.022)+shadow*sunlit);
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
  float level=log2(max(.01,footprint*244./sqrt(incidence)))-.26;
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
      // Fade the repeated detail at its singular poles.
      float validity=smoothstep(.02,.2,abs(cos(angle.y)));
      normal+=validity*(i==0 ? .43 : .29)*(east*dot(slope,smallEast)+north*dot(slope,smallNorth));
      terrain.r*=1.+validity*.32*(patchData.r-.5);
    }
  }
  normal=normalize(transpose(basis)*normal);
  float light=max(0.,dot(normal,sun))*smoothstep(-.065,.105,dot(n,sun));
  float planetshine=.018+.073*max(0.,dot(normal,planetDirection));
  return terrain.r*(light*vec3(.54,.54,.53)+planetshine*vec3(.5,.71,1.));
}
const vec3 warmth=vec3(1.,.66,.35);

// Keep implicit LOD for the thin transparent rings in uniform control flow.
// The sky itself only needs the base level of the noise lattice.
vec3 background(vec3 ray,float d){
  vec3 scaled=stretch(ray);
  float invLength=inversesqrt(dot(scaled,scaled));
  vec3 direction=scaled*invLength;
  float t=dot(stretchedPlanet,direction);
  vec3 v=t*direction-stretchedPlanet;
  float impact=length(v);
  float edge=max(.00001,.5*pixel*t);
  float nearT=t-sqrt(max(0.,1.-impact*impact));
  vec3 col=vec3(0.);
  if(t<=0. || impact>1.-edge){
    col=deepSpace(ray);
    col+=warmth*13.*(1.-smoothstep(solarRadius-pixel*.5,solarRadius+pixel*.5,d));
  }
  if(t>0. && impact<1.+edge){
    vec3 n=normalize(nearT*direction-stretchedPlanet);
    col=mix(col,giant(n,ray),1.-smoothstep(1.-edge,1.+edge,impact));
  }
  // Atmospheric rim. The long tangent path brightens toward the Sun.
  if(t>0. && abs(impact-1.)<.25){
    float phase=smoothstep(-.27,.36,dot(normalize(stretch(v)),sun));
    float altitude=abs(impact-1.);
    float limb=exp(-altitude*180.);
    col+=vec3(.18,.44,.74)*limb*phase*.72;
    col+=warmth*exp(-10.*d)*phase*exp(-altitude*87.)*2.7;
  }
  float planeT=crossing(-planet,ray);
  vec3 ringHit=ray*planeT-planet;
  float r=length(ringHit);
  vec3 dust=profile(r);
  if(r>1. && r<2.5 && planeT>0. && (t<=0. || impact>=1. || planeT<nearT*invLength)){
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
  // Veiling glare follows the unoccluded area of the same solar disc
  // that illuminates the probe.
  if(sunVisibility>0. && d<.65){
    float halo=.00031/max(.00004,d*d)+.32*exp(-d*42.);
    col+=vec3(1.,.72,.44)*sunVisibility*halo*(1.-smoothstep(.45,.65,d));
  }
  gl_FragColor=vec4(col,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
