import {advanceWalker} from './walk.js';

// Keep the fluid and gait on the simulated clock. Wall-clock gaps between
// readbacks must not look like seeks to the shoreline or wipe its chart.
export function advanceRelay(view,walk,pose,time,steps,swim){
  for(const [index,[forward,right,run,seconds,yaw,dive,sprint=false]] of steps.entries()){
    // The dry stationary case can use the solver's idle shortcut. It
    // still receives the full duration, including garment drying.
    const rest=!forward&&!right&&!dive&&!pose.dive&&!pose.moving&&!pose.coasting&&
      !pose.hydro?.waterFraction&&!(pose.exertion?.ventilation>.01)&&seconds<=.5;
    const count=rest?1:Math.ceil(seconds/.04),dt=seconds/count;
    for(let i=0;i<count;i++){
      time+=dt;
      pose.yaw=yaw;
      pose.dive=dive;
      pose.wetsuit=swim;
      if(!rest)advanceWalker(walk,pose,{forward,right,run,sprint},dt);
      if(!pose.moving)pose.elapsed+=dt;
      // The final integration is performed by draw(). Keep foot pressure
      // continuous even when standing still at distance zero.
      if(i+1<count||index+1<steps.length){
        const state=view.simulate({...pose,time,landed:true,footContact:true});
        pose.hydro=state.hydro;
      }
    }
  }
  return time;
}
