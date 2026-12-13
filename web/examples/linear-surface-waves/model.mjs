// Finite-depth Airy waves: inviscid, irrotational, small-amplitude and
// long-crested. This is not a VOF, advection, or Navier-Stokes path.
const TAU=2*Math.PI;
const TICK_MAX=100000;
const bounded=(x,lo,hi)=>Number.isFinite(x)&&x>=lo&&x<=hi;
const tuple=x=>Array.isArray(x)&&x.length===2&&x.every(v=>Number.isFinite(v));
const zero=n=>n+0;

export function createLinearSurfaceWaves(config, snapshot) {
  const {length, width=1, depth, density=1000, gravity=9.81, dt=1/60, modes=[]}=config;
  if(!bounded(length,.1,100)||!bounded(width,.1,100)||!bounded(depth,.05,30)||
      !bounded(density,100,2000)||!bounded(gravity,.1,30)||!bounded(dt,.0001,.1)||
      !Array.isArray(modes)||modes.length>16) throw new RangeError('invalid wave tank');
  const seen=new Set();
  const authored=modes.map(({mode,eta,phi})=>{
    if(!Number.isInteger(mode)||!bounded(mode,1,64)||seen.has(mode)||!tuple(eta)||!tuple(phi)){
      throw new RangeError('invalid wave mode');
    }
    seen.add(mode);
    const k=TAU*mode/length;
    const omega=Math.sqrt(gravity*k*Math.tanh(k*depth));
    // Scale potential into metres so each cosine/sine pair is a rotation.
    const normalized=phi.map(v=>zero(v*(omega/gravity)));
    const amp=Math.hypot(...eta,...normalized);
    return {mode,k,omega,eta:eta.map(zero),phi:phi.map(zero),q:normalized,amp};
  }).sort((a,b)=>a.mode-b.mode);
  const amplitudeBound=authored.reduce((s,m)=>s+m.amp,0);
  const slopeBound=authored.reduce((s,m)=>s+m.k*m.amp,0);
  if (!(amplitudeBound<=.05*depth&&slopeBound<=.05)) {
    throw new RangeError('outside small-amplitude envelope');
  }
  const format='this3d-linear-surface-waves/1';
  const manifest=JSON.stringify([format,length,width,depth,density,gravity,dt,
    authored.map(({mode,eta,phi})=>[mode,eta,phi])]);
  const volume=length*width*depth;
  const energyScale=density*gravity*length*width/4;
  const initialEnergy=energyScale*authored.reduce((s,m)=>s+m.amp*m.amp,0);
  function stage(tick) {
    return authored.map(m=>{
      const phase=m.omega*(tick*dt);
      const c=Math.cos(phase),s=Math.sin(phase);
      const eta=m.eta.map((v,i)=>zero(c*v+s*m.q[i]));
      const q=m.q.map((v,i)=>zero(c*v-s*m.eta[i]));
      return {...m,eta,q};
    });
  }
  const energy=staged=>energyScale*staged.reduce((sum,m)=>
    sum+m.eta[0]**2+m.eta[1]**2+m.q[0]**2+m.q[1]**2,0);
  function validateEnergy(staged){
    const value=energy(staged);
    const residual=value-initialEnergy;
    if(!Number.isFinite(value)||Math.abs(residual)>128*Number.EPSILON*initialEnergy) {
      throw new RangeError('wave energy gate');
    }
    return {waveEnergyJ:value,energyResidualJ:residual};
  }
  const resumeTick=snapshot===undefined?0:snapshot?.tick;
  if(snapshot!==undefined&&(snapshot?.manifest!==manifest||
      !Number.isSafeInteger(resumeTick)||!bounded(resumeTick,0,TICK_MAX))){
    throw new RangeError('incompatible wave checkpoint');
  }
  let state={tick:resumeTick,staged:stage(resumeTick)};
  validateEnergy(state.staged);
  const time=()=>state.tick*dt;
  const stateNow=()=>({tick:state.tick,timeSeconds:time(),volumeM3:volume,
    ...validateEnergy(state.staged),amplitudeBoundM:amplitudeBound,
    modes:state.staged.map(m=>({mode:m.mode,omega:m.omega,eta:[...m.eta],
      phi:m.q.map(v=>zero(v*(gravity/m.omega)))}))});

  function sample(x,y=0){
    if(!bounded(x,-100*length,100*length)||!bounded(y,-depth,0)){
      throw new RangeError('sample outside reference fluid slab');
    }
    let elevation=0,elevationRate=0,phi=0,u=0,v=0,pressure=0;
    for(const m of state.staged){
      const theta=m.k*x,c=Math.cos(theta),s=Math.sin(theta);
      const eta=m.eta[0]*c+m.eta[1]*s;
      const q=m.q[0]*c+m.q[1]*s;
      const surfacePotential=q*(gravity/m.omega);
      const surfaceU=m.k*(gravity/m.omega)*(-m.q[0]*s+m.q[1]*c);
      // Equivalent to cosh(k*(y+H))/cosh(kH), without overflow.
      const a=Math.exp(m.k*y),b=Math.exp(-m.k*(2*depth+y));
      const denom=1+Math.exp(-2*m.k*depth);
      const vertical=(a+b)/denom,gradient=m.k*(a-b)/denom;
      elevation+=eta;
      elevationRate+=m.omega*q;
      phi+=surfacePotential*vertical;
      u+=surfaceU*vertical;
      v+=surfacePotential*gradient;
      pressure+=density*gravity*eta*vertical;
    }
    return {tick:state.tick,x,y,elevationM:zero(elevation),elevationRateMPerS:zero(elevationRate),
      potentialM2PerS:zero(phi),uMPerS:zero(u),vMPerS:zero(v),
      pressurePerturbationPa:zero(pressure),linearizedGaugePressurePa:zero(-density*gravity*y+pressure)};
  }
  function step(atTick,{maxCandidateElevationM=Infinity}={}){
    if(atTick!==state.tick||atTick>=TICK_MAX)throw new RangeError('stale or exhausted wave tick');
    if(typeof maxCandidateElevationM!=='number'||!(maxCandidateElevationM>=0)){
      throw new RangeError('invalid elevation admission limit');
    }
    const tick=atTick+1,staged=stage(tick);
    const candidateElevationBoundM=staged.reduce((sum,m)=>sum+Math.hypot(...m.eta),0);
    if(candidateElevationBoundM>maxCandidateElevationM)throw new RangeError('late elevation admission rejected');
    const balance=validateEnergy(staged);
    state={tick,staged};
    return {tick,atTick,timeSeconds:time(),volumeM3:volume,candidateElevationBoundM,...balance};
  }
  return Object.freeze({step,state:stateNow,sample,checkpoint:()=>({manifest,tick:state.tick})});
}
