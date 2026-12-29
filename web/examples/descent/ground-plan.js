import {footprints,rim as swollen,side} from './footprints.js';
import {noise} from './site.js';

// Who stands where. A trunk, a rock or a post takes a piece of the
// ground, and nothing else can be there: a flower does not come out of
// bark. Everything that is planted, laid or walks asks the same plan.
//
// Of two that ask for one place the lighter gives way: a tree stays, a
// rock and the turf are pushed beside it, a flower is smaller there or
// does not come up.
const cell=2,key=(i,j)=>i+65536*j,bin=x=>Math.floor(x/cell);

// What crates/flora has grown of each tree where it meets the ground, its
// roots with it: how far each place is from the bark, less than 0 in it.
// And what of that is trunk, sector by sector: two may stand so close
// that their roots meet, and never so that their trunks do.
const sectors=64,trunk=1.9,around=2;
//
// The ground is not the same either for what has grown in it: `swell` is
// how much higher it is there.
function chart(text,reach){
  const bytes=Uint8Array.from(atob(text),c=>c.charCodeAt(0)),step=2*reach/side;
  // Between four places; beyond the last one, what that says.
  return (x,z)=>{
    const u=Math.min(side-1,Math.max(0,(x+reach)/step-.5)),v=Math.min(side-1,Math.max(0,(z+reach)/step-.5));
    const i=Math.min(side-2,Math.floor(u)),j=Math.min(side-2,Math.floor(v)),s=u-i,t=v-j,k=j*side+i;
    return (bytes[k]*(1-s)+bytes[k+1]*s)*(1-t)+(bytes[k+side]*(1-s)+bytes[k+side+1]*s)*t;
  };
}
export const plans=footprints.map(([thick,height,reach,text,most,up])=>{
  const far=chart(text,reach),risen=chart(up,swollen*reach);
  function off(x,z){
    return (far(x,z)/127.5-1)*reach+Math.max(0,Math.abs(x)-reach,Math.abs(z)-reach);
  }
  function swell(x,z){
    const beyond=Math.max(Math.abs(x),Math.abs(z))/(swollen*reach);
    return beyond>=1?0:most*risen(x,z)/255*Math.min(1,6*(1-beyond));
  }
  const rim=Float32Array.from({length:sectors},(_,k)=>{
    const a=2*Math.PI*k/sectors,c=Math.cos(a),s=Math.sin(a);
    let r=trunk*thick;
    while(r>thick&&off(c*r,s*r)>0)r-=.02*thick;
    return r;
  });
  return {thick,height,reach,off,swell,rim,walk:rim.reduce((sum,r)=>sum+r)/sectors};
});

// The foot of one record of the forest, whose tree is `form` of the stand.
export function trunkFoot(data,i,form){
  const plan=plans[form],k=data[i+3]/plan.height*Math.sqrt(data[i+8]),c=data[i+4],s=data[i+5];
  // `walk`: what a body bumps into. One steps over a root.
  return {x:data[i],z:data[i+2],r:k*plan.thick,reach:k*plan.reach,trunk:k*trunk*plan.thick,walk:k*plan.walk,
    // How far a place is from its bark on the ground.
    off:(x,z)=>k*plan.off((c*x+s*z)/k,(c*z-s*x)/k),
    swell:(x,z)=>k*plan.swell((c*x+s*z)/k,(c*z-s*x)/k),
    // How far the trunk is from its middle that way.
    side:(x,z)=>k*plan.rim[Math.round(Math.atan2(c*z-s*x,c*x+s*z)*sectors/(2*Math.PI)+sectors)%sectors]};
}

// Whether two trunks would go through each other.
export function clash(a,b){
  const x=b.x-a.x,z=b.z-a.z,d=Math.hypot(x,z);
  return d<a.trunk+b.trunk&&d<1.05*(a.side(x,z)+b.side(-x,-z));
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

// What woods do to the ground that they stand in, in metres up: it swells
// over the roots, and it is uneven there, for roots have died in it,
// litter has come to lie against others, and stems have fallen over and
// rotted. No ground under trees is a sheet.
const wide=4,out=2.6;
export function createMounds(...stands){
  const cells=new Map(),bin=x=>Math.floor(x/wide);
  for(const [data,formOf] of stands)if(data)for(let i=0;i<data.length;i+=16){
    const foot=trunkFoot(data,i,formOf(data,i)),r=Math.max(swollen*foot.reach*Math.SQRT2,foot.r+out);
    for(let j=bin(foot.z-r);j<=bin(foot.z+r);j++)for(let i=bin(foot.x-r);i<=bin(foot.x+r);i++){
      const k=key(i,j),list=cells.get(k);
      if(list)list.push(foot);else cells.set(k,[foot]);
    }
  }
  return (x,z)=>{
    const list=cells.get(key(bin(x),bin(z)));
    if(!list)return 0;
    let most=0,sum=0,open=1;
    for(const foot of list){
      const dx=x-foot.x,dz=z-foot.z,d=Math.hypot(dx,dz)-foot.r;
      const own=d<swollen*foot.reach*Math.SQRT2?foot.swell(dx,dz):0;
      most=Math.max(most,own);sum+=own;
      const near=Math.max(0,1-Math.max(0,d)/out);
      open*=1-near*near*(3-2*near)*Math.min(1,foot.r/.12);
    }
    // Where two are, the one takes from the other what there is of it.
    const up=most+.35*(sum-most);
    if(open>=1)return up;
    const roll=noise(1.31*x+.52*z+7.3,1.31*z-.52*x-2.9),lump=noise(2.93*x-1.7*z+.6*roll,2.93*z+1.7*x+11.7),crumb=noise(6.7*x+3.1*z,6.7*z-3.1*x+5.1);
    return up+(1-open)*(.042*roll+.032*Math.max(-.35,lump)+.010*crumb);
  };
}

export function createGroundPlan(){
  const cells=new Map(),further=[];
  // The foot of a trunk, or something round.
  function add(x,z,reach){
    const solid=typeof x==='object'?x:{x,z,reach,off:(x,z)=>Math.hypot(x,z)-reach};
    ({x,z,reach}=solid);
    if(!(reach>0))return;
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
      const free=solid.off(dx,dz);
      if(free<least){least=free;if(into)into.solid=solid;}
    }
    for(const ask of further)least=ask(x,z,least,into);
    return least;
  }
  // Whether a trunk can stand there.
  function takes(foot){
    const list=cells.get(key(bin(foot.x),bin(foot.z)));
    return !list?.some(solid=>solid.trunk&&clash(foot,solid));
  }
  // The nearest place for something round that may touch, and may be in
  // another by no more than `share` of its own radius. One violated
  // contact after the other is put right, until none is left. Nothing
  // when there is no such place within reach. Between two roots there may
  // be no room: then away from the trunk, past all of them.
  const settle=(x,z,r,share=0)=>free(x,z,r,share,false)??free(x,z,r,share,true)??look(x,z,r,share);
  // Shut in on more sides than one: the first free place around.
  function look(x,z,r,share){
    for(let k=1;k<200;k++){
      const d=(1.5+r)*Math.sqrt(k/200),a=2.39996*k,p={x:x+d*Math.sin(a),z:z+d*Math.cos(a)};
      if(gap(p.x,p.z,around)>=r*(1-share))return p;
    }
    return null;
  }
  function free(x,z,r,share,past){
    const from={x,z},p={x,z},into={};
    const own=r*(1-share);
    for(let k=0;k<24;k++){
      into.solid=null;
      const deep=own-gap(p.x,p.z,around,into);
      if(deep<=1e-4||!into.solid)return p;
      // The shortest way out of the bark.
      const {x:u,z:v,off,trunk}=into.solid,e=.03,x=p.x-u,z=p.z-v;
      let dx=x,dz=z,far=deep+1e-3;
      if(trunk&&!past){
        const a=off(x+e,z)-off(x-e,z),b=off(x,z+e)-off(x,z-e),steep=Math.hypot(a,b)/(2*e);
        if(steep>.1){dx=a;dz=b;far*=Math.min(3,Math.max(1,1/steep));}
      }
      let d=Math.hypot(dx,dz);
      if(d<1e-6){dx=1;dz=0;d=1;}
      p.x+=dx/d*far;p.z+=dz/d*far;
      if(Math.hypot(p.x-from.x,p.z-from.z)>2.5+2*r)return null;
    }
    return null;
  }
  // `also` asks a gap of what is not in here, and changes with the walk.
  return {add,gap,takes,settle,also:ask=>further.push(ask)};
}
