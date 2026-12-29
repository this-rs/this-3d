// Game model, in metres, seconds and metabolic work per kg. Fitness governs
// oxygen delivery and recovery. Power governs peak speed and burst work.
// Neither capacity is inferred from appearance.
export const runSpeed=4.6,sprintSpeed=6.4;
const unit=x=>Math.min(1,Math.max(0,x));
const profile=x=>Number.isFinite(x)?unit(x):.5;
const smooth=x=>unit(x)**2*(3-2*unit(x));

export function capacityOptions(params){
  function read(name){
    const value=params.get(name);
    return value?.trim()&&+value>=0&&+value<=1?+value:.5;
  }
  return {fitness:read('fitness'),power:read('power')};
}

export function createExertion(capacity={}){
  let fitness,power,ceiling,aerobic,reserve;
  function setCapacity(next){
    fitness=profile(next.fitness??fitness);
    power=profile(next.power??power);
    ceiling=sprintSpeed-(1-power);
    aerobic=14+6*fitness; // net aerobic power, W/kg
    reserve=160+80*fitness+70*power; // work above oxygen supply, J/kg
  }
  setCapacity(capacity);
  const state={ventilation:0,oxygen:0,oxygenDeficit:0,energy:1,sprint:0,effort:0,
    breathPhase:0,breathsPerMinute:14};
  let drive=0;
  function target({speed,sprint,grade=0}){
    if(!sprint)return speed;
    // Rising ground consumes part of the available power. Limit downhill
    // overspeed too: the leg needs time to brake before contact.
    const slope=1+2.6*Math.max(0,grade)+.7*Math.max(0,-grade);
    const available=smooth((state.energy-.07)/.65)*(1-.72*state.oxygenDeficit);
    return speed+drive*available*Math.max(0,ceiling-speed)/slope;
  }
  function update(seconds,{speed=0,grade=0,sprint=false}={}){
    if(!(seconds>0&&Number.isFinite(seconds)))return state;
    // Approx. 4 J/kg/m plus climbing work at 25% efficiency. Charge only
    // distance actually covered, so collisions never spend a full sprint.
    const slope=Math.max(-.04,Math.min(.6,grade));
    const demand=Math.max(0,speed)*(4+39.24*slope)+6*Math.max(0,speed-runSpeed);
    const active=sprint&&speed>.1;
    const steps=Math.ceil(seconds*30),dt=seconds/steps;
    for(let i=0;i<steps;i++){
      drive+=(Number(active)-drive)*(1-Math.exp(-dt/(active?.54:.22)));
      const debt=state.oxygenDeficit;
      const need=demand/aerobic;
      const ventilation=unit(.77*need+.42*debt+.16*(1-state.energy));
      state.ventilation+=(ventilation-state.ventilation)*(1-Math.exp(-dt/(ventilation>state.ventilation?3.2:11)));
      // Oxygen uptake lags demand. During recovery keep supplying oxygen
      // for repayment even after locomotion has ceased.
      const uptake=Math.min(.35+.65*state.ventilation,need+.48*debt+.35*(1-state.energy));
      state.oxygen+=(uptake-state.oxygen)*(1-Math.exp(-dt/(6-2*fitness)));
      const balance=state.oxygen*aerobic-demand;
      const spent=Math.max(0,-balance),surplus=Math.max(0,balance);
      state.energy=unit(state.energy+dt*(surplus*(.45+.32*fitness)-spent)/reserve);
      state.oxygenDeficit=unit(debt+dt*(spent-.55*surplus)/(reserve*1.35));
      state.effort+=(unit(demand/(aerobic*1.55))-state.effort)*(1-Math.exp(-dt/.42));
      state.sprint+=(unit((speed-runSpeed)/(ceiling-runSpeed))-state.sprint)*(1-Math.exp(-dt/.16));
      state.breathsPerMinute=14+state.ventilation*(36-6*fitness);
      state.breathPhase=(state.breathPhase+dt*state.breathsPerMinute*Math.PI/30)%(2*Math.PI);
    }
    return state;
  }
  return {state,target,update,setCapacity};
}
