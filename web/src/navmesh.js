// A continuous walkable surface, built from the shapes of a world document:
// the tops an upright agent can stand on, less what its body would touch, cut
// into convex cells. Then the shortest route over it, and nothing else: no
// physics is read while building or searching, no clock advances, nothing is
// decided for an agent. `validateRoute` is the one that asks the world.
//
// Everything is planar: x and z. A cell knows the plane it lies on, so a
// height is always one evaluation away.
import {frameOf} from './navigation.js';

const finite=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const tuple=(v,n,limit=1000)=>Array.isArray(v)&&v.length===n&&v.every(x=>finite(x,-limit,limit));
const plain=(value,keys,label)=>{
  if(value===null||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))
    throw new TypeError('Invalid '+label);
};
export const NAVMESH_FORMAT='this.navmesh/1';
// Lengths in metres. FLUSH: two tops closer than this are one level. SEAM: two
// edges closer than this are one edge. THIN: narrower than this is nothing.
const FLUSH=2e-5, SEAM=1e-3, THIN=1e-6;
// An arc around a corner is drawn from outside with one side per this angle:
// the agent keeps its distance, plus at most 0.5 % of it.
const ARC=Math.PI/16;
const MAX_CELLS=20_000, MAX_LINKS=32;

const cross=(ax,az,bx,bz)=>ax*bz-az*bx;
const rotate=([x,y,z,w],[a,b,c])=>{
  const tx=2*(y*c-z*b),ty=2*(z*a-x*c),tz=2*(x*b-y*a);
  return [a+w*tx+y*tz-z*ty,b+w*ty+z*tx-x*tz,c+w*tz+x*ty-y*tx];
};
const unit=q=>{const n=Math.hypot(...q);return q.map(v=>v/n);};
const times=([a,b,c,d],[e,f,g,h])=>[d*e+a*h+b*g-c*f,d*f-a*g+b*h+c*e,d*g+a*f-b*e+c*h,d*h-a*e-b*f-c*g];
const nodeRotation=node=>{
  if(node.quaternion)return unit(node.quaternion);
  const [a,b,c]=(node.rotation??[0,0,0]).map(v=>v*Math.PI/360),x=[Math.sin(a),0,0,Math.cos(a)],y=[0,Math.sin(b),0,Math.cos(b)],z=[0,0,Math.sin(c),Math.cos(c)];
  return times(times(x,y),z);
};

/** Convex outline of points [x, z], counter-clockwise, collinear points left out. */
function hull(points){
  const sorted=[...points].sort((a,b)=>a[0]-b[0]||a[1]-b[1]), ring=[];
  for(const row of [sorted,[...sorted].reverse()]){
    const chain=[];
    for(const p of row){
      while(chain.length>1){
        const a=chain.at(-2),b=chain.at(-1);
        if(cross(b[0]-a[0],b[1]-a[1],p[0]-a[0],p[1]-a[1])>0)break;
        chain.pop();
      }
      chain.push(p);
    }
    chain.pop();
    ring.push(...chain);
  }
  // Only once the outline is known: a point a nanometre off the line between
  // its neighbours says nothing. Asked earlier, it could drop an end of that line.
  for(let i=0;i<ring.length&&ring.length>2;){
    const n=ring.length;
    if(toSegment(ring[i],ring[(i+n-1)%n],ring[(i+1)%n])<1e-9){ring.splice(i,1);i=Math.max(0,i-1);}
    else i++;
  }
  return ring;
}
// Directions around a circle, as the corners of a polygon that contains it.
const ROUND=Array.from({length:32},(_,k)=>{const a=(k+.5)*Math.PI/16,r=1/Math.cos(Math.PI/32);return [Math.cos(a)*r,Math.sin(a)*r];});
/** A convex outline grown by `r`: exact along its sides, drawn from outside around its corners. */
function grow(outline,r){
  if(r===0)return outline;
  if(outline.length<3)return hull(outline.flatMap(([x,z])=>ROUND.map(([u,v])=>[x+u*r,z+v*r])));
  const out=[],n=outline.length;
  for(let i=0;i<n;i++){
    const [x,z]=outline[i],before=outline[(i+n-1)%n],after=outline[(i+1)%n];
    const from=Math.atan2(-(x-before[0]),z-before[1]),to=Math.atan2(-(after[0]-x),after[1]-z);
    // A convex corner turns by less than half a circle; rounding may say a hair less than nothing.
    let turn=to-from;
    if(turn<-Math.PI)turn+=2*Math.PI;
    turn=Math.max(0,turn);
    const parts=Math.max(1,Math.ceil(turn/ARC)),half=turn/parts/2,reach=r/Math.cos(half);
    for(let k=0;k<parts;k++){const angle=from+half*(2*k+1);out.push([x+Math.cos(angle)*reach,z+Math.sin(angle)*reach]);}
  }
  return out;
}

// --- Solids ------------------------------------------------------------------
// A solid is known by its support: how far it reaches along a direction. One
// made of points keeps them, a round one its axis; both the flat faces of it
// that look up.
const CORNERS=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]];
const SIDES=[[0,3,2,1],[4,5,6,7],[0,1,5,4],[3,7,6,2],[0,4,7,3],[1,2,6,5]];
function solidOf(shape,at,turn){
  const place=p=>{const r=rotate(turn,p);return [r[0]+at[0],r[1]+at[1],r[2]+at[2]];};
  if(shape.kind==='box'||shape.kind==='convexHull'){
    const points=shape.kind==='box'?CORNERS.map(c=>place(c.map((s,i)=>s*shape.halfExtents[i]))):shape.points.map(place);
    const support=(x,y,z)=>{let far=-Infinity;for(const p of points)far=Math.max(far,x*p[0]+y*p[1]+z*p[2]);return far;};
    return {points,support,faces:shape.kind==='box'?SIDES.map(side=>side.map(i=>points[i])):hullFaces(points)};
  }
  // A ball run along an axis, or a disc run along it.
  const [ax,ay,az]=rotate(turn,[0,1,0]),half=shape.halfHeight??0,flat=shape.kind==='cylinder',round=shape.radius;
  const support=(x,y,z)=>{
    const along=x*ax+y*ay+z*az;
    return x*at[0]+y*at[1]+z*at[2]+half*Math.abs(along)+round*(flat?Math.sqrt(Math.max(0,x*x+y*y+z*z-along*along)):Math.hypot(x,y,z));
  };
  const ring=y=>Array.from({length:32},(_,k)=>{const a=k*Math.PI/16;return place([Math.cos(a)*round,y,Math.sin(a)*round]);});
  return {axis:[ax,az],support,faces:flat?[ring(half),ring(-half)]:[]};
}
// Faces of the hull of at most 32 points: every plane through three of them
// that leaves the others on one side.
function hullFaces(points){
  const faces=[],n=points.length,size=Math.max(...points.map(p=>Math.hypot(...p.map((v,i)=>v-points[0][i]))));
  const seen=new Set();
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)for(let k=j+1;k<n;k++){
    const u=points[j].map((v,a)=>v-points[i][a]),v=points[k].map((w,a)=>w-points[i][a]);
    let normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    const length=Math.hypot(...normal);
    if(length<1e-9*size*size)continue;
    normal=normal.map(c=>c/length);
    const level=points.map(p=>p.reduce((sum,c,a)=>sum+normal[a]*(c-points[i][a]),0)),near=1e-6*size;
    const above=level.some(d=>d>near),below=level.some(d=>d<-near);
    if(above&&below)continue;
    const on=level.flatMap((d,index)=>Math.abs(d)<=near?[index]:[]),key=on.join();
    if(seen.has(key))continue;
    seen.add(key);
    faces.push(on.map(index=>points[index]));
  }
  return faces;
}

/**
 * The bodies a mesh is made of. Fixed ones always; a moving one only when
 * `include` names it, where it is now. With `frame`, everything is told in the
 * coordinates of that body.
 */
function gather(document,{world,include,frame}){
  const nodes=new Map(document.scene.nodes.map(node=>[node.id,node])),bodies=document.simulation?.bodies??[];
  const known=new Map(bodies.map(body=>[body.id,body]));
  for(const id of [...include,...(frame===undefined?[]:[frame])])if(!known.has(id)||known.get(id).sensor)throw new TypeError('Navmesh body '+String(id)+' is not a solid body of the document');
  const poseOf=id=>{
    if(world){const pose=world.pose(id);return pose&&{position:pose.position,rotation:unit(pose.rotation)};}
    const node=nodes.get(id);
    return {position:node.position??[0,0,0],rotation:nodeRotation(node)};
  };
  const base=frame===undefined?undefined:poseOf(frame);
  if(frame!==undefined&&!base)throw new TypeError('Navmesh frame '+frame+' is not in the world');
  if(base&&rotate(base.rotation,[0,1,0])[1]<1-1e-6)throw new TypeError('Navmesh frame '+frame+' is not upright');
  const back=base&&[-base.rotation[0],-base.rotation[1],-base.rotation[2],base.rotation[3]];
  const solids=[];
  for(const body of bodies){
    // Told in a frame, only what travels with it belongs to the mesh.
    const wanted=frame===undefined?body.mode==='fixed'||include.includes(body.id):body.id===frame||include.includes(body.id);
    if(body.sensor||!wanted)continue;
    const pose=poseOf(body.id);
    if(!pose)continue; // reserved and not born, or gone
    const {position,rotation}=base?{position:rotate(back,pose.position.map((v,i)=>v-base.position[i])),rotation:times(back,pose.rotation)}:pose;
    const parts=body.shape.kind==='compound'?body.shape.parts:[{shape:body.shape}];
    parts.forEach((part,index)=>{
      const local=part.position??[0,0,0],offset=rotate(rotation,local);
      const turn=part.rotation?times(rotation,unit(part.rotation)):rotation;
      solids.push({owner:body.id,part:index,...solidOf(part.shape,position.map((v,i)=>v+offset[i]),turn)});
    });
  }
  return solids;
}
// y = a·x + b·z + c through a face, or undefined when it looks down or is too steep.
function planeOf(face,minNormalY){
  // Newell: the normal of a planar polygon, whatever its first corner.
  let nx=0,ny=0,nz=0;
  const middle=[0,1,2].map(k=>face.reduce((sum,p)=>sum+p[k],0)/face.length);
  const ring=hull(face.map(p=>[p[0],p[2]]));
  if(ring.length<3)return undefined;
  const heights=ring.map(([x,z])=>face.find(p=>Math.abs(p[0]-x)<1e-9&&Math.abs(p[2]-z)<1e-9)[1]);
  for(let i=0;i<ring.length;i++){
    const j=(i+1)%ring.length,p=[ring[i][0],heights[i],ring[i][1]],q=[ring[j][0],heights[j],ring[j][1]];
    nx+=(p[1]-q[1])*(p[2]+q[2]);ny+=(p[2]-q[2])*(p[0]+q[0]);nz+=(p[0]-q[0])*(p[1]+q[1]);
  }
  const length=Math.hypot(nx,ny,nz);
  if(length<1e-12||Math.abs(ny)/length<minNormalY)return undefined;
  const a=-nx/ny,b=-nz/ny;
  return {ring,a:Math.abs(a)<1e-9?0:a,b:Math.abs(b)<1e-9?0:b,c:middle[1]-a*middle[0]-b*middle[2]};
}
// The centres an agent on `face` cannot have because of `solid`: it would meet
// what rises between `low` and `high` above the ground under its own centre.
// `radius` 0 gives what covers the ground itself. Never less than the truth.
function shadow(face,solid,low,high,radius){
  const {a,b,c}=face,flat=a===0&&b===0,lean=radius*Math.hypot(a,b);
  if(solid.support(-a,1,-b)-c<=low-lean||-solid.support(a,-1,b)-c>=high+lean)return undefined;
  if(solid.axis)return roundShadow(face,solid,low,high,radius);
  // In the sheared space where the ground is level, `h` is the height above
  // the ground under a point; under the centre it differs by the slope.
  let points=solid.points.map(([x,y,z])=>[x,y-a*x-b*z-c,z]);
  if(!flat&&radius)points=points.flatMap(([x,h,z])=>ROUND.filter((_,k)=>k%2===0).map(([u,v])=>{const s=radius*OUTSIDE;return [x-u*s,h+a*u*s+b*v*s,z-v*s];}));
  const cut=[];
  for(const p of points)if(p[1]>=low&&p[1]<=high)cut.push([p[0],p[2]]);
  for(const level of [low,high]){
    const under=points.filter(p=>p[1]<level),over=points.filter(p=>p[1]>level);
    for(const p of under)for(const q of over){const t=(level-p[1])/(q[1]-p[1]);cut.push([p[0]+(q[0]-p[0])*t,p[2]+(q[2]-p[2])*t]);}
  }
  if(!cut.length)return undefined;
  const outline=hull(cut);
  return flat?grow(outline,radius):outline.length<3?undefined:outline;
}
// Half of ROUND still has to contain the circle.
const OUTSIDE=Math.cos(Math.PI/32)/Math.cos(Math.PI/16);
// The outline of the same region around something round, by the lines that
// touch it. How far it goes along n is the largest n·(p−w), p in the solid and
// w in the body's disc, with p at an admitted height above the ground under
// p−w: a linear program, whose dual has the one unknown `k`.
function roundShadow({a,b,c},solid,low,high,radius){
  const [ux,uz]=solid.axis,turns=Array.from({length:32},(_,k)=>k*Math.PI/16),side=Math.atan2(ux,-uz);
  if(Math.hypot(ux,uz)>1e-6)for(const angle of [side,side+Math.PI])turns.push(angle-2*Math.PI*Math.floor(angle/(2*Math.PI)));
  const lines=turns.sort((s,t)=>s-t).filter((t,k,all)=>!k||t-all[k-1]>1e-6).map(turn=>{
    const x=Math.cos(turn),z=Math.sin(turn);
    const far=k=>solid.support(x-k*a,k,z-k*b)+radius*Math.hypot(x-k*a,z-k*b)-k*(c+(k<0?high:low));
    // Convex in k: widen until it rises on both sides, then narrow.
    let from=-1,to=1;
    while(far(from)<far(from/2)&&from>-1e9)from*=2;
    while(far(to)<far(to/2)&&to<1e9)to*=2;
    for(let n=0;n<80&&to-from>1e-9*(1+Math.abs(to));n++){
      const s=from+(to-from)*.382,t=from+(to-from)*.618;
      if(far(s)<=far(t))to=t;else from=s;
    }
    return {x,z,far:far((from+to)/2)};
  });
  return hull(lines.map((s,k)=>{
    const t=lines[(k+1)%lines.length],n=cross(s.x,s.z,t.x,t.z);
    return [(s.far*t.z-t.far*s.z)/n,(s.x*t.far-t.x*s.far)/n];
  }));
}

// --- Cells -------------------------------------------------------------------
// Lines z = m·x + q of the lower and upper side of a convex outline.
function chains(outline){
  const low=[],high=[];
  for(let i=0;i<outline.length;i++){
    const p=outline[i],q=outline[(i+1)%outline.length];
    if(Math.abs(q[0]-p[0])<1e-9)continue;
    const m=(q[1]-p[1])/(q[0]-p[0]),line={m,q:p[1]-m*p[0],from:Math.min(p[0],q[0]),to:Math.max(p[0],q[0])};
    (q[0]>p[0]?low:high).push(line);
  }
  return {low,high,from:Math.min(...outline.map(p=>p[0])),to:Math.max(...outline.map(p=>p[0]))};
}
const zAt=(line,x)=>line.m*x+line.q;
/**
 * What is left of a convex outline once others are taken out, as trapezoids
 * whose left and right sides are parallel to z. Between two consecutive
 * abscissae where anything starts, ends or crosses, nothing changes order.
 */
function decompose(outline,holes){
  const face=chains(outline),all=holes.map(chains).filter(hole=>hole.to>face.from&&hole.from<face.to),lines=[face,...all].map(chain=>[...chain.low,...chain.high]);
  const stops=[face.from,face.to];
  for(const chain of [face,...all])for(const line of [...chain.low,...chain.high])stops.push(line.from,line.to);
  for(let i=0;i<lines.length;i++)for(let j=i+1;j<lines.length;j++)for(const s of lines[i])for(const t of lines[j]){
    if(s.m===t.m)continue;
    const x=(t.q-s.q)/(s.m-t.m);
    if(x>Math.max(s.from,t.from)&&x<Math.min(s.to,t.to))stops.push(x);
  }
  const sorted=stops.filter(x=>x>=face.from&&x<=face.to).sort((a,b)=>a-b);
  const cells=[];
  let open=[],from=sorted[0];
  const at=(chain,side,x)=>chain[side].find(line=>line.from<=x&&line.to>=x);
  for(const to of sorted){
    if(to-from<1e-7)continue;
    const x=(from+to)/2,low=at(face,'low',x),high=at(face,'high',x),free=[];
    if(low&&high){
      const met=all.filter(hole=>hole.from<x&&hole.to>x).map(hole=>({low:at(hole,'low',x),high:at(hole,'high',x)})).filter(hole=>hole.low&&hole.high)
        .sort((s,t)=>zAt(s.low,x)-zAt(t.low,x));
      let floor=low;
      for(const hole of met){
        if(zAt(hole.high,x)<=zAt(floor,x))continue;
        if(zAt(hole.low,x)>zAt(floor,x)+THIN&&zAt(floor,x)<zAt(high,x)-THIN)free.push([floor,zAt(hole.low,x)<zAt(high,x)?hole.low:high]);
        floor=hole.high;
      }
      if(zAt(floor,x)<zAt(high,x)-THIN)free.push([floor,high]);
    }
    // The same two lines as in the last strip: the same cell goes on.
    open=free.map(([low,high])=>{
      const known=open.find(cell=>cell.low===low&&cell.high===high);
      if(known){known.to=to;return known;}
      const cell={low,high,from,to};
      cells.push(cell);
      return cell;
    });
    from=to;
  }
  return cells.map(({low,high,from,to})=>{
    const ring=[[from,zAt(low,from)],[to,zAt(low,to)],[to,Math.max(zAt(low,to),zAt(high,to))],[from,Math.max(zAt(low,from),zAt(high,from))]];
    return ring.filter((p,i)=>Math.hypot(p[0]-ring[(i+1)%4][0],p[1]-ring[(i+1)%4][1])>THIN);
  }).filter(ring=>ring.length>2);
}

// Where two cells touch along a side and their heights allow the passage.
function portalsOf(cells,maxStep){
  const sides=[];
  cells.forEach((cell,index)=>cell.ring.forEach((p,i)=>{
    const q=cell.ring[(i+1)%cell.ring.length],length=Math.hypot(q[0]-p[0],q[1]-p[1]);
    if(length>SEAM/10)sides.push({cell:index,p,q,length,u:(q[0]-p[0])/length,v:(q[1]-p[1])/length,
      x0:Math.min(p[0],q[0])-SEAM,x1:Math.max(p[0],q[0])+SEAM,z0:Math.min(p[1],q[1])-SEAM,z1:Math.max(p[1],q[1])+SEAM});
  }));
  sides.sort((s,t)=>s.x0-t.x0||s.cell-t.cell);
  const portals=[];
  let active=[];
  for(const s of sides){
    active=active.filter(t=>t.x1>=s.x0);
    for(const t of active){
      if(t.cell===s.cell||t.z1<s.z0||t.z0>s.z1||s.u*t.u+s.v*t.v>-1+1e-9)continue;
      // Two cells of one top share their side to the bit; two tops may miss each other by a hair.
      const seam=cells[s.cell].face===cells[t.cell].face?1e-9:SEAM;
      const off=p=>Math.abs(cross(s.u,s.v,p[0]-s.p[0],p[1]-s.p[1])),along=p=>(p[0]-s.p[0])*s.u+(p[1]-s.p[1])*s.v;
      if(off(t.p)>seam||off(t.q)>seam)continue;
      let from=Math.max(0,along(t.q)),to=Math.min(s.length,along(t.p));
      if(to-from<SEAM/10)continue;
      // The step changes linearly along the side: keep where it can be taken.
      const A=cells[s.cell],B=cells[t.cell],point=d=>[s.p[0]+s.u*d,s.p[1]+s.v*d],step=d=>{const p=point(d);return heightAt(B,p)-heightAt(A,p);};
      const limit=maxStep+FLUSH,start=step(from),end=step(to);
      if(Math.abs(end-start)>1e-12){
        const [t0,t1]=[(-limit-start)/(end-start),(limit-start)/(end-start)].sort((x,y)=>x-y),span=to-from;
        const lo=from+span*Math.max(0,t0),hi=from+span*Math.min(1,t1);
        from=lo;to=hi;
      }else if(Math.abs(start)>limit)continue;
      if(to-from<SEAM/10)continue;
      // Seen from inside a cell whose outline turns left, the far end of a side is on the left.
      portals.push({a:s.cell,b:t.cell,right:point(from),left:point(to)});
    }
    active.push(s);
  }
  return portals.sort((p,q)=>p.a-q.a||p.b-q.b||p.left[0]-q.left[0]||p.left[1]-q.left[1]);
}
const heightAt=(cell,[x,z])=>cell.a*x+cell.b*z+cell.c;
const toSegment=(p,a,b)=>{
  const ux=b[0]-a[0],uz=b[1]-a[1],n=ux*ux+uz*uz,t=n?Math.min(1,Math.max(0,((p[0]-a[0])*ux+(p[1]-a[1])*uz)/n)):0;
  return Math.hypot(p[0]-a[0]-t*ux,p[1]-a[1]-t*uz);
};
const holds=(cell,p,slack)=>cell.ring.every((q,i)=>{
  const r=cell.ring[(i+1)%cell.ring.length];
  return cross(r[0]-q[0],r[1]-q[1],p[0]-q[0],p[1]-q[1])>=-slack*Math.hypot(r[0]-q[0],r[1]-q[1]);
});

// How much of a small circle around a point lies in a cell, as an angle. Two
// sizes: the larger is not misled by slivers, the smaller sees the corners of
// a passage a millimetre wide.
// However slightly the surface turns, a route may have to turn with it.
const LOOK=3*SEAM, CLOSE=SEAM/20, BEND=1e-5;
const TURN=2*Math.PI;
const wrap=angle=>angle-TURN*Math.floor(angle/TURN);
function arcsIn(cell,p,reach){
  let kept=[[0,TURN]];
  for(let i=0;i<cell.ring.length&&kept.length;i++){
    const q=cell.ring[i],r=cell.ring[(i+1)%cell.ring.length],length=Math.hypot(r[0]-q[0],r[1]-q[1]);
    // A side leaves out the directions further than `half` from its inward normal.
    const k=-cross(r[0]-q[0],r[1]-q[1],p[0]-q[0],p[1]-q[1])/length/reach;
    if(k>=1)return [];
    if(k<=-1)continue;
    const half=Math.acos(k),middle=Math.atan2(r[0]-q[0],-(r[1]-q[1]));
    const from=wrap(middle+half),to=from+2*(Math.PI-half);
    for(const [lo,hi] of [[from,Math.min(to,TURN)],[0,to-TURN]]){
      if(hi<=lo)continue;
      kept=kept.flatMap(([s,t])=>hi<=s||lo>=t?[[s,t]]:[[s,lo],[hi,t]].filter(([u,v])=>v>u));
    }
  }
  return kept;
}
// What a set of arcs leaves of the circle: where it starts, and how wide it is.
function gapsOf(arcs){
  const gaps=[],sorted=[...arcs].sort((a,b)=>a[0]-b[0]);
  let to=0;
  for(const [lo,hi] of sorted){if(lo-to>1e-6)gaps.push([to,lo-to]);to=Math.max(to,hi);}
  if(TURN-to>1e-6)gaps.push([to,TURN-to]);
  // One that goes over the start of the circle was found in two parts.
  if(gaps.length>1&&gaps[0][0]===0&&gaps.at(-1)[0]+gaps.at(-1)[1]>TURN-1e-6){const [from,width]=gaps.pop();gaps[0]=[from,width+gaps[0][1]];}
  return gaps;
}
/**
 * A shortest route only bends where the free surface turns around something:
 * at the points its cells surround by more than half a turn and less than a
 * whole one.
 */
function cornersOf(cells,portals){
  // Cells by the squares of a coarse grid their bounds meet.
  const size=2,grid=new Map(),square=(x,z)=>Math.floor(x/size)+','+Math.floor(z/size);
  cells.forEach((cell,index)=>{
    const xs=cell.ring.map(p=>p[0]),zs=cell.ring.map(p=>p[1]);
    for(let x=Math.floor((Math.min(...xs)-LOOK)/size);x<=Math.floor((Math.max(...xs)+LOOK)/size);x++)
      for(let z=Math.floor((Math.min(...zs)-LOOK)/size);z<=Math.floor((Math.max(...zs)+LOOK)/size);z++){
        const key=x+','+z;
        if(!grid.has(key))grid.set(key,[]);
        grid.get(key).push(index);
      }
  });
  const gates=cells.map(()=>[]);
  portals.forEach((portal,index)=>{gates[portal.a].push(index);gates[portal.b].push(index);});
  const corners=[],seen=new Set();
  cells.forEach((cell,index)=>{
    for(const p of cell.ring){
      const near=grid.get(square(p[0],p[1]))??[];
      // The cells that are one place for an agent: joined by passages this close.
      const joined=reach=>{
        const group=[index];
        for(let k=0;k<group.length;k++)for(const gate of gates[group[k]]){
          const {a,b,left,right}=portals[gate],other=a===group[k]?b:a;
          if(!group.includes(other)&&near.includes(other)&&holds(cells[other],p,reach)&&toSegment(p,left,right)<=reach)group.push(other);
        }
        return group.sort((s,t)=>s-t);
      };
      const group=joined(SEAM);
      const key=group.join()+'@'+Math.round(p[0]/THIN)+','+Math.round(p[1]/THIN);
      if(seen.has(key))continue;
      seen.add(key);
      const bend=reach=>{
        const arcs=joined(reach).flatMap(other=>arcsIn(cells[other],p,reach)),angle=arcs.reduce((sum,[lo,hi])=>sum+hi-lo,0);
        return angle>Math.PI+BEND&&angle<TURN-BEND?gapsOf(arcs):undefined;
      };
      const close=bend(CLOSE);
      if(!close&&!bend(LOOK))continue;
      // What it bends around, as directions seen from it: known when every cell
      // that meets here does so to the micrometre.
      const sharp=close&&group.every(other=>cells[other].ring.some((a,i)=>toSegment(p,a,cells[other].ring[(i+1)%cells[other].ring.length])<THIN));
      corners.push({at:[...p],cells:group,...(sharp?{around:close}:{})});
    }
  });
  return {corners,gates};
}

/**
 * The surface an upright agent can walk on in this document. `world` gives the
 * present poses; without it, the authored ones. The result is plain data: it
 * can be kept, sent and searched as long as what it was built from has not
 * moved.
 */
export function buildNavmesh(document,options){
  plain(options,['agent','maxStep','maxSlope','world','include','frame','ground'],'navmesh options');
  const {agent,maxStep,maxSlope=Math.PI/4,world,include=[],frame,ground}=options;
  plain(agent,['radius','halfHeight'],'navmesh agent');
  if(!finite(agent.radius,.05,2)||!finite(agent.halfHeight,.01,2)||!finite(maxStep,0,2)||!finite(maxSlope,0,1.4))throw new RangeError('Navmesh bounds');
  if(!Array.isArray(include)||new Set(include).size!==include.length)throw new TypeError('Invalid navmesh bodies');
  if(ground!==undefined&&(!tuple(ground,4)||ground[2]-ground[0]<.1||ground[3]-ground[1]<.1||frame!==undefined))throw new RangeError('Navmesh ground bounds');
  if(!document||typeof document!=='object'||!Array.isArray(document.scene?.nodes))throw new TypeError('Expected a world document');
  const solids=gather(document,{world,include,frame});
  const {radius,halfHeight}=agent,minNormalY=Math.cos(maxSlope)-1e-6;
  // Something no higher than a step is walked over; the head clears the rest.
  const low=maxStep+2*FLUSH,high=2*(halfHeight+radius)+radius*(1/Math.cos(maxSlope)-1);
  const faces=[];
  if(ground)faces.push({owner:'',ring:[[ground[0],ground[1]],[ground[2],ground[1]],[ground[2],ground[3]],[ground[0],ground[3]]],a:0,b:0,c:0});
  for(const solid of solids)for(const face of solid.faces){
    const plane=planeOf(face,minNormalY);
    // A closed solid has one face under each point that looks up; the others look down.
    if(!plane||!looksUp(solid,plane))continue;
    (solid.tops??=[]).push(plane);
    faces.push({owner:solid.owner,part:solid.part,solid,...plane});
  }
  const cells=[];
  faces.forEach((face,index)=>{
    const [x0,x1]=[Math.min(...face.ring.map(p=>p[0]))-radius,Math.max(...face.ring.map(p=>p[0]))+radius];
    const [z0,z1]=[Math.min(...face.ring.map(p=>p[1]))-radius,Math.max(...face.ring.map(p=>p[1]))+radius];
    const holes=[];
    for(const solid of solids){
      if(solid===face.solid)continue;
      const [sx0,sx1,sz0,sz1]=solid.bounds??=[-solid.support(-1,0,0),solid.support(1,0,0),-solid.support(0,0,-1),solid.support(0,0,1)];
      if(sx1<x0||sx0>x1||sz1<z0||sz0>z1)continue;
      // What covers the ground: all that rises above it, unless its own top is that ground.
      const flush=solid.tops?.some(top=>level(top,face)),wide=shadow(face,solid,low,high,radius),under=shadow(face,solid,flush?FLUSH:1e-9,high,0);
      if(wide)holes.push(wide);
      if(under&&under.length>2)holes.push(under);
    }
    // Two tops at one height: the first one listed is the ground there.
    for(const other of faces.slice(0,index))
      if(level(other,face))holes.push(other.ring);
    for(const ring of decompose(face.ring,holes))cells.push({ring,a:face.a,b:face.b,c:face.c,face:index,body:face.owner});
    if(cells.length>MAX_CELLS)throw new RangeError('Navmesh budget exceeded');
  });
  const portals=portalsOf(cells,maxStep),{corners,gates}=cornersOf(cells,portals);
  return {format:NAVMESH_FORMAT,tick:world?.tick??0,...(frame===undefined?{}:{frame}),agent:{radius,halfHeight},maxStep,maxSlope,cells,portals,corners,gates,islands:islandsOf(cells,portals)};
}
// Cells that can be walked to from one another carry the same number.
function islandsOf(cells,portals){
  const head=cells.map((_,index)=>index),top=index=>{while(head[index]!==index)index=head[index]=head[head[index]];return index;};
  for(const {a,b} of portals){const [s,t]=[top(a),top(b)];if(s!==t)head[Math.max(s,t)]=Math.min(s,t);}
  return head.map((_,index)=>top(index));
}
const level=(one,other)=>Math.abs(one.a-other.a)<1e-5&&Math.abs(one.b-other.b)<1e-5&&one.ring.every(p=>Math.abs(heightAt(one,p)-heightAt(other,p))<FLUSH);
const looksUp=(solid,plane)=>solid.support(-plane.a,1,-plane.b)<=plane.c+1e-6*(1+Math.abs(plane.c));

// --- Search ------------------------------------------------------------------
const nearestIn=(cell,p)=>{
  if(holds(cell,p,0))return p;
  let best,distance=Infinity;
  cell.ring.forEach((a,i)=>{
    const b=cell.ring[(i+1)%cell.ring.length],ux=b[0]-a[0],uz=b[1]-a[1],t=Math.min(1,Math.max(0,((p[0]-a[0])*ux+(p[1]-a[1])*uz)/(ux*ux+uz*uz)));
    const q=[a[0]+t*ux,a[1]+t*uz],d=Math.hypot(q[0]-p[0],q[1]-p[1]);
    if(d<distance){best=q;distance=d;}
  });
  return best;
};
/** The place on the mesh nearest to a point [x, y, z], within `reach` metres around it and a step above or below. */
export function nearestOnNavmesh(mesh,point,reach=mesh?.agent?.radius){
  if(mesh?.format!==NAVMESH_FORMAT)throw new TypeError('Expected a navmesh');
  if(!tuple(point,3)||!finite(reach,0,100))throw new TypeError('Invalid navmesh point');
  const p=[point[0],point[2]];
  let best;
  mesh.cells.forEach((cell,index)=>{
    const at=nearestIn(cell,p),distance=Math.hypot(at[0]-p[0],at[1]-p[1]);
    if(distance>reach)return;
    const y=heightAt(cell,at),off=Math.abs(y-point[1]);
    if(off>mesh.maxStep+SEAM)return;
    if(!best||distance<best.distance-1e-9||(distance<best.distance+1e-9&&off<best.off-1e-9))best={cell:index,at,y,distance,off};
  });
  if(!best)return undefined;
  // A point on a seam belongs to every cell that meets there.
  return {position:[best.at[0],best.y,best.at[1]],distance:best.distance,cells:around(mesh,best.cell,best.at,SEAM)};
}
// A cell and those one passes to within `reach` of a point.
function around(mesh,cell,at,reach){
  const cells=[cell];
  for(let k=0;k<cells.length;k++)for(const gate of mesh.gates[cells[k]]){
    const {a,b,left,right}=mesh.portals[gate],other=a===cells[k]?b:a;
    if(!cells.includes(other)&&toSegment(at,left,right)<=reach)cells.push(other);
  }
  return cells;
}

// Whether a direction lies between two others, less than half a circle apart.
const between=(d,right,left)=>cross(right[0],right[1],d[0],d[1])>=0&&cross(d[0],d[1],left[0],left[1])>=0;
/**
 * Everything seen from a point through the passages of the mesh, in a straight
 * line: `visit(cell, inside, way)` is called for each cell the view enters,
 * with a test for the directions that reach it. `view` limits it to what lies
 * between two directions, less than half a circle apart.
 */
function look(mesh,from,cells,visit,view=[]){
  const [px,pz]=from,crossed=new Set();
  const enter=(index,gate,left,right,way)=>{
    const inside=p=>{
      const x=p[0]-px,z=p[1]-pz,n=Math.hypot(x,z),slack=1e-7*(1+n);
      return !left||n<SEAM||(cross(right[0],right[1],x,z)>=-slack&&cross(x,z,left[0],left[1])>=-slack);
    };
    visit(index,inside,way);
    // A straight line that left a convex cell does not come back to it.
    crossed.add(index);
    for(const next of mesh.gates[index]){
      if(next===gate)continue;
      const portal=mesh.portals[next],forth=portal.a===index,other=forth?portal.b:portal.a;
      // From the first cells, a passage the point lies on leads to another of them.
      if(crossed.has(other)||gate<0&&cells.includes(other))continue;
      const l=forth?portal.left:portal.right,r=forth?portal.right:portal.left;
      let L=[l[0]-px,l[1]-pz],R=[r[0]-px,r[1]-pz];
      const nl=Math.hypot(...L),nr=Math.hypot(...R);
      if(nl<1e-12||nr<1e-12)continue;
      L=[L[0]/nl,L[1]/nl];R=[R[0]/nr,R[1]/nr];
      if(left){
        // What both views see. A side of one is inside the other, or they share nothing.
        const lo=between(R,right,left)?R:between(right,R,L)?right:undefined,hi=between(L,right,left)?L:between(left,R,L)?left:undefined;
        if(!lo||!hi)continue;
        R=lo;L=hi;
      }
      if(cross(R[0],R[1],L[0],L[1])<=1e-10)continue;
      enter(other,next,L,R,{gate:next,to:other,before:way});
    }
    crossed.delete(index);
  };
  for(const index of cells)enter(index,-1,view[0],view[1],{to:index});
}
// Where a shortest route that comes to a corner from `last` can go on: straight
// ahead, or turning towards what it bends around until it runs along it. Any
// other turn could be cut short. A list of views, or one without limits.
function viewsFrom({at,around:gaps},last){
  const dx=at[0]-last[0],dz=at[1]-last[1],margin=2e-3;
  if(!gaps||Math.hypot(dx,dz)<LOOK)return [[]];
  const ahead=Math.atan2(dz,dx),views=[];
  const inside=gaps.some(([from,width])=>wrap(ahead-from-margin)<width-2*margin);
  if(inside)return [];
  const left=Math.min(...gaps.map(([from])=>wrap(from-ahead+margin)-margin)),right=Math.min(...gaps.map(([from,width])=>wrap(ahead-from-width+margin)-margin));
  const direction=angle=>[Math.cos(angle),Math.sin(angle)];
  const add=(from,to)=>{const parts=Math.ceil((to-from)/2);for(let k=0;k<parts;k++)views.push([direction(from+(to-from)*(k+1)/parts),direction(from+(to-from)*k/parts)]);};
  if(left<Math.PI+margin)add(ahead-margin,ahead+Math.max(0,left)+margin);
  if(right<Math.PI+margin)add(ahead-Math.max(0,right)-margin,ahead+margin);
  return views;
}

/**
 * The shortest route on the mesh between two points, exact on that surface:
 * its length is the horizontal distance walked. `links` are the host's word:
 * passages the surface does not give, one way, each with a cost in metres.
 */
export function findPath(mesh,query){
  if(mesh?.format!==NAVMESH_FORMAT)throw new TypeError('Expected a navmesh');
  plain(query,['start','goal','links','snap','maxExpanded'],'navmesh query');
  const {start,goal,links=[],snap=mesh.agent.radius,maxExpanded=10_000}=query;
  if(!Number.isInteger(maxExpanded)||!finite(maxExpanded,1,1e6))throw new RangeError('Navmesh query budget');
  if(!Array.isArray(links)||links.length>MAX_LINKS)throw new RangeError('Navmesh query links');
  let expanded=0,entered=0;
  const report=(status,more={})=>({status,tick:mesh.tick,length:null,cost:null,path:null,trace:null,expanded,entered,...more});
  const first=nearestOnNavmesh(mesh,start,snap),last=nearestOnNavmesh(mesh,goal,snap);
  if(!first)return report('off-mesh-start');
  if(!last)return report('off-mesh-goal');
  const island=place=>mesh.islands[place.cells[0]],bridges=[];
  // Nodes: the two ends, the two ends of each link that is on the mesh, the corners.
  const nodes=[first,last].map(place=>({at:[place.position[0],place.position[2]],cells:place.cells}));
  links.forEach((link,index)=>{
    plain(link,['from','to','cost'],'navmesh link');
    if(!finite(link.cost,0,1e4))throw new RangeError('Navmesh link cost');
    const from=nearestOnNavmesh(mesh,link.from,snap),to=nearestOnNavmesh(mesh,link.to,snap);
    if(!from||!to)return;
    bridges.push([island(from),island(to)]);
    nodes.push({at:[from.position[0],from.position[2]],cells:from.cells,jump:{index,to:nodes.length+1,cost:link.cost}},{at:[to.position[0],to.position[2]],cells:to.cells});
  });
  // What no ground and no link leads to is not searched for.
  const near=new Set([island(first)]);
  for(let size=0;size!==near.size;){size=near.size;for(const [from,to] of bridges)if(near.has(from))near.add(to);}
  if(!near.has(island(last)))return report('unreachable');
  const fixed=nodes.length;
  nodes.push(...mesh.corners);
  const inCell=mesh.cells.map(()=>[]);
  nodes.forEach((node,index)=>{for(const cell of node.cells)inCell[cell].push(index);});
  const best=new Float64Array(nodes.length).fill(Infinity),done=new Uint8Array(nodes.length),came=new Array(nodes.length),open=[0];
  const rest=index=>links.length?0:Math.hypot(nodes[index].at[0]-nodes[1].at[0],nodes[index].at[1]-nodes[1].at[1]);
  best[0]=0;
  while(open.length){
    // Least total, then the lowest node: the same mesh gives the same route.
    let pick=0;
    for(let k=1;k<open.length;k++){
      const a=best[open[k]]+rest(open[k]),b=best[open[pick]]+rest(open[pick]);
      if(a<b||(a===b&&open[k]<open[pick]))pick=k;
    }
    const current=open[pick];
    open[pick]=open.at(-1);open.pop();
    if(done[current])continue;
    done[current]=1;
    if(current===1)return report('found',routeTo(mesh,nodes,came,best));
    if(expanded===maxExpanded)return report('budget');
    expanded++;
    const from=nodes[current];
    const reach=(index,cost,way,link)=>{
      if(done[index]||!(cost<best[index]-1e-12))return;
      best[index]=cost;came[index]={from:current,way,link};open.push(index);
    };
    const visit=(cell,inside,way)=>{
      entered++;
      for(const index of inCell[cell]){
        const {at}=nodes[index];
        if(index!==current&&!done[index]&&inside(at))reach(index,best[current]+Math.hypot(at[0]-from.at[0],at[1]-from.at[1]),way);
      }
    };
    for(const view of current<fixed?[[]]:viewsFrom(from,nodes[came[current].from].at))look(mesh,from.at,from.cells,visit,view);
    if(current<fixed&&from.jump)reach(from.jump.to,best[current]+from.jump.cost,undefined,from.jump.index);
  }
  return report('unreachable');
}
// The route back from the goal: where it bends, and everything it crosses with
// its heights, for whoever walks, draws or checks it.
function routeTo(mesh,nodes,came,best){
  const legs=[];
  for(let node=1;node!==0;node=came[node].from)legs.unshift({...came[node],to:node});
  const place=(cell,p)=>[p[0],heightAt(mesh.cells[cell],p),p[1]];
  const path=[],trace=[];
  let length=0;
  for(const {from,to,way,link} of legs){
    const a=nodes[from].at,b=nodes[to].at;
    if(link!==undefined){
      path.push({position:place(nodes[to].cells[0],b),link});
      trace.push({position:place(nodes[to].cells[0],b),cell:nodes[to].cells[0],link});
      continue;
    }
    const steps=[];
    for(let step=way;step;step=step.before)steps.unshift(step);
    let cell=steps[0].to;
    if(!path.length)path.push({position:place(cell,a)});
    // A bend may be on the edge of a step: it leaves from another cell than it came by.
    if(trace.at(-1)?.cell!==cell)trace.push({position:place(cell,a),cell});
    for(const {gate,to:next} of steps.slice(1)){
      const {left,right}=mesh.portals[gate],p=meet(a,b,left,right);
      trace.push({position:place(cell,p),cell});
      cell=next;
      trace.push({position:place(cell,p),cell});
    }
    const end={position:place(cell,b)};
    path.push(end);
    trace.push({...end,cell});
    length+=Math.hypot(b[0]-a[0],b[1]-a[1]);
  }
  if(!path.length){const cell=nodes[0].cells[0],only={position:place(cell,nodes[0].at)};path.push(only);trace.push({...only,cell});}
  return {length,cost:best[1],path,trace};
}
const meet=(a,b,c,d)=>{
  const ux=b[0]-a[0],uz=b[1]-a[1],vx=d[0]-c[0],vz=d[1]-c[1],k=cross(vx,vz,ux,uz);
  if(Math.abs(k)<1e-12)return c;
  const t=Math.min(1,Math.max(0,cross(a[0]-c[0],a[1]-c[1],ux,uz)/k));
  return [c[0]+vx*t,c[1]+vz*t];
};

// How far a convex cell goes from `p` along `w`, one way and the other.
function chord(ring,p,w){
  let lo=-Infinity,hi=Infinity;
  ring.forEach((q,i)=>{
    const r=ring[(i+1)%ring.length],u=r[0]-q[0],v=r[1]-q[1],rate=cross(u,v,w[0],w[1]),t=-cross(u,v,p[0]-q[0],p[1]-q[1])/rate;
    if(rate>1e-9)lo=Math.max(lo,t);else if(rate<-1e-9)hi=Math.min(hi,t);
  });
  return [lo,hi];
}

/**
 * Whether a route found earlier can be walked now, asked of the world itself:
 * under every quarter of a metre of it the ground is where it was, and nothing
 * that rises more than a step stands in the way of the body, two millimetres
 * thinner than the one the mesh keeps clear. Links are the host's word and are
 * not looked at.
 */
export function validateRoute(world,mesh,route,options={}){
  if(mesh?.format!==NAVMESH_FORMAT)throw new TypeError('Expected a navmesh');
  plain(options,['excludeBodyIds','from'],'route validation options');
  const {excludeBodyIds=[],from=0}=options,trace=route?.trace;
  if(!Array.isArray(trace)||!trace.length||!Number.isInteger(from)||from<0)throw new TypeError('Expected a route with its trace');
  const pose=mesh.frame===undefined?undefined:world.pose(mesh.frame);
  if(mesh.frame!==undefined&&!pose)throw new TypeError('Navmesh frame '+mesh.frame+' is not in the world');
  const frame=frameOf(pose),{maxStep}=mesh,skin=.02,radius=mesh.agent.radius-.002,height=2*(mesh.agent.radius+mesh.agent.halfHeight);
  // What can be stepped on is not in the way: the body is looked at from there up to its head.
  const halfHeight=Math.max(.01,(height-Math.max(maxStep,radius*(1/Math.cos(mesh.maxSlope)-1))-skin)/2-radius),centre=height-halfHeight-radius;
  const filter=excludeBodyIds.length?{excludeBodyIds:[...excludeBodyIds]}:{},counts={rays:0,overlaps:0,sweeps:0};
  const verdict=(valid,more={})=>({valid,tick:world.tick,...more,...counts}),raised=p=>frame.from([p[0],p[1]+centre,p[2]]);
  // Along the edge of a drop the ground is a hair inside the cell: on the side
  // of the way with more of it. A ray that passes a centimetre from an edge may
  // answer for either level, and now and then for neither: it takes two of them
  // to say the ground is gone.
  const ground=(cell,[x,z],[u,v])=>[.002,.012].some(inwards=>{
    const [lo,hi]=chord(mesh.cells[cell].ring,[x,z],[-v,u]),off=hi-lo>2*inwards?Math.min(hi-inwards,Math.max(lo+inwards,0)):(lo+hi)/2;
    const at=[x-v*off,z+u*off],y=heightAt(mesh.cells[cell],at);
    counts.rays++;
    const hit=world.raycast({origin:frame.from([at[0],y+maxStep+skin,at[1]]),direction:[0,-1,0],maxDistance:2*(maxStep+skin),...filter});
    if(!hit)return false;
    const found=frame.to(hit.position)[1];
    return Math.abs(found-y)<=.005||around(mesh,cell,at,.015).some(other=>Math.abs(found-heightAt(mesh.cells[other],at))<=.005);
  });
  for(let index=0;index<trace.length;index++){
    if(index<from)continue;
    const {position,cell,link}=trace[index],before=index>from&&link===undefined?trace[index-1]:undefined;
    if(!mesh.cells[cell])throw new TypeError('Expected a route of this navmesh');
    if(!before){
      // A first place, or the far side of a link: room to stand, and ground.
      counts.overlaps++;
      if(world.overlapCapsule({center:raised(position),radius,halfHeight,maxHits:1,...filter}).hits.length)return verdict(false,{failedAt:index,reason:'blocked'});
      if(!ground(cell,[position[0],position[2]],[1,0]))return verdict(false,{failedAt:index,reason:'ground'});
      continue;
    }
    const d=position.map((v,k)=>v-before.position[k]),flat=Math.hypot(d[0],d[2]);
    if(flat<1e-9)continue; // over the edge of a step: the same place, another level
    const [u,v]=frame.turn([d[0],d[2]]);
    counts.sweeps++;
    if(world.sweepCapsule({center:raised(before.position),radius,halfHeight,direction:[u,d[1],v],maxDistance:Math.hypot(...d),...filter}))return verdict(false,{failedAt:index,reason:'blocked'});
    const parts=Math.ceil(flat/.25);
    for(let k=0;k<parts;k++){
      const t=(k+.5)/parts;
      if(!ground(cell,[before.position[0]+d[0]*t,before.position[2]+d[2]*t],[d[0]/flat,d[2]/flat]))return verdict(false,{failedAt:index,reason:'ground'});
    }
  }
  return verdict(true);
}
