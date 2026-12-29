// Who stands where. A trunk, a rock or a post takes a piece of the
// ground, and nothing else can be there: a flower does not come out of
// bark. Everything that is planted, laid or walks asks the same plan.
//
// Of two that ask for one place the lighter gives way: a tree stays, a
// rock and the turf are pushed beside it, a flower is smaller there or
// does not come up.
const cell=2,key=(i,j)=>i+65536*j,bin=x=>Math.floor(x/cell);

// How the foot of a trunk opens into its roots. `r` is its radius and
// `y` how far over the ground, in metres of the tree as it was grown;
// `lobe` goes around it. tree-mesh.js builds the bark from the same.
export const flare=(y,r)=>Math.exp(-Math.max(0,y+.06)/(.10+1.1*r));
export const lobe=(a,height)=>.42+.62*Math.max(0,Math.cos(5*a+1.3*Math.sin(2*a+height)))**2;
const deepest=1.04,around=2;

// The foot of one record of the forest, whose tree is `height` metres
// tall and `thick` at its foot as it was grown.
export function trunkFoot(data,i,[thick,height]){
  const tall=data[i+3]/height,r=tall*Math.sqrt(data[i+8])*thick,open=flare(0,thick);
  const c=data[i+4],s=data[i+5];
  // `walk`: what a body bumps into, between two roots.
  return {x:data[i],z:data[i+2],r,reach:r*(1+deepest*open),walk:r*(1+.42*open),
    // How far its bark is from its middle that way, `y` over the ground.
    side:(x,z,y=0)=>r*(1+flare(y/tall,thick)*lobe(Math.atan2(s*x-c*z,c*x+s*z),height))};
}

// Whether the barks of two trunks would go through each other.
export function clash(a,b){
  const x=b.x-a.x,z=b.z-a.z,d=Math.hypot(x,z);
  return d<a.reach+b.reach&&d<1.05*(a.side(x,z)+b.side(-x,-z));
}

// Of a whole country of stems {x,z,h}, those that have a place: of two
// that are too near the lower one gives way. It does so even to one that
// itself gives way to a third. So a stem is judged by what is around it,
// and the answer does not depend on where one looks from, nor in which
// order. Nor does it on the year: `full` is the height that a stem can
// come to there, where it is known. No foot of any grown tree goes
// further than `elbow` of its height. `before` are there already.
const elbow=.048;
export function standing(stems,before=[]){
  const wide=3,cells=new Map(),at=x=>Math.floor(x/wide);
  function put(stem){
    const k=key(at(stem.x),at(stem.z)),list=cells.get(k);
    if(list)list.push(stem);else cells.set(k,[stem]);
  }
  const first=new Set(before);
  stems.forEach(put);
  before.forEach(put);
  const tall=stem=>stem.full??stem.h;
  return stems.filter(a=>{
    const i=at(a.x),j=at(a.z);
    for(let m=i-1;m<=i+1;m++)for(let n=j-1;n<=j+1;n++){
      const list=cells.get(key(m,n));
      if(list)for(const b of list){
        if(b===a||!(tall(b)>tall(a)||tall(b)===tall(a)&&(b.x>a.x||b.x===a.x&&b.z>=a.z)||first.has(b)))continue;
        if((a.x-b.x)**2+(a.z-b.z)**2<(elbow*(tall(a)+tall(b)))**2)return false;
      }
    }
    return true;
  });
}

// A conservative horizontal envelope of the actual indexed stone geometry,
// including the packed anchor and the same millimetre margin as rendering.
// This includes displaced/oblique shells; the nominal generation radius is
// deliberately not used to admit or register their occupancy.
export function stoneFoot(points,anchor,offsetX=0,offsetZ=0){
  let left=Math.fround(anchor[0]),right=left,near=Math.fround(anchor[2]),far=near;
  for(const p of points){
    const x=Math.fround(p.x+offsetX),z=Math.fround(p.z+offsetZ);
    if(!Number.isFinite(x)||!Number.isFinite(z))return null;
    left=Math.min(left,x);right=Math.max(right,x);near=Math.min(near,z);far=Math.max(far,z);
  }
  if(![left,right,near,far].every(Number.isFinite))return null;
  const a=(right-left)/2+.001,b=(far-near)/2+.001;
  return {x:(left+right)/2,z:(near+far)/2,radius:Math.hypot(a,b)};
}

// Keep a shell's continuous footprint in its source tangent, not in
// viewer-relative f32 coordinates. A millimetre guard (in addition to
// the existing packed-box margin) covers the rounding/chart difference
// only when final exact containment is subsequently measured.
export function stoneSourceFoot(points,turn){
  const c=Math.cos(turn),s=Math.sin(turn),canonical=[[0,0]];
  let left=0,right=0,near=0,far=0;
  for(const p of points){
    const u=p.x*c+p.z*s,v=p.z*c-p.x*s;
    if(!Number.isFinite(u)||!Number.isFinite(v))return null;
    canonical.push([u,v]);
    left=Math.min(left,u);right=Math.max(right,u);near=Math.min(near,v);far=Math.max(far,v);
  }
  const u=(left+right)/2,v=(near+far)/2;
  const relative=canonical.map(([x,z])=>[x-u,z-v]);
  const reach=relative.reduce((r,[x,z])=>Math.max(r,Math.hypot(x,z)),0);
  // The actual packed AABB circle depends on the viewer's orientation.
  // Bound |AABB centre| + half-diagonal for every turn about the stable
  // source centre. That expression is pi/2-periodic; each of its four
  // extrema is reach-Lipschitz in the angle, hence the expression is
  // 2*sqrt(2)*reach-Lipschitz. Sample at 32 angular midpoints and include
  // the exact worst distance to a sample; this is a conservative bound,
  // not angular discretisation of the final placement validity.
  const many=32;
  let best=0;
  for(let k=0;k<many;k++){
    const angle=(k+.5)*Math.PI/(2*many),a=Math.cos(angle),b=Math.sin(angle);
    let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity;
    for(const [x,z] of relative){
      const p=a*x-b*z,q=b*x+a*z;
      x0=Math.min(x0,p);x1=Math.max(x1,p);z0=Math.min(z0,q);z1=Math.max(z1,q);
    }
    best=Math.max(best,Math.hypot((x0+x1)/2,(z0+z1)/2)+Math.hypot((x1-x0)/2+.001,(z1-z0)/2+.001));
  }
  const remainder=2*Math.SQRT2*reach*Math.PI/(4*many);
  return {x:u*c-v*s,z:v*c+u*s,radius:best+remainder+.001};
}

// Register the stable continuous source envelope, but only if it really
// contains the final packed envelope and the final packed shape's own
// contact gate also passes. No exact geometry is approximated away.
export function reserveFittedStone(plan,source,actual,share=0){
  if(!source||!actual||![source.x,source.z,source.radius,actual.x,actual.z,actual.radius,share].every(Number.isFinite)||share<0||share>1||actual.radius<=0)return false;
  if(Math.hypot(actual.x-source.x,actual.z-source.z)+actual.radius>source.radius)return false;
  const room=plan.gap(actual.x,actual.z,2),sourceRoom=plan.gap(source.x,source.z,2);
  if(!Number.isFinite(room)||!Number.isFinite(sourceRoom)||room<actual.radius*(1-share)||sourceRoom<source.radius*(1-share))return false;
  plan.add(source.x,source.z,source.radius);
  return true;
}

// Only a candidate with enough independently measured free room is committed.
// `share` is the existing allowed fraction of its own radius in a neighbour.
export function reserveStone(plan,foot,share=0){
  return reserveFittedStone(plan,foot,foot,share);
}

export function createGroundPlan(){
  const cells=new Map(),further=[];
  function add(x,z,reach,side){
    if(!(reach>0))return;
    const solid={x,z,reach,side:side??(()=>reach)};
    for(let j=bin(z-reach-around);j<=bin(z+reach+around);j++)for(let i=bin(x-reach-around);i<=bin(x+reach+around);i++){
      const k=key(i,j),list=cells.get(k);
      if(list)list.push(solid);else cells.set(k,[solid]);
    }
  }
  // How deep a place is in what stands around, or how far from it, up to
  // `least` metres (two at most). `into` gets the solid that is meant.
  function gap(x,z,least=1,into){
    const list=cells.get(key(bin(x),bin(z)));
    if(list)for(const solid of list){
      const dx=x-solid.x,dz=z-solid.z,d=Math.hypot(dx,dz);
      if(d-solid.reach>=least)continue;
      const free=d-solid.side(dx,dz);
      if(free<least){least=free;if(into)into.solid=solid;}
    }
    for(const ask of further){
      const previous=into?.solid;
      const free=ask(x,z,least,into);
      if(into&&free<least&&into.solid===previous)into.solid=null;
      least=free;
    }
    return least;
  }
  // Whether a trunk can stand there. Roots may touch, bark may not.
  function takes(foot){
    const list=cells.get(key(bin(foot.x),bin(foot.z)));
    return !list?.some(solid=>clash(foot,solid));
  }
  // The nearest place for something round that may touch, and may be in
  // another by no more than `share` of its own radius. One violated
  // contact after the other is put right, until none is left. Nothing
  // when there is no such place within reach.
  function settleResult(x,z,r,share=0){
    if(![x,z,r,share].every(Number.isFinite)||r<0||share<0||share>1)
      return {state:'refused',reason:'invalid-brief'};
    const from={x,z},p={x,z},into={};
    const own=r*(1-share);
    for(let k=0;k<24;k++){
      into.solid=null;
      const deep=own-gap(p.x,p.z,around,into);
      if(!Number.isFinite(deep))return {state:'refused',reason:'nonfinite-clearance'};
      if(deep<=1e-4)return {state:'produced',value:p};
      if(!into.solid)return {state:'unknown',reason:'no-projector'};
      let dx=p.x-into.solid.x,dz=p.z-into.solid.z,d=Math.hypot(dx,dz);
      if(d<1e-6){dx=1;dz=0;d=1;}
      p.x+=dx/d*(deep+1e-3);p.z+=dz/d*(deep+1e-3);
      if(Math.hypot(p.x-from.x,p.z-from.z)>2.5+2*r)return {state:'unknown',reason:'reach'};
    }
    return {state:'unknown',reason:'iterations'};
  }
  function settle(...args){
    const result=settleResult(...args);
    return result.state==='produced'?result.value:null;
  }
  // `also` asks a gap of what is not in here, and changes with the walk.
  return {add,gap,takes,settle,settleResult,also:ask=>further.push(ask)};
}
