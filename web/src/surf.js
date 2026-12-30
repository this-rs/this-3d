import {oceanGLSL,boundedSpectrum} from './ocean.js';
import {createBreakers} from './breakers.js';

// A pair of transported eddies resolved even between bed samples.
// Each mode is a stream function, so its velocity is perpendicular to
// its wave vector. Energy comes from bottom shear and spilling waves.
const modes=[[.53,.81,.74,0],[-1.42,.37,-1.23,1.81],[.22,-2.36,1.48,4.2]];
function swirl(x,z,t,amplitude,s){
  for(const [a,b,speed,phase] of modes){
    const v=amplitude*Math.cos(a*x+b*z-speed*t+phase)/(a*a+b*b);
    s.currentX-=v*b;
    s.currentZ+=v*a;
  }
}
function eddy([a,b,speed,phase]){
  const n=a*a+b*b;
  return 'vec2('+(-b/n).toFixed(8)+','+(a/n).toFixed(8)+')*cos(dot(p,vec2('+a+','+b+'))-('+speed+')*seconds+'+phase.toFixed(2)+')';
}

// The incident wave is the Nadir packet. Shoaling increases the crest
// near a bank, then a depth-limited roller dissipates its excess energy.
// The limiter is differentiable in both surface and bed height.
const smooth=a=>a<=0?0:a>=1?1:a*a*(3-2*a);
export function createSurf(state,spec,flow,coast){
  const wind=(spec.windDirection??0)*Math.PI/180;
  const axis=spec.windDirection===undefined?flow.axis:[-Math.cos(wind),-Math.sin(wind)];
  const spectrum=boundedSpectrum(state,spec,{axis,sample:flow.sample});
  const span=Math.max(...(spec.size??[20,20]))/(spec.segments??64);
  const surf=shoreSpectrum(spectrum,coast,{axis,sample:flow.sample},span);
  surf.breakers=createBreakers({...surf},spec.size??[20,20]);
  // One bounded cache per sheet for all contacts, including predicted
  // physics steps. Retain only the vertices visited at this instant.
  let stamp;
  const vertices=new Map(),stride=(spec.segments??64)+1;
  surf.vertex=(i,j,x,z,time)=>{
    if(time!==stamp){
      vertices.clear();
      stamp=time;
    }
    const key=i+j*stride;
    let s=vertices.get(key);
    if(!s)vertices.set(key,s=surf.sample(x,z,time));
    return s;
  };
  return surf;
}

export function shoreSpectrum(spectrum,coast,flow,span=0){
  const {axis}=flow,{height,params:[,k]}=spectrum;
  const bed={},current={};
  function sample(x,z,time,water,footprint=span,probe){
    if(!coast)return spectrum.sample(x,z,time,water,footprint,!!probe);
    const s=spectrum.sample(x,z,time,probe?water:undefined,footprint,!!probe);
    if(!probe)coast.sampleBed(x,z,bed);
    const {depth,slopeX,slopeZ,shear}=probe||bed;
    const d=Math.max(.08,depth),a=Math.max(0,Math.min(1,1-d*k/1.6));
    const shoal=1+.22*smooth(a);
    const h=s.wave*shoal,ratio=h/(.39*d);
    // Match open water continuously beyond the moving near-bed layer.
    const fade=Math.max(0,Math.min(1,(12-d)/5)),weight=smooth(fade);
    const cap=1/Math.sqrt(1+ratio*ratio);
    const scale=1+weight*(shoal*cap-1);
    if(probe){
      s.wave*=scale;
      s.breaking=weight*smooth((height/d-.42)/.46);
      return s;
    }
    const gain=1+weight*(shoal*cap**3-1);
    const dd=depth<=.08?0:weight*cap**3*(h*ratio*ratio/d-1.32*s.wave*a*(1-a)*k/1.6)
      -1.2*fade*(1-fade)*(h*cap-s.wave);
    s.heaveSpeed=s.heaveSpeed*scale-weight*s.heave*shoal**3*s.wave*s.vertical*cap**3/(.39*d)**2;
    s.wave*=scale;
    s.heave*=scale;
    s.slopeX=s.slopeX*gain-dd*slopeX;
    s.slopeZ=s.slopeZ*gain-dd*slopeZ;
    s.vertical*=gain;
    const incident=flow.sample(time);
    coast.sample(x,z,incident,current);
    const broken=weight*smooth((height/d-.42)/.46);
    // Stokes transport into the shoal is balanced by undertow.
    // The local bed turns an oblique bore into a longshore stream.
    const norm=Math.max(.08,Math.hypot(slopeX,slopeZ));
    const nx=slopeX/norm,nz=slopeZ/norm;
    const approach=Math.max(0,axis[0]*nx+axis[1]*nz);
    const wet=smooth(depth/.45),speed=broken*Math.sqrt(9.81*d)*wet;
    const along=.19*approach*speed*(axis[1]*nx-axis[0]*nz);
    const surge=speed*(.37*s.wave/d-.06*approach);
    const orbit=wet*(1+weight*(Math.min(1.38,1/Math.sqrt(Math.max(.45,Math.tanh(k*d))))-1));
    const u=s.currentX-s.driftX,v=s.currentZ-s.driftZ;
    const normal=(u*nx+v*nz)*broken*.76;
    s.driftX=current.currentX-along*nz-.06*speed*approach*nx;
    s.driftZ=current.currentZ+along*nx-.06*speed*approach*nz;
    s.currentX=current.currentX+orbit*(u-normal*nx)-along*nz+surge*nx;
    s.currentZ=current.currentZ+orbit*(v-normal*nz)+along*nx+surge*nz;
    const energy=.12*wet*shear*Math.sqrt(9.81*d)*Math.min(1,height/d);
    swirl(x-incident.offsetX,z-incident.offsetZ,time,energy,s);
    s.breaking=broken;
    s.shear=shear;
    if(!water)return s;
    for(const key of ['wave','slopeX','slopeZ','vertical','currentX','currentZ'])
      s[key]+=water[key]??0;
    return Object.assign(water,s);
  }
  return {...spectrum,axis,span,sample,coast};
}

export const surfGLSL=/* glsl */`
#ifndef OCEAN_PACKETS
#define OCEAN_PACKETS
uniform float seconds;
${oceanGLSL}
#endif
uniform vec4 surfChart; // inverse extents, mesh step, Hs
uniform highp sampler2D surfBed;
uniform highp sampler2D surfResponse;
vec2 surfEddy(vec2 p,vec4 bed){
  float d=max(.08,bed.x);
  float energy=.12*smoothstep(0.,.45,bed.x)*bed.w*sqrt(9.81*d)*min(1.,surfChart.w/d);
  return energy*(${modes.map(eddy).join('+')});
}
vec4 surfDepth(vec2 p){
  vec2 uv=p*surfChart.xy+.5;
  if(surfChart.x<=0.||any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))return vec4(30.,0.,0.,0.);
  return textureLod(surfBed,uv,0.);
}
vec4 spill(vec4 s,vec4 bed,out float loss){
  float d=max(.08,bed.x),k=oceanParams.y;
  float a=clamp(1.-d*k/1.6,0.,1.);
  float shoal=1.+.22*a*a*(3.-2.*a);
  float h=s.z*shoal,r=h/(.39*d);
  float cap=inversesqrt(1.+r*r);
  float grad=h*r*r/d-1.32*s.z*a*(1.-a)*k/1.6;
  float fade=clamp((12.-d)/5.,0.,1.),weight=fade*fade*(3.-2.*fade);
  loss=weight*smoothstep(.42,.88,surfChart.w/d);
  float dd=bed.x<=.08?0.:weight*grad*cap*cap*cap-1.2*fade*(1.-fade)*(h*cap-s.z);
  return vec4(s.xy*mix(1.,shoal*cap*cap*cap,weight)+bed.yz*dd,mix(s.z,h*cap,weight),s.w);
}
vec4 surfWave(vec2 p,float span,out vec3 past,out vec2 orbit,out vec4 bed,out float loss){
  vec4 s=oceanWave(p,span,past,orbit);
  bed=surfDepth(p);
  loss=0.;
  return surfChart.x>0.?spill(s,bed,loss):s;
}
`;

export const surfDriftGLSL=/* glsl */`
void surfDrift(vec2 p,vec4 waves,vec3 past,vec2 orbit,vec4 bed,float loss,
               vec2 velocity,out vec2 eddy,out float roller){
  eddy = vec2(0.);
  roller = 0.;
  if (loss > 0. || bed.w > .001) {
    // The pressure solve redirects the current around reefs. Backtrace
    // the surface air for its lifetime, never by the full age of the sea.
    mat2 response = mat2(textureLod(surfResponse, p * surfChart.xy + .5, 0.));
    vec2 along = vec2(-bed.z,bed.y) / max(.08,length(bed.yz));
    vec2 flow = response * velocity + surfEddy(p - oceanChart.zw, bed);
    float reach = clamp(surfChart.w / max(.3,bed.x),0.,1.);
    float front = smoothstep(-.05,.14,max(waves.w,.6*past.x));
    roller = loss*(.29+.71*front) + .43*bed.w*reach;
    vec2 q = p - orbit - oceanChart.zw;
    vec2 curl = vec2(seaNoise(q*.23+seconds*.07),seaNoise(.14*q.yx-seconds*.11))-.5;
    eddy = 2.4*(flow-velocity)+roller*(2.1*curl+along*dot(along,oceanChart.xy));
  }
}
`;
