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
        if(b===a||!(tall(b)>tall(a)||tall(b)===tall(a)&&b.x>a.x||first.has(b)))continue;
        if((a.x-b.x)**2+(a.z-b.z)**2<(elbow*(tall(a)+tall(b)))**2)return false;
      }
    }
    return true;
  });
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
    for(const ask of further)least=ask(x,z,least,into);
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
  function settle(x,z,r,share=0){
    const from={x,z},p={x,z},into={};
    const own=r*(1-share);
    for(let k=0;k<24;k++){
      into.solid=null;
      const deep=own-gap(p.x,p.z,around,into);
      if(deep<=1e-4||!into.solid)return p;
      let dx=p.x-into.solid.x,dz=p.z-into.solid.z,d=Math.hypot(dx,dz);
      if(d<1e-6){dx=1;dz=0;d=1;}
      p.x+=dx/d*(deep+1e-3);p.z+=dz/d*(deep+1e-3);
      if(Math.hypot(p.x-from.x,p.z-from.z)>2.5+2*r)return null;
    }
    return null;
  }
  // `also` asks a gap of what is not in here, and changes with the walk.
  return {add,gap,takes,settle,also:ask=>further.push(ask)};
}
