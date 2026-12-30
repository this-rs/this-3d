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

// Exclude the home inlet, shoals and nearby banks. A local height sample
// alone cannot distinguish a deep pool in the mountains from open sea.
export function openOcean(origin){
  if(origin.home||!(origin.height(0,0)<-80))return false;
  for(const radius of [160,540,1250,2400]){
    for(let i=0;i<16;i++){
      const a=i*Math.PI/8;
      if(origin.height(radius*Math.sin(a),radius*Math.cos(a))>-45)return false;
    }
  }
  return true;
}

export function oceanSpectrum(state,flow){
  if(!Object.hasOwn(seas,state))throw new RangeError('Unknown sea state');
  const [height,period,wind]=seas[state],omega=2*Math.PI/period,k=omega*omega/9.81;
  const amplitude=height/normalization,drift=driftRatio*omega/k;
  const [east,south]=flow?.axis??[0,1];
  const components=bands.map(b=>({
    a:b.a*amplitude,k:b.k*k,kx:b.kx*k,kz:b.kz*k,phase:b.phase,omega:b.omega*omega,
    gx:k*(along*b.kx-across*b.kz),gz:k*(along*b.kz+across*b.kx),bias:b.bias,
    orbital:Math.exp(-b.k*k),
  }));
  // Pair interactions in the crest packet. Subtract the diagonal
  // (already in the individual Stokes harmonics) before combining.
  const coupling=.82*k*Math.max(0,wind-1.02)/.66;
  function sample(x,z,time,water={wave:0,slopeX:0,slopeZ:0},span=0){
    const adv=flow?.sample(time),vx=adv?.currentX??0,vz=adv?.currentZ??0;
    const px=x-(adv?.offsetX??0),pz=z-(adv?.offsetZ??0);
    const cross=south*px-east*pz,down=east*px+south*pz;
    let vertical=water.vertical??0,u=water.currentX??0,v=water.currentZ??0;
    let compression=0,heave=0,heaveSpeed=0;
    let linear=0,dx=0,dz=0,dt=0;
    for(const b of components){
      const gain=span?waveGain(b.k*span):1;
      if(!gain)continue;
      const group=b.gx*cross+b.gz*(down-drift*time)+b.phase;
      const r=2*(group-Math.floor(group))-1,t=2*Math.abs(r)-1;
      const turn=6*bend*Math.sign(r)*(1-t*t);
      const sx=b.kx+turn*b.gx,sz=b.kz+turn*b.gz;
      const kx=south*sx+east*sz,kz=south*sz-east*sx;
      const speedAtProbe=b.omega+turn*b.gz*drift+vx*kx+vz*kz;
      const bound=span?b.k*waveGain(2*b.k*span):b.k;
      const theta=cross*b.kx+down*b.kz+b.phase-time*b.omega+bend*t*(1.5-.5*t*t)-b.bias;
      const y=b.a*Math.sin(theta),tangent=b.a*Math.cos(theta);
      // The bound second harmonic of a Stokes wave sharpens the peak,
      // flattens the trough and leaves the mean height unchanged.
      const pair=coupling*gain;
      const derivative=tangent*(gain+2*bound*y-2*pair*gain*y);
      linear+=gain*y;
      dx+=gain*tangent*kx;
      dz+=gain*tangent*kz;
      dt-=gain*tangent*speedAtProbe;
      water.wave-=pair*gain*y*y;
      water.wave+=y*gain+bound*(y*y-.5*b.a*b.a);
      compression+=b.k*y*gain;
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
    water.wave+=coupling*linear*linear;
    water.slopeX+=2*coupling*linear*dx;
    water.slopeZ+=2*coupling*linear*dz;
    water.vertical=vertical+2*coupling*linear*dt;
    water.currentX=u+vx;
    water.currentZ=v+vz;
    water.driftX=vx;
    water.driftZ=vz;
    water.wavenumber=k;
    water.compression=compression;
    water.heave=heave;
    water.heaveSpeed=heaveSpeed;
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
  return `oceanBand(p,span,coupling,total,linear,history,orbit,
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
void oceanBand(vec2 p,float span,float coupling,inout vec4 total,inout vec3 linear,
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
  vec4 y=a*sin(angle),tangent=a*cos(angle);
  vec4 gain=waveGain(k*span),bound=k*waveGain(k*(2.*span));
  vec4 pair=coupling*gain*gain;
  vec4 slope=-tangent*(gain+2.*(bound-pair)*y);
  vec4 along=tangent*gain;
  linear+=vec3(-dot(kx,along),-dot(kz,along),dot(y,gain));
  total+=vec4(dot(kx,slope),dot(kz,slope),
              dot(y,gain)+dot(bound,y*y-.5*a*a)-dot(pair,y*y),dot(y,k*gain));
  vec4 orbital=along/max(k,vec4(.00001));
  orbit+=vec2(dot(kx,orbital),dot(kz,orbital));
  vec4 ky=k*gain*y,kt=k*along;
  history+=vec3(dot(ky,c1)+dot(kt,s1),dot(ky,c2)+dot(kt,s2),dot(ky,c3)+dot(kt,s3));
}
vec4 oceanWave(vec2 p,float span,out vec3 history,out vec2 orbit){
  mat2 basis=swellAxes();
  p=basis*(p-oceanChart.zw);
  vec4 total=vec4(0.);
  vec3 linear=vec3(0.);
  history=vec3(0.);
  orbit=vec2(0.);
  float coupling=.82*oceanParams.y*max(0.,oceanParams.w-1.02)/.66;
  ${bands.map((_,i)=>i%4?'':packet(i)).join('')}
  total.xyz+=coupling*linear.z*vec3(2.*linear.xy,linear.z);
  total.xy=total.xy*basis;
  orbit=orbit*basis;
  return total;
}
vec4 oceanWave(vec2 p,float span){
  vec3 history;
  vec2 orbit;
  return oceanWave(p,span,history,orbit);
}
`;
