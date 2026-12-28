// Ocean geometry is sampled at regular angles, with logarithmic distance
// rings. It stays centred on the camera while the waves stay in world space.
import {boatFrame,wakeGeometry,wakeMaterial} from './sea-wake.js';
import {environment,coastProjection} from './sea-sky.js';
import {foamShader} from './sea-foam.js';
import {rippleFrame} from './sea-phases.js';
import {bedShader,shelfDepth,exposedShelf} from './sea-floor.js';

const varyings=`
  varying vec3 world, normalAtWave;
  varying vec2 label;
  varying float horizontalArea;
  varying vec3 aeration;
  uniform float wind;
`;

// Low-frequency chop is resolved on the light grid as well as in the
// surface shader. The finer capillary waves only modulate the reflection.
const chop=rippleFrame.shader+`
  uniform sampler2D ripples;
  vec2 shortWaves(vec2 p,float strength,float lod){
    vec2 a=textureLod(ripples,longUV(p),max(1.,lod)).rg-.5;
    vec2 b=textureLod(ripples,obliqueUV(p),max(1.6,lod+1.)).rg-.5;
    return (a+.56*b)*vec2(1.,1.35)*strength;
  }
  float chopStrength(){
    return (.107+.146*smoothstep(0.,12.,wind))*smoothstep(0.,2.8,wind);
  }
`;

// Address each history row with a compile-time constant. Some WebGL
// backends spill the whole array to memory for a dynamically indexed loop.
function expand(count,body){
  return Array.from({length:count},(_,i)=>body(i)).join('\n');
}

const waves=varyings+boatFrame+wakeGeometry+`
  // Hardware trigonometric accuracy varies. Reduce both phases to
  // [-pi/2, pi/2] and evaluate the same ninth-degree sine polynomial.
  // Spatial frequency filtering bounds the active phase to about 186 rad.
  vec2 sinCos(float angle){
    vec2 x=vec2(angle,angle+1.57079632679);
    x-=floor(x*.15915494309+.5)*6.28318530718;
    x=clamp(x,-1.57079632679,1.57079632679)*2.-x;
    vec2 t=x*x;
    return x*(1.+t*(-.1666666667+t*(.0083333333+t*(-.0001984127+t*.00000275573))));
  }
  uniform vec4 wave[24];
  // Phase now, cosine and sine of the step angle, and omega.
  uniform vec4 phase[24];
  uniform float yaw;

  // Match Swell::foam and sampleFoam. Separate the production rate from
  // subpixel detail. Neither the camera nor the bubble atlas can seed foam.
  float production(vec4 h,float previous,float area){
    float strain=.5*(h.x+h.z+length(vec2(h.x-h.z,2.*h.y)));
    float convergence=max(0.,8.*(previous-area)/previous);
    return 18.*convergence*smoothstep(.135,.30,strain)*smoothstep(.22,.5,h.w)*max(0.,h.w);
  }
  float areaRatio(vec4 h){
    return (1.-h.x)*(1.-h.z)-h.y*h.y;
  }
#ifdef SPRAY
  vec3 velocity;
#endif
  void waveAt(vec2 coords,float radius,float lag){
    label=coords;
    vec3 displaced=vec3(label.x,0.,label.y);
    vec3 jac=vec3(1.,0.,1.);
#ifdef SPRAY
    vec4 initial=vec4(0.),earlier=vec4(0.);
    velocity=vec3(0.);
#endif
#ifdef INTEGRATE_FOAM
    vec4 history[33];
    ${expand(33,j=>`history[${j}]=vec4(0.);`)}
#endif
    vec2 gradient=vec2(0.);
    for(int i=0;i<24;i++){
      vec2 k=wave[i].xy;
      // Remove frequencies that the increasingly coarse rings cannot cover.
      float fade=1.-smoothstep(68.,179.,length(k)*radius);
      // The spectrum is ordered by strictly increasing wave number.
      if(fade==0.)break;
      float amplitude=wave[i].z*fade;
      float theta=dot(k,label)+phase[i].x+lag*phase[i].w;
      vec2 arc=amplitude*sinCos(theta);
      float a=arc.x, b=arc.y;
      displaced+=vec3(k.x*wave[i].w*b,a,k.y*wave[i].w*b);
      vec3 derivative=wave[i].w*vec3(k.x*k.x,k.x*k.y,k.y*k.y);
      jac-=derivative*a;
#ifdef SPRAY
      velocity+=vec3(k.x*wave[i].w*a,-b,k.y*wave[i].w*a)*phase[i].w;
      initial+=vec4(derivative,phase[i].w*phase[i].w/9.81)*a;
      earlier.xyz+=derivative*dot(phase[i].yz,arc);
#endif
#ifdef INTEGRATE_FOAM
      vec4 weight=vec4(derivative,phase[i].w*phase[i].w/9.81);
      float prior=a*phase[i].y-b*phase[i].z;
      ${expand(33,j=>`{
        history[${j}]+=weight*a;
        float next=2.*phase[i].y*a-prior;
        prior=a;a=next;
      }`)}
#endif
      gradient+=k*b;
    }
    horizontalArea=jac.x*jac.z-jac.y*jac.y;
    normalAtWave=normalize(vec3(gradient.y*jac.y-gradient.x*jac.z,horizontalArea,
                               gradient.x*jac.y-gradient.y*jac.x));
    world=displaced;
#ifndef SPRAY
    if(boatActive)displaceWake();
#endif
#ifdef SPRAY
    aeration.x=production(initial,areaRatio(earlier),horizontalArea);
#endif
#ifdef INTEGRATE_FOAM
    float previous=areaRatio(history[32]);
    float fresh=0.,residual=0.,source=0.;
    ${expand(32,j=>`{
      float area=areaRatio(history[${31-j}]);
      source=production(history[${31-j}],previous,area);
      residual=(residual+.25*fresh)/1.16;
      fresh*=.75;
      fresh+=(1.-fresh-residual)*source/(8.+source);
      previous=area;
    }`)}
    aeration=vec3(source,fresh,residual);
#endif
  }`;

// The outer ring must reach past every headland even in the high view.
const extension=10000;
const outerRadius=.42+19+Math.exp(12.96*(1-.425))-1+extension;

export const seaVertex='#define INTEGRATE_FOAM\n'+waves+`
  void main(){
    // Resolve crest width in metres nearby, then expand out to the horizon.
    float radius=.42+19.*uv.y+exp(12.96*max(0.,uv.y-.425))-1.;
    // Stretch only the outer rings past the last mountain. Otherwise
    // high cameras can see a strip of background between sea and land.
    radius+=${extension}.*pow(max(0.,(uv.y-.92)/.08),3.);
    float angle=(uv.x-.5)*3.05+yaw;
    waveAt(radius*vec2(sin(angle),-cos(angle)),radius,0.);
    gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
  }`;

// Trace a regular grid of solar rays through the same wave field. The
// offset towards the sun centres the sampled footprint on the shelf.
export const focusVertex=waves+chop+shelfDepth+`
  uniform vec3 sun;
  varying float irradiance;
  void main(){
    vec3 meanRay=refract(-sun,vec3(0.,1.,0.),1./1.333);
    waveAt((uv-.5)*35.+meanRay.xz*(2.7/meanRay.y),0.,0.);
    vec2 slope=shortWaves(label,chopStrength(),0.);
    vec3 n=normalize(normalAtWave+vec3(slope.x,0.,slope.y));
    vec3 d=refract(-sun,n,1./1.333);
    // Intersect the actual sloping shelf along the refracted solar ray.
    vec2 slopeRay=d.xz/max(.3,-d.y);
    vec2 hit=world.xz+slopeRay*(world.y+2.7);
    for(int j=0;j<3;j++){
      hit=world.xz+slopeRay*max(.0,world.y+floorDepth(hit));
    }
    irradiance=max(0.,dot(n,sun))/max(.12,sun.y);
    gl_Position=vec4(hit/16.,0.,1.);
  }`;

export const focusFragment=`
  uniform float texelsPerMetre;
  varying vec2 label;
  varying float irradiance;
  void main(){
    // Measure the area of the source grid mapped onto a receiving texel.
    // Folded triangles contribute additively. Store 0..8 in an RGBA8 target.
    vec2 dx=dFdx(label)*texelsPerMetre, dy=dFdy(label)*texelsPerMetre;
    float area=abs(dx.x*dy.y-dx.y*dy.x);
    gl_FragColor=vec4(vec3(.125*area*irradiance),1.);
  }`;

export const backdrop=environment+coastProjection+'uniform sampler2D ripples;\n'+exposedShelf+`
  varying vec2 coord;
  uniform mat4 rayMatrix;
  uniform int mode;
  void main(){
    vec3 ray=normalize((rayMatrix*vec4(coord*2.-1.,1.,1.)).xyz);
    // A pixel straddling the last ring can have its centre on the water
    // side. Only samples beyond the ring need the backdrop. Extrapolating
    // the centre ray below the far shore would expose a bright sky seam.
    if(mode==0)ray.y=max(ray.y,-cameraPosition.y/${outerRadius.toFixed(2)});
    vec4 sky=sceneAt(cameraPosition,ray,0.);
    float edge=max(.0001,.5*length(fwidth(ray)));
    float disc=1.-smoothstep(solarRadius-edge,solarRadius+edge,length(ray-sun));
    vec3 light=sky.rgb+sunlight*disc*smoothstep(.07,.55,sky.a)*31.;
    if(mode==4&&ray.y<0.)light=inspectBed(-ray);
    if(mode!=0&&mode!=4)light=mix(vec3(.085,.124,.168),vec3(.012,.024,.044),smoothstep(.0,.48,ray.y));
    gl_FragColor=vec4(display(light,coord),1.);
    #include <colorspace_fragment>
  }`;

export const seaFragment=environment+coastProjection+varyings+chop+foamShader+boatFrame+wakeMaterial+bedShader+`
  uniform int mode;
  uniform vec2 size;
  uniform vec3 water;
  uniform vec2 gridShift;
  uniform mat4 projectionMatrix;
  float sat(float a){return clamp(a,0.,1.);}
  void main(){
    vec3 toEye=cameraPosition-world;
    float distanceToEye=length(toEye);
    vec3 v=toEye/distanceToEye;
    vec2 screen=gl_FragCoord.xy/size;
    vec3 normal=normalize(normalAtWave);
    float agitation=smoothstep(.0,12.,wind);
    vec2 p=label;
    float footprint=length(fwidth(p));
    float lod=log2(max(.01,47.*footprint));
    vec2 slope=shortWaves(p,chopStrength(),lod);
    slope+=(texture2D(ripples,crosswindUV(p)).rg-.5)*chopStrength()*.7;
    vec4 c=texture2D(ripples,capillaryUV(p));
    vec4 d=texture2D(ripples,fineUV(p)+.061*c.ba);
    vec2 fine=(.67*(c.rg-.5)+.37*(d.rg-.5))*chopStrength();
    vec3 foamState=aeration;
    vec4 wash=vec4(0.);
    if(trailActive){
      vec2 eddy=texture2D(ripples,eddyUV(p)).gr-.5;
      eddy.y=-eddy.y;
      vec2 q=wakeCoords(world.xz);
      wash=trailAt(q+.57*eddy+.1*(c.rg-.5));
      float fresh=wash.g,drained=(1.-fresh)*.26*wash.b;
      foamState+=vec3(10.*wash.r,fresh,drained)*(1.-aeration.y-aeration.z);
      fine+=(.91*(c.rg-.5)+.39*(d.rg-.5))*(wash.g+.43*wash.b);
    }
    // Average only capillary waves when the pixel spans many periods.
    // The longer swells keep their geometric normals at any distance.
    float capillary=1.-smoothstep(.06,1.35,footprint);
    vec3 n=normalize(normal+vec3(slope.x+fine.x,0.,slope.y+fine.y)*capillary);
    float unresolved=smoothstep(.018,.32,length(fwidth(n)));
    // Specular variance grows as the pixel footprint covers several short
    // waves. Average the grazing reflectance over the missing slopes.
    float variance=agitation*smoothstep(.09,1.05,footprint);
    float facing=sat(dot(n,v));
    vec3 reflected=reflect(-v,n);
    // Fresnel reflectance, averaging the two polarisations.
    float transmitted=sqrt(1.-(1.-facing*facing)/(1.333*1.333));
    vec2 incidence=vec2(facing,1.333*facing);
    vec2 exitance=vec2(1.333*transmitted,transmitted);
    vec2 terms=(incidence-exitance)/(incidence+exitance);
    float fresnel=.5*dot(terms,terms);
    fresnel*=1.-variance*.31*(1.-facing);

    vec4 froth=whitecaps(p,foamState);
    vec3 foamy=world+vec3(0.,froth.w,0.);
    vec3 skin=cross(dFdx(foamy),dFdy(foamy));
    skin*=inversesqrt(max(1.e-16,dot(skin,skin)));
    if(skin.y<0.)skin=-skin;
    float foam=froth.x;
    vec3 light;
    if(mode==1){
      light=mix(vec3(.032,.086,.128),vec3(.69,.85,.86),sat(dot(normal,normalize(vec3(.6,.65,-.5)))));
      vec2 grid=abs(fract(p*.5+gridShift-.5)-.5)/max(fwidth(label*.5),vec2(.0001));
      light*=mix(.42,1.,smoothstep(.25,1.,min(grid.x,grid.y)));
    }else if(mode==2){
      light=mix(vec3(.005,.017,.024)+.014*normal.y,vec3(.5,1.3,1.65),foam);
    }else if(mode==3){
      light=mix(vec3(.006,.016,.024)*normal.y,vec3(1.7,.57,.084),foamState.x/(2.+foamState.x));
    }else{
      // Filter the angular footprint, including unresolved ripples. Distance
      // alone cannot blur the image in a flat mirror.
      float level=clamp(log2(1.+3.*unresolved+9.*variance),0.,4.);
      // Near grazing incidence some facets face the next wave. Approximate
      // the second bounce by the mean water plane and its Fresnel weight.
      float second=1.;
      vec3 escape=reflected,origin=world;
      if(reflected.y<0.){
        second=.0204+.9796*pow(max(0.,1.+reflected.y),5.);
        float bounce=max(world.y,0.)/max(-reflected.y,.001);
        origin+=reflected*bounce;
        escape.y=-reflected.y;
      }
      vec4 coastHit=coastAt(origin,escape,level,1.e6);
      vec3 reflection=coastHit.rgb+(1.-coastHit.a)*skySample(escape,level).rgb;
      float sunView=smoothstep(.05,.65,skySample(sun,2.).a);
      float sunFacing=pow(sat(dot(-v,sun)),6.);
      float through=sat(.48+world.y*.53-dot(normal,sun)*.48);
      float glow=(.25+sunFacing)*through*through;
      // Sky light reflected at the interface, blue-green body colour and
      // light transmitted through the thinner, backlit crests.
      vec3 body=water*(.38+.67*sat(dot(n,sun))+.27*through);
      body+=water*vec3(.55,1.38,1.09)*glow*1.25;
      vec3 below=throughWater(body,v,n,sunView);
      // A bubble-rich layer scatters light directly beneath the wake.
      float bubbles=2.5*foamState.y+1.7*foamState.z;
      body=mix(body,below,exp(-bubbles/max(transmitted,.1)));
      // Light scattered under broken crests by entrained bubbles.
      float air=min(1.,1.4*foamState.y+.45*foamState.z);
      float bloom=sat(.87*wash.b+.36*air);
      vec3 scatter=vec3(.135,.242,.245)*(haze*.61+sunlight*(.26+.73*sat(dot(n,sun))));
      body=mix(body,scatter,bloom*(.6+.41*c.a));
      body+=water*vec3(2.1,1.05,.72)*air*(.15+.53*c.a);
      vec3 mirror=mix(body,reflection,second);
      float shadow=boatActive?hullShadow(world):0.;
      if(boatActive){
        vec4 launch=hull(world,reflected);
        mirror=mirror*(1.-launch.a)+launch.rgb;
        // Direct light on the bubbles scatters close to the surface.
        body*=1.-.41*bloom*shadow;
      }
      light=mix(body,mirror,fresnel);
      float delta=length(reflected-sun);
      // The angular image of the sun in a still surface has the same
      // diameter as the source. Add the variance of unresolved facets.
      // Project the pixel rather than differentiating extrapolated
      // world positions beyond the last, subpixel grid triangles.
      float pixelAngle=2./(projectionMatrix[1][1]*size.y);
      float blur=.008*agitation+.032*variance+.011*unresolved;
      float rough=sqrt(.25*solarRadius*solarRadius+pixelAngle*pixelAngle/12.+blur*blur);
      float highlight=exp(-delta*delta/(2.*rough*rough));
      light+=sunlight*sunView*(1.-shadow)*(highlight*.056/(rough*rough)+.36*exp(-delta*delta*42.))*fresnel;
      vec3 capNormal=normalize(mix(skin,n,.36));
      float sideLight=sat(dot(capNormal,sun));
      float ambient=.46+.54*sat(capNormal.y);
      vec3 diffuse=(haze*.22+zenith*.27)*ambient+sunlight*(.028+.77*sideLight);
      vec3 whiteWater=diffuse*froth.y*(.79+.1*through+.24*froth.z);
      light=mix(light,whiteWater*(1.-.63*shadow),foam);
      float mist=1.-exp(-distanceToEye*atmosphereStrength*(.000197+.0014*cloudCover));
      vec3 airlight=mix(zenith*1.24+haze*.11,haze,.13+.87*sunFacing);
      // The coast bake already includes extinction along the full range.
      float terrainWeight=coastHit.a*second*fresnel*(1.-foam);
      light=mix(light,airlight,mist*(1.-terrainWeight));
      // The grid extends behind the islands. Composite only terrain
      // closer than the visible water along this same camera ray.
      if(distanceToEye>60.){
        vec4 shore=coastAt(cameraPosition,-v,0.,length(world.xz));
        light=light*(1.-shore.a)+shore.rgb;
      }
    }
    gl_FragColor=vec4(display(max(light,vec3(0.)),screen),1.);
    #include <colorspace_fragment>
  }`;

// Re-evaluate the *birth* of each droplet, even when scrubbing backwards.
// A launch site is a fixed material label and an independent time offset.
export const sprayVertex='#define SPRAY\n'+waves+`
  uniform vec2 size;
  varying vec3 drop;
  varying vec2 crossTrack;
  uniform vec2 motion[34];
  uniform bool crestSpray;
  uniform vec4 sprayClock;
  void main(){
    float cycle=sprayClock.x+position.z;
    float age=.54*fract(cycle);
    float frames=age*60.;
    int i=int(frames);
    float speed=motion[int(frames+.5)].x;
    float behind=mix(motion[i].y,motion[i+1].y,fract(frames));
    // Change the spray distribution at each rebirth, never in midair.
    float generation=mod(sprayClock.y+floor(cycle),1000.);
    vec3 seed=fract(position.zxy*vec3(73.1,17.41,23.93)+generation*vec3(.317,.531,.733));
    float j=fract(211.85*position.x+17.27*position.y);
    float fine=fract(879.3*position.z+position.x*.57);
    bool motor=speed>.72&&seed.x<.67;
    if(!motor&&!crestSpray){
      gl_Position=vec4(2.,2.,2.,1.);
      gl_PointSize=1.;
      return;
    }
    bool propeller=seed.x<.31;
    bool closing=seed.x<.127;
    vec2 site=position.xy-vessel.zw*behind;
    float side=sign(position.x);
    float strength=speed*speed/(12.+speed*speed)*smoothstep(.72,4.,speed);
    float pulse=0.,aft=0.;
    if(motor){
      // A packet released on the hull moves with the water at birth,
      // not with the camera. A second burst forms where the trough closes.
      aft=closing?4.8+.83*seed.y:propeller?3.16+.38*seed.y:-.84+3.26*seed.y;
      float width=propeller?.32*seed.z:min(1.11,.16+(aft+2.6)*bowSpread(speed))+.1*(seed.z-.5);
      vec2 born=sprayClock.zw-age*vec2(14.8,23.1);
      pulse=.76+.19*sin(born.x+side*.88+aft)+.14*sin(born.y-3.*aft);
      site=vessel.xy+side*width*across()-vessel.zw*(aft+behind);
    }
    if(wind==0.){
      // The motor can throw spray even on a perfectly flat incident sea.
      world=vec3(site.x,0.,site.y);
      velocity=vec3(0.);
      aeration.x=0.;
    }else waveAt(site,0.,age);
    float intensity=aeration.x/(2.+aeration.x);
    vec3 jet=vec3(seed.x-.5,.82+1.82*seed.y*seed.y,seed.z-.5)*intensity;
    vec3 v=velocity+jet+vec3(.408,0.,.913)*(.058*wind*intensity);
    if(motor){
      intensity=strength*(.5+.5*pulse);
      vec2 outward=across()*side*(propeller?1.38:2.86)*(.22+j)*strength;
      vec2 along=vessel.zw*speed*(closing?-.06:propeller?-.11:.13);
      v.xz+=outward+along;
      v.y+=strength*pulse*(propeller?1.95+2.46*seed.y:1.57+2.58*seed.z);
      world.xz=site;
      world.y+=strength*(closing?.134:propeller?.046:.135);
    }
    vec3 p=world+v*age;
    p.y-=4.905*age*age;
    gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
    // Mix large, optically thin clumps with much smaller ballistic drops.
    float clump=step(.73,fine);
    float metres=.004+.018*fine+clump*(.079+.05*seed.y);
    float depth=max(.2,gl_Position.w);
    float diameter=metres*size.y*projectionMatrix[1][1]*.5/depth;
    float area=diameter*diameter;
    // Ease emerging droplets in over 12 ms instead of popping into view.
    // The ramps integrate to .354 s, down from .36 s without the rise.
    float opacity=intensity*(.36/.354)*smoothstep(0.,.012,age)*(1.-smoothstep(.18,.54,age));
    if(opacity*min(1.,area)<.004||gl_Position.w<=0.){
      gl_Position=vec4(2.,2.,2.,1.);
      gl_PointSize=1.;
      return;
    }
    // Project the ballistic velocity relative to the tracking camera.
    // Differentiate the perspective divide, including motion in depth.
    vec3 relative=v-vec3(boatSpeed*vessel.z,9.81*age,boatSpeed*vessel.w);
    vec4 delta=projectionMatrix*viewMatrix*vec4(relative,0.);
    vec2 path=(delta.xy-gl_Position.xy*(delta.w/depth))*(.5/200.)*size/depth;
    // Approximate a 1/200 s exposure by an ellipse, with a pixel footprint
    // for small drops. Limit near-camera overdraw and conserve projected
    // coverage as the footprint spreads. Point coordinates run downwards.
    path*=inversesqrt(max(1.,dot(path,path)/36.));
    float width2=area+2.25;
    float length2=width2+dot(path,path);
    gl_PointSize=min(sqrt(length2),19.);
    crossTrack=vec2(path.y,path.x)*inversesqrt(width2);
    opacity*=area*inversesqrt(width2*length2);
    float light=clamp(.17+1.34*(p.y-world.y)+.27*j,0.,1.);
    drop=vec3(opacity*mix(1.,.138,clump),light,clump);
  }`;

export const sprayFragment=environment+`
  uniform vec2 size;
  varying vec3 drop;
  varying vec2 crossTrack;
  void main(){
    vec2 r=gl_PointCoord*2.-1.;
    float across=dot(r,crossTrack);
    float opacity=drop.x*(1.-smoothstep(.03,1.,dot(r,r)+across*across));
    float light=drop.y*(1.-drop.z*.27*r.y);
    vec3 colour=(.26+.2*light)*haze+.21*zenith+sunlight*(.14+.92*light);
    gl_FragColor=vec4(display(colour,gl_FragCoord.xy/size),opacity);
    #include <colorspace_fragment>
  }`;
