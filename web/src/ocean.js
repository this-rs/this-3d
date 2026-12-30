// Same bounded cubic modulation as Nadir's short gravity packets.
// Bend each carrier separately across its front. In the surface drift
// frame the deformation is constant over a bubble's backtrace, so the
// three history rotations remain exact.
export const packetBend=1.72;
const bend=packetBend,along=.021,across=.048;
export function packetCurve(kx,kz,phase){
  return [along*kx-across*kz,along*kz+across*kx,phase,warp(phase)];
}
function warp(phase){
  const r=2*(phase-Math.floor(phase))-1,v=2*Math.abs(r)-1;
  return bend*v*(1.5-.5*v*v);
}

// A broad, divergence-free first-order displacement of each packet.
// Incommensurate eddies span several hundred metres in a storm. They
// bend the groups as a whole, independently of the shorter crest warp.
// The deformation follows the mean parcel, preserving the history taps.
const eddies=[
  [.117,.203,2.4,1.52],[-.276,.091,1.5,4.46],[.299,-.347,.76,1.73],
  [.516,.172,.41,4.16],[.029,.694,.31,1.08],
].map(([x,z,r,phase])=>{
  const a=r/Math.hypot(x,z);
  return {x,z,phase,u:-z*a,v:x*a,bias:Math.sin(phase)};
});
const eddyGLSL=eddies.map(({x,z,phase,u,v,bias})=>
  'warpGroup(d,vec2('+x+','+z+'),vec2('+u.toFixed(7)+','+v.toFixed(7)+'),'+phase+','+bias.toFixed(7)+',offset,gradient);').join('\n  ');

// Short-crested deep-water sea, in metres and seconds. Use the same
// dimensionless directional spectrum on the CPU and GPU. Components near
// the peak beat into groups, with a second, oblique train and a short tail.
// Each row holds relative amplitude, relative wavenumber, direction from
// +Z and phase. The local wind chart maps +Z onto the fetch direction.
const bands=[
  [.51,.74,-.32,2.52], [.88,.91,.08,4.35], [1,1.04,-.14,.36], [.76,1.21,.38,1.86],
  [.57,1.46,-.57,5.08], [.46,1.88,.97,2.21], [.32,2.43,.46,3.83], [.23,3.18,-.21,.67],
  [.16,4.29,-.89,3.14], [.105,6.11,.29,5.73], [.067,9.54,.72,1.31], [.039,15.92,-.46,4.61],
  // Cross-sea and wind waves in the gap between the long swell and
  // capillary facets. The shortest of these resolves to 4 m in a gale.
  [.109,5.23,.91,4.23], [.074,7.92,-.72,.38], [.045,12.41,.03,2.52], [.021,29.3,.55,5.94],
].map(([a,k,angle,phase])=>({a,k,kx:k*Math.sin(angle),kz:k*Math.cos(angle),omega:Math.sqrt(k),phase,bias:warp(phase)}));
const normalization=4*Math.sqrt(.5*bands.reduce((s,b)=>s+b.a*b.a,0));

// Target significant wave height (4 sigma), peak period and strength of
// the wind-driven capillary ripples. Omega^2 = g k for deep water.
const seas={
  calm:[.11,3.8,.26],
  swell:[1.65,7.6,1.02],
  storm:[6.4,8.9,1.68],
};

// Keep manually tuned tanks and ponds independent. Only an unconfigured
// primary sheet under the moving sky inherits the explorer's default sea.
export const firstSea=scene=>scene.effects?.find(e=>e.kind==='water'&&e.enabled!==false&&e.attach===undefined);
export function seaStateFor(scene,state){
  if(state)return state;
  const e=firstSea(scene);
  return e&&e.waveHeight===undefined&&e.waveLength===undefined&&e.waveSpeed===undefined?'swell':null;
}

// The same incident spectrum is used at sea and in a bounded document.
// Only the available fetch, water depth and resolvable mesh limit it.
// SceneV2 stores a single-wave equivalent (Hs ≈ 3A), length up to 100 m.
const limits={calm:[.05,.02,0],swell:[.20,.035,.12],storm:[.50,.075,.85]};
function profile(spec,state){
  const [height,period]=seas[state],depth=spec.depth??2;
  const [fraction,steepness,foam]=limits[state];
  const extent=Math.max(...(spec.size??[20,20])),step=extent/(spec.segments??64);
  const wavelength=9.81*period**2/(2*Math.PI);
  const length=Math.max(.1,Math.min(100,8*step),Math.min(wavelength,extent*.65));
  const k=2*Math.PI/length;
  // Blend into the explorer's deep-water dispersion beyond half a
  // wavelength. A tiny persistent rate mismatch desynchronizes crests.
  const kd=k*depth,deep=Math.max(0,Math.min(1,(kd-Math.PI)/1.5));
  const speed=Math.sqrt(1+(Math.tanh(kd)-1)*(1-deep*deep*(3-2*deep)));
  return {height:Math.min(height,fraction*depth,steepness*length),k,speed,foam};
}
export function seaSpecification(spec,state){
  if(!state||spec.kind!=='water'||spec.attach!==undefined||spec.enabled===false)return spec;
  const {height,k,speed,foam}=profile(spec,state);
  return {...spec,waveLength:Math.min(100,2*Math.PI/k),waveHeight:height/3,waveSpeed:speed,foam};
}
export function boundedSpectrum(state,spec,flow){
  return oceanSpectrum(state,flow,profile(spec,state));
}

// A shelf must communicate with the open sea. Probe all the way out
// through the breakers: a pond below sea level is not ocean fetch.
export function coastalSite(origin){
  if(origin.home)return false;
  const h=origin.height(0,0);
  if(h>2||h< -90)return false;
  let previous=false;
  for(let i=0;i<=16;i++){
    const a=i*Math.PI/8,x=Math.sin(a),z=Math.cos(a);
    const open=[24,80,160,320,640,1250,2400].every(r=>
      origin.height(x*r,z*r)<(r<300?0:r<1200?-9:-45));
    if(open&&previous)return true;
    previous=open;
  }
  return false;
}

// Exclude the home inlet, shoals and nearby banks. A local height sample
// alone cannot distinguish a deep pool in the mountains from open sea.
export function openOcean(origin){
  if(coastalSite(origin))return true;
  if(origin.home||!(origin.height(0,0)<-80))return false;
  for(const radius of [160,540,1250,2400]){
    for(let i=0;i<16;i++){
      const a=i*Math.PI/8;
      if(origin.height(radius*Math.sin(a),radius*Math.cos(a))>-45)return false;
    }
  }
  return true;
}

export function oceanSpectrum(state,flow,profile){
  if(!Object.hasOwn(seas,state))throw new RangeError('Unknown sea state');
  const [target,peak,wind]=seas[state],height=profile?.height??target;
  const k=profile?.k??((2*Math.PI/peak)**2/9.81);
  const omega=profile?Math.sqrt(9.81*k)*profile.speed:2*Math.PI/peak,period=2*Math.PI/omega;
  const amplitude=height/normalization,drift=driftRatio*omega/k;
  const [east,south]=flow?.axis??[0,1];
  const components=bands.map(b=>({
    a:b.a*amplitude,k:b.k*k,kx:b.kx*k,kz:b.kz*k,phase:b.phase,omega:b.omega*omega,
    gx:k*(along*b.kx-across*b.kz),gz:k*(along*b.kz+across*b.kx),bias:b.bias,
    orbital:Math.exp(-b.k*k),gain:1,bound:b.k*k,
  }));
  // Pair interactions in the crest packet. Subtract the diagonal
  // (already in the individual Stokes harmonics) before combining.
  const coupling=.82*k*Math.max(0,wind-1.02)/.66,secondOrbit=Math.exp(-2*k);
  // All crest probes on a sheet share a single footprint. Keep its
  // Nyquist weights separate from the swimmer's variable contact span.
  const angles=new Float64Array(components.length);
  let probeSpan=0;
  function filter(span){
    for(const b of components){
      b.gain=span?waveGain(b.k*span):1;
      b.bound=span?b.k*waveGain(2*b.k*span):b.k;
    }
    probeSpan=span;
  }
  function sample(x,z,time,water={wave:0,slopeX:0,slopeZ:0},span=0,crestOnly=false){
    const initialHeight=water.wave,initialVelocity=water.vertical??0;
    const adv=flow?.sample(time),vx=adv?.currentX??0,vz=adv?.currentZ??0;
    const px=x-(adv?.offsetX??0),pz=z-(adv?.offsetZ??0);
    let cross=south*px-east*pz,down=east*px+south*pz;
    const cx=k*cross,cz=k*(down-drift*time);
    let xx=1,xz=0,zx=0,zz=1;
    for(const e of eddies){
      const theta=e.x*cx+e.z*cz+e.phase;
      const offset=(Math.sin(theta)-e.bias)/k;
      cross+=e.u*offset;down+=e.v*offset;
      if(crestOnly)continue;
      const gradient=Math.cos(theta);
      xx+=e.u*e.x*gradient;xz+=e.u*e.z*gradient;
      zx+=e.v*e.x*gradient;zz+=e.v*e.z*gradient;
    }
    let vertical=water.vertical??0,u=water.currentX??0,v=water.currentZ??0;
    let compression=0,heave=0,heaveSpeed=0;
    let linear=0,dx=0,dz=0,dt=0,q=0,qx=0,qz=0,qt=0;
    let wave=initialHeight;
    if(crestOnly&&span!==probeSpan)filter(span);
    for(let i=0;i<components.length;i++){
      const b=components[i];
      const gain=crestOnly?b.gain:span?waveGain(b.k*span):1;
      if(!gain)continue;
      const group=b.gx*cross+b.gz*(down-drift*time)+b.phase;
      const r=2*(group-Math.floor(group))-1,t=2*Math.abs(r)-1;
      const theta=cross*b.kx+down*b.kz+b.phase-time*b.omega+bend*t*(1.5-.5*t*t)-b.bias;
      const y=b.a*Math.sin(theta);
      const bound=crestOnly?b.bound:span?b.k*waveGain(2*b.k*span):b.k;
      // The bound second harmonic of a Stokes wave sharpens the peak,
      // flattens the trough and leaves the mean height unchanged.
      const pair=coupling*gain;
      linear+=gain*y;
      wave-=pair*gain*y*y;
      wave+=y*gain+bound*(y*y-.5*b.a*b.a);
      compression+=b.k*y*gain;
      if(crestOnly){
        angles[i]=theta;
        continue;
      }
      const tangent=b.a*Math.cos(theta);
      q+=gain*tangent;
      const turn=6*bend*Math.sign(r)*(1-t*t);
      const ux=b.kx+turn*b.gx,uz=b.kz+turn*b.gz;
      const sx=xx*ux+zx*uz,sz=xz*ux+zz*uz;
      const kx=south*sx+east*sz,kz=south*sz-east*sx;
      const speedAtProbe=b.omega+(sz-b.kz)*drift+vx*kx+vz*kz;
      const derivative=tangent*(gain+2*bound*y-2*pair*gain*y);
      dx+=gain*tangent*kx;
      dz+=gain*tangent*kz;
      dt-=gain*tangent*speedAtProbe;
      qx-=gain*y*kx;
      qz-=gain*y*kz;
      qt+=gain*y*speedAtProbe;
      water.slopeX+=kx*derivative;
      water.slopeZ+=kz*derivative;
      vertical-=speedAtProbe*derivative;
      // The one-metre water column supporting a swimmer moves with
      // long waves. Short ripples decay exponentially with depth.
      heave+=b.orbital*y*gain;
      heaveSpeed-=b.orbital*speedAtProbe*tangent*gain;
      // First-order horizontal orbital velocity at the free surface.
      const speed=y*gain*b.omega/b.k;
      u+=kx*speed;
      v+=kz*speed;
    }
    water.wave=wave+coupling*linear*linear;
    if(crestOnly){
      // Only a steep positive crest leans into the face. Defer the
      // quadrature pass until we know the whole packet's steepness.
      if(coupling>0&&k*linear>.035){
        const a=Math.min(1,(k*linear-.035)/.16);
        for(let i=0;i<components.length;i++){
          const b=components[i];
          if(b.gain)q+=b.gain*(b.a*Math.cos(angles[i]));
        }
        water.wave-=.26*a*a*(3-2*a)*q;
      }
      water.driftX=vx;water.driftZ=vz;water.compression=compression;
      return water;
    }
    water.slopeX+=2*coupling*linear*dx;
    water.slopeZ+=2*coupling*linear*dz;
    water.vertical=vertical+2*coupling*linear*dt;
    // A spilling crest leans into the leading face. The quadrature
    // of the very same packet changes sign across its crest. Limit the
    // transfer to the steep positive half and differentiate it in time
    // as well as space so the swimmer encounters the advancing lip.
    if(coupling>0&&k*linear>.035){
      const a=Math.min(1,(k*linear-.035)/.16);
      const h=-.26*a*a*(3-2*a),d=-.26*6*a*(1-a)*k/.16*q;
      water.wave+=h*q;
      water.slopeX+=d*dx+h*qx;
      water.slopeZ+=d*dz+h*qz;
      water.vertical+=d*dt+h*qt;
    }
    water.currentX=u+vx;
    water.currentZ=v+vz;
    water.driftX=vx;
    water.driftZ=vz;
    water.wavenumber=k;
    water.compression=compression;
    // Bound crests also carry the column, at twice the peak wave
    // number. Exclude the transient wake already handled by skin drag.
    water.heave=heave+secondOrbit*(water.wave-initialHeight-linear);
    water.heaveSpeed=heaveSpeed+secondOrbit*(water.vertical-initialVelocity-dt);
    return water;
  }
  return {sample,params:[amplitude,k,omega,wind],height,period};
}

function waveGain(phase){
  const t=Math.max(0,Math.min(1,(phase-.45)/(Math.PI-.45)));
  return 1-t*t*(3-2*t);
}

// A finite history of convergence, in fractions of a dominant radian.
// Backtrace over the surface drift, not at phase speed. Evaluate all
// three past phases by rotating the existing sin/cos pair. These constant
// rotations cost no extra trigonometric evaluations at runtime.
export const breakerLags=[.4,1.05,2.1], driftRatio=.052;
function packet(i){
  const vector=read=>'vec4('+bands.slice(i,i+4).map(b=>read(b).toFixed(9)).join(',')+')';
  const channel=key=>vector(b=>b[key]);
  const rotations=breakerLags.map(lag=>{
    const angle=b=>lag*(b.omega-driftRatio*b.kz);
    return vector(b=>Math.cos(angle(b)))+','+vector(b=>Math.sin(angle(b)));
  });
  return `oceanBand(p,span,coupling,total,linear,quad,history,orbit,
    ${['a','k','kx','kz','phase','omega','bias'].map(channel).join(',')},
    ${rotations.join(',\n    ')});`;
}

// Negative gradient, height and horizontal convergence in the same chart
// as sample(). The bound harmonics have a separate Nyquist cutoff.
export const oceanGLSL=/* glsl */`
vec4 waveGain(vec4 radiansPerPixel){
  return 1.-smoothstep(.45,3.14159265,radiansPerPixel);
}
uniform vec4 oceanParams,oceanChart;
mat2 swellAxes(){
  vec2 w=oceanChart.xy;
  return dot(w,w)>0.?mat2(w.y,w.x,-w.x,w.y):mat2(1.);
}
void oceanBand(vec2 p,float span,float coupling,inout vec4 total,inout vec3 linear,inout vec3 quad,
               inout vec3 history,inout vec2 orbit,
               vec4 a,vec4 k,vec4 kx,vec4 kz,vec4 phase,vec4 omega,vec4 bias,
               vec4 c1,vec4 s1,vec4 c2,vec4 s2,vec4 c3,vec4 s3){
  a*=oceanParams.x;
  k*=oceanParams.y;
  kx*=oceanParams.y;
  kz*=oceanParams.y;
  float age=seconds*oceanParams.z;
  vec4 gx=${along}*kx-${across}*kz,gz=${along}*kz+${across}*kx;
  vec4 r=2.*fract(gx*p.x+gz*(p.y-${driftRatio}*age/oceanParams.y)+phase)-1.;
  vec4 t=2.*abs(r)-1.,turn=6.*${bend}*sign(r)*(1.-t*t);
  vec4 angle=kx*p.x+kz*p.y+phase-omega*age+${bend}*t*(1.5-.5*t*t)-bias;
  kx+=gx*turn;
  kz+=gz*turn;
  // Keep the sine/cosine pair on the unit circle even when the GPU
  // approximates the two functions. The bound term below still needs
  // the original physical amplitude.
  vec4 sn=sin(angle),cs=cos(angle);
  vec4 scale=a*inversesqrt(sn*sn+cs*cs);
  vec4 y=scale*sn,tangent=scale*cs;
  vec4 gain=waveGain(k*span),bound=k*waveGain(k*(2.*span));
  vec4 pair=coupling*gain*gain;
  vec4 slope=-tangent*(gain+2.*(bound-pair)*y);
  vec4 along=tangent*gain;
  linear+=vec3(-dot(kx,along),-dot(kz,along),dot(y,gain));
  quad+=vec3(dot(kx,y*gain),dot(kz,y*gain),dot(tangent,gain));
  total+=vec4(dot(kx,slope),dot(kz,slope),
              dot(y,gain)+dot(bound,y*y-.5*a*a)-dot(pair,y*y),dot(y,k*gain));
  vec4 orbital=along/max(k,vec4(.00001));
  orbit+=vec2(dot(kx,orbital),dot(kz,orbital));
  vec4 ky=k*gain*y,kt=k*along;
  history+=vec3(dot(ky,c1)+dot(kt,s1),dot(ky,c2)+dot(kt,s2),dot(ky,c3)+dot(kt,s3));
}
void warpGroup(vec2 d,vec2 k,vec2 displacement,float phase,float bias,inout vec2 offset,inout mat2 gradient){
  float angle=dot(k,d)+phase;
  // A radial error here is amplified by every shorter carrier.
  vec2 sc=normalize(vec2(sin(angle),cos(angle)));
  offset+=(sc.x-bias)*displacement;
  gradient+=outerProduct(displacement,k)*sc.y;
}
vec4 oceanWave(vec2 p,float span,out vec3 history,out vec2 orbit){
  mat2 basis=swellAxes();
  p=basis*(p-oceanChart.zw);
  vec2 d=oceanParams.y*p-vec2(0.,${driftRatio}*seconds*oceanParams.z);
  vec2 offset=vec2(0.);
  mat2 gradient=mat2(1.);
  ${eddyGLSL}
  p+=offset/oceanParams.y;
  vec4 total=vec4(0.);
  vec3 linear=vec3(0.),quad=vec3(0.);
  history=vec3(0.);
  orbit=vec2(0.);
  float coupling=.82*oceanParams.y*max(0.,oceanParams.w-1.02)/.66;
  ${bands.map((_,i)=>i%4?'':packet(i)).join('')}
  total.xyz+=coupling*linear.z*vec3(2.*linear.xy,linear.z);
  if(coupling>0.){
    float a=clamp((oceanParams.y*linear.z-.035)/.16,0.,1.);
    float d=-.26*6.*a*(1.-a)*oceanParams.y/.16*quad.z;
    total.xyz+=d*vec3(linear.xy,0.)-.26*a*a*(3.-2.*a)*quad;
  }
  total.xy=total.xy*gradient*basis;
  orbit=orbit*gradient*basis;
  return total;
}
vec4 oceanWave(vec2 p,float span){
  vec3 history;
  vec2 orbit;
  return oceanWave(p,span,history,orbit);
}
`;
