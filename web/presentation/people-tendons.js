import {MathUtils,Quaternion,Vector3} from 'three';

// Canonical order follows the hand chart, including the oblique thumb.
const states=new WeakMap();
// Read-only live view. A walk, tool grasp or articulation.restore() can
// replace the finger pose between updates without invoking createFingers.
export function handEffort(hand){
  const state=states.get(hand);
  if(!state?.active)return;
  for(const digit of state.digits)for(let i=0;i<3;i++)
    if(!digit.bones[i].quaternion.equals(digit.pose[i]))return;
  return state.effort;
}
// Consume one sample at the next motor evaluation. A patch no longer
// in contact must not retain its last opposing force.
export function setHandResistance(hand,loads){
  const state=states.get(hand);
  if(!state)return;
  for(const d of state.digits){
    const value=loads?.[d.id];
    d.load=Number.isFinite(value)?Math.min(1,Math.max(0,value)):0;
  }
}

const {clamp,smoothstep}=MathUtils;
const names=['thumb','index','middle','ring','pinky'];
const unit=x=>clamp(x,0,1);
const triple=()=>[0,0,0];
const activity=()=>({angles:triple(),flexor:0,extensor:0,intrinsic:0,ligament:0,
  tensionN:[0,0,0,0],excursionMm:[0,0,0,0],resistance:0});

// A quasi-static three-coordinate model in the exported joint frames.
// Rows: deep, superficial, intrinsic, extensor. Positive excursion
// shortens the muscle-tendon path. FDS ends on the middle phalanx;
// the lumbricals/interossei flex the MCP but extend the IPs through
// the hood. The thumb has FPL, FPB, opponens and EPL at CMC/MCP/IP.
// Effective radii in mm, nominal adult hand. These are engineering
// estimates for this rig, not individual measurements of tendon paths.
const finger=[[11,8,4],[12,7,0],[10,-3,-1.5],[-9,-5,-3]];
const pollex=[[5,8,5],[6,9,0],[11,2,0],[-6,-5,-4]];
// Series spring coefficients in N/mm, including muscle compliance.
const series=[2.6,2.1,1.8,1.6];
// Torsional terms in N mm/rad. End stops recruit quadratically after
// 72% of the nominal flexion arc (N mm/rad²). The tracking spring
// models the motor command's impedance between fitted contact poses.
const passive=[91,27,9],endStop=[300,180,120],tracking=[2400,1050,480];
const reference=[63,59,67,62,48];
function bind(d,effort){
  const id=names.indexOf(d.key),{bones,thumb}=d;
  const proximal=bones[1].position.length()*1000,middle=bones[2].position.length()*1000;
  const scale=clamp((proximal+middle)/reference[id],.6,1.45);
  return {id,bones,thumb,scale,proximal,middle,load:0,output:effort[id],
    pose:bones.map(()=>new Quaternion()),
    axes:d.target.map(q=>new Vector3(q.x,q.y,q.z).normalize()),
    radii:(thumb?pollex:finger).map(row=>row.map(r=>r*scale)),
    limits:thumb?[.89,1.12,1.43]:[1.16,1.65,1.31],
    target:triple(),lever:triple(),move:triple(),drive:[0,0,0,0],phase:d.phase};
}

// A series actuator is commanded to shorten by r·target plus the
// stretch needed for the requested activation. It can pull, never
// push. The same tension acts on every joint spanned by the tendon.
function tension(d,i){
  const r=d.radii[i],move=d.move;
  const loss=r[0]*move[0]+r[1]*move[1]+r[2]*move[2];
  return Math.max(0,d.drive[i]-series[i]*d.scale*loss);
}

const turn=new Quaternion();
function solve(d,squeeze){
  const {bones,axes,thumb,scale,limits,target,move,drive,lever,phase,output}=d;
  const {angles,tensionN,excursionMm}=output;
  const area=scale*scale,volume=area*scale;
  // Swing-twist decomposition preserves the lateral opening and roll.
  // Never count a swing about the thumb's lateral axis as full flexion.
  for(let j=0;j<3;j++){
    const q=bones[j].quaternion,r=axes[j];
    const p=q.x*r.x+q.y*r.y+q.z*r.z;
    target[j]=2*Math.atan2(q.w<0?-p:p,Math.abs(q.w));
    move[j]=0;
  }
  const a=target[0],b=target[1],c=target[2];
  const curl=unit((a+b+c)/(thumb?2.45:3));
  const contact=output.resistance=d.load*smoothstep(curl,0,.24);
  d.load=0;
  const distal=unit(c/(thumb?1.18:.98)),proximal=unit(b/(thumb ? .8 : 1.38));
  const arch=unit(a/(thumb ? .63 : .8));
  drive[0]=area*(3.7*distal+1.6*curl+8*contact);
  drive[1]=area*(2.9*proximal+4*contact);
  drive[2]=area*(3.6*arch+1.3*curl+5*contact);
  drive[3]=area*(1.9*curl+1.8*contact);
  // Opposing pad force along the distal normal. Project the articulated
  // lever on the distal axis. No tensile contact past a folded lever.
  lever[2]=(thumb?17:14)*scale;
  lever[1]=lever[2]+d.middle*Math.cos(c);
  lever[0]=Math.max(0,lever[1]+d.proximal*Math.cos(b+c));
  const loadN=contact*area*4.5;
  // Solve the incremental equilibrium about the recorded motor command.
  // A diagonal coordinate step uses local stiffness plus the coupled
  // tendons' tangent. The oblique retinacular ligament links PIP/DIP.
  // Lock the ends of each fitted path: effort there becomes isometric
  // instead of pushing the tips through the palm or a pinched object.
  if(squeeze)for(let pass=0;pass<4;pass++)for(let j=0;j<3;j++){
    const free=4*phase[j]*(1-phase[j]);
    if(free<=0)continue;
    const q=target[j]+move[j];
    const taut=Math.max(0,q-.72*limits[j]);
    const passiveTorque=passive[j]*q+endStop[j]*taut*taut;
    const spring=tracking[j]/free;
    let torque=-volume*(spring*move[j]+passiveTorque)-loadN*lever[j];
    let stiffness=volume*(spring+passive[j]+2*endStop[j]*taut);
    if(!thumb&&j){
      const offset=c+move[2]-.66*(b+move[1]);
      const link=j===1?-.66:1;
      const extension=offset-clamp(offset,-.045,.045);
      torque-=volume*48*link*extension;
      if(extension)stiffness+=volume*48*link*link;
    }
    for(let i=0;i<4;i++){
      const force=tension(d,i);
      if(!force)continue;
      const arm=d.radii[i][j];
      torque+=arm*force;
      stiffness+=arm*arm*series[i]*scale;
    }
    // Never consume the remaining opening or overshoot a fitted stop.
    move[j]=clamp(move[j]+torque/stiffness,-Math.min(.04*free,Math.max(0,target[j])),
      Math.min(.04*free,Math.max(0,limits[j]-target[j])));
  }
  let taut=0;
  for(let j=0;j<3;j++){
    const q=bones[j].quaternion;
    if(move[j])q.multiply(turn.setFromAxisAngle(axes[j],move[j]));
    d.pose[j].copy(q);
    angles[j]=target[j]+move[j];
    taut=Math.max(taut,(angles[j]/limits[j]-.72)/.28);
  }
  if(!thumb)taut=Math.max(taut,(Math.abs(angles[2]-.66*angles[1])-.045)/.32);
  output.ligament=unit(taut);
  for(let i=0;i<4;i++){
    const r=d.radii[i];
    excursionMm[i]=r[0]*angles[0]+r[1]*angles[1]+r[2]*angles[2];
    tensionN[i]=tension(d,i);
  }
  output.flexor=unit((tensionN[0]+tensionN[1])/(area*20));
  output.extensor=unit(tensionN[3]/(area*5));
  output.intrinsic=unit(tensionN[2]/(area*10));
}

export function recruitHand(hand,digits,squeeze,active){
  let state=states.get(hand);
  if(!active){
    if(state){state.active=false;setHandResistance(hand,null);}
    return;
  }
  if(!state||state.source!==digits){
    const effort=names.map(activity);
    state={source:digits,effort,digits:digits.map(d=>bind(d,effort))};
    states.set(hand,state);
  }
  state.active=true;
  for(const d of state.digits)solve(d,squeeze);
}
