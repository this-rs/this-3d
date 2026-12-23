// A liquid and the gas over it in a box of cubic cells, two or three across,
// neither of which can be squeezed: waves that turn over, rollers, jets, drops
// that come off, air that is caught.
//
//   ρ (∂u/∂t + u·∇u) = −∇p + ∇·(μ (∇u + ∇uᵀ)) + ρ g + σ κ ∇f      ∇·u = 0
//
// Each cell has a share f of liquid, and the surface in it is a plane. What
// goes through a face is what lies behind that plane, axis after axis, so that
// no liquid is made or lost (Weymouth and Yue 2010); momentum goes with the
// mass that carries it, whatever the two weigh: a drop in still air keeps its
// speed. The speeds stand on the faces. They are moved on, pulled, rubbed
// (implicitly), and then made to lose no volume by a pressure found with the
// density that each face has. Surface tension stands on the same faces as the
// pressure that answers it; how the surface bends is told by how high it
// stands in the columns around.
//
// Walls are the sides of the box and blocks of cells, which may have holes of
// any shape through them. A side may be open to the room, and two may be one.
// Only sums, products, quotients and square roots.
import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';
import {digest} from './digest.js';
import {liquidSkin} from './liquid-skin.js';
import {coverGrid,readShape} from './plane-shapes.js';

export const FREE_SURFACE_FORMAT='this.free-surface/1';
export const MAX_FREE_CELLS=1048576, MAX_FREE_STEPS=100000;
export const FREE_SIDES=Object.freeze(['-x','+x','-y','+y','-z','+z']);
const EDGE=4, WISP=1e-6;
const finite=(v,low,high)=>typeof v==='number'&&Number.isFinite(v)&&v>=low&&v<=high;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=message=>{throw new RangeError('free surface: '+message);};
const need=(condition,what)=>{if(!condition)fail('invalid '+what);};
const only=(value,keys,label)=>{
  if(!plain(value))fail('expected '+label);
  for(const key of Object.keys(value))if(!keys.includes(key))fail('unknown field '+label+'.'+key);
};
const limited=(a,b)=>{
  if(!(a*b>0))return 0;
  const middle=(a+b)/2, most=2*(Math.abs(a)<Math.abs(b)?a:b);
  return Math.abs(middle)<Math.abs(most)?middle:most;
};

// --- A plane in a cube of side one. `low ≤ mid ≤ top` are the shares of its normal, one in all; `x`, up to a half, how far
// along it. How much of the cube is behind it: the corner that it cuts, less what of that is out of the cube.
function corner(low,mid,top,x){
  if(x<low)return x*x*x/(6*low*mid*top);
  const both=low+mid;
  if(x>=both)return (2*x-both)/(2*top);
  let v=(3*x*(x-low)+low*low)/(6*mid*top);
  if(x>mid){const y=x-mid;v-=y*y*y/(6*low*mid*top);}
  if(x>top){const y=x-top;v-=y*y*y/(6*low*mid*top);}
  return v;
}
const parts=new Float64Array(4);
// The parts of a normal in order, as shares of their sum, which comes last.
function inOrder(a,b,c){
  let low=a<b?a:b, top=a<b?b:a, mid=c;
  if(c<low){mid=low;low=c;}else if(c>top){mid=top;top=c;}
  const sum=a+b+c;
  low/=sum;
  parts[0]=low<1e-60?0:low;parts[1]=mid/sum;parts[2]=top/sum;parts[3]=sum;
}
/** How much of a cube of side one lies behind a plane: `a`, `b`, `c`, none below nothing, are its normal, `d` how far along it. */
export function behindPlane(a,b,c,d){
  if(d<=0)return 0;
  if(d>=a+b+c)return 1;
  inOrder(a,b,c);
  const x=d/parts[3];
  return x>.5?1-corner(parts[0],parts[1],parts[2],1-x):corner(parts[0],parts[1],parts[2],x);
}
/** The other way round: how far along its normal the plane lies that has `share` of the cube behind it. */
export function planeFor(a,b,c,share){
  inOrder(a,b,c);
  const low=parts[0], mid=parts[1], top=parts[2], sum=parts[3], far=share>.5, v=far?1-share:share, both=low+mid;
  let x;
  if(v<=0)x=0;
  else if(both<=.5&&v>=both/(2*top))x=v*top+both/2;
  else{
    const first=low*low/(6*mid*top), second=first+(mid-low)/(2*top);
    if(v>=first&&v<=second)x=(low+Math.sqrt(Math.max(0,8*mid*top*v-low*low/3)))/2;
    else if(v<first){
      // The cube root, from above.
      const cube=6*low*mid*top*v;
      x=low;
      while(cube<x*x*x/8)x/=2;
      for(let turn=0;turn<8;turn++){const next=(2*x+cube/(x*x))/3;if(!(next<x))break;x=next;}
    }else{
      // The share grows ever faster up to the middle: Newton comes down on it from there.
      x=both<.5?both:.5;
      for(let turn=0;turn<12;turn++){
        const y=x-mid, z=x-top;
        let slope=(2*x-low)/(2*mid*top);
        if(y>0)slope-=y*y/(2*low*mid*top);
        if(z>0)slope-=z*z/(2*low*mid*top);
        const next=x-(corner(low,mid,top,x)-v)/slope;
        if(!(next<x))break;
        x=next;
      }
    }
  }
  return sum*(far?1-x:x);
}

// What of a square of side one has `low a + mid b` under q: its surface, and the sums of a and of b over it.
const under=new Float64Array(3);
function lowIn(low,mid,q){
  if(q<=0){under[0]=under[1]=under[2]=0;return;}
  if(q>=low+mid){under[0]=1;under[1]=under[2]=.5;return;}
  if(q<low){const s=q*q/(2*low*mid);under[0]=s;under[1]=s*q/(3*low);under[2]=s*q/(3*mid);return;}
  if(q<=mid){under[0]=(q-low/2)/mid;under[1]=(q/2-low/3)/mid;under[2]=(q*q-q*low+low*low/3)/(2*mid*mid);return;}
  const r=low+mid-q, s=r*r/(2*low*mid);
  under[0]=1-s;under[1]=.5-s*(1-r/(3*low));under[2]=.5-s*(1-r/(3*mid));
}
const middle=new Float64Array(3);
// Where the middle of what a plane shows in a cube of side one is, as `planeFor` puts it: into `middle`, axis by axis. And how large that is.
function facet(a,b,c,share){
  const far=share>.5, v=far?1-share:share, d=planeFor(a,b,c,v), low=parts[0], mid=parts[1], top=parts[2], x=d/parts[3];
  lowIn(low,mid,x);
  let area=under[0], p=under[1], q=under[2];
  if(x>top){lowIn(low,mid,x-top);area-=under[0];p-=under[1];q-=under[2];}
  let one=.5, two=.5, three=.5;
  if(area>0){one=p/area;two=q/area;three=(x-low*one-mid*two)/top;}
  if(far){one=1-one;two=1-two;three=1-three;}
  // Back to the axes that these were.
  const last=c>=a&&c>=b?2:b>=a?1:0, first=last===2?(a<=b?0:1):last===1?(a<=c?0:2):(b<=c?1:2);
  middle[first]=one;middle[last]=three;middle[3-first-last]=two;
  return area*Math.sqrt(a*a+b*b+c*c)/(top*parts[3]);
}

function readSpec(source){
  only(source,['format','nx','ny','nz','cell','gravity','liquid','gas','tension','slip','open','wrap','solids','fill','flow','courant','tolerance'],'free surface');
  if(source.format!==FREE_SURFACE_FORMAT)fail('expected format '+FREE_SURFACE_FORMAT);
  const {nx,ny,nz=1,cell,gravity=[0,-9.81,0],liquid,gas={density:1.2,viscosity:1.8e-5},tension=0,slip=false,open=[],wrap=[],solids=[],courant=.4,tolerance=1e-7}=source;
  need([nx,ny,nz].every(n=>Number.isInteger(n)&&n>=1&&n<=2048)&&nx>=4&&ny>=4&&(nz===1||nz>=4)&&nx*ny*nz<=MAX_FREE_CELLS,'grid');
  need(finite(cell,1e-6,1e3)&&Array.isArray(gravity)&&gravity.length===3&&gravity.every(v=>finite(v,-1e3,1e3))&&(nz>1||gravity[2]===0),'cell or gravity');
  for(const [name,fluid] of [['liquid',liquid],['gas',gas]]){only(fluid,['density','viscosity'],name);need(finite(fluid.density,1e-6,1e5)&&finite(fluid.viscosity,0,1e5),name);}
  need(finite(tension,0,100)&&finite(courant,.01,.5)&&finite(tolerance,1e-14,1e-3),'tension, courant or tolerance');
  const sides=(list,label)=>{need(Array.isArray(list)&&list.every(side=>FREE_SIDES.includes(side)&&(nz>1||side[1]!=='z'))&&new Set(list).size===list.length,label);return [...list];};
  need(Array.isArray(wrap)&&wrap.every(axis=>axis==='x'||axis==='y'||(axis==='z'&&nz>1))&&new Set(wrap).size===wrap.length,'wrap');
  const bare=sides(open,'open'), smooth=typeof slip==='boolean'?(slip?FREE_SIDES.filter(side=>nz>1||side[1]!=='z'):[]):sides(slip,'slip');
  need(!bare.some(side=>wrap.includes(side[1])),'open: a side that is one with the side across');
  need(Array.isArray(solids)&&solids.length<=64,'solids');
  const size=[nx,ny,nz], blocks=solids.map((block,i)=>{
    const label='solids['+i+']';
    only(block,['from','to','through'],label);
    const {from,to,through}=block;
    need([from,to].every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isInteger))&&from.every((v,d)=>v>=0&&to[d]>v&&to[d]<=size[d]),label+': the cells it is made of, from and to');
    if(through===undefined)return {from:[...from],to:[...to],holes:null};
    only(through,['axis','openings'],label+'.through');
    const {axis,openings}=through, d=['x','y','z'].indexOf(axis);
    need(d>=0&&(nz>1||d<2)&&Array.isArray(openings)&&openings.length>=1&&openings.length<=16,label+'.through: an axis and openings');
    // Told in the two other directions, in their order, from the corner of the box.
    const [p,q]=[0,1,2].filter(v=>v!==d), wide={length:size[p]*cell,width:size[q]*cell};
    return {from:[...from],to:[...to],holes:{d,p,q,shapes:openings.map((shape,k)=>readShape(shape,label+'.through.openings['+k+']',wide,need))}};
  });
  return {nx,ny,nz,size,cell,gravity:[...gravity],liquid:{...liquid},gas:{...gas},tension,smooth,slip:slip===true,open:bare,wrap:[...wrap],blocks,courant,tolerance};
}

export function createFreeSurface(source,options={}){
  only(options,['checkpoint','checkpointMigration'],'options');
  const spec=readSpec(source), {nx,ny,nz,size,cell:h,gravity,liquid,gas,tension,courant,tolerance}=spec, flat=nz===1, dims=flat?2:3, axes=flat?[0,1]:[0,1,2];
  const key=digest(JSON.stringify([nx,ny,nz,h,gravity,liquid,gas,tension,spec.smooth,spec.slip,spec.open,spec.wrap,spec.blocks,courant,tolerance]));
  // --- Cells in a frame of three more all around; a box of one cell across has none before and behind it.
  const wide=[nx+2*EDGE,ny+2*EDGE,flat?1:nz+2*EDGE], total=wide[0]*wide[1]*wide[2], stride=[1,wide[0],flat?0:wide[0]*wide[1]], [,sy,sz]=stride, off=[EDGE,EDGE,flat?0:EDGE];
  const at=(i,j,k)=>i+off[0]+wide[0]*(j+off[1]+wide[1]*(k+off[2]));
  const each=visit=>{for(let k=0;k<nz;k++)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)visit(at(i,j,k),i,j,k);};
  const field=()=>new Float64Array(total), three=()=>[field(),field(),field()];
  const wrapped=axes.map(d=>spec.wrap.includes('xyz'[d]));
  // What weighs acts where the surface is; along an axis that comes round there is no height, and it pulls on all.
  const sink=gravity.map((v,d)=>wrapped[d]?0:v), haul=gravity.map((v,d)=>wrapped[d]?v:0);
  // How much of a cell a hole through a block leaves, and how much of the face before each cell is open.
  const solid=new Uint8Array(total), pierced=field().fill(1), A=three();
  for(const {from,to,holes} of spec.blocks){
    let left=null;
    if(holes){
      left=new Float64Array(size[holes.p]*size[holes.q]);
      for(const points of holes.shapes)coverGrid({nx:size[holes.p],ny:size[holes.q],dx:h,dy:h,points}).cover.forEach((share,c)=>{left[c]=Math.min(1,left[c]+share);});
    }
    for(let k=from[2];k<to[2];k++)for(let j=from[1];j<to[1];j++)for(let i=from[0];i<to[0];i++){
      const c=at(i,j,k), place=[i,j,k], share=left?left[place[holes.p]+size[holes.p]*place[holes.q]]:0;
      if(share>1e-6)pierced[c]=Math.min(pierced[c],share);else solid[c]=1;
    }
  }
  const mends=[], vents=[], sides=[];
  for(const d of axes)each((c,...place)=>{
    if(solid[c])return;
    const s=stride[d], first=place[d]===0, last=place[d]===size[d]-1, before=first&&wrapped[d]?c+(size[d]-1)*s:c-s;
    // Between a cell that a hole narrows and its neighbour, what the narrower leaves: along the hole. Across it, the whole side.
    if((!first||wrapped[d])&&!solid[before])A[d][c]=Math.min(along(c,d),along(before,d));
    for(const [end,side] of [[first,2*d],[last,2*d+1]])if(end&&!wrapped[d]){
      const face=side%2?c+s:c, bare=spec.open.includes(FREE_SIDES[side]);
      sides.push({side,d,face,cell:c,bare,index:d===0?place[1]+ny*place[2]:d===1?place[0]+nx*place[2]:place[0]+nx*place[1]});
      if(bare){
        A[d][face]=along(c,d);
        // How far down the middle of the face is, along what weighs.
        let lies=0;for(const e of axes)lies+=sink[e]*h*(place[e]+(e===d?side%2:.5));
        vents.push({side,d,face,cell:c,out:side%2?1:-1,lies,index:sides[sides.length-1].index,ran:0});
      }
    }
  });
  function along(c,d){return pierced[c]<1&&spec.blocks.some(({holes})=>holes?.d===d)?pierced[c]:1;}
  const inner=[];each(c=>{if(!solid[c])inner.push(c);});
  const cells=Int32Array.from(inner), count=cells.length, volume=h*h*h, heavy=liquid.density-gas.density, airy=gas.density;
  if(count===0)fail('invalid solids: they leave no room');
  const faces=A.map(share=>{const list=[];for(let c=0;c<total;c++)if(share[c]>0)list.push(c);return Int32Array.from(list);});
  // Where the speeds of each direction meet a face across each other: what passes there is told once, for both.
  const seams=axes.map(e=>axes.map(d=>{
    const seen=new Uint8Array(total), s=stride[d], list=[];
    for(const c of faces[e]){seen[e===d?c-s:c]=1;seen[e===d?c:c+s]=1;}
    for(let c=0;c<total;c++)if(seen[c])list.push(c);
    return Int32Array.from(list);
  }));
  // Cells of a block that are near the liquid look like what is beside them: the surface meets a wall at a right angle.
  {
    const known=new Uint8Array(total), inside=c=>c>=0&&c<total;
    each(c=>{if(!solid[c])known[c]=1;});
    for(let layer=0;layer<EDGE;layer++){
      const found=[];
      each((c,...place)=>{
        if(known[c])return;
        const from=[];
        for(const d of axes)for(const way of [-1,1])if(place[d]+way>=0&&place[d]+way<size[d]&&known[c+way*stride[d]])from.push(c+way*stride[d]);
        if(!from.length)for(let k=flat?0:-1;k<(flat?1:2);k++)for(let j=-1;j<2;j++)for(let i=-1;i<2;i++){
          const o=c+i+j*sy+k*sz;
          if(place[0]+i>=0&&place[0]+i<nx&&place[1]+j>=0&&place[1]+j<ny&&(flat||(place[2]+k>=0&&place[2]+k<nz))&&inside(o)&&known[o])from.push(o);
        }
        if(from.length)found.push([c,from]);
      });
      for(const [c,from] of found){known[c]=1;mends.push([c,Int32Array.from(from)]);}
    }
  }
  // Rooms that nothing joins: where one has no way out, no volume can be brought into it.
  const room=new Int32Array(total).fill(-1), rooms=[];
  for(const first of cells){
    if(room[first]>=0)continue;
    const own=[first];room[first]=rooms.length;
    for(let q=0;q<own.length;q++)for(const d of axes){
      const c=own[q], s=stride[d];
      for(const [face,next] of [[c,c-s],[c+s,c+s]]){
        const other=wrapOf(next,d);
        if(shareOf(face,d)>0&&other>=0&&!solid[other]&&room[other]<0){room[other]=rooms.length;own.push(other);}
      }
    }
    rooms.push({cells:own.length,vented:own.some(c=>vents.some(({cell})=>cell===c))});
  }
  function placeOf(c){const x=c%wide[0], y=Math.floor(c/wide[0])%wide[1], z=Math.floor(c/(wide[0]*wide[1]));return [x-off[0],y-off[1],z-off[2]];}
  function wrapOf(c,d){const p=placeOf(c);if(p[d]>=0&&p[d]<size[d])return c;return wrapped[d]?c+(p[d]<0?size[d]:-size[d])*stride[d]:-1;}
  function shareOf(face,d){const p=placeOf(face);return p[d]===size[d]&&wrapped[d]?A[d][face-size[d]*stride[d]]:A[d][face];}
  // The last face of a direction that comes round is the first one again.
  const twins=axes.map(d=>{const pairs=[];if(wrapped[d])each((c,...place)=>{if(place[d]===0&&A[d][c]>0)pairs.push(c,c+size[d]*stride[d]);});return Int32Array.from(pairs);});
  const pair=(values,d)=>{const list=twins[d];for(let q=0;q<list.length;q+=2)values[list[q+1]]=values[list[q]];};
  for(const d of axes)pair(A[d],d);
  // Between four cells, how the two directions that meet there rub: freely, along a wall of one or the other or both, or not at all.
  const FREE=0, WALL=1, OTHER=2, BOTH=3, NONE=4;
  const couples=flat?[[0,1]]:[[0,1],[0,2],[1,2]], meets=couples.map(([e,d])=>{
    const kind=new Uint8Array(total), se=stride[e], sd=stride[d];
    for(let c=se+sd;c<total;c++){
      // `e` runs along a wall where both sides across `d` are shut; `d` where both across `e` are.
      const one=A[d][c]===0&&A[d][c-se]===0, two=A[e][c]===0&&A[e][c-sd]===0;
      kind[c]=one?(two?BOTH:WALL):two?OTHER:FREE;
    }
    // At a side that is open to the room nothing rubs; nor at one that is smooth.
    each((c,...place)=>{for(const axis of [e,d])for(const [end,side,o] of [[place[axis]===0,2*axis,c],[place[axis]===size[axis]-1,2*axis+1,c+stride[axis]]]){
      if(!end||wrapped[axis])continue;
      const loose=spec.open.includes(FREE_SIDES[side])||spec.smooth.includes(FREE_SIDES[side]);
      if(loose)for(const more of [0,stride[axis===e?d:e]])kind[o+more]=NONE;
    }});
    if(spec.slip)for(let c=0;c<total;c++)if(kind[c]!==FREE)kind[c]=NONE;
    return kind;
  });

  // --- The state: how much of each cell is liquid, the speed through each face, the pressure.
  let f=field(), U=three(), G=three(), p=field(), q_=field(), pace=0, tick=0, time=0, turn=0, disposed=false;
  const told={came:0,gone:0,slack:0};
  {
    const {fill=0,flow}=source, n=nx*ny*nz, list=(v,label)=>{need((Array.isArray(v)||v instanceof Float64Array)&&v.length===n,label+': one for each cell');return v;};
    const shares=typeof fill==='number'?null:list(fill,'fill');
    each((c,i,j,k)=>{const share=shares?shares[i+nx*(j+ny*k)]:fill;need(finite(share,0,1),'fill');f[c]=solid[c]?0:share;});
    if(flow!==undefined){
      only(flow,flat?['x','y']:['x','y','z'],'flow');
      // The speed through the face before each cell. What a wall does not let through is left out.
      for(const d of axes){const name='xyz'[d];if(flow[name]===undefined)continue;const v=list(flow[name],'flow.'+name);each((c,i,j,k)=>{const speed=v[i+nx*(j+ny*k)];need(finite(speed,-1e4,1e4),'flow');if(A[d][c]>0)U[d][c]=speed;});}
    }
  }
  const sum=values=>{let all=0;for(let q=0;q<count;q++)all+=values[cells[q]];return all;};
  let initial=sum(f)*volume;
  const alive=()=>{if(disposed)throw new Error('free surface is disposed');};

  // --- The frame: behind a wall is what is before it, seen in a mirror, and a speed into it the other way round.
  function frame(values,into=-1){
    for(const d of axes){
      const s=stride[d], n=size[d], a=d===0?1:0, b=d===2?1:2, sa=a===0?1:wide[0], sb=b===1?wide[0]:wide[0]*wide[1], first=off[d]*s, last=first+(n-1)*s, round=wrapped[d];
      for(let y=0;y<wide[b];y++)for(let x=0;x<wide[a];x++){
        const base=x*sa+y*sb, low=base+first, high=base+last;
        if(round)for(let t=1;t<=EDGE;t++){values[low-t*s]=values[high-(t-1)*s];values[high+t*s]=values[low+(t-1)*s];}
        else if(into===d){for(let t=1;t<=EDGE;t++)values[low-t*s]=-values[low+t*s];for(let t=1;t<EDGE;t++)values[high+s+t*s]=-values[high+s-t*s];}
        else for(let t=1;t<=EDGE;t++){values[low-t*s]=values[low+(t-1)*s];values[high+t*s]=values[high-(t-1)*s];}
      }
    }
    // Beyond a side that is open, a speed goes on as it is.
    if(into>=0)for(const {d,face,out} of vents)if(d===into)for(let t=1;t<EDGE;t++)values[face+out*t*stride[d]]=values[face];
  }
  function shown(values){
    for(const [c,from] of mends){let all=0;for(let q=0;q<from.length;q++)all+=values[from[q]];values[c]=all/from.length;}
    frame(values);
  }
  // The way out of the liquid in a cell that has both, its parts one in all: from the heights of the columns beside it, or
  // from how the liquid lies in all the cells around, whichever leans less along an axis (Aulisa et al. 2007).
  let N0=0, N1=0, N2=0;
  const settle=(x,y,z)=>{const all=Math.abs(x)+Math.abs(y)+Math.abs(z);N0=x/all;N1=y/all;N2=z/all;};
  function normal(c){
    if(flat){
      const a=f[c-1-sy], b=f[c-sy], d=f[c+1-sy], e=f[c-1], g=f[c+1], i=f[c-1+sy], j=f[c+sy], k=f[c+1+sy];
      const west=a+e+i, east=d+g+k, south=a+b+d, north=i+j+k, gx=west+e-east-g, gy=south+b-north-j, hx=(west-east)/2, hy=(south-north)/2;
      const onX=1/(1+Math.abs(hy)), onY=1/(1+Math.abs(hx)), all=Math.abs(gx)+Math.abs(gy), lean=onX>onY?onX:onY;
      if(all>0&&lean>(Math.abs(gx)>Math.abs(gy)?Math.abs(gx):Math.abs(gy))/all)settle(gx,gy,0);
      else if(onX>onY)settle(gx>=0?1:-1,hy,0);
      else settle(hx,gy>=0?1:-1,0);
      return;
    }
    // Sums over the lines of three along each axis: `xNP` stands before along y and after along z.
    const line=(o,s)=>f[o-s]+f[o]+f[o+s];
    const xN0=line(c-sy,1), xP0=line(c+sy,1), x0N=line(c-sz,1), x0P=line(c+sz,1), xNN=line(c-sy-sz,1), xPN=line(c+sy-sz,1), xNP=line(c-sy+sz,1), xPP=line(c+sy+sz,1);
    const yN0=line(c-1,sy), yP0=line(c+1,sy), y0N=line(c-sz,sy), y0P=line(c+sz,sy), yNN=line(c-1-sz,sy), yPN=line(c+1-sz,sy), yNP=line(c-1+sz,sy), yPP=line(c+1+sz,sy);
    const zN0=line(c-1,sz), zP0=line(c+1,sz), z0N=line(c-sy,sz), z0P=line(c+sy,sz);
    // Lines along x at (y,z), along y at (x,z), along z at (x,y): how high the liquid stands there.
    const xy=(xN0-xP0)/2, xz=(x0N-x0P)/2, yx=(yN0-yP0)/2, yz=(y0N-y0P)/2, zx=(zN0-zP0)/2, zy=(z0N-z0P)/2;
    // All around, the nearer the more: 1 2 1 across.
    const gx=yNN+2*yN0+yNP-yPN-2*yP0-yPP+f[c-1-sz]+2*f[c-1]+f[c-1+sz]-f[c+1-sz]-2*f[c+1]-f[c+1+sz];
    const gy=xNN+2*xN0+xNP-xPN-2*xP0-xPP+f[c-sy-sz]+2*f[c-sy]+f[c-sy+sz]-f[c+sy-sz]-2*f[c+sy]-f[c+sy+sz];
    const gz=xNN+2*x0N+xPN-xNP-2*x0P-xPP+f[c-sy-sz]+2*f[c-sz]+f[c+sy-sz]-f[c-sy+sz]-2*f[c+sz]-f[c+sy+sz];
    const onX=1/(1+Math.abs(xy)+Math.abs(xz)), onY=1/(1+Math.abs(yx)+Math.abs(yz)), onZ=1/(1+Math.abs(zx)+Math.abs(zy));
    const all=Math.abs(gx)+Math.abs(gy)+Math.abs(gz), lean=Math.max(onX,onY,onZ);
    if(all>0&&lean>Math.max(Math.abs(gx),Math.abs(gy),Math.abs(gz))/all)settle(gx,gy,gz);
    else if(lean===onY)settle(yx,gy>=0?1:-1,yz);
    else if(lean===onX)settle(gx>=0?1:-1,xy,xz);
    else settle(zx,zy,gz>=0?1:-1);
  }
  // How much liquid lies in the part of a cell from `x0` on, `w` wide, along d.
  function slab(c,d,x0,w){
    const share=f[c];
    if(share<=0)return 0;
    if(share>=1)return w;
    normal(c);
    const a=Math.abs(N0), b=Math.abs(N1), g=Math.abs(N2), far=planeFor(a,b,g,share), n=d===0?N0:d===1?N1:N2, m=Math.abs(n);
    // Told from the corner behind the plane; from there, the part begins at x0, or ends there.
    return w*behindPlane(d===0?m*w:a,d===1?m*w:b,d===2?m*w:g,far-m*(n>=0?x0:1-x0-w));
  }

  // --- One step of `dt`: `V`, that starts from U, is what the speeds become; all goes with what goes through the faces.
  const a=three(), F=three(), M=three(), B=three(), next=field(), spread=field(), slope=field(), passed=field(), full=new Uint8Array(total);
  // Faces that a law passes liquid through: which way is in, and how much is still to pass.
  let feeds=[];
  const clear=v=>v<0?0:v>1?1:v;
  function carry(V,dt,by,mid){
    for(let q=0;q<count;q++){const c=cells[q];full[c]=f[c]>.5?1:0;spread[c]=0;}
    shown(f);
    // Each axis in its turn; as many times first as last.
    for(const d of [[0,1,2],[2,1,0],[1,2,0],[0,2,1],[2,0,1],[1,0,2]][turn])if(d<dims){
      const s=stride[d], list=faces[d], speed=by[d], open=A[d], w=a[d], lit=F[d], mass=M[d];
      for(let q=0;q<list.length;q++){
        const c=list[q], v=open[c]*speed[c]*dt/h;
        w[c]=v;
        // From the cell before it, or from the one after.
        lit[c]=v>0?slab(c-s,d,1-v,v):v<0?-slab(c,d,0,-v):0;
      }
      // What comes in from the room is gas; what a law passes is liquid, as far as there is some.
      for(const vent of vents)if(vent.d===d&&vent.out*w[vent.face]<0)lit[vent.face]=0;
      for(const feed of feeds)if(feed.d===d){
        const v=feed.rate*dt/volume, wet=v>=0?v:-Math.min(-v,clear(f[feed.cell]));
        w[feed.face]=feed.into*v;lit[feed.face]=feed.into*wet;if(mid)feed.left-=wet*volume;
      }
      if(mid)for(const vent of vents)if(vent.d===d)vent.ran+=vent.out*lit[vent.face]*volume;
      pair(w,d);pair(lit,d);
      for(let q=0;q<list.length;q++){const c=list[q];mass[c]=airy*w[c]+heavy*lit[c];}
      for(const {d:e,face} of feeds)if(e===d)mass[face]=airy*w[face]+heavy*lit[face];
      frame(mass,d);
      for(let q=0;q<count;q++){
        const c=cells[q], gain=w[c+s]-w[c];
        next[c]=f[c]+((full[c]?gain:0)-(lit[c+s]-lit[c]));
        spread[c]+=gain;slope[c]=gain*(airy+(full[c]?heavy:0));
      }
      shown(next);frame(slope);
      for(const e of axes){
        const v=V[e], t=mid?mid[e]:v, z=stride[e], own=faces[e], seam=seams[e][d], along=e===d;
        frame(v,e);
        for(let q=0;q<seam.length;q++){
          // Through the middle of a cell, or between two faces that are beside each other.
          const o=seam[q], other=along?o+s:o-z, m=(mass[o]+mass[other])/2;
          if(m===0){passed[o]=0;continue;}
          const move=Math.abs(w[o]+w[other])/2, before=along?o:o-s, up=m>0?before:before+s, lean=limited(t[up]-t[up-s],t[up+s]-t[up]);
          // As fast as it is half a step later, on a straight line through the one that it comes from; but where most of what
          // weighs there goes, no faster or slower than the little that stays can make up for.
          const goes=m>0?m:-m, stays=airy+heavy*(f[up]+f[up-z])/2-goes, part=stays<goes?(stays>0?stays/goes:0):1;
          passed[o]=m*(v[up]+part*(t[up]-v[up]+(m>0?.5:-.5)*(mid?1:1-(move<1?move:1))*lean));
        }
        for(let q=0;q<own.length;q++){
          const c=own[q], was=airy+heavy*(f[c]+f[c-z])/2, now=airy+heavy*(next[c]+next[c-z])/2;
          v[c]=(was*v[c]-(along?passed[c]-passed[c-s]:passed[c+s]-passed[c])+(slope[c]+slope[c-z])/2*t[c])/now;
        }
      }
      for(let q=0;q<count;q++){const c=cells[q];f[c]=next[c];}
      shown(f);
    }
    // What the speeds did not quite balance would be liquid made or lost where all is liquid: the surface makes up for it.
    for(const own of rooms)own.owed=own.width=0;
    for(let q=0;q<count;q++){const c=cells[q], own=rooms[room[c]];if(full[c])own.owed+=spread[c];if(f[c]>WISP&&f[c]<1-WISP)own.width+=f[c]*(1-f[c]);}
    for(let q=0;q<count;q++){const c=cells[q], own=rooms[room[c]];if(own.width>0&&f[c]>WISP&&f[c]<1-WISP)f[c]-=own.owed*(f[c]*(1-f[c])/own.width);}
    if(mid)for(const own of rooms)if(own.width===0)told.slack+=own.owed*volume;
    shown(f);
  }

  // --- How the surface bends.
  const bend=field(), known=new Uint8Array(total);
  // How high the liquid stands along s, from the foot of c, in cells; or NaN, where it has no top or no foot near.
  function height(c,s){
    const here=clear(f[c]);
    let all=here, last=here, closed=here<=WISP;
    for(let t=1;t<=EDGE&&!closed;t++){const v=clear(f[c+t*s]);if(v>last+WISP)return NaN;all+=v;last=v;closed=v<=WISP;}
    if(!closed)return NaN;
    last=here;closed=here>=1-WISP;
    for(let t=1;t<=EDGE&&!closed;t++){const v=clear(f[c-t*s]);if(v<last-WISP)return NaN;all+=v-1;last=v;closed=v>=1-WISP;}
    return closed?all:NaN;
  }
  // How the surface in a cell bends, by the heights around it: one over the radius of a disc, twice that of a ball. NaN where
  // there are none. On the way, where it stands over the middle of the cell, and along which axis: `high`, `upright`.
  const beside=[[1,2],[0,2],[0,1]];
  let high=NaN, upright=0;
  function bends(c){
    normal(c);
    const a=Math.abs(N0), b=Math.abs(N1), g=Math.abs(N2), one=a>=b&&a>=g?0:b>=g?1:2, two=one===0?(b>=g?1:2):one===1?(a>=g?0:2):(a>=b?0:1);
    high=NaN;upright=one;
    for(let t=0;t<dims;t++){
      const d=t===0?one:t===1?two:3-one-two, up=(d===0?N0:d===1?N1:N2)>=0?stride[d]:-stride[d], here=height(c,up);
      if(Number.isNaN(here))continue;
      if(Number.isNaN(high)){high=up>0?here:1-here;upright=d;}
      if(tension===0)break;
      const i=beside[d][0], j=beside[d][1], si=stride[i], west=height(c-si,up), east=height(c+si,up);
      if(Number.isNaN(west)||Number.isNaN(east))continue;
      const x=(east-west)/2, xx=east-2*here+west;
      if(flat){const k=1+x*x;return -xx/(k*Math.sqrt(k))/h;}
      const sj=stride[j], south=height(c-sj,up), north=height(c+sj,up), sw=height(c-si-sj,up), se=height(c+si-sj,up), nw=height(c-si+sj,up), ne=height(c+si+sj,up);
      if(Number.isNaN(south+north+sw+se+nw+ne))continue;
      const y=(north-south)/2, yy=north-2*here+south, xy=(ne-nw-se+sw)/4, k=1+x*x+y*y;
      return -(xx*(1+y*y)+yy*(1+x*x)-2*xy*x*y)/(k*Math.sqrt(k))/h;
    }
    return NaN;
  }
  // Where the surface in a cell is, in the cell: the point of it over the middle, or the middle of what is in it. And how large
  // what is in it is.
  let size_=0;
  function spot(c){
    const wide_=facet(Math.abs(N0),Math.abs(N1),Math.abs(N2),clear(f[c]));
    if(Number.isNaN(high)){if(N0<0)middle[0]=1-middle[0];if(N1<0)middle[1]=1-middle[1];if(N2<0)middle[2]=1-middle[2];}
    else{middle[0]=middle[1]=middle[2]=.5;middle[upright]=high;}
    return wide_;
  }
  // Too thin or too broken for heights: the bowl that goes nearest to the surface in the cells around, two away, the nearer
  // and the larger the more, looked at from this one.
  const spots=three(), sizes=field(), terms=flat?3:6, sums=new Float64Array(terms*(terms+1)), bowl=new Float64Array(terms), at_=new Float64Array(terms);
  function fitted(c){
    normal(c);
    const x0=spots[0][c], y0=spots[1][c], z0=flat?0:spots[2][c], long=Math.sqrt(N0*N0+N1*N1+N2*N2), n0=N0/long, n1=N1/long, n2=N2/long;
    // Two directions along it: across the axis that it leans least along, and across both.
    const a=Math.abs(n0), b=Math.abs(n1), g=Math.abs(n2);
    let t0, t1, t2;
    if(flat){t0=n1;t1=-n0;t2=0;}
    else if(a<=b&&a<=g){t0=0;t1=n2;t2=-n1;}else if(b<=g){t0=-n2;t1=0;t2=n0;}else{t0=n1;t1=-n0;t2=0;}
    const wide_=Math.sqrt(t0*t0+t1*t1+t2*t2);t0/=wide_;t1/=wide_;t2/=wide_;
    const s0=n1*t2-n2*t1, s1=n2*t0-n0*t2, s2=n0*t1-n1*t0;
    sums.fill(0);
    let many=0;
    for(let k=flat?0:-2;k<(flat?1:3);k++)for(let j=-2;j<3;j++)for(let i=-2;i<3;i++){
      const o=inBox(c+i+j*sy+k*sz);
      if(o<0||known[o]===0)continue;
      const x=i+spots[0][o]-x0, y=j+spots[1][o]-y0, w=flat?0:k+spots[2][o]-z0, far=(x*x+y*y+w*w)/5;
      if(far>=1)continue;
      const weight_=sizes[o]*(1-far)*(1-far), p=x*t0+y*t1+w*t2, q=x*s0+y*s1+w*s2, high_=x*n0+y*n1+w*n2;
      if(flat){at_[0]=p*p;at_[1]=p;at_[2]=1;}else{at_[0]=p*p;at_[1]=q*q;at_[2]=p*q;at_[3]=p;at_[4]=q;at_[5]=1;}
      for(let l=0;l<terms;l++){for(let m=0;m<terms;m++)sums[l*(terms+1)+m]+=weight_*at_[l]*at_[m];sums[l*(terms+1)+terms]+=weight_*at_[l]*high_;}
      many++;
    }
    if(many<terms)return NaN;
    // Elimination, the largest first.
    for(let l=0;l<terms;l++){
      let best=l;for(let m=l+1;m<terms;m++)if(Math.abs(sums[m*(terms+1)+l])>Math.abs(sums[best*(terms+1)+l]))best=m;
      const top=sums[best*(terms+1)+l];
      if(!(Math.abs(top)>1e-8))return NaN;
      if(best!==l)for(let m=l;m<=terms;m++){const v=sums[l*(terms+1)+m];sums[l*(terms+1)+m]=sums[best*(terms+1)+m];sums[best*(terms+1)+m]=v;}
      for(let m=l+1;m<terms;m++){const v=sums[m*(terms+1)+l]/sums[l*(terms+1)+l];for(let o=l;o<=terms;o++)sums[m*(terms+1)+o]-=v*sums[l*(terms+1)+o];}
    }
    for(let l=terms-1;l>=0;l--){let v=sums[l*(terms+1)+terms];for(let m=l+1;m<terms;m++)v-=sums[l*(terms+1)+m]*bowl[m];bowl[l]=v/sums[l*(terms+1)+l];}
    if(flat){const k=1+bowl[1]*bowl[1];return -2*bowl[0]/(k*Math.sqrt(k))/h;}
    const p=bowl[3], q=bowl[4], k=1+p*p+q*q;
    return -2*(bowl[0]*(1+q*q)+bowl[1]*(1+p*p)-bowl[2]*p*q)/(k*Math.sqrt(k))/h;
  }
  // And where there is too little for that: how the directions at its corners spread.
  function guessed(c){
    let all=0;
    for(let k=0;k<(flat?1:2);k++)for(let j=0;j<2;j++)for(let i=0;i<2;i++){
      const o=c+(i-1)+(j-1)*sy+(k-1)*sz;
      let x=0, y=0, z=0;
      for(let q=0;q<2;q++)for(let r=0;r<2;r++)for(let s=0;s<2;s++){const v=f[o+s+r*sy+q*sz];x+=s?-v:v;y+=r?-v:v;z+=q?-v:v;}
      if(flat)z=0;
      const long=Math.sqrt(x*x+y*y+z*z);
      if(long>0)all+=((i?x:-x)+(j?y:-y)+(flat?0:k?z:-z))/long;
    }
    return all/(flat?2:4)/h;
  }
  const placed=(c,d)=>(d===0?c%wide[0]-off[0]:d===1?Math.floor(c/wide[0])%wide[1]-off[1]:flat?0:Math.floor(c/(wide[0]*wide[1]))-off[2]);
  // How high the surface stands, as a pressure that the liquid has over the gas. Weight acts on the surface alone, the
  // pressure being told without that of what lies level: what is light beside it is not pushed as what is heavy.
  function lift(c){
    if(!weighs)return 0;
    size_=spot(c);
    let fallen=0;
    for(const d of axes)fallen+=sink[d]*(placed(c,d)+middle[d]);
    return -heavy*h*fallen;
  }
  const weighs=sink.some(v=>v!==0), drives=haul.some(v=>v!==0), most=(dims-1)/h, tight=k=>tension*Math.max(-most,Math.min(most,k));
  // What the surface pulls with where it goes along the side of a cell that is full.
  function pulls(c){const k=bends(c), up=lift(c);return up+(tension>0?tight(Number.isNaN(k)?guessed(c):k):0);}
  const rests=field(), lost=new Int32Array(count);
  function draw(V,dt){
    if(drives)for(const d of axes)if(haul[d]!==0){const list=faces[d], v=V[d];for(let q=0;q<list.length;q++)v[list[q]]+=dt*haul[d];}
    if(!weighs&&tension===0)return;
    let many=0;
    for(let q=0;q<count;q++){
      const c=cells[q], v=f[c];
      if(!(v>WISP&&v<1-WISP)){known[c]=0;continue;}
      const k=bends(c);rests[c]=lift(c);known[c]=1;bend[c]=k;
      if(tension===0)continue;
      if(!weighs)size_=spot(c);
      sizes[c]=size_;for(const d of axes)spots[d][c]=middle[d];
      if(Number.isNaN(k))lost[many++]=c;
    }
    for(let q=0;q<many;q++){const c=lost[q], k=fitted(c);bend[c]=Number.isNaN(k)?guessed(c):k;}
    if(tension>0)for(let q=0;q<count;q++){const c=cells[q];if(known[c])bend[c]=rests[c]+tight(bend[c]);}
    else for(let q=0;q<count;q++){const c=cells[q];if(known[c])bend[c]=rests[c];}
    for(const d of axes)if(wrapped[d]){const list=twins[d], s=stride[d], n=size[d];for(let q=0;q<list.length;q+=2){const c=list[q], end=c+(n-1)*s;known[c-s]=known[end];bend[c-s]=bend[end];}}
    for(const d of axes){
      const s=stride[d], list=faces[d], v=V[d];
      for(let q=0;q<list.length;q++){
        const c=list[q], jump=f[c]-f[c-s];
        if(jump===0)continue;
        const one=known[c]===1, two=known[c-s]===1, k=one?(two?(bend[c]+bend[c-s])/2:bend[c]):two?bend[c-s]:pulls(jump>0?c:inBox(c-s));
        v[c]+=dt*k*jump/h/(airy+heavy*(f[c]+f[c-s])/2);
      }
    }
  }
  // A cell as one of the box: across a side that comes round, the one at the other end; −1 in a wall.
  function inBox(c){
    let at_=c;
    for(const d of axes){const v=placed(c,d);if(v>=0&&v<size[d])continue;if(!wrapped[d])return -1;at_+=(v<0?size[d]:-size[d])*stride[d];}
    return at_;
  }

  // --- What liquid and gas rub with, over the whole step: (ρ − dt ∇·μ(∇ + ∇ᵀ)) V = ρ V*, by conjugate gradients.
  const mu=field(), rim=couples.map(()=>field()), weight=three(), left=three(), way=three(), pushed=three(), guide=three();
  function rubbed(V,out,share){
    for(const e of axes){frame(V[e],e);const w=weight[e], v=V[e], o=out[e], list=faces[e];for(let q=0;q<list.length;q++){const c=list[q];o[c]=w[c]*v[c];}}
    for(const e of axes){
      const v=V[e], o=out[e], s=stride[e], list=faces[e];
      for(let q=0;q<list.length;q++){const c=list[q];o[c]-=2*share*(mu[c]*(v[c+s]-v[c])-mu[c-s]*(v[c]-v[c-s]));}
    }
    couples.forEach(([e,d],n)=>{
      const kind=meets[n], eta=rim[n], v=V[e], u=V[d], se=stride[e], sd=stride[d], mine=out[e], hers=out[d];
      for(let q=0;q<faces[e].length;q++){
        const c=faces[e][q], g=c+sd;let push=0;
        // Before it along d, then after it: what the two directions do to each other, or what a wall holds back.
        const low=kind[c], high=kind[g];
        if(low===FREE)push-=eta[c]*(v[c]-v[c-sd]+u[c]-u[c-se]);else if(low===WALL||low===BOTH)push-=(mu[c]+mu[c-se])*v[c];
        if(high===FREE)push+=eta[g]*(v[g]-v[c]+u[g]-u[g-se]);else if(high===WALL||high===BOTH)push-=(mu[c]+mu[c-se])*v[c];
        mine[c]-=share*push;
      }
      for(let q=0;q<faces[d].length;q++){
        const c=faces[d][q], g=c+se;let push=0;
        const low=kind[c], high=kind[g];
        if(low===FREE)push-=eta[c]*(u[c]-u[c-se]+v[c]-v[c-sd]);else if(low===OTHER||low===BOTH)push-=(mu[c]+mu[c-sd])*u[c];
        if(high===FREE)push+=eta[g]*(u[g]-u[c]+v[g]-v[g-sd]);else if(high===OTHER||high===BOTH)push-=(mu[c]+mu[c-sd])*u[c];
        hers[c]-=share*push;
      }
    });
  }
  function rub(V,dt){
    const thick=liquid.viscosity-gas.viscosity, share=dt/(h*h);
    if(liquid.viscosity===0&&gas.viscosity===0)return 0;
    for(let c=0;c<total;c++)mu[c]=gas.viscosity+thick*clear(f[c]);
    couples.forEach(([e,d],n)=>{const eta=rim[n], se=stride[e], sd=stride[d];for(let c=se+sd;c<total;c++)eta[c]=(mu[c]+mu[c-se]+mu[c-sd]+mu[c-se-sd])/4;});
    for(const e of axes){
      const s=stride[e], w=weight[e], g=guide[e], list=faces[e];
      for(let q=0;q<list.length;q++){const c=list[q];w[c]=airy+heavy*(f[c]+f[c-s])/2;g[c]=w[c]+2*share*(mu[c]+mu[c-s]);}
    }
    // What each speed is held by itself with.
    couples.forEach(([e,d],n)=>{
      const kind=meets[n], eta=rim[n], se=stride[e], sd=stride[d];
      for(let q=0;q<faces[e].length;q++){const c=faces[e][q], g=c+sd;guide[e][c]+=share*((kind[c]===FREE?eta[c]:kind[c]===WALL||kind[c]===BOTH?mu[c]+mu[c-se]:0)+(kind[g]===FREE?eta[g]:kind[g]===WALL||kind[g]===BOTH?mu[c]+mu[c-se]:0));}
      for(let q=0;q<faces[d].length;q++){const c=faces[d][q], g=c+se;guide[d][c]+=share*((kind[c]===FREE?eta[c]:kind[c]===OTHER||kind[c]===BOTH?mu[c]+mu[c-sd]:0)+(kind[g]===FREE?eta[g]:kind[g]===OTHER||kind[g]===BOTH?mu[c]+mu[c-sd]:0));}
    });
    rubbed(V,pushed,share);
    let rho=0, first=0;
    for(const e of axes){const list=faces[e], r=left[e], w=weight[e], v=V[e], o=pushed[e], g=guide[e], y=way[e];for(let q=0;q<list.length;q++){const c=list[q];r[c]=w[c]*v[c]-o[c];y[c]=r[c]/g[c];rho+=r[c]*y[c];first+=w[c]*v[c]*v[c]*w[c]/g[c];}}
    let turns=0;
    const enough=1e-20*first;
    while(rho>enough){
      if(++turns>2000)fail('no speeds are found for what rubs');
      rubbed(way,pushed,share);
      let under=0;
      for(const e of axes){const list=faces[e], y=way[e], o=pushed[e];for(let q=0;q<list.length;q++){const c=list[q];under+=y[c]*o[c];}}
      const step=rho/under;
      let now=0;
      for(const e of axes){const list=faces[e], y=way[e], o=pushed[e], v=V[e], r=left[e], g=guide[e];for(let q=0;q<list.length;q++){const c=list[q];v[c]+=step*y[c];r[c]-=step*o[c];now+=r[c]*r[c]/g[c];}}
      if(!Number.isFinite(now))fail('no speeds are found for what rubs');
      const more=now/rho;rho=now;
      for(const e of axes){const list=faces[e], y=way[e], r=left[e], g=guide[e];for(let q=0;q<list.length;q++){const c=list[q];y[c]=r[c]/g[c]+more*y[c];}}
    }
    return turns;
  }

  // --- The pressure that lets no volume be made: conjugate gradients, led by the same question asked of ever larger cells.
  const ease=three(), r=field(), y=field(), o_=field();
  // Grids of cells twice as wide each, down to a few: `w[d]` is what joins a cell to the one before it, `b` what each is
  // asked for, `x` the answer. A row more all around, for what comes round.
  const levels=[];
  for(let [mx,my,mz]=size;;){
    const top=levels.length===0, tall=[1,top?wide[0]:mx+2,flat?0:top?sz:(mx+2)*(my+2)], shift=top?at(0,0,0):1+tall[1]+tall[2], many=top?total:(mx+2)*(my+2)*(flat?1:mz+2);
    const own={n:[mx,my,mz],s:tall,first:shift,w:axes.map(()=>new Float64Array(many)),one:new Float64Array(many),rest_:new Float64Array(many),b:top?r:new Float64Array(many),x:new Float64Array(many)};
    levels.push(own);
    const next=[mx,my,mz].map((v,d)=>d<dims&&v>2?Math.ceil(v/2):v);
    if(next.every((v,d)=>v===[mx,my,mz][d]))break;
    [mx,my,mz]=next;
  }
  // A cell across a side that comes round looks as it is.
  function reach(x,level=levels[0]){
    const {n,s,first}=level;
    for(const d of axes)if(wrapped[d]){
      const [a,b]=beside[d], sa=s[a], sb=s[b];
      for(let k=0;k<(b<dims?n[b]:1);k++)for(let i=0;i<(a<dims?n[a]:1);i++){const low=first+i*sa+k*sb, high=low+(n[d]-1)*s[d];x[low-s[d]]=x[high];x[high+s[d]]=x[low];}
    }
  }
  const light=levels[0].w, diagonal=levels[0].one, z=levels[0].x;
  function coarsen(){
    for(let q=0;q<count;q++){const c=cells[q];levels[0].rest_[c]=diagonal[c]>0?1/diagonal[c]:0;}
    for(let l=1;l<levels.length;l++){
      const fine=levels[l-1], own=levels[l], [nx_,ny_,nz_]=fine.n, half=axes.map(d=>fine.n[d]!==own.n[d]);
      for(const w of own.w)w.fill(0);
      own.one.fill(0);
      for(const d of axes){
        const w=fine.w[d], to=own.w[d], s=fine.s, t=own.s, n=fine.n[d];
        for(let k=0;k<nz_+(d===2?1:0);k++)for(let j=0;j<ny_+(d===1?1:0);j++)for(let i=0;i<nx_+(d===0?1:0);i++){
          const here=d===0?i:d===1?j:k;
          // Only the sides that two larger cells share; as far apart as they are.
          if(half[d]&&here%2&&here!==n)continue;
          const I=half[0]?(i+(d===0&&here===n?1:0))>>1:i, J=half[1]?(j+(d===1&&here===n?1:0))>>1:j, K=flat?0:half[2]?(k+(d===2&&here===n?1:0))>>1:k;
          to[own.first+I+J*t[1]+K*t[2]]+=w[fine.first+i+j*s[1]+k*s[2]]*(half[d]?.5:1);
        }
      }
      const [mx,my,mz]=own.n, t=own.s;
      for(let k=0;k<mz;k++)for(let j=0;j<my;j++)for(let i=0;i<mx;i++){const c=own.first+i+j*t[1]+k*t[2];let all=0;for(const d of axes)all+=own.w[d][c]+own.w[d][c+t[d]];own.one[c]=all;own.rest_[c]=all>0?1/all:0;}
    }
  }
  // Down: each cell set right by those before it, from nothing; what that leaves undone is asked of the larger cells.
  function down({n,s,first,w,rest_,b,x},{s:S,first:F,b:B_},half){
    const [mx,my,mz]=n, [wx,wy,wz]=w, t=s[1], q=s[2], hx=half[0]?1:0, hy=half[1]?1:0, hz=half[2]?1:0, T=S[1], Q=S[2];
    for(const d of axes)if(wrapped[d]){const [e,g]=beside[d];for(let k=0;k<(g<dims?n[g]:1);k++)for(let i=0;i<(e<dims?n[e]:1);i++){const low=first+i*s[e]+k*s[g];x[low-s[d]]=0;x[low+n[d]*s[d]]=0;}}
    if(flat)for(let j=0;j<my;j++)for(let c=first+j*t, end=c+mx;c<end;c++)x[c]=(b[c]+wx[c]*x[c-1]+wy[c]*x[c-t])*rest_[c];
    else for(let k=0;k<mz;k++)for(let j=0;j<my;j++)for(let c=first+j*t+k*q, end=c+mx;c<end;c++)x[c]=(b[c]+wx[c]*x[c-1]+wy[c]*x[c-t]+wz[c]*x[c-q])*rest_[c];
    reach(x,arguments[0]);
    B_.fill(0);
    for(let k=0;k<(flat?1:mz);k++)for(let j=0;j<my;j++){
      const row=F+(j>>hy)*T+(k>>hz)*Q;let c=first+j*t+k*q;
      if(flat)for(let i=0;i<mx;i++,c++)B_[row+(i>>hx)]+=wx[c+1]*x[c+1]+wy[c+t]*x[c+t];
      else for(let i=0;i<mx;i++,c++)B_[row+(i>>hx)]+=wx[c+1]*x[c+1]+wy[c+t]*x[c+t]+wz[c+q]*x[c+q];
    }
    for(const d of axes)if(wrapped[d]){
      const [e,g]=beside[d], v=w[d];
      for(let k=0;k<(g<dims?n[g]:1);k++)for(let i=0;i<(e<dims?n[e]:1);i++){
        const low=first+i*s[e]+k*s[g], place=[0,0,0];place[e]=i;if(g<3)place[g]=k;
        B_[F+(place[0]>>hx)+(place[1]>>hy)*T+(place[2]>>hz)*Q]+=v[low]*x[low-s[d]];
      }
    }
  }
  // Up: what the larger cells answer, then each set right by all around it, from the last to the first.
  function up({n,s,first,w,rest_,b,x},{s:S,first:F,x:X},half){
    const [mx,my,mz]=n, [wx,wy,wz]=w, t=s[1], q=s[2], hx=half[0]?1:0, hy=half[1]?1:0, hz=half[2]?1:0, T=S[1], Q=S[2];
    for(let k=0;k<(flat?1:mz);k++)for(let j=0;j<my;j++){const row=F+(j>>hy)*T+(k>>hz)*Q;let c=first+j*t+k*q;for(let i=0;i<mx;i++,c++)x[c]+=X[row+(i>>hx)];}
    reach(x,arguments[0]);
    if(flat)for(let j=my-1;j>=0;j--)for(let end=first+j*t, c=end+mx-1;c>=end;c--)x[c]=(b[c]+wx[c]*x[c-1]+wx[c+1]*x[c+1]+wy[c]*x[c-t]+wy[c+t]*x[c+t])*rest_[c];
    else for(let k=mz-1;k>=0;k--)for(let j=my-1;j>=0;j--)for(let end=first+j*t+k*q, c=end+mx-1;c>=end;c--)x[c]=(b[c]+wx[c]*x[c-1]+wx[c+1]*x[c+1]+wy[c]*x[c-t]+wy[c+t]*x[c+t]+wz[c]*x[c-q]+wz[c+q]*x[c+q])*rest_[c];
  }
  // The few largest cells: to and fro.
  function few(own){
    const {n,s,first,w,rest_,b,x}=own, [mx,my,mz]=n, [wx,wy,wz]=w, t=s[1], q=s[2];
    const right=c=>{let all=b[c]+wx[c]*x[c-1]+wx[c+1]*x[c+1]+wy[c]*x[c-t]+wy[c+t]*x[c+t];if(!flat)all+=wz[c]*x[c-q]+wz[c+q]*x[c+q];x[c]=all*rest_[c];};
    x.fill(0);
    for(let turn_=0;turn_<4;turn_++){for(let k=0;k<mz;k++)for(let j=0;j<my;j++)for(let i=0;i<mx;i++)right(first+i+j*t+k*q);reach(x,own);}
    for(let turn_=0;turn_<4;turn_++){for(let k=mz-1;k>=0;k--)for(let j=my-1;j>=0;j--)for(let i=mx-1;i>=0;i--)right(first+i+j*t+k*q);reach(x,own);}
  }
  const halves=levels.slice(1).map((own,l)=>[0,1,2].map(d=>d<dims&&own.n[d]!==levels[l].n[d]));
  function lead(){
    const last_=levels.length-1;
    for(let l=0;l<last_;l++)down(levels[l],levels[l+1],halves[l]);
    few(levels[last_]);
    for(let l=last_-1;l>=0;l--)up(levels[l],levels[l+1],halves[l]);
  }
  function lose(V){
    for(let q=0;q<count;q++){const c=cells[q];let all=B[0][c+1]*V[0][c+1]-B[0][c]*V[0][c]+B[1][c+sy]*V[1][c+sy]-B[1][c]*V[1][c];if(!flat)all+=B[2][c+sz]*V[2][c+sz]-B[2][c]*V[2][c];r[c]=-all;}
  }
  function spreadOut(x,out){
    const [wx,wy,wz]=light;
    reach(x);
    for(let q=0;q<count;q++){
      const c=cells[q];
      let all=diagonal[c]*x[c]-wx[c]*x[c-1]-wx[c+1]*x[c+1]-wy[c]*x[c-sy]-wy[c+sy]*x[c+sy];
      if(!flat)all-=wz[c]*x[c-sz]+wz[c+sz]*x[c+sz];
      out[c]=all;
    }
  }
  function project(V,dt,pulled=true,over=dt){
    diagonal.fill(0);
    for(const d of axes){
      const s=stride[d], list=faces[d], w=light[d], e=ease[d];
      for(let q=0;q<list.length;q++){const c=list[q];e[c]=1/(airy+heavy*(f[c]+f[c-s])/2);}
      // At a side that is open the room is half a cell away.
      for(const vent of vents)if(vent.d===d)e[vent.face]*=2;
      for(let q=0;q<list.length;q++){const c=list[q];w[c]=A[d][c]*e[c];}
      pair(w,d);pair(V[d],d);
      for(let q=0;q<count;q++){const c=cells[q];diagonal[c]+=w[c]+w[c+s];}
    }
    lose(V);
    const scale=h/dt;
    for(let q=0;q<count;q++)r[cells[q]]*=scale;
    // A room without a way out can take no more than it gives; the rest is rounding.
    for(let n=0;n<rooms.length;n++)if(!rooms[n].vented){
      let mean=0;for(let q=0;q<count;q++){const c=cells[q];if(room[c]===n)mean+=r[c];}
      mean/=rooms[n].cells;for(let q=0;q<count;q++){const c=cells[q];if(room[c]===n)r[c]-=mean;}
    }
    const worst=()=>{let top=0;for(let q=0;q<count;q++){const v=Math.abs(r[cells[q]]);if(!(v<=top))top=v;}return top;};
    // As much of a cell as may be made or lost in this step; and what no digits are left for.
    const slack=1e-14*worst(), enough=Math.max(slack,tolerance*h*h/(dt*over));
    // Begin with the pressure there was.
    for(const {cell,out,d,lies} of vents)p[cell+out*stride[d]]=pulled?-heavy*f[cell]*lies:0;
    spreadOut(p,o_);
    for(let q=0;q<count;q++){const c=cells[q];r[c]-=o_[c];}
    let turns=0, most=worst();
    if(!(most<=slack)){
      coarsen();
      lead();
      let rho=0;
      for(let q=0;q<count;q++){const c=cells[q];y[c]=z[c];rho+=r[c]*z[c];}
      for(;;){
        if(++turns>2000)fail('no pressure is found');
        spreadOut(y,o_);
        let under=0;
        for(let q=0;q<count;q++){const c=cells[q];under+=y[c]*o_[c];}
        const step=rho/under;
        for(let q=0;q<count;q++){const c=cells[q];p[c]+=step*y[c];r[c]-=step*o_[c];}
        most=worst();
        if(!Number.isFinite(most))fail('no pressure is found');
        if(most<=enough)break;
        lead();
        let now=0;
        for(let q=0;q<count;q++){const c=cells[q];now+=r[c]*z[c];}
        const more=now/rho;rho=now;
        for(let q=0;q<count;q++){const c=cells[q];y[c]=z[c]+more*y[c];}
      }
    }
    reach(p);
    for(const d of axes){
      const s=stride[d], list=faces[d], v=V[d], e=ease[d];
      for(let q=0;q<list.length;q++){const c=list[q];v[c]-=dt/h*e[c]*(p[c]-p[c-s]);}
    }
    return turns;
  }

  // --- How long a step may be: nothing crosses more than a part of a cell, no wave of a cell's length outruns it.
  const fall=Math.max(...gravity.map(Math.abs)), rest=Math.min(fall>0?.5*Math.sqrt(h/fall):Infinity,tension>0?Math.sqrt((liquid.density+gas.density)*h*h*h/(4*Math.PI*tension)):Infinity);
  function longest(){
    let most=0;
    for(let q=0;q<count;q++){
      const c=cells[q];let all=0;
      for(const d of axes){const s=stride[d], v=Math.abs(B[d][c]*U[d][c]), w=Math.abs(B[d][c+s]*U[d][c+s]);all+=v>w?v:w;}
      if(all>most)most=all;
    }
    if(!Number.isFinite(most))fail('the speeds have no bound');
    return Math.min(rest,most>0?courant*h/most:Infinity);
  }
  shown(f);
  for(const d of axes){pair(U[d],d);for(const c of faces[d])B[d][c]=A[d][c];pair(B[d],d);}
  // The speeds it is given are first made to lose no volume: what is light gives way.
  if(source.flow!==undefined){
    const slow=longest();
    if(slow<Infinity){project(U,slow,false);for(const d of axes)pair(U[d],d);p.fill(0);}
  }
  // What pulls and pushes at first: the pressure is that of what its surface pulls with, on the whole; then as it must be.
  if(rest<Infinity){
    draw(G,1);
    let mean=0, many=0;
    for(let q=0;q<count;q++){const c=cells[q];if(known[c]){mean+=bend[c];many++;}}
    if(many===0)for(const d of axes)for(const c of faces[d])if(f[c]!==f[c-stride[d]]){mean+=pulls(f[c]>f[c-stride[d]]?c:c-stride[d]);many++;}
    for(let q=0;q<count;q++){const c=cells[q];p[c]=many>0?mean/many*f[c]:0;}
    for(const d of axes)for(const c of faces[d])G[d][c]*=rest;
    project(G,rest);
    for(const d of axes)for(const c of faces[d])G[d][c]/=rest;
  }

  const V=three(), W=three(), bare=three(), first=field(), kept_=field(), last={steps:0,turns:0,rubs:0,early:0};
  function step(dt){
    // How fast all goes in the middle of the step, if nothing pulls: that is what it is carried with.
    first.set(f);kept_.set(p);p.set(q_);
    // What pulls and pushes was given for a step as long as the last: half of what this one is longer by is still to come.
    const more=(dt-pace)/2;pace=dt;
    for(const d of axes){const list=faces[d], u=U[d], v=V[d], w=W[d], g=G[d];v.set(u);if(more!==0)for(let q=0;q<list.length;q++){const c=list[q];v[c]+=more*g[c];}w.set(v);}
    carry(W,dt/2,U,null);
    last.early+=project(W,dt/2,false,dt);
    q_.set(p);p.set(kept_);f.set(first);
    for(const d of axes){pair(W[d],d);frame(W[d],d);for(const {face} of feeds)W[d][face]=U[d][face];}
    carry(V,dt,W,W);
    // What rubs is what moves: the speeds with what pulled and pushed them in the step before, which is taken back after.
    for(const d of axes){const list=faces[d], v=V[d], g=G[d];for(let q=0;q<list.length;q++){const c=list[q];v[c]+=dt*g[c];}}
    last.rubs+=rub(V,dt);
    for(const d of axes){const list=faces[d], v=V[d], g=G[d], b=bare[d];for(let q=0;q<list.length;q++){const c=list[q];b[c]=v[c]-dt*g[c];v[c]=b[c];}}
    if(rest<Infinity)draw(V,dt);
    last.turns+=project(V,dt);
    for(const d of axes){
      const list=faces[d], v=V[d], g=G[d], b=bare[d], u=U[d];
      for(let q=0;q<list.length;q++){const c=list[q];g[c]=(v[c]-b[c])/dt;u[c]=v[c];}
      pair(u,d);
    }
    turn=(turn+1)%6;last.steps++;
  }

  const nameOf=side=>FREE_SIDES[side], spans=side=>{const d=side>>1;return d===0?ny*nz:d===1?nx*nz:nx*ny;}, faceOf=new Map(sides.map(own=>[own.side*4194304+own.index,own]));
  // m³ through the faces of a side in one step: more than nothing comes in.
  function feed(given,seconds){
    const list=[], net=new Float64Array(rooms.length);
    only(given,FREE_SIDES,'given');
    for(const [name,amounts] of Object.entries(given)){
      const side=FREE_SIDES.indexOf(name);
      need((Array.isArray(amounts)||amounts instanceof Float64Array)&&amounts.length===spans(side)&&amounts.every(v=>finite(v,-1e9,1e9)),'given.'+name+': m³ for each of its faces');
      amounts.forEach((amount,index)=>{
        if(amount===0)return;
        const own=faceOf.get(side*4194304+index);
        need(own&&!own.bare,'given.'+name+'['+index+']: a face that is no wall of the liquid');
        list.push({side,index,d:own.d,face:own.face,cell:own.cell,into:side%2?-1:1,amount,left:amount,rate:0});
        net[room[own.cell]]+=amount;
      });
    }
    rooms.forEach(({vented,cells:many},n)=>{if(!vented&&!(Math.abs(net[n])<=1e-12*many*volume))fail('what comes in has no way out');});
    for(const own of list){own.rate=own.amount/seconds;B[own.d][own.face]=1;U[own.d][own.face]=own.into*own.rate/(h*h);}
    feeds=list;
  }
  const kept=()=>({f:f.slice(),U:U.map(v=>v.slice()),G:G.map(v=>v.slice()),p:p.slice(),q:q_.slice(),pace,turn,tick,time,told:{...told}});
  function put(state){f.set(state.f);p.set(state.p);q_.set(state.q);U.forEach((v,d)=>v.set(state.U[d]));G.forEach((v,d)=>v.set(state.G[d]));({pace,turn,tick,time}=state);Object.assign(told,state.told);}
  /** One atomic step of `seconds`, in as many of its own as it takes. */
  function advance(seconds,moreOptions={}){
    alive();
    only(moreOptions,['given'],'advance options');
    need(finite(seconds,1e-12,1e6),'seconds');
    const before=kept();
    last.steps=last.turns=last.rubs=0;
    for(const vent of vents)vent.ran=0;
    const out={};
    try{
      feed(moreOptions.given??{},seconds);
      let left_=seconds;
      while(left_>0){
        const some=Math.max(1,Math.ceil(left_/longest()-1e-9));
        if(last.steps+some>MAX_FREE_STEPS)fail('too many steps');
        const dt=left_/some;
        // What a face did not find liquid for, it asks for again.
        for(const own of feeds){own.rate=own.left/left_;U[own.d][own.face]=own.into*own.rate/(h*h);}
        step(dt);
        left_=some===1?0:left_-dt;
      }
      let came=0, gone=0;
      for(const own of feeds){if(Math.abs(own.left)>1e-9*volume)fail('there is less liquid than a face is to let out');came+=own.amount-own.left;}
      for(const vent of vents){gone+=vent.ran;(out[nameOf(vent.side)]??=new Float64Array(spans(vent.side)))[vent.index]=vent.ran;}
      told.came+=came;told.gone+=gone;tick++;time+=seconds;
      return {tick,time,...last,came,gone,out,...ledger()};
    }catch(error){put(before);shown(f);throw error;}
    finally{for(const {d,face} of feeds)B[d][face]=U[d][face]=a[d][face]=F[d][face]=M[d][face]=0;feeds=[];}
  }
  function ledger(){
    const held=sum(f)*volume;
    return {volume:held,entered:told.came,left:told.gone,residual:held-(initial+told.came-told.gone+told.slack)};
  }
  const listed=values=>{const out=new Float64Array(nx*ny*nz);each((c,i,j,k)=>{out[i+nx*(j+ny*k)]=values[c];});return out;};
  // Liquid, or gas, that hangs together: cells that hold half of a cell or more; and with each, what is at its rim.
  function pieces(of){
    need(of==='liquid'||of==='gas','pieces of liquid or of gas');
    const share=c=>of==='liquid'?clear(f[c]):1-clear(f[c]), mark=new Int32Array(total).fill(-1), found=[];
    const near=(c,visit)=>{for(const d of axes){const s=stride[d];for(const [face,next] of [[c,c-s],[c+s,c+s]]){const other=wrapOf(next,d);if(shareOf(face,d)>0&&other>=0&&!solid[other])visit(other,next);}}};
    function flood(first,least,fine){
      const own=[first], label=found.length;mark[first]=label;
      for(let q=0;q<own.length;q++)near(own[q],other=>{if(mark[other]<0&&share(other)>=least){mark[other]=label;own.push(other);}});
      found.push({own,fine});
    }
    for(const c of cells)if(mark[c]<0&&share(c)>=.5)flood(c,.5,false);
    const rim_=[];
    for(const c of cells)if(mark[c]<0&&share(c)>WISP){let best=-1, most=0;near(c,other=>{if(mark[other]>=0&&share(other)>most&&!found[mark[other]].fine){most=share(other);best=mark[other];}});if(best>=0)rim_.push([c,best]);}
    for(const [c,label] of rim_){mark[c]=label;found[label].own.push(c);}
    for(const c of cells)if(mark[c]<0&&share(c)>WISP)flood(c,WISP,true);
    const out=found.map(({own,fine})=>{
      let all=0;const middle_=[0,0,0], goes=[0,0,0], origin=placeOf(own[0]);
      for(const c of own){
        const v=share(c), place=placeOf(c);all+=v;
        for(const d of axes){
          // Told from the first cell, the short way round.
          let far=place[d]-origin[d];if(wrapped[d]){if(far>size[d]/2)far-=size[d];if(far<-size[d]/2)far+=size[d];}
          middle_[d]+=v*(origin[d]+far+.5)*h;goes[d]+=v*(U[d][c]+U[d][c+stride[d]])/2;
        }
      }
      return {volume:all*volume,cells:own.length,fine,middle:middle_.slice(0,dims).map(v=>v/all),speed:goes.slice(0,dims).map(v=>v/all)};
    });
    return out.sort((a,b)=>b.volume-a.volume);
  }
  /** J: of what moves, of how high it is, and of its surface. */
  function energy(){
    let moving=0, lifted=0, wide_=0;
    // The speeds are half a step ahead of the rest: taken back by that.
    for(const d of axes){
      const s=stride[d], u=U[d], g=G[d], list=faces[d];
      for(let q=0;q<list.length;q++){const c=list[q], v=u[c]-pace/2*g[c];moving+=A[d][c]*(airy+heavy*(f[c]+f[c-s])/2)*v*v/2;}
      for(const vent of vents)if(vent.d===d){const c=vent.face, v=u[c]-pace/2*g[c];moving-=A[d][c]*(airy+heavy*f[vent.cell])*v*v/4;}
    }
    for(let q=0;q<count;q++){
      const c=cells[q], share=clear(f[c]);let fallen=0;
      for(const d of axes)fallen+=sink[d]*(placed(c,d)+.5)*h;
      lifted-=(airy+heavy*f[c])*fallen;
      if(share>WISP&&share<1-WISP){
        normal(c);
        const n=[N0,N1,N2], a=Math.abs(N0), b=Math.abs(N1), g=Math.abs(N2);
        wide_+=facet(a,b,g,share);
        // The middle of the liquid is not that of the cell: by what it lacks, on the side of its surface.
        const far=planeFor(a,b,g,share);
        for(const d of axes)if(sink[d]!==0)lifted-=heavy*sink[d]*h*(n[d]>=0?1:-1)*(leaning(a,b,g,far,d)-share/2);
      }
    }
    return {moving:moving*volume,lifted:lifted*volume,surface:tension*wide_*h*h};
  }
  // ∫ x_d over what lies behind a plane in a cube of side one, by slices.
  function leaning(a,b,g,far,d){
    const m=d===0?a:d===1?b:g;let all=0;
    for(let q=0;q<8;q++)for(const [t,w] of [[.2113248654051871,.5],[.7886751345948129,.5]]){const x=(q+t)/8;all+=w/8*x*behindPlane(d===0?0:a,d===1?0:b,d===2?0:g,far-m*x);}
    return all;
  }
  const api={
    format:FREE_SURFACE_FORMAT,signature:key,nx,ny,nz,cell:h,
    get tick(){return tick;},get time(){return time;},
    advance,ledger(){alive();return ledger();},energy(){alive();return energy();},pieces(of='liquid'){alive();return pieces(of);},
    /** How much of each cell is liquid, `i + nx (j + ny k)`; nothing in a block. */
    fraction(){alive();return listed(f);},
    /** m/s through the face before each cell, along each axis. */
    speed(){alive();return Object.fromEntries(axes.map(d=>['xyz'[d],listed(U[d])]));},
    /** Pa over the room, in the middle of each cell. */
    pressure(){alive();const out=listed(p);each((c,i,j,k)=>{let fallen=0;for(const d of axes)fallen+=sink[d]*([i,j,k][d]+.5)*h;out[i+nx*(j+ny*k)]=solid[c]?0:p[c]+(airy+heavy*f[c])*fallen;});return out;},
    /** The surface as triangles, in metres from the corner of the box; `closed` with what it leans on, as a body. */
    surface(surfaceOptions={}){alive();return {tick,...liquidSkin({nx,ny,nz,cell:h,fraction:listed(f),solid:spec.blocks.length?Uint8Array.from(listed(solid)):null,wrap:spec.wrap},surfaceOptions)};},
    checkpoint(){
      alive();
      const all=(values,list)=>{const out=new Array(list.length);for(let q=0;q<list.length;q++)out[q]=values[list[q]];return out;};
      return {format:FREE_SURFACE_FORMAT,producer:CHECKPOINT_PRODUCER,stateCodec:numericStateCodec(FREE_SURFACE_FORMAT),surface:key,tick,time,pace,turn,...told,initial,
        fraction:all(f,cells),pressure:all(p,cells),early:all(q_,cells),speed:axes.map(d=>all(U[d],faces[d])),drawn:axes.map(d=>all(G[d],faces[d]))};
    },
    restore(saved,restoreOptions={}){alive();only(restoreOptions,['checkpointMigration'],'restore options');restore(saved,restoreOptions.checkpointMigration);},
    dispose(){disposed=true;},
  };
  function restore(saved,mode){
    only(saved,['format','producer','stateCodec','surface','tick','time','pace','turn','came','gone','slack','initial','fraction','pressure','early','speed','drawn'],'checkpoint');
    admitNumericCheckpoint(saved,FREE_SURFACE_FORMAT,mode);
    if(saved.surface!==key)fail('this checkpoint belongs to another free surface');
    const list=(v,many,low,high)=>Array.isArray(v)&&v.length===many&&v.every(x=>finite(x,low,high)), four=(v,low,high)=>Array.isArray(v)&&v.length===dims&&v.every((own,d)=>list(own,faces[d].length,low,high));
    if(!Number.isSafeInteger(saved.tick)||saved.tick<0||!finite(saved.time,0,1e12)||!finite(saved.pace,0,1e6)||!Number.isInteger(saved.turn)||saved.turn<0||saved.turn>5||![saved.came,saved.gone,saved.slack,saved.initial].every(v=>finite(v,-1e12,1e12))||
       !list(saved.fraction,count,-1e-6,1+1e-6)||!list(saved.pressure,count,-1e15,1e15)||!list(saved.early,count,-1e15,1e15)||!four(saved.speed,-1e6,1e6)||!four(saved.drawn,-1e12,1e12))fail('invalid checkpoint');
    f.fill(0);p.fill(0);q_.fill(0);
    cells.forEach((c,q)=>{f[c]=saved.fraction[q];p[c]=saved.pressure[q];q_[c]=saved.early[q];});
    for(const d of axes){U[d].fill(0);G[d].fill(0);faces[d].forEach((c,q)=>{U[d][c]=saved.speed[d][q];G[d][c]=saved.drawn[d][q];});pair(U[d],d);}
    ({tick,time,pace,turn,initial}=saved);Object.assign(told,{came:saved.came,gone:saved.gone,slack:saved.slack});
    shown(f);
  }
  if(options.checkpoint!==undefined)restore(options.checkpoint,options.checkpointMigration);
  return api;
}
