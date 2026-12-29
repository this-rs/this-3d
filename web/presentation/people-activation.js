import {MathUtils,Vector3} from 'three';

const {smoothstep,clamp}=MathUtils;

// Local link directions keep turns of the whole body out of angular velocity.
// The People bind pose has a bent forearm, so measure the elbow between the
// actual links, not between their joint coordinate systems.
function limb(bones,side){
  const get=name=>bones.find(b=>b.name===side+name);
  const thigh=get('UpLeg'),knee=get('Leg'),foot=get('Foot');
  const arm=get('Arm'),elbow=get('ForeArm'),hand=get('Hand');
  const direction=new Vector3();
  function bend(joint,end){
    return joint.position.angleTo(direction.copy(end.position).applyQuaternion(joint.quaternion));
  }
  function forward(joint,end){
    direction.copy(end.position).applyQuaternion(joint.quaternion);
    return Math.atan2(direction.z,-direction.y);
  }
  const angles=new Float64Array(4),rates=new Float64Array(4);
  function sample(i,value,dt){
    const speed=dt?clamp((value-angles[i])/dt,-18,18):0;
    rates[i]=dt?MathUtils.lerp(rates[i],speed,1-Math.exp(-dt/.026)):0;
    angles[i]=value;
    return value;
  }
  const active=new Float32Array(5),drive=new Float32Array(5);
  function update(dt,sole){
    const flex=sample(0,knee&&foot?bend(knee,foot):0,dt);
    const hip=sample(1,thigh&&knee?forward(thigh,knee):0,dt);
    const curl=sample(2,elbow&&hand?bend(elbow,hand):0,dt);
    sample(3,arm&&elbow?forward(arm,elbow):0,dt);
    const run=clamp(sole?.run??0,0,1);
    const effort=clamp(sole?.motion??0,0,1)*(1-clamp(sole?.swim??0,0,1));
    const pitch=sole?.pitchDelta??0;
    // Load in body weights already includes the pressure decay at toe-off.
    // Separate the end of swing from support, including heel contact before
    // phase wraps. A high foot in recovery can have even more pitch than a
    // pushing foot; only recruit the plantar flexors under actual pressure.
    const pressure=clamp((sole?.load??0)/2.25,0,1);
    const phase=sole?.phase??0;
    const support=phase<.8?(sole?.progress??1):0;
    const early=1-smoothstep(support,.30,.90);
    const push=smoothstep(support,.32,.82);
    const landing=smoothstep(phase,.78,.96)*(1-smoothstep(flex,.45,1.35));
    const catchLoad=phase>.8?landing:sole?.fixed?1-smoothstep(support,0,.45):0;
    const brake=smoothstep(-rates[0],1,12)*smoothstep(hip,.32,1);
    const extend=smoothstep(-rates[1],0,5);
    const compress=smoothstep(flex,.14,1.15);
    const swing=sole?.fixed?0:1;

    // Knee extensors brace at heel strike, then resist loaded flexion.
    drive[0]=(.23+.17*run)*catchLoad+pressure*(.41+.36*compress+.32*early)
      +.15*swing*brake;
    // Hamstrings brake the extending knee before landing, assist hip
    // extension in stance and briefly flex the knee on recovery.
    drive[1]=(.30+.32*run)*landing+.41*brake+.26*pressure*early
      +.24*swing*smoothstep(rates[0],.4,8)+.11*compress;
    drive[2]=pressure*(.16+.63*push+.41*smoothstep(pitch,.01,.46));
    drive[3]=(.19+.15*run)*catchLoad+pressure*(.29+.35*early+.31*extend)
      +.16*landing*extend;
    drive[4]=.47*smoothstep(curl,.22,1.42)+.24*smoothstep(rates[2],.04,1.65)
      +.27*smoothstep(rates[3],.1,4);

    // Independent recruitment and relaxation. Limit abrupt driver changes
    // (e.g. braking from a sprint) in units per second, not per frame.
    for(let i=0;i<active.length;i++){
      const target=clamp(drive[i]*effort,0,1);
      const delta=target-active[i];
      const change=delta*(1-Math.exp(-dt/(delta>0?.030:.055)));
      active[i]=dt?active[i]+clamp(change,-9*dt,12*dt):target;
    }
  }
  return {active,update};
}

export function createActivation(bones){
  const left=limb(bones,'Left'),right=limb(bones,'Right');
  let last;
  function update(seconds,avatar){
    if(seconds===last)return;
    const dt=seconds-last;
    last=seconds;
    // Do not infer motion across a seek or a paused renderer.
    const step=dt>0&&dt<=.25?dt:0;
    left.update(step,avatar?.soles?.[1]);
    right.update(step,avatar?.soles?.[0]);
  }
  return {update,left:left.active,right:right.active};
}
