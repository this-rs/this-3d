// One porous graupel embryo crossing a stationary convective plume.
// SI throughout except ambient temperature (°C) and supercooled LWC (g/m³).
const lapse=.0065, fusion=334000, sphere=Math.PI/6;
const clamp=x=>Math.max(0,Math.min(1,x));

// Match hydrometeor('rain') below the Atlas fit's useful range.
const drizzleSlope=(9.65-10.3*Math.exp(-.36))/.0006;
function noJourney(){
  return {formed:false,release:null,ground:null,history:[]};
}

export function hailJourney({base,top,updraft,supercooled,freezing,altitude=0,seed=0},record=false){
  const depth=top-base, start=Math.max(base,freezing+5/lapse);
  // Domain of the tropospheric model. Deep convection and peak ascent
  // thresholds match the bulk partition in iceGrowth.
  if(!(Number.isFinite(base)&&Number.isFinite(top)&&Number.isFinite(altitude)&&
    Number.isFinite(freezing)&&Number.isFinite(updraft)&&Number.isFinite(supercooled)&&
    Number.isFinite(seed)&&altitude>=-1000&&altitude<=base&&top<=25000&&
    depth>3500&&updraft>14&&updraft<=150&&supercooled>0&&supercooled<=30&&
    start<top&&start<freezing+38/lapse))return noJourney();
  const history=[];

  // Sample an incoming graupel population, not a population of mature stones.
  const sample=.5+.5*Math.sin((seed%1e12)*17.73);
  let diameter=.0034+.0008*sample, volume=sphere*diameter**3;
  let ice=volume*450,water=0,caught=0,shed=0,melted=0,dry=0,wet=0;
  let time=0,z=start,roughness=.85,phase='graupel',formed=false,release=null;
  // The embryo rides the flank of a tilted core. A constant storm-relative
  // crosswind carries it across a half-width of ~half the tower depth.
  const crosswind=3+sample, width=depth*.5;
  // A stationary column is not meaningful for indefinite suspension.
  // Discard incomplete tracks rather than inventing a surface arrival.
  for(let step=0;step<1024;step++){
    const temperature=lapse*(freezing-z), drift=crosswind*time;
    const density=(ice+water)/(volume+water/1000);
    diameter=Math.cbrt((volume+water/1000)/sphere);
    const air=1.225*Math.exp(-z/8600);
    // Net weight balanced by pressure drag. A rough surface raises Cd.
    const speed=ice>0?Math.sqrt(4*9.81*diameter*(density-air)/(3*air*(.48+.18*roughness))):
      diameter<.0006?diameter*drizzleSlope:9.65-10.3*Math.exp(-600*diameter);
    const leaving=!release&&time>0&&z<=base;
    const lift=release||leaving?0:updraft*.5*(1-.35*(z-base)/depth)*
      clamp((top-z)/(.2*depth))/(1+(drift/width)**2);
    if(!(speed>0&&Number.isFinite(speed))||(!time&&lift<=speed))return noJourney();
    const done=(leaving||release)&&z<=altitude;
    if(record||leaving||done){
      const state={time,altitude:z,temperature,diameter,speed,density,ice,water,caught,shed,
        dry,wet,melted,roughness,updraft:lift,phase,drift};
      if(record)history.push(state);
      if(leaving)release=state;
      if(done)return {formed,release,ground:state,history};
    }

    // Land exactly on column boundaries. The temperature at mid-step
    // controls both the liquid fraction and the surface energy budget.
    const fall=speed-lift, floor=release?altitude:base;
    const crossing=fall>0?(z-floor)/fall:Infinity;
    const dt=Math.min(8,crossing,.2*depth/updraft);
    if(!(dt>0))return noJourney();
    const next=dt===crossing?floor:z-fall*dt;
    const cold=lapse*((z+next)*.5-freezing);
    const area=Math.PI*diameter*diameter;
    // Droplets follow the air. Relative speed is settling speed even
    // while lofted. Inertial impaction for ~25 µm cloud droplets.
    const stokes=1000*.000025**2*speed/(9*.000017*diameter);
    const efficiency=(stokes/(stokes+.5))**2;
    const lwc=release||!ice?0:.001*supercooled*clamp(cold/3)*clamp((38-cold)/6);
    const collected=.25*area*speed*lwc*efficiency*dt;
    caught+=collected;
    water+=collected;
    // Quasi-steady 0°C surface. Ranz-Marshall ventilation (Pr ~0.71),
    // conduction through air and sensible heating of impinging droplets.
    // cold = 0°C minus ambient. Warming the supercooled water to zero
    // consumes released heat, increasing the mass that can freeze.
    // In warm air there is no collection and conduction alone melts ice.
    const nu=2+.6*.89*Math.sqrt(air*speed*diameter/.000017);
    const capacity=cold*(nu*.024/diameter*area*dt+4180*collected)/fusion;
    if(ice>0&&capacity>0&&water>0){
      const frozen=Math.min(capacity,water);
      water-=frozen;
      ice+=frozen;
      if(water>0){
        phase='wet';
        wet+=frozen;
        volume+=frozen/917;
      }else{
        phase='dry';
        dry+=frozen;
        // Faster impacts densify rime. Colder rime traps more air.
        volume+=frozen/(550+320*clamp(speed/(10+.38*cold)));
      }
      roughness+=((water>0?.12:.78)-roughness)*frozen/ice;
    }else if(capacity<0&&ice>0){
      phase='melt';
      const loss=Math.min(ice,-capacity);
      volume*=1-loss/ice;
      roughness*=1-loss/ice;
      ice-=loss;
      water+=loss;
      melted+=loss;
    }else phase='fall';
    // Liquid fills surface pockets up to an effective 0.1 mm film;
    // excess drains as separate drops. A melted remnant is itself a drop.
    if(ice>0){
      const surface=water>0?Math.PI*Math.cbrt(volume/sphere)**2:area;
      const excess=Math.max(0,water-.1*surface);
      water-=excess;
      shed+=excess;
    }else phase='rain';
    if(!release&&volume>=sphere*.005**3)formed=true;
    z=next;
    time+=dt;
  }
  return noJourney();
}
