// Short-crested deep-water sea, in metres and seconds. Use the same
// dimensionless directional spectrum on the CPU and GPU. Components near
// the peak beat into groups, with a second, oblique train and a short tail.
// Each row holds relative amplitude, relative wavenumber, direction from
// +Z and phase. A positive phase speed travels towards the local south.
const bands=[
  [.51,.74,-.32,2.52], [.88,.91,.08,4.35], [1,1.04,-.14,.36], [.76,1.21,.38,1.86],
  [.57,1.46,-.57,5.08], [.46,1.88,.97,2.21], [.32,2.43,.46,3.83], [.23,3.18,-.21,.67],
  [.16,4.29,-.89,3.14], [.105,6.11,.29,5.73], [.067,9.54,.72,1.31], [.039,15.92,-.46,4.61],
].map(([a,k,angle,phase])=>({a,k,kx:k*Math.sin(angle),kz:k*Math.cos(angle),omega:Math.sqrt(k),phase}));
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

export function oceanSpectrum(state){
  if(!Object.hasOwn(seas,state))throw new RangeError('Unknown sea state');
  const [height,period,wind]=seas[state],omega=2*Math.PI/period,k=omega*omega/9.81;
  const amplitude=height/normalization;
  const components=bands.map(b=>({
    a:b.a*amplitude,k:b.k*k,kx:b.kx*k,kz:b.kz*k,phase:b.phase,omega:b.omega*omega,
    orbital:Math.exp(-b.k*k),
  }));
  function sample(x,z,time,water={wave:0,slopeX:0,slopeZ:0},span=0){
    let vertical=water.vertical??0,u=water.currentX??0,v=water.currentZ??0;
    let compression=0,heave=0,heaveSpeed=0;
    for(const b of components){
      const gain=span?waveGain(b.k*span):1;
      if(!gain)continue;
      const bound=span?b.k*waveGain(2*b.k*span):b.k;
      const theta=x*b.kx+z*b.kz+b.phase-time*b.omega;
      const y=b.a*Math.sin(theta),tangent=b.a*Math.cos(theta);
      // The bound second harmonic of a Stokes wave sharpens the peak,
      // flattens the trough and leaves the mean height unchanged.
      const derivative=tangent*(gain+2*bound*y);
      water.wave+=y*gain+bound*(y*y-.5*b.a*b.a);
      compression+=b.k*y*gain;
      water.slopeX+=b.kx*derivative;
      water.slopeZ+=b.kz*derivative;
      vertical-=b.omega*derivative;
      // The one-metre water column supporting a swimmer moves with
      // long waves. Short ripples decay exponentially with depth.
      heave+=b.orbital*y*gain;
      heaveSpeed-=b.orbital*b.omega*tangent*gain;
      // First-order horizontal orbital velocity at the free surface.
      const speed=y*gain*b.omega/b.k;
      u+=b.kx*speed;
      v+=b.kz*speed;
    }
    water.vertical=vertical;
    water.currentX=u;
    water.currentZ=v;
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

function packet(i){
  const vector=key=>'vec4('+bands.slice(i,i+4).map(b=>b[key].toFixed(9)).join(',')+')';
  return `oceanBand(p,span,${vector('a')},${vector('k')},${vector('kx')},${vector('kz')},${vector('phase')},${vector('omega')})`;
}

// Return the negative gradient (the horizontal normal), height, and
// first-order horizontal compression. Only unresolved waves are filtered.
// The bound harmonic has half its parent's wavelength and its own cutoff.
export const oceanGLSL=/* glsl */`
// Bound the phase advance along both pixel axes, including the strongest
// bend of a packet. Stop at Nyquist. A time-independent bound keeps the
// filter from pumping as a crest travels through its envelope.
vec4 waveGain(vec4 radiansPerPixel){
  return 1.-smoothstep(.45,3.14159265,radiansPerPixel);
}
uniform vec4 oceanParams;
vec4 oceanBand(vec2 p,float span,vec4 a,vec4 k,vec4 kx,vec4 kz,vec4 phase,vec4 omega){
  a*=oceanParams.x;
  k*=oceanParams.y;
  kx*=oceanParams.y;
  kz*=oceanParams.y;
  vec4 angle=kx*p.x+kz*p.y+phase-omega*(seconds*oceanParams.z);
  vec4 y=a*sin(angle);
  vec4 gain=waveGain(k*span),bound=k*waveGain(k*(2.*span));
  vec4 slope=-a*cos(angle)*(gain+2.*bound*y);
  return vec4(dot(kx,slope),dot(kz,slope),
              dot(y,gain)+dot(bound,y*y-.5*a*a),dot(y,k*gain));
}
vec4 oceanWave(vec2 p,float span){
  return ${packet(0)}+${packet(4)}+${packet(8)};
}
`;
