import {Matrix3,Vector3,Data3DTexture,RepeatWrapping,LinearMipmapLinearFilter,LinearFilter} from 'three';
import {noise} from '../../presentation/sea-noise.js';

import {cloudFloor,radius} from './site.js';
export {cloudFloor};
export const cloudCeiling=10800;

// Bake radial eddies on a torus. With Cartesian interpolation the four
// old octave grids shared the same extrema every 16 voxels: every cut
// through the bank revealed the same rows. There is no preferred axis
// or cell centre here. The kernel and its first two derivatives vanish
// at the boundary, including across all six repeating faces.
function opticalField(size){
  const values=new Float32Array(size**3);
  // A halo of wrapped indices avoids a remainder per kernel sample.
  const wrap=new Uint16Array(3*size);
  for(let i=0;i<wrap.length;i++)wrap[i]=i%size;
  let seed=3291,amplitude=1;
  function random(){
    seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
    return (seed>>>0)/4294967296;
  }
  for(const band of [5,11,21,37]){
    const r=size/band,inv=1/(r*r);
    for(let i=0;i<band**3;i++){
      const x=random()*size,y=random()*size,z=random()*size;
      const weight=random()<.5?-amplitude:amplitude;
      for(let k=Math.ceil(z-r);k<=z+r;k++){
        const slab=1-(k-z)*(k-z)*inv,row=wrap[k+size]*size;
        for(let j=Math.ceil(y-r);j<=y+r;j++){
          const chord=slab-(j-y)*(j-y)*inv;
          if(chord<=0)continue;
          const start=(row+wrap[j+size])*size;
          const span=r*Math.sqrt(chord);
          for(let u=Math.ceil(x-span);u<=x+span;u++){
            const t=chord-(u-x)*(u-x)*inv;
            values[start+wrap[u+size]]+=weight*t*t*t;
          }
        }
      }
    }
    amplitude*=.53;
  }
  // Match the optical distribution used to integrate unresolved detail.
  let sum=0,squares=0;
  for(let i=0;i<values.length;i++){sum+=values[i];squares+=values[i]*values[i];}
  const mean=sum/values.length,gain=50/Math.sqrt(squares/values.length-mean*mean);
  const bytes=new Uint8ClampedArray(values.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=138+(values[i]-mean)*gain;
  return new Uint8Array(bytes.buffer);
}

const opticalSize=80;
let optics;
// CPU-only workers have no use for the packed slope volume. Keep
// the cached bytes private across renderers, including after a reset.
export function opticalDensity(){
  return (optics??=opticalField(opticalSize)).slice();
}
export function cloudDetail(){
  const size=opticalSize,values=optics??=opticalField(size);
  // Carry outward optical slopes in GBA. Sample two voxels to either
  // side so the shortest ripples cannot dominate the gradient. Signed
  // differences (not unit normals) average to zero through the mips.
  // Keep the original R byte exactly, including where a slope clips.
  const packed=new Uint8ClampedArray(4*values.length);
  for(let i=0;i<values.length;i++)packed[4*i]=values[i];
  for(let axis=0,stride=1;axis<3;axis++,stride*=size){
    for(let i=0;i<values.length;i++){
      const u=Math.floor(i/stride)%size;
      const lo=i+(u<2?size-2:-2)*stride,hi=i+(u>=size-2?2-size:2)*stride;
      packed[4*i+1+axis]=128+values[lo]-values[hi];
    }
  }
  const density=new Data3DTexture(new Uint8Array(packed.buffer),size,size,size);
  density.wrapS=density.wrapT=density.wrapR=RepeatWrapping;
  density.generateMipmaps=true;
  density.magFilter=LinearFilter;
  density.minFilter=LinearMipmapLinearFilter;
  density.needsUpdate=true;
  return density;
}

// The textures store smooth basis functions, never a cloud map. Follow a
// single 3D position on the planet, including across chart seams and poles.
export function weatherField() {
  const size=64;
  const bytes=new Uint8ClampedArray(size**3*4);
  for(let i=0;i<4;i++){
    const data=noise(size,3,[5+i,11+i,23+i],11701+i*15971);
    for(let k=0;k<data.length;k++)bytes[4*k+i]=128+217*data[k];
  }
  const map=new Data3DTexture(new Uint8Array(bytes.buffer),size,size,size);
  map.wrapS=map.wrapT=map.wrapR=RepeatWrapping;
  map.generateMipmaps=true;
  map.minFilter=LinearMipmapLinearFilter;
  map.magFilter=LinearFilter;
  map.needsUpdate=true;
  return map;
}

const tuftPeriod=183;
// The skew vector of the global wind, in m/s at sea level. The
// cloud transport, spray and mixed layer all use this same field.
export function windAxisAt(t){
  const south=(3550/810)*Math.cos(t/810)+(620/241)*Math.cos(t/241);
  const tilt=(3550*Math.sin(t/810)+620*Math.sin(t/241))/radius;
  const east=14+(1950/970)*Math.cos(t/970);
  return [south,east*Math.sin(tilt),-east*Math.cos(tilt)];
}

// Mean rotation between two atmospheric instants. Integrating a linear
// current response this way also handles a paused or accelerated sky.
// Expand sin(tilt) and cos(tilt) to second order (|tilt| < .00066,
// error below 1 nm/s), then integrate the products of harmonics.
export function meanWindAxis(a,b){
  if(a===b)return windAxisAt(a);
  const t=(a+b)*.5,h=(b-a)*.5;
  const mean=(fn,w)=>fn(w*t)*(w*h===0?1:Math.sin(w*h)/(w*h));
  const zonal=(fn,w)=>14*mean(fn,w)+(.5*1950/970)*(mean(fn,w+1/970)+mean(fn,w-1/970));
  const s=1/810,r=1/241,u=3550/radius,v=620/radius;
  const cos=w=>zonal(Math.cos,w),east=cos(0);
  return [3550*s*mean(Math.cos,s)+620*r*mean(Math.cos,r),
    u*zonal(Math.sin,s)+v*zonal(Math.sin,r),
    -east+.25*(u*u*(east-cos(2*s))+v*v*(east-cos(2*r)))+.5*u*v*(cos(s-r)-cos(s+r))];
}

// Backtrace a moving pressure system across the date line and poles.
// Compute this once per simulation tick, in double precision. The camera,
// the water mirror and the underwater view share the same air mass.
export function atmosphere(){
  const tuftOrigin=new Vector3(),windRotation=new Vector3();
  const drift=new Matrix3(),transport=new Matrix3(),mixing=new Vector3(),shear=new Vector3();
  let time;
  return {
    uniforms:{windRotation:{value:windRotation},tuftOrigin:{value:tuftOrigin},transport:{value:transport},mixing:{value:mixing},shear:{value:shear}},
    // Velocity of the transported pressure field at a unit planetary
    // direction, in m/s at sea level. Differentiate the inverse drift:
    // the east rotation axis is itself tilted by the south rotation.
    windAt(x,y,z){
      const {x:south,y:wy,z:wz}=windRotation;
      return [wy*z-wz*y,wz*x-south*z,south*y-wy*x];
    },
    update(seconds,basis){
      const changed=time!==seconds;
      if(changed){
        time=seconds;
        windRotation.fromArray(windAxisAt(time));
        // Exact integrals of the zonal and cross-wind angular speeds.
        const east=(14*time+1950*Math.sin(time/970))/radius;
        const south=(3550*Math.sin(time/810)+620*Math.sin(time/241))/radius;
        const c=Math.cos(east),s=Math.sin(east),a=Math.cos(south),b=Math.sin(south);
        drift.set(c,-s*a,-s*b, s,c*a,c*b, 0,-b,a);
        // Moisture moves through the front. Wind shear deforms the
        // small eddies with altitude, with bounded relative excursion.
        mixing.set(920*Math.sin(time/592),-1410*Math.sin(time/683),535*Math.sin(time/385));
        shear.set(680*Math.sin(time/370),-205*Math.sin(time/249),414*Math.sin(time/558));
      }
      transport.multiplyMatrices(drift,basis);
      // Split the transported planet centre from local metre offsets.
      // Moving it a fraction of a metre per tick in float32 would make
      // the smallest eddies advance in jumps at orbital coordinates.
      const m=transport.elements;
      tuftOrigin.set(m[3]*radius%tuftPeriod,m[4]*radius%tuftPeriod,m[5]*radius%tuftPeriod);
      return changed;
    },
  };
}

const cloudFieldGLSL=/* glsl */`
uniform highp sampler3D weather;
uniform highp sampler3D cloudDensity;
uniform mat3 planetBasis;
uniform float cloudPixelAngle;
uniform mat3 transport;
uniform vec3 mixing,shear,tuftOrigin;
uniform vec4 stormCell,stormState;
uniform vec2 chargeSite;
const mat2 windAxis=mat2(.8,.6,-.6,.8);
const mat2 shearAxis=mat2(.385,-.923,.923,.385);
const float cloudR=6371000.;
const float cloudFloor=${cloudFloor}., cloudCeiling=${cloudCeiling}.;
// Two non-aligned frames. Each octave displaces the next in metres.
// The largest wavelength exceeds the diameter of the globe.
const mat3 flow=mat3(.36,.48,-.80,-.80,.60,0.,.48,.64,.60);
// A filtered displacement moves every smaller parcel underneath it.
// Only enter a coarser mip once its displaced children have faded out.
// In particular the 38 km transition starts above the last cell.
vec4 synoptic(vec3 p,float width,out float uplift,out float inflow){
  vec4 pressure=textureLod(weather,p/19710000.+vec3(.376,.591,.312),0.)-.5;
  vec3 q=flow*p+934000.*pressure.gba;
  vec4 air=textureLod(weather,q/vec3(9631000.,4130000.,5710000.)+.231,0.)-.5;
  vec3 bend=flow*(q+321000.*air.agr);
  float lod=max(0.,log2(width/38000.));
  vec4 front=textureLod(weather,bend/vec3(2063000.,964000.,1731000.),lod)-.5;
  float convergence=1.-smoothstep(.01,.17,abs(air.r+.36*pressure.g+.34*front.b));
  // Moist air supports coherent fronts. Behind them subsiding air
  // opens gaps wider than a single convective cell. The wind field
  // is planetary, so no change of lens can move a front.
  uplift=smoothstep(-.29,.2,air.b);
  float vapour=.420+.38*pressure.r+.39*air.b+.49*front.g+.155*convergence
              +uplift*(.21*front.g+.09*pressure.r-.028+.06*(convergence-.5));
  // Organise cells along the transported front. Its cross-flow also
  // bends the cell field below, so break up a deck on the same broad
  // scales rather than thinning every cell by the same amount.
  inflow=uplift*(.22*front.a+.13*air.a-.07*(1.-convergence));
  // Dry air entrained behind a front clears entire corridors between
  // banks. Its support is the unfiltered pressure and wind field, so
  // neither the camera footprint nor the optical noise can move a gap.
  float dry=smoothstep(.02,.31,pressure.a-.67*air.g+.29*pressure.r);
  vapour-=dry*(.235-.081*convergence);
  return vec4(43500.*front.rab+22900.*air.gba,vapour);
}
vec3 cloudProfile(float moisture,vec4 cell,vec4 vapour){
  moisture+=.58*cell.r+.18*vapour.g;
  float base=4780.+1860.*cell.g+1310.*vapour.a;
  // Saturated columns still have separate rising heads and sinking
  // shoulders. Use the transported updraft to shape the cap, before
  // sampling any of the optical octaves. Bound its depth at 5760 m.
  float growth=.66+.34*smoothstep(-.32,.32,cell.b+vapour.r);
  float depth=1300.+4460.*growth*smoothstep(.30,.87,moisture+.34*cell.a+.31*vapour.b);
  return vec3(moisture,base,min(depth,cloudCeiling-base));
}
float cellWeight(float width){
  // Keep the complete parcel through the descent. Begin integrating
  // out humidity only after the footprint reaches convective scales.
  float x=max(0.,width-3400.);
  return exp2(-x*x/880e6)*(1.-smoothstep(19000.,38000.,width));
}
float vapourWeight(float width){
  float x=max(0.,width-1600.);
  return exp2(-x*x/24e6)*(1.-smoothstep(10500.,15500.,width));
}
vec4 cloudBank(vec3 p,float width,float height,out vec3 bend){
  float uplift,inflow;
  vec4 system=synoptic(p,width,uplift,inflow);
  bend=vec3(0.);
  // Integrate unresolved humidity into its parent system. At orbital
  // scale a single pixel covers many convective cells.
  if(width>=38000.)return vec4(cloudProfile(system.w,vec4(0.),vec4(0.)),0.);
  // Stretch differently along and across moist fronts. Let the moving
  // pressure field also bend the phase, so the three wavelengths never
  // lock into a second grid. This displacement is in planetary metres.
  float humidFront=system.w+inflow;
  float dense=smoothstep(.35,.59,humidFront);
  vec3 turn=(flow*p.yzx)*vec3(.000042,.000066,.000038)+system.zxy*.00021;
  vec3 q=p+system.xyz+dense*vec3(9800.,12400.,17200.)*sin(turn);
  float lod=max(0.,2.*log2(width/17600.));
  vec4 cell=textureLod(weather,flow*q/vec3(337100.,175300.,236900.),lod)-.5;
  float resolved=cellWeight(width);
  vec4 filtered=cell*resolved;
  // Integrate this extra source of convective moisture along with
  // the cells. It must not alias into the orbital mean.
  // Dry tongues penetrate a saturated deck on the convective scale.
  // Integrate them out along with their parent cells at orbital range.
  float entrained=.23*dense*smoothstep(.025,.35,cell.b+.58*cell.a);
  float supply=system.w+inflow-entrained;
  system.w+=resolved*(inflow-entrained);
  vec4 vapour=vec4(0.);
  float lift=0.;
  if(width<15500.){
    float weight=vapourWeight(width);
    // UNORM vapour channels lie in [-.5,.5]. The top is monotone in
    // all channels even after clipping to the ceiling. At the opposite
    // extreme the base is 1310*weight lower. Allow a metre for rounding.
    vec3 upper=cloudProfile(system.w,filtered,vec4(.5*weight));
    if(height<upper.y-1310.*weight-1. || height>upper.y+upper.z+1.)
      return vec4(upper,0.); // already outside the profile in cloudMarch
    // Relative transport of moist air through the larger, slower
    // convective cells. Condensation and lift use the same local water
    // supply. A cloud can form or disperse while the front passes.
    // Sample the vapour at the parcel's height. A column projected
    // onto the reference sphere for the entire 7.65 km shell extrudes
    // its mask into walls when looking along the deck. Keep the 6.2 km
    // shadow anchor and tilt the plume with the local convergence.
    vec3 vertical=p/cloudR;
    vec3 u=q.zxy+16900.*cell.agr+mixing*(1.+.8*cell.b)
                +(6200.-height)*(vertical.zxy+1.24*cell.brg);
    vapour=textureLod(weather,u/vec3(53700.,69440.,39100.),0.)-.5;
    // Keep the 3D displacement in the unfiltered cloud frame. Only
    // the optical profile below changes with the angular footprint.
    vec3 raw=cloudProfile(supply,cell,vapour);
    // Develop the cap over its foot. A whole bank displaced by a
    // fixed horizontal vector per kilometre looked combed from above.
    lift=700.+430.*((height-raw.y)/raw.z-.5)+2050.*(cell.b+.42*vapour.r);
    // Break the lattice of the optical volume through two independent
    // displacements. Both inputs are unfiltered here. Their mips only
    // change once the entire optical octave is unresolved.
    // Tilt growing plumes through the layer. The same displacement
    // applies to every ray through this parcel, including the mirror.
    // Only horizontal drift leans the column. Bound displacement
    // through the depth of a cell so that the updraft stays connected.
    vec3 wind=system.xyz*.000015+.31*cell.agr;
    vec3 incline=wind-vertical*dot(vertical,wind);
    // Even subsiding air carries eddies. Letting their displacement go
    // to zero exposes the 3D texture's exact period on tangent views.
    vec3 eddies=mix(-cell.rgb,cell.brg,uplift);
    // Opaque banks can hide repetition in transmission while revealing
    // the optical period in the sunward gradient. Deflect the optical
    // frame across the updraft too, including a fourth independent cell
    // channel. Both displacements use unfiltered, transported parcels.
    bend=8800.*eddies+dense*(1700.*eddies+6900.*cell.gra)
        +vec3(3100.,2600.,3500.)*vapour.agr+uplift*(height-6200.)*incline;
    vapour*=weight;
  }
  return vec4(cloudProfile(system.w,filtered,vapour),lift);
}

// Resolve the buoyant head over the transported cell. Near the level
// of neutral buoyancy the plume diverges and spreads downwind into an
// anvil. The original columns still drive all bulk precipitation.
vec3 stormProfile(vec3 bank,vec2 point,float altitude){
  if(stormState.x<=.001)return bank;
  vec2 d=point-stormCell.xy;
  float r=length(d);
  if(r>93000.)return bank;
  float cap=min(cloudCeiling,stormCell.w+1300.);
  float lift=smoothstep(stormCell.z,cap,altitude);
  float hood=smoothstep(cap-2100.,cap-780.,altitude);
  vec2 wind=normalize(vec2(1.,.24)+shear.xz*.0005);
  vec2 q=d-wind*lift*(920.+4800.*hood);
  float core=length(q-.42*hood*wind*dot(wind,q));
  float plume=stormState.x*(1.-smoothstep(1850.+hood*2700.,4200.+hood*3300.,core));
  vec3 tower=vec3(max(bank.x,.86),stormCell.z,cap-stormCell.z);
  bank=mix(bank,tower,plume);
  // A warm-ocean vortex clears the eye by subsidence. Accumulate
  // condensate on the eyewall and two converging spiral rainbands.
  if(stormState.z>.01){
    float angle=atan(d.y,d.x+.001);
    float phase=2.*angle+sign(stormState.w)*6.8*log(1.+r/9500.)+stormState.w*2.;
    float band=smoothstep(.04,.96,sin(phase+.25*sin(5.*angle+.00038*r)));
    float ring=r+720.*sin(3.*angle+stormState.w)+420.*sin(7.*angle-.00021*r)+2200.*(bank.x-.52);
    float wall=smoothstep(7300.,15500.,ring)*(1.-smoothstep(18000.,27500.,ring));
    float cover=smoothstep(7100.,13100.,ring);
    float factor=stormState.z*(1.-smoothstep(48000.,92000.,r));
    // Thick broken cloud fills the inner spiral, with open sea
    // progressively visible between the outer rain bands.
    float shield=(1.-smoothstep(18000.,53000.,r))*(.21+.18*bank.x);
    float water=cover*(.19+.52*band+.26*bank.x+shield)+.48*wall;
    bank=mix(bank,vec3(water,stormCell.z,cap-stormCell.z-1250.*(1.-wall)),factor);
  }
  return bank;
}

`;

// Intersect the sunlight ray at a representative condensation height.
// This is a soft estimate of the interrupted beam at terrain vertices,
// independent of the screen and of the view direction. Only the broad
// moisture and optical fields contribute at this sampling frequency.
export const weatherShadeGLSL=/* glsl */`
float weatherShade(vec3 point,float altitude,float clearance){
  float activeBand=smoothstep(cloudFloor,5700.,clearance)*(1.-smoothstep(180000.,570000.,clearance));
  if(activeBand<=0.)return 0.;
  vec3 up=normalize(point+vec3(0.,cloudR,0.));
  float mu=dot(up,sun);
  float bed=max(0.,altitude);
  if(mu<=.08||bed>=6200.)return 0.;
  float b=(cloudR+bed)*mu;
  float k=(6200.-bed)*(2.*cloudR+6200.+bed);
  float t=k/(sqrt(b*b+k)+b);
  vec3 p=transport*((cloudR+bed)*up+t*sun);
  vec3 bend;
  vec4 bank=cloudBank(p*(cloudR/(cloudR+6200.)),680.,6200.,bend);
  if(stormState.x>.001)bank.xyz=stormProfile(bank.xyz,point.xz+t*sun.xz,6200.);
  vec3 uvw=flow*(p+bend+vec3(.94,-.33,.27)*bank.a)/vec3(18670.,13710.,16190.);
  float mass=textureLod(cloudDensity,uvw,2.).r-.5;
  float cover=smoothstep(.29,.77,bank.r+.41*mass);
  return cover*activeBand*smoothstep(.08,.3,mu)*smoothstep(0.,2100.,6200.-bed);
}
`;

export const weatherShadowGLSL=cloudFieldGLSL+'uniform vec3 sun;\n'+weatherShadeGLSL;
export const weatherGLSL=cloudFieldGLSL+/* glsl */`
// Solve |eye + t ray| = R + h without subtracting two squared radii.
// Clip to the foreground segment of the shell and the actual terrain.
// Tangent and horizontal rays use the same path as vertical rays.
vec2 cloudInterval(vec3 eye,vec3 ray,bool downward){
  float b=dot(eye,ray)+cloudR*ray.y;
  float k=dot(eye.xz,eye.xz);
  float outer=(cloudCeiling-eye.y)*(2.*cloudR+cloudCeiling+eye.y)-k;
  float inner=(cloudFloor-eye.y)*(2.*cloudR+cloudFloor+eye.y)-k;
  if(b*b+outer<=0.)return vec2(0.);
  float r=sqrt(b*b+outer);
  float begin=b<0.?-outer/(r-b):-b-r,end=b>0.?outer/(r+b):r-b;
  if(b*b+inner>0.){
    float s=sqrt(b*b+inner);
    if(downward)end=b<0.?-inner/(s-b):-b-s;
    else begin=b>0.?inner/(s+b):s-b;
  }
  return vec2(begin,end);
}

// The optical field is 80³. Past mip 3 there are fewer than two samples
// per fundamental wave, and the 5 -> 2 reduction shifts its phase.
// Fade that last resolved octave to the volume mean (0.540985) instead.
const float cloudMean=.040985;
const float lastCloudLod=5.75;
const vec4 meanEddy=vec4(cloudMean,0.,0.,0.);
vec4 cloudOpticalNoise(vec3 uv,float lod){
  vec4 v=textureLod(cloudDensity,uv,min(lod,3.))-vec4(.5,vec3(128./255.));
  return mix(v,meanEddy,smoothstep(2.25,lastCloudLod,lod));
}

// Peak-normalised Henyey-Greenstein lobe for forward scattering. The
// eye ray points into the scene, so looking at the sun gives cosine 1.
float cloudPhase(float cosine){
  const float g=.78;
  const float peak=(1.-g)*(1.-g);
  float q=peak/(peak+2.*g*(1.-clamp(cosine,-1.,1.)));
  return q*sqrt(q);
}

// At altitude h the tangent to the planet lies below the local horizon
// by sin(dip) = sqrt(h(2R+h))/(R+h). Approximate the visible fraction
// of the solar disc over its 0.266 degree angular radius. Reduce the
// atmospheric path correction to zero away from the grazing regime.
vec3 cloudSun(float mu,float height){
  float dip=sqrt(height*(2.*cloudR+height))/(cloudR+height);
  float visible=smoothstep(-.00465,.00465,mu+dip);
  return visible*(1.-solarEclipse)*daySolar(mu+dip*(1.-smoothstep(0.,.18,mu)));
}

float cloudEnvelope(float h){
  return smoothstep(0.,.24,h)*(1.-smoothstep(.44,1.,h));
}

// Integrate a segment of the weather shell. All path lengths are in
// metres relative to start. A negative entry places the eye inside.
vec4 cloudMarch(vec3 ray,vec3 start,float entry,float span,float limit,bool downward,float steep){
  float front=max(0.,-entry);
  vec3 axis=transport*ray;
  vec3 origin=transport*(start+vec3(0.,cloudR,0.));
  // Ray lengths and angular footprint are independent of the wind.
  float incidence=abs(dot(normalize(start+vec3(0.,cloudR,0.)),ray));
  // The grazing footprint grows along the radial projection. Use the
  // equivalent square area, bounded where the ray grazes the limb.
  float obliquity=inversesqrt(max(.05,incidence));
  // The footprint cannot shrink after entry. Both weight functions
  // decrease, so bound the entire column once before sampling weather.
  // UNORM channels displace the 4780 m base by at most half of 1860
  // and 1310 m. The deepest profile is 5760 m. Keep a metre of guard.
  float firstWidth=obliquity*cloudPixelAngle*max(0.,entry);
  float spread=1586.;
  if(firstWidth>=1000.)spread=1.+930.*cellWeight(firstWidth)+655.*vapourWeight(firstWidth);
  float lowest=4780.-spread,highest=min(cloudCeiling,10540.+spread);
  // Push the solar direction through the same anisotropic changes
  // of basis as each optical octave, once per ray. Gradients point
  // out of the denser parcel, towards the illuminated face.
  vec3 sunMass=normalize(flow*(transport*sun)/vec3(18670.,13710.,16190.));
  vec3 sunDetail=normalize(flow*sunMass.yzx*vec3(3.41,4.33,3.83));
  vec3 sunEdge=normalize(flow*sunDetail.zxy*vec3(3.82,3.37,4.27));
  vec3 sunTuft=transport*sun;
  float phase=cloudPhase(dot(ray,sun));
  // From above intersect fixed planetary altitudes. Equal distances from
  // the top along each ray would curve the samples around the viewing
  // axis and sweep concentric rings across the eye during descent.
  // Keep the expanding distance schedule only near the limb, where
  // the ray may never reach the bottom of the weather layer.
  float radius=cloudR+(downward?cloudCeiling:cloudFloor);
  float b=radius*incidence;
  float dh=(downward?-1.:1.)*(cloudCeiling-cloudFloor)/36.;
  // Keep the 76 km horizon reach, but spend more samples nearby on
  // shorter oblique paths. A 1/incidence step law would recreate the
  // fixed altitude sheets. Use a gentle slope with zero derivative at
  // the tangent, independent of terrain, zoom and the far clip.
  float reach=76000.*(1.-.92*(sqrt(.01+incidence*incidence)-.1));
  float growth=(reach-36.*124.)/(36.*36.*36.*36.);
  // Seen from below, fixed heights stretch each eddy into horizontal
  // stripes. At incidence m the slant range is about h/m. Space nodes
  // geometrically in h/m^.82, retaining a little foreshortening. Phase
  // is fixed by the ray's intersection with the shell, never the lens.
  // One interval is reserved for clipping the first and last steps.
  const float stepLog=log2(cloudCeiling/cloudFloor)/35.;
  float node=cloudFloor;
  if(!downward)node*=exp2(fract(.82*log2(max(.01,incidence))/stepLog)*stepLog);
  // Distant pixels already filter out small cells. Crossfade to the
  // nested trapezoid rule (even nodes only) without moving any nodes.
  // Never decimate a column cut by the lens or by terrain.
  float coarse=steep*smoothstep(450.,1600.,cloudPixelAngle*max(0.,entry))
                    *smoothstep(0.,1000.,limit-span);
  limit=min(limit,span);
  // The lens can face the nightside while the limb is sunlit. Evaluate
  // the air colour near the visible cloud, never at the landing site.
  vec3 airPoint=start+vec3(0.,cloudR,0.)+ray*(front+min(12000.,.5*(span-front)));
  vec3 haze=dayHorizonAt(ray,dot(sun,normalize(airPoint)));
  float extinction=.000019/(1.+clamp(cameraPosition.y,0.,25000.)*.00013);
  float baseAir=min(entry,31000./max(.11,incidence));
  vec4 result=vec4(0.,0.,0.,1.);
  vec3 through=vec3(0.);
  const float extinctionCloud=.00155;
  float previous=0.,carry=0.,lastWidth=0.;

  for(int i=0;i<36;i++){
    float t=float(i+1);
    if(previous>=limit && carry<=0.)break;
    float next=min(span,t*(124.+growth*t*t*t));
    if(steep>0.){
      // Rationalised sphere intersection, avoiding cancellation over
      // the few metres that separate the lens from a sample plane.
      float rise=downward?t*dh:node-cloudFloor;
      node*=exp2(stepLog);
      float k=rise*(2.*radius+rise);
      float layer=abs(k)/(b+sqrt(b*b+k));
      next=mix(next,i==35?span:layer,steep);
    }
    float along=previous;
    float width=next-along;
    // Both halves of this basis function contribute. A short last
    // interval must not suddenly restore the finest optical mip.
    float support=.5*(width+lastWidth);
    lastWidth=width;
    previous=next;
    if(next<=front)continue;
    // Integrate the linear density between fixed neighbouring samples.
    // Only the part in front of the lens and before the terrain counts.
    // Split its length at the clipped centroid, carrying the far weight
    // over to the next sample. No sample follows the moving clip plane.
    vec2 ends=clamp(vec2(front,limit)-along,0.,width);
    float visible=ends.y-ends.x;
    float farWeight=visible*.5*(ends.x+ends.y)/max(width,.001);
    float ds=(carry+visible-farWeight)*(1.+((i%2==0)?coarse:-coarse));
    carry=farWeight;
    if(ds<=0.)continue;
    vec3 local=start+ray*along;
    float height=(2.*cloudR*local.y+dot(local,local))/(cloudR+length(local+vec3(0.,cloudR,0.)));
    if(height<lowest || height>=highest)continue;
    vec3 position=origin+axis*along;
    vec3 p=normalize(position)*cloudR;
    // The projected pixel can be tiny even when an oblique sample
    // spans kilometres. Filter unresolved eddies along that support.
    float axial=support*mix(.109,.32,smoothstep(250.,1350.,support));
    float distanceRay=max(0.,entry+along);
    float angular=cloudPixelAngle*distanceRay;
    float footprint=max(1.,max(obliquity*angular,axial));
    // With no resolved vapour the cell can move the base by at
    // most 930 m. Beyond the last cell the profile is bounded exactly.
    if(footprint>=15500. && height<3850.)continue;
    if(footprint>=38000. && (height<4780. || height>=10540.))continue;
    vec3 bend;
    vec4 bank=cloudBank(p,footprint,height,bend);
    if(stormState.x>.001)bank.xyz=stormProfile(bank.xyz,local.xz,height);
    float h=(height-bank.y)/bank.z;
    if(h<=0. || h>=1.)continue;
    float profile=cloudEnvelope(h);
    // The condensation smoothstep can only reduce this upper bound.
    const float minDensity=.001;
    if(profile<minDensity)continue;
    // At the last mip the whole octave is constant. Do not construct
    // the displaced coordinates of that octave or any finer ones.
    float largeLod=max(0.,log2(footprint/210.));
    vec3 uvw=vec3(0.);
    vec4 mass=meanEddy,detail=meanEddy,edge=meanEddy;
    if(largeLod<lastCloudLod){
      // The horizontal warp shortens eddies across a front. Increase
      // the vertical frequency as well to avoid stretched streaks.
      vec3 lifted=position-p*((height-6200.)*(.12/cloudR))+bend+vec3(.94,-.33,.27)*bank.a
                       +shear*((height-6200.)/3200.);
      uvw=flow*lifted/vec3(18670.,13710.,16190.);
      mass=cloudOpticalNoise(uvw,largeLod);
    }
    float bulk=bank.r-.5298+.29*mass.r+.24*(profile-.69);
    // The last fine octave vanishes by 3445 m. Above this width
    // both fine contributions are constant, .245 * cloudMean.
    if(bulk<-.207)continue;
    if(largeLod<lastCloudLod){
      float fineLod=max(0.,log2(footprint/64.));
      if(fineLod<lastCloudLod){
        vec3 detailUV=flow*uvw.yzx*vec3(3.41,4.33,3.83);
        detail=cloudOpticalNoise(detailUV,fineLod);
        float edgeLod=max(0.,log2(footprint/21.));
        if(edgeLod<lastCloudLod){
          vec3 curl=flow*detailUV.zxy*vec3(3.82,3.37,4.27)+.000025*bank.a;
          edge=cloudOpticalNoise(curl,edgeLod);
        }
      }
    }
    // Preserve the mean of the optical octaves. Only add the wider
    // humidity distribution once the physical cells lose resolution.
    float sigma=.037*smoothstep(.35,5.,largeLod)+.117*smoothstep(2100.,18900.,footprint);
    float density=smoothstep(-.037-sigma,.117+sigma,bulk+.169*detail.r+.076*edge.r)*profile;
    if(density<minDensity)continue;
    // Differences emphasise shorter waves than the condensate itself.
    // On oblique rays a long integration interval must not light a
    // whole slice with a single narrow crest. Average the finest
    // slopes first, leaving transmission and all sample nodes intact.
    float resolved=1.-smoothstep(230.,600.,support);
    float facing=dot(mass.gba,sunMass)*(1.-.55*smoothstep(480.,1300.,support));
    float flanks=(.18+.76*resolved)*dot(detail.gba,sunDetail)
                +.49*resolved*resolved*dot(edge.gba,sunEdge);
    // Use the physical vertical here, not the wind-advected coordinates.
    float mu=dot(sun,local+vec3(0.,cloudR,0.))/(cloudR+height);
    vec3 solar=cloudSun(mu,height);
    // The central difference spans about 800 m on the broad octave.
    // Extrapolate over the first 690 m, relaxing towards the mean on
    // the other side. Small eddies shade their flanks locally, without
    // projecting a 50 m tuft through the entire depth of a cloud.
    float shoulder=cloudEnvelope(h+690.*mu/bank.z);
    float light=mix(mass.r,cloudMean,.23)-.82*facing;
    float sunBulk=bank.r-.5298+.29*light+.245*cloudMean+.24*(shoulder-.69);
    float sunDensity=shoulder*smoothstep(-.037-sigma,.117+sigma,sunBulk);
    float path=(1.-h)*bank.z/max(.22,mu);
    float column=.5*min(690.,path)*(density+sunDensity)+.58*max(0.,path-690.)*sunDensity;
    float beam=exp(-extinctionCloud*column);
    // The diffuse sky fades through twilight even after the disc sets.
    float sky=smoothstep(-.16,.22,mu);
    // The bright circumsolar sky has a wider penumbra than the
    // disc. Local exposure therefore still shapes the shaded side
    // of a tower when the direct beam is nearly extinguished.
    // A long quadrature interval blurs along the ray, not across it.
    // The projected width of a pixel is much smaller in a nearby bank.
    // Resolve the lighting of its turbulent edges separately, retaining
    // the clipped optical mass and the same fixed nodes on every ray.
    float slope=facing+flanks;
    #if !defined(GLOBE) && !defined(REGIONAL)
    float close=(1.-smoothstep(1000.,4200.,distanceRay))*
                (1.-smoothstep(6.,21.,angular))*(1.-smoothstep(310.,610.,support));
    if(close>0.){
      // Tiny eddies travel with the air but deform much less than a
      // kilometre-wide billow. Cascading its entire displacement into
      // the fine octave would stretch it into the very same streaks.
      // Two already sampled, non-aligned slopes displace the fine
      // eddies by metres, breaking the small volume's repetition.
      vec3 offset=.11*bend+.18*mixing+25.*detail.gba+6.*edge.abg;
      vec3 tuftUV=(tuftOrigin+transport*local+offset)/${tuftPeriod}.;
      float lod=max(0.,log2(max(1.,angular)/2.3));
      vec4 tuft=cloudOpticalNoise(tuftUV,lod);
      float side=dot(tuft.gba,sunTuft);
      // The first hundred metres subtend almost the entire frame.
      // Let the diffuse radiance survive there, but do not project one
      // broad, directional shoulder across the whole field of view.
      float broad=smoothstep(300.,2450.,distanceRay);
      float small=dot(edge.gba,sunEdge);
      float localSlope=mix(.10,1.,broad)*slope+
          (1.-.62*broad)*(.46*small+.87*side+.32*(tuft.r-cloudMean));
      slope=mix(slope,localSlope,close);
    }
    #endif
    float fill=sat(.05+.27*h+.14*detail.r+.07*edge.r-.19*density+.43*slope*sky);
    vec3 cloud=mix(vec3(.003,.006,.014)+moonlight*vec3(.012,.018,.032),
                   (vec3(.057,.097,.166)+fill)*dayScatter(),sky);
    float exposure=smoothstep(-.19,.25,slope+.065*mu*h);
    cloud+=solar*vec3(.74,.82,.92)*beam*(.055+1.13*exposure);
    // Embedded discharge illuminates both sides of the cloud. The
    // remaining optical path still attenuates the scattered radiance.
    if(stormState.y>.001){
      // Diffusion along the channel within the ice layer. The nearer
      // corrugated cloud faces screen the source even at night. Use
      // the same eddies and optical depth as the sunlit cloud.
      vec2 root=mix(stormCell.xy,chargeSite,.72);
      vec2 branch=chargeSite-root;
      vec2 q=local.xz-root+330.*bend.xz*.001+540.*mass.ga;
      float foot=clamp(dot(q,branch)/max(1.,dot(branch,branch)),0.,1.);
      vec3 gap=vec3(q-branch*foot,height-mix(stormCell.w-950.,stormCell.w,foot));
      float relief=clamp(.65+1.6*(mass.r-cloudMean)+1.4*(detail.r-cloudMean)
                         +.73*(edge.r-cloudMean)-.7*slope,.08,1.7);
      float depth=length(gap)*(.00024+.00045*density+.00018*mass.r);
      cloud+=vec3(.47,.67,1.)*(stormState.y*relief*exp(-depth));
    }
    float distanceEye=max(0.,baseAir+along);
    float air=exp(-distanceEye*extinction);
    cloud=mix(haze,cloud,air);
    float tau=density*ds*extinctionCloud;
    float opacity=1.-exp(-tau);
    through+=solar*(air*tau);
    result.rgb+=result.a*opacity*cloud;
    result.a*=1.-opacity;
    if(result.a<.008)break;
  }
  // In the forward limit the paths to the eye and to the sun form one
  // column: exp(-tau_eye) * exp(-tau_sun) = T. The scattered beam thus
  // peaks at optical depth one, vanishing in gaps and behind dense banks.
  // Suppress the truncated tail continuously at the early-out threshold.
  result.rgb+=through*(1.35*phase*result.a*smoothstep(.008,.045,result.a));
  return result;
}

// Return premultiplied in-scattering and remaining transmittance.
// Concentrate samples near the eye for long grazing paths. Both the
// occlusion distance and the extrapolated solar path use metres.
vec4 cloudLayer(vec3 ray,float distanceLimit) {
  // Keep the quadrature fixed to the *shell*, even as the camera
  // approaches and terrain refines. Clip sample lengths, never rescale
  // the weather to the length of the visible segment.
  // Rebase steep orbital rays at the tangent plane before intersecting
  // the shell. Its metre-scale thickness survives even at 13,500 km.
  vec3 eye=cameraPosition;
  bool downward=dot(eye,ray)+cloudR*ray.y<0.;
  float offset=0.;
  if(abs(ray.y)>.25){
    offset=(cloudCeiling-eye.y)/ray.y;
    eye=vec3(eye.x+offset*ray.x,cloudCeiling,eye.z+offset*ray.z);
  }
  vec2 path=cloudInterval(eye,ray,downward);
  float span=path.y-path.x;
  float entry=path.x+offset;
  float front=max(0.,-entry);
  float limit=distanceLimit-entry;
  const vec4 clearAir=vec4(0.,0.,0.,1.);
  if(min(span,limit)<=front)return clearAir;
  vec3 start=eye+path.x*ray;
  float incidence=abs(dot(normalize(start+vec3(0.,cloudR,0.)),ray));
  #if defined(GLOBE) || defined(REGIONAL)
  // Both terrain passes start above 155 km. The visible shell is
  // always in front of this eye (front == 0), even at the limb.
  // Avoid compiling a second copy of the marcher for an in-cloud eye.
  return cloudMarch(ray,start,entry,span,limit,true,smoothstep(.055,.32,incidence));
  #else
  // Near the horizon the part of the shell behind the eye can be
  // hundreds of km long. Begin the short grazing steps at the lens.
  // Blend the two integrals in the overlap, never slide the distant
  // altitude samples towards the camera as the view turns.
  float grazing=(1.-smoothstep(.60,.70,incidence))*smoothstep(0.,1200.,front);
  vec4 column=clearAir;
  if(grazing<1.){
    float steep=downward?smoothstep(.055,.32,incidence):1.;
    column=cloudMarch(ray,start,entry,span,limit,downward,steep);
  }
  if(grazing<=0.)return column;
  vec4 nearAir=cloudMarch(ray,cameraPosition,0.,span-front,limit-front,downward,0.);
  return mix(column,nearAir,grazing);
  #endif
}
`;
