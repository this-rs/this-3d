// Narrow ideal hydrostatics: a sphere constrained to translate vertically,
// with a flat, instantly equilibrated surface and fixed liquid inventory.
const G = 9.81;
const MAX_TICK = 100000;
const finite = Number.isFinite;
const bounded = (x, lo, hi) => finite(x) && x >= lo && x <= hi;

export function createFiniteTankHeave({radius, area, volume, density, mass, dt = 1/60,
    initialImmersion, initialVelocity = 0}, checkpoint) {
  if (!bounded(radius, .05, 2) || !bounded(area, 1.2*Math.PI*radius**2, 100) ||
      !bounded(volume/area, 2*radius, 20) || !bounded(density, 100, 2000) ||
      !bounded(dt, 1/1000, 1/60) || !bounded(initialVelocity, -.9, .9)) {
    throw new RangeError('invalid finite tank');
  }
  const cap = s => Math.PI*s*s*(radius-s/3);
  const section = s => Math.PI*s*(2*radius-s);
  const antiderivative = s => Math.PI*s**3*(radius/3-s/12);
  const lo = .05*radius, hi = 1.95*radius;
  if (!bounded(initialImmersion, lo, hi) || !bounded(mass, density*cap(lo), density*cap(hi))) {
    throw new RangeError('invalid heave mass or immersion');
  }
  const surface = s => (volume+cap(s))/area;
  const centre = s => surface(s)-s+radius;
  const waterEnergy = s => density*G*(antiderivative(s)-cap(s)**2/(2*area));
  const bodyEnergy = (s,v) => .5*mass*v*v+mass*G*centre(s);
  function variations(a,b) {
    // Divided differences without subtracting nearly equal volumes or centres.
    // Simpson is exact for V(s) (cubic) and its cap section (quadratic).
    const mid = (a+b)/2;
    const meanCap = (cap(a)+4*cap(mid)+cap(b))/6;
    const meanSection = (section(a)+4*section(mid)+section(b))/6;
    const jacobian = 1-meanSection/area;
    const meanBuoyancy = density*G*(meanCap-(cap(a)+cap(b))*meanSection/(2*area))/jacobian;
    return {dy: (a-b)*jacobian, meanBuoyancy};
  }
  const initialBody = bodyEnergy(initialImmersion,initialVelocity);
  const initialWater = waterEnergy(initialImmersion);
  const scale = Math.max(1,initialBody+initialWater);
  const tolerance = 2048*Number.EPSILON*scale;
  const configuration = JSON.stringify(['finite-tank-heave/1',radius,area,volume,density,mass,dt,
    initialImmersion,initialVelocity]);
  let current = {tick:0,immersion:initialImmersion,velocity:initialVelocity+0,waterWorkJ:0};
  if (checkpoint !== undefined) {
    const {tick,immersion,velocity,waterWorkJ} = checkpoint;
    if (checkpoint.configuration !== configuration || !Number.isInteger(tick) || tick<0 || tick>MAX_TICK ||
        !bounded(immersion,lo,hi) || !bounded(velocity,-.9,.9) || !finite(waterWorkJ) ||
        Math.abs(waterEnergy(immersion)-initialWater-waterWorkJ) > tolerance*Math.max(1,tick) ||
        Math.abs(bodyEnergy(immersion,velocity)-initialBody+waterWorkJ) > tolerance*Math.max(1,tick)) {
      throw new RangeError('invalid finite tank checkpoint');
    }
    current = {tick,immersion,velocity,waterWorkJ};
  }
  function checkpointNow(){return {configuration,...current};}
  function state(){
    const {tick,immersion,velocity,waterWorkJ}=current;
    return {tick,immersion,velocity,waterWorkJ,centreY:centre(immersion),surfaceY:surface(immersion),
      displacedVolume:cap(immersion),waterVolume:area*surface(immersion)-cap(immersion),
      buoyancyN:density*G*cap(immersion),bodyEnergyJ:bodyEnergy(immersion,velocity),waterEnergyJ:waterEnergy(immersion)};
  }
  function step(atTick,{maxAbsWaterWorkJ=Infinity}={}) {
    if (atTick!==current.tick || atTick===MAX_TICK) throw new RangeError('invalid or stale heave tick');
    if (typeof maxAbsWaterWorkJ!=='number' || !(maxAbsWaterWorkJ>=0)) throw new RangeError('invalid work limit');
    const {immersion:a,velocity:v,waterWorkJ}=current;
    // Discrete gradient: momentum from the integrated force, drift with the
    // average velocity. The residual is strictly decreasing with immersion
    // (the centre falls and mean upward buoyancy increases).
    const residual=b=>{
      const {dy,meanBuoyancy}=variations(a,b);
      return dy-dt*v-.5*dt**2*(meanBuoyancy/mass-G);
    };
    let left=lo, right=hi;
    if (residual(left)<0 || residual(right)>0) throw new RangeError('predicted immersion outside band');
    for(let i=0;i<64;i++){
      const m=(left+right)/2;
      if(residual(m)>0)left=m;else right=m;
    }
    const b=(left+right)/2,{dy,meanBuoyancy}=variations(a,b);
    const nextV=(v+dt*(meanBuoyancy/mass-G))+0;
    if (!bounded(nextV,-.9,.9) || Math.abs(dy-dt*(nextV+v)/2)>256*Number.EPSILON*Math.max(1,radius)) {
      throw new RangeError('heave solve rejected');
    }
    const buoyancyWorkJ=meanBuoyancy*dy;
    const waterStepWorkJ=-buoyancyWorkJ+0;
    if(Math.abs(waterStepWorkJ)>maxAbsWaterWorkJ)throw new RangeError('late water work rejection');
    const waterChange=waterEnergy(b)-waterEnergy(a), bodyChange=bodyEnergy(b,nextV)-bodyEnergy(a,v);
    const energyResidualJ=bodyChange+waterChange;
    if(Math.max(Math.abs(bodyChange-buoyancyWorkJ),Math.abs(waterChange-waterStepWorkJ),
      Math.abs(energyResidualJ))>tolerance)throw new RangeError('heave work balance rejected');
    current={tick:atTick+1,immersion:b,velocity:nextV,waterWorkJ:waterWorkJ+waterStepWorkJ};
    return {tick:current.tick,atTick,meanBuoyancyN:meanBuoyancy,stroke:dy+0,buoyancyWorkJ:buoyancyWorkJ+0,
      waterStepWorkJ,energyResidualJ};
  }
  return Object.freeze({step,state,checkpoint:checkpointNow});
}
