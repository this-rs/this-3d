import {MOTION_STEP as dt} from '../../src/motion.js';
import {sprintSpeed} from './exertion.js';

// Fraction of supported body weight carried by one foot. The walking
// curve has a loading peak, mid-stance dip and push-off peak. The running
// curve leaves a flight interval. Both integrate to half a stride each.
function reaction({progress:u,stance,run}){
  const ramp=.14,dip=.29,t=Math.min(u,1-u);
  const q=Math.min(1,t/ramp);
  const walk=q*q*(3-2*q)-dip*Math.sin(Math.PI*Math.max(0,t-ramp)/(1-2*ramp))**2;
  const area=1-ramp-dip*(.5-ramp);
  return ((1-run)*walk/area+run*.5*Math.PI*Math.sin(Math.PI*u))/(2*stance);
}

// Share the pressure pulse with the knees. Compression sees the normal
// component of weight, before heel lift, in the ankle's pitch/bank frame.
export function normalLoad(sole,standingFeet=0){
  const normal=Math.cos(sole.slope)*Math.cos(sole.bank);
  return normal*(standingFeet?1/standingFeet:reaction(sole));
}

// Emit a pressure sample per heel, full sole and push-off, rather than a
// new print per frame. force is peak normal load in N; impulse is N·s.
// The world-space sole axis is (sin(yaw),cos(yaw)); +1 is the right foot.
export function createFootLoads({groundAt,surfaceAt,onLoad,onHold,refresh,mass=73}){
  if(!(mass>0&&Number.isFinite(mass)))throw new RangeError('Invalid walker mass');
  const feet=[{},{}];
  let step=0,last,lastX,lastZ,changed=false;
  function continuous(from,to){
    const travel=to.distance-from.distance;
    return travel>=0&&travel<=sprintSpeed*(to.elapsed-from.elapsed)+.15&&
      Math.hypot(to.x-from.x,to.z-from.z)<=travel+.03;
  }
  function reset(){
    last=undefined;
    for(const f of feet){f.stage=undefined;f.load=null;}
  }
  function flush(f){
    const load=f.load;
    if(!load)return;
    f.load=null;
    load.roll/=load.impulse;
    load.vx/=load.impulse;
    load.vz/=load.impulse;
    load.speed=Math.hypot(load.vx,load.vz);
    if(load.standing)f.rest=load;
    onLoad(load);
    changed=true;
  }
  function update(state,soles,carried=0){
    const {elapsed,grounded,swimming,support,wetsuit}=state;
    changed=false;
    if(!grounded||swimming||!(support>0)){
      // Preserve the last partial push before an aerial phase or
      // flotation. Teleports reset the history before reaching here.
      for(const foot of feet)flush(foot);
      if(changed)refresh?.(state.x,state.z);
      reset();
      return;
    }
    if(last===elapsed)return;
    // Use fixed-step displacement, never the heading of the camera.
    // A cut/teleport must not turn into a large tangential impulse.
    const delta=elapsed-last,dx=state.x-lastX,dz=state.z-lastZ;
    const valid=delta>0&&delta<=.5&&Math.hypot(dx,dz)<=sprintSpeed*delta+.001;
    const vx=valid?dx/delta:0,vz=valid?dz/delta:0;
    last=elapsed;lastX=state.x;lastZ=state.z;
    const weight=(mass+carried)*9.81*support;
    let planted=0;
    for(let i=0;i<2;i++){
      const {heel,ball,progress,motion}=soles[i],f=feet[i];
      f.standing=soles[i].resting??(motion<.02&&state.speed<.02);
      f.planted=false;
      if(!f.standing&&progress>=1)continue;
      const rear=heel.y-groundAt(heel.x,heel.z),front=ball.y-groundAt(ball.x,ball.z);
      // Allow small tread and slope mismatches but not a raised leg.
      if(!(Math.min(rear,front)<.025))continue;
      f.planted=true;
      planted++;
    }
    for(let i=0;i<2;i++){
      const sole=soles[i],{heel,ball,side,progress}=sole,f=feet[i];
      if(!f.planted){flush(f);f.stage=undefined;continue;}
      const standing=f.standing,stage=standing?3:Math.floor(3*progress);
      if(stage!==f.stage||wetsuit!==f.wetsuit){
        flush(f);
        if(f.stage===undefined||wetsuit!==f.wetsuit||(!sole.sameSupport&&(stage<f.stage||standing)))f.step=++step;
        f.stage=stage;
        f.wetsuit=wetsuit;
      }else if(standing){
        // Keep live stems pinned, without adding plastic work to soil.
        if(f.rest)onHold?.(f.rest,elapsed);
        continue;
      }
      const force=weight*normalLoad(sole,standing?planted:0);
      if(!(force>0))continue;
      const load=f.load??={side,step:f.step,wetsuit,standing,vx:0,vz:0,mass:mass+carried,force:0,impulse:0,dt:0,roll:0};
      if(force>load.force){
        // Keep the material sample on its initial bearing point even
        // when heel compaction changes the angle of the sole.
        const yaw=Math.atan2(ball.x-heel.x,ball.z-heel.z);
        load.x=sole.printX??ball.x-.113*Math.sin(yaw);
        load.z=sole.printZ??ball.z-.113*Math.cos(yaw);
        // Sample at the bearing point and at peak pressure. By the time
        // this phase is flushed the wave may already have receded.
        if(surfaceAt)load.waterLevel=surfaceAt(load.x,load.z);
        load.yaw=yaw;
        load.slope=sole.slope;
        load.bank=sole.bank;
        load.force=force;
        load.elapsed=elapsed;
      }
      load.dt+=dt;
      load.impulse+=force*dt;
      if(!standing){
        load.vx+=force*dt*vx;
        load.vz+=force*dt*vz;
      }
      load.roll+=force*dt*(standing?.5:progress);
      if(standing)flush(f);
    }
    if(changed)refresh?.(state.x,state.z);
  }
  return {update,continuous,reset};
}
