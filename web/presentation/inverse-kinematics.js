// Pure inverse kinematics on joint positions and world rotations: the
// JavaScript twin of crates/kinematics (this-3d-kinematics). No renderer, no
// clock, no hidden state. Vectors are [x, y, z], rotations are unit
// quaternions [x, y, z, w], all in one common space.
// scripts/check-kinematics-parity.mjs compares both on a shared corpus: keep
// the operations in the same order as the Rust source.
export const IDENTITY=Object.freeze([0,0,0,1]);
export const COORDINATE_LIMIT=1e6;
export const MIN_BONE_LENGTH=1e-9;
export const MAX_CHAIN_JOINTS=32;
export const MAX_CHAIN_ITERATIONS=64;
const TINY=1e-9, COLLINEAR=1e-6, PI=Math.PI;

function need(ok,reason){if(!ok)throw new RangeError('InverseKinematics: '+reason);}
const number=v=>typeof v==='number'&&Number.isFinite(v);
const coordinate=x=>typeof x==='number'&&Math.abs(x)<=COORDINATE_LIMIT;
function point(v,name){
  if(!(Array.isArray(v)&&v.length===3&&coordinate(v[0])&&coordinate(v[1])&&coordinate(v[2]))){
    need(false,name+' must be finite and within the coordinate limit');
  }
}
function record(input,keys){
  need(input!==null&&typeof input==='object'&&!Array.isArray(input),'input must be an object');
  for(const key in input)if(!keys.includes(key))need(false,'unknown field '+key);
}
const unitInterval=v=>need(number(v)&&v>=0&&v<=1,'weight must be within 0 and 1');

const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const scale=(a,k)=>[a[0]*k,a[1]*k,a[2]*k];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const length=a=>Math.sqrt(dot(a,a));
const unit=a=>scale(a,1/length(a));
const reject=(v,n)=>sub(v,scale(n,dot(v,n)));
const clamp=(v,min,max)=>Math.min(Math.max(v,min),max);
function anyPerpendicular(n){
  let axis=0;
  for(let i=1;i<3;i++)if(Math.abs(n[i])<Math.abs(n[axis]))axis=i;
  const e=[0,0,0];e[axis]=1;
  return unit(reject(e,n));
}
const mul=(a,b)=>[
  a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],
  a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
  a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],
  a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2],
];
function normalize(q){
  const n=Math.sqrt(q[0]*q[0]+q[1]*q[1]+q[2]*q[2]+q[3]*q[3]);
  if(n===Infinity){
    // A finite quaternion can still overflow when its components are squared.
    const max=Math.max(...q.map(Math.abs));
    if(Number.isFinite(max))return normalize(q.map(part=>part/max));
  }
  return [q[0]/n,q[1]/n,q[2]/n,q[3]/n];
}
const conjugate=q=>[-q[0],-q[1],-q[2],q[3]];

/** Rotate v by the unit quaternion q. */
export function rotate(q,v){
  const u=[q[0],q[1],q[2]], t=scale(cross(u,v),2);
  return add(add(v,scale(t,q[3])),cross(u,t));
}
function quarter(from,to){
  const c=cross(from,to);
  return normalize([c[0],c[1],c[2],1+dot(from,to)]);
}
function arc(from,to,fallback){
  const d=dot(from,to);
  if(d<-1+1e-12){
    const side=reject(fallback,from);
    const axis=length(side)>COLLINEAR?unit(side):anyPerpendicular(from);
    return [axis[0],axis[1],axis[2],0];
  }
  if(d<0){
    const between=unit(reject(to,from));
    return normalize(mul(quarter(between,to),quarter(from,between)));
  }
  return quarter(from,to);
}
function about(axis,from,to){
  const half=Math.atan2(dot(axis,cross(from,to)),dot(from,to))/2, s=Math.sin(half);
  return [axis[0]*s,axis[1]*s,axis[2]*s,Math.cos(half)];
}
function fraction(q,weight){
  if(weight===1)return q;
  if(weight===0)return [0,0,0,1];
  if(q[3]<0)q=[-q[0],-q[1],-q[2],-q[3]];
  const s=Math.sqrt(q[0]*q[0]+q[1]*q[1]+q[2]*q[2]);
  if(s<1e-12)return [0,0,0,1];
  const half=Math.atan2(s,q[3])*weight, k=Math.sin(half)/s;
  return [q[0]*k,q[1]*k,q[2]*k,Math.cos(half)];
}
const angleBetween=(a,b)=>Math.atan2(length(cross(a,b)),dot(a,b));
function quaternion(q,name){
  need(Array.isArray(q)&&q.length===4&&q.every(number),name+' must be a finite quaternion');
  need(Math.sqrt(q[0]*q[0]+q[1]*q[1]+q[2]*q[2]+q[3]*q[3])>TINY,name+' has zero length');
  return normalize(q);
}

/** New world rotation of a bone: delta * animatedWorld, renormalized. */
export function applyDelta(delta,animatedWorld){
  return normalize(mul(delta,animatedWorld));
}

/**
 * Local rotation that gives a bone the world rotation delta * animatedWorld
 * under a parent whose world rotation is parentWorld. For a parent the same
 * solve also moved, parentWorld is its new rotation: apply deltas parent first.
 */
export function worldDeltaToLocal(parentWorld,animatedWorld,delta){
  return normalize(mul(conjugate(parentWorld),mul(delta,animatedWorld)));
}

const TWO_BONE_FIELDS=['root','mid','tip','target','pole','weight','minBend','maxBend'];
const AIM_FIELDS=['position','rotation','target','forward','up','worldUp','maxAngle','weight'];
const CHAIN_FIELDS=['joints','target','weight','iterations','tolerance'];
// The bend side a hint gives, or null when the hint is collinear with the axis.
function bendSide(hint,axis){
  const size=length(hint), across=reject(hint,axis);
  return size>0&&length(across)>COLLINEAR*size?unit(across):null;
}

/** Solve a two-bone chain (root, mid, tip) analytically. */
export function solveTwoBoneIk(input){
  record(input,TWO_BONE_FIELDS);
  const {root,mid,tip,target,pole=null,weight=1,minBend=0,maxBend=PI}=input;
  point(root,'root');point(mid,'mid');point(tip,'tip');point(target,'target');
  if(pole!==null)point(pole,'pole');
  unitInterval(weight);
  need(number(minBend)&&number(maxBend)&&0<=minBend&&minBend<=maxBend&&maxBend<=PI,
    'bend limits must satisfy 0 <= minBend <= maxBend <= pi');
  const upper=sub(mid,root), lower=sub(tip,mid), la=length(upper), lb=length(lower);
  need(la>=MIN_BONE_LENGTH,'upper bone has zero length');
  need(lb>=MIN_BONE_LENGTH,'lower bone has zero length');
  const reach=la+lb;
  const span=bend=>Math.sqrt(Math.max(la*la+lb*lb+2*la*lb*Math.cos(bend),0));
  const longest=span(minBend), shortest=span(maxBend);

  const toTarget=sub(target,root), distance=length(toTarget);
  let axis;
  if(distance>TINY*reach)axis=scale(toTarget,1/distance);
  else{
    const animated=sub(tip,root);
    axis=length(animated)>TINY*reach?unit(animated):scale(upper,1/la);
  }
  const c=clamp(distance,shortest,longest);

  const side=(pole===null?null:bendSide(pole,axis))??bendSide(upper,axis)??anyPerpendicular(axis);
  const normal=cross(axis,side);

  const along=c>TINY*reach?clamp((la*la-lb*lb+c*c)/(2*c),-la,la):0;
  const height=Math.sqrt(Math.max(la*la-along*along,0));
  const solvedMid=add(root,add(scale(axis,along),scale(side,height)));
  const solvedTip=add(root,scale(axis,c));

  const upperDir=scale(upper,1/la), lowerDir=scale(lower,1/lb);
  const rootFull=arc(upperDir,unit(sub(solvedMid,root)),normal);
  const midFull=normalize(mul(arc(rotate(rootFull,lowerDir),unit(sub(solvedTip,solvedMid)),normal),rootFull));
  const residual=length(sub(add(add(root,rotate(rootFull,upper)),rotate(midFull,lower)),target));
  const cosInner=clamp((la*la+lb*lb-c*c)/(2*la*lb),-1,1);
  const rootRotation=fraction(rootFull,weight), midRotation=fraction(midFull,weight);
  const outMid=add(root,rotate(rootRotation,upper));
  return {mid:outMid,tip:add(outMid,rotate(midRotation,lower)),rootRotation,midRotation,bend:PI-Math.acos(cosInner),
    reached:residual<=1e-9*Math.max(reach,1),residual};
}

/** Swing one bone so that its forward axis points at the target. */
export function solveAimIk(input){
  record(input,AIM_FIELDS);
  const {position,target,worldUp=null,maxAngle=PI,weight=1}=input;
  let {rotation,forward=[0,0,1],up=[0,1,0]}=input;
  point(position,'position');point(target,'target');point(forward,'forward');point(up,'up');
  if(worldUp!==null){point(worldUp,'worldUp');need(length(worldUp)>TINY,'worldUp has zero length');}
  unitInterval(weight);
  need(number(maxAngle)&&maxAngle>=0&&maxAngle<=PI,'maxAngle must be within 0 and pi');
  rotation=quaternion(rotation,'rotation');
  need(length(forward)>TINY,'forward has zero length');
  need(length(up)>TINY,'up has zero length');
  forward=unit(forward);up=unit(up);
  need(length(cross(forward,up))>COLLINEAR,'forward and up are parallel');

  const toTarget=sub(target,position), distance=length(toTarget);
  if(distance<=TINY)return {rotation,delta:[0,0,0,1],angle:0,clamped:false,aimed:false};
  const wanted=scale(toTarget,1/distance);
  const current=rotate(rotation,forward), currentUp=rotate(rotation,up);
  const angle=angleBetween(current,wanted), clamped=angle>maxAngle;
  let delta=arc(current,wanted,currentUp);
  if(clamped)delta=fraction(delta,maxAngle/angle);
  if(worldUp!==null){
    const aimed=rotate(delta,current);
    const from=reject(rotate(delta,currentUp),aimed), to=reject(worldUp,aimed);
    if(length(from)>COLLINEAR&&length(to)>COLLINEAR*length(worldUp)){
      delta=normalize(mul(about(aimed,from,to),delta));
    }
  }
  delta=fraction(delta,weight);
  return {rotation:normalize(mul(delta,rotation)),delta,angle,clamped,aimed:!clamped};
}

/** Solve a chain of bones with a bounded number of FABRIK passes. */
export function solveChainIk(input){
  record(input,CHAIN_FIELDS);
  const {joints,target,weight=1,iterations=16,tolerance=1e-4}=input;
  need(Array.isArray(joints)&&joints.length>=2&&joints.length<=MAX_CHAIN_JOINTS,'a chain has 2 to 32 joints');
  for(const joint of joints)point(joint,'joints');
  point(target,'target');
  unitInterval(weight);
  need(Number.isSafeInteger(iterations)&&iterations>=1&&iterations<=MAX_CHAIN_ITERATIONS,
    'iterations must be within 1 and 64');
  need(number(tolerance)&&tolerance>0,'tolerance must be positive');
  const bones=joints.length-1;
  const offsets=Array.from({length:bones},(_,i)=>sub(joints[i+1],joints[i]));
  const lengths=offsets.map(length);
  need(lengths.every(l=>l>=MIN_BONE_LENGTH),'a chain bone has zero length');
  let reach=0;
  for(const l of lengths)reach+=l;
  const root=[...joints[0]];
  const solved=joints.map(j=>[...j]);
  let passes=0;
  const toTarget=sub(target,root);
  if(length(toTarget)>=reach){
    const axis=unit(toTarget);
    for(let i=0;i<bones;i++)solved[i+1]=add(solved[i],scale(axis,lengths[i]));
  }else{
    const pull=(from,toward,i,sign)=>{
      const d=sub(toward,from), l=length(d);
      return l>TINY*reach?add(from,scale(d,lengths[i]/l)):add(from,scale(offsets[i],sign));
    };
    while(passes<iterations&&length(sub(solved[bones],target))>tolerance){
      solved[bones]=[...target];
      for(let i=bones-1;i>=0;i--)solved[i]=pull(solved[i+1],solved[i],i,-1);
      solved[0]=root;
      for(let i=0;i<bones;i++)solved[i+1]=pull(solved[i],solved[i+1],i,1);
      passes++;
    }
  }
  const full=[];
  let parent=[0,0,0,1];
  for(let i=0;i<bones;i++){
    const to=unit(sub(solved[i+1],solved[i]));
    const from=rotate(parent,scale(offsets[i],1/lengths[i]));
    parent=normalize(mul(arc(from,to,anyPerpendicular(to)),parent));
    full.push(parent);
  }
  const place=rotations=>{
    const out=[[...root]];
    for(let i=0;i<bones;i++)out.push(add(out[i],rotate(rotations[i],offsets[i])));
    return out;
  };
  const residual=length(sub(place(full)[bones],target));
  const rotations=full.map(q=>fraction(q,weight));
  return {joints:place(rotations),rotations,iterations:passes,
    reached:residual<=tolerance+1e-9*Math.max(reach,1),residual};
}
