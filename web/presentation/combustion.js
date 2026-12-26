// Metered complete combustion, in the same arithmetic order as src/combustion.rs.
// A uniform wet charge loses moisture in proportion to dry fuel consumed.
// Moisture leaves as vapour. See docs/combustion.md for the model.
export const AIR_OXYGEN=.232;
export const DRYING_J_PER_KG=4180*80+2_257_000;
const C=12.011, H=1.008, O=15.999, MIN_NORMAL=2**-1022;
// Avoid false throttling or a ghost flame when (rate * ratio) * dt and
// (rate * dt) * ratio differ only in their last few bits.
const NEAR_FULL=1-4*Number.EPSILON;

function properties(carbon,hydrogen,oxygen,lhvMJkg){
  const molarMassG=carbon*C+hydrogen*H+oxygen*O;
  const oxygenKgPerKg=(carbon+hydrogen/4-oxygen/2)*(2*O)/molarMassG;
  return Object.freeze({carbon,hydrogen,oxygen,molarMassG,lhvMJkg,oxygenKgPerKg,airKgPerKg:oxygenKgPerKg/AIR_OXYGEN});
}
const catalog=new Map([
  ['wood',properties(6,10,5,16)],
  ['charcoal',properties(1,0,0,30)],
  ['ethanol',properties(2,6,1,26.8)],
  ['methane',properties(1,4,0,50)],
  ['propane',properties(3,8,0,46.35)],
  ['wax',properties(25,52,0,43)],
]);
export const FUELS=Object.freeze([...catalog.keys()]);
export function fuelProperties(fuel){
  const p=catalog.get(fuel);
  if(!p)throw new RangeError('InvalidFuel');
  return p;
}

const valid=(x,upper)=>Number.isFinite(x)&&x>=0&&x<=upper;
const fields=(value,keys)=>{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))
    throw new TypeError('Invalid combustion fields');
};
function charge({fuel,massKg,moisture=0}){
  const props=fuelProperties(fuel);
  if(!valid(massKg,1e6)||massKg===0)throw new RangeError('InvalidMass');
  if(!valid(moisture,.8)||(moisture!==0&&fuel!=='wood'&&fuel!=='charcoal'))throw new RangeError('InvalidMoisture');
  const dry=massKg*(1-moisture);
  if(dry<MIN_NORMAL)throw new RangeError('NumericalRange');
  return {props,massKg,moisture,dry};
}
function remaining(stock,burned){
  return burned===0 ? stock.massKg:Math.min(stock.massKg,Math.max(0,(stock.dry-burned)/(1-stock.moisture)));
}
function products(stock,burnedKg,airKg,airLimited){
  const {props:p,moisture}=stock;
  const available=airKg*AIR_OXYGEN, needed=burnedKg*p.oxygenKgPerKg;
  const oxygenKg=needed>=available*NEAR_FULL ? available:needed;
  const co2Kg=burnedKg*(p.carbon*(C+2*O)/p.molarMassG);
  const water=burnedKg*(p.hydrogen/2*(2*H+O)/p.molarMassG);
  const evaporatedKg=burnedKg/(1-moisture)*moisture;
  const releasedJ=burnedKg*(p.lhvMJkg*1e6), dryingJ=evaporatedKg*DRYING_J_PER_KG;
  return {burnedKg,remainingKg:remaining(stock,burnedKg),airKg,oxygenKg,excessOxygenKg:available-oxygenKg,
    co2Kg,waterKg:water+evaporatedKg,evaporatedKg,releasedJ,dryingJ,netJ:releasedJ-dryingJ,airLimited};
}
function burn(stock,demand,air){
  if(air>0&&air*AIR_OXYGEN<MIN_NORMAL)throw new RangeError('NumericalRange');
  const limited=air<demand*stock.props.airKgPerKg*NEAR_FULL;
  const burned=limited ? air/stock.props.airKgPerKg:demand;
  if(demand>0&&air>0&&burned<MIN_NORMAL)throw new RangeError('NumericalRange');
  const out=products(stock,burned,air,limited);
  if(burned>0&&stock.moisture>0&&out.evaporatedKg<MIN_NORMAL)throw new RangeError('NumericalRange');
  return out;
}

/** A batch receives exactly the necessary air when airKg is absent. */
export function combustion(spec){
  fields(spec,['fuel','massKg','moisture','airKg']);
  const stock=charge(spec), {airKg=stock.dry*stock.props.airKgPerKg}=spec;
  if(!valid(airKg,1e9))throw new RangeError('InvalidAir');
  return burn(stock,stock.dry,airKg);
}

// Compensated cumulative extents. A tick with zero flow is a strict no-op.
class Sum {
  value=0;
  correction=0;
  add(amount){
    if(amount===0)return;
    const y=amount-this.correction, next=this.value+y;
    this.correction=(next-this.value)-y;
    this.value=next;
  }
}

const stepKeys=['dt','feedKgS','airKgS'];
/** A fire starts unlit. Unused air leaves on each step. */
export function createFire(spec){
  fields(spec,['fuel','massKg','moisture']);
  const stock=charge(spec), burned=new Sum(), air=new Sum();
  let limited=false, lit=false;
  return {
    get remainingKg(){return remaining(stock,burned.value);},
    get lit(){return lit;},
    ignite(){lit=remaining(stock,burned.value)>0;return lit;},
    stop(){lit=false;},
    totals(){return products(stock,burned.value,air.value,limited);},
    step(input){
      fields(input,stepKeys);
      const {dt,feedKgS,airKgS}=input;
      if(!valid(dt,60)||dt===0)throw new RangeError('InvalidTime');
      if(!valid(feedKgS,1e6))throw new RangeError('InvalidFeed');
      if(!valid(airKgS,1e6))throw new RangeError('InvalidAir');
      const feed=feedKgS*dt, supplied=airKgS*dt;
      if((feedKgS>0&&feed<MIN_NORMAL)||(airKgS>0&&supplied<MIN_NORMAL))throw new RangeError('NumericalRange');
      const left=stock.dry-burned.value, demand=lit?Math.min(feed,left):0;
      const report=burn(stock,demand,supplied);
      report.powerW=report.netJ/dt;
      if(!Number.isFinite(report.powerW))throw new RangeError('NumericalRange');
      air.add(supplied);
      burned.add(report.burnedKg);
      if(report.burnedKg>=left||burned.value>=stock.dry*NEAR_FULL)burned.value=stock.dry;
      limited ||= report.airLimited;
      report.remainingKg=remaining(stock,burned.value);
      lit=report.burnedKg>0&&report.remainingKg>0;
      report.lit=lit;
      return report;
    },
  };
}
