// Bounded grid path queries over a World's committed rigid bodies.
// Read-only: every probe is a trusted world query at the current tick.
const finite=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const tuple=(v,n)=>Array.isArray(v)&&v.length===n;
const plain=(value,keys,label)=>{
  if(value===null||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))
    throw new TypeError('Invalid '+label);
};
const MAX_SIDE=64, HEIGHT_TOLERANCE=1e-3, MAX_EXTRAS=32;

function compile(world,query){
  plain(query,['grid','agent','start','startHeight','goal','maxStep','maxDrop','maxSlope','skin','maxExpanded','excludeBodyIds','links','areas'],'path query');
  const {grid,agent,start,startHeight,goal,maxStep,maxDrop=maxStep,maxSlope=Math.PI/4,skin=.02,excludeBodyIds=[]}=query;
  plain(grid,['origin','cell','width','depth'],'path grid');
  plain(agent,['radius','halfHeight'],'path agent');
  const {origin,cell,width,depth}=grid, {radius,halfHeight}=agent;
  if(!tuple(origin,2)||!origin.every(v=>finite(v,-1000,1000))||!finite(cell,.05,10)||!int(width,1,MAX_SIDE)||!int(depth,1,MAX_SIDE)||
     !finite(radius,.05,2)||!finite(halfHeight,.01,2)||!finite(maxStep,0,2)||!finite(maxDrop,0,10)||
     !finite(maxSlope,0,1.4)||!finite(skin,.001,.2)||!finite(startHeight,-1000,1000))
    throw new RangeError('Path query bounds');
  const maxExpanded=query.maxExpanded??width*depth;
  if(!int(maxExpanded,1,MAX_SIDE*MAX_SIDE))throw new RangeError('Path query budget');
  const inside=point=>tuple(point,2)&&int(point[0],0,width-1)&&int(point[1],0,depth-1);
  if(!inside(start)||!inside(goal))throw new RangeError('Path query endpoints');
  if(!Array.isArray(excludeBodyIds))throw new TypeError('Invalid path query exclusions');
  // Host-declared connections the grid rules do not give: a ladder, a jump, a
  // door. One way, with their own cost and the height the agent arrives at.
  const {links=[],areas=[]}=query;
  if(!Array.isArray(links)||links.length>MAX_EXTRAS||!Array.isArray(areas)||areas.length>MAX_EXTRAS)throw new RangeError('Path query links or areas');
  for(const link of links){
    plain(link,['from','to','cost','toHeight'],'path link');
    if(!inside(link.from)||!inside(link.to)||(link.from[0]===link.to[0]&&link.from[1]===link.to[1])||
       !finite(link.cost,1e-6,1e4)||!finite(link.toHeight,-1000,1000))throw new RangeError('Path link bounds');
  }
  // Rectangles of cells that cost more to enter: the largest factor covering a cell applies.
  for(const area of areas){
    plain(area,['from','to','factor'],'path area');
    if(!inside(area.from)||!inside(area.to)||area.to[0]<area.from[0]||area.to[1]<area.from[1]||!finite(area.factor,1,100))
      throw new RangeError('Path area bounds');
  }
  const factor=([i,j])=>{
    let value=1;
    for(const area of areas)if(i>=area.from[0]&&i<=area.to[0]&&j>=area.from[1]&&j<=area.to[1]&&area.factor>value)value=area.factor;
    return value;
  };
  // A sphere resting on a plane tilted by maxSlope touches it off-centre:
  // lift the standing capsule so that allowed ground never counts as a hit.
  const lift=radius*(1/Math.cos(maxSlope)-1)+skin, minNormalY=Math.cos(maxSlope)-1e-6;
  const counts={rays:0,overlaps:0,sweeps:0};
  const filter=excludeBodyIds.length?{excludeBodyIds:[...excludeBodyIds]}:{};
  const planar=([i,j])=>[origin[0]+i*cell,origin[1]+j*cell];
  const centre=(x,height,z)=>[x,height+lift+radius+halfHeight,z];
  // First walkable surface in [from-maxDrop, from+maxStep] under a cell.
  // One query runs at one committed tick, so equal probes are answered once.
  const probed=new Map();
  const ground=(cellIndex,from)=>{
    const id=cellIndex[1]*width+cellIndex[0]+':'+from;
    if(!probed.has(id))probed.set(id,probe(cellIndex,from));
    return probed.get(id);
  };
  const probe=(cellIndex,from)=>{
    const [x,z]=planar(cellIndex), top=from+maxStep+skin;
    counts.rays++;
    const hit=world.raycast({origin:[x,top,z],direction:[0,-1,0],maxDistance:maxStep+maxDrop+2*skin,...filter});
    if(!hit)return {reason:'ground'};
    if(hit.normal[1]<minNormalY)return {reason:'slope'};
    const height=hit.position[1];
    counts.overlaps++;
    // Also rejects a ray that started inside a solid and left through its base.
    if(world.overlapCapsule({center:centre(x,height,z),radius,halfHeight,maxHits:1,...filter}).hits.length)return {reason:'blocked'};
    return {height};
  };
  const edge=(a,heightA,b,heightB)=>{
    if(heightB-heightA>maxStep+HEIGHT_TOLERANCE)return 'step';
    if(heightA-heightB>maxDrop+HEIGHT_TOLERANCE)return 'drop';
    const [x,z]=planar(a), [bx,bz]=planar(b), dx=bx-x, dz=bz-z;
    counts.sweeps++;
    // Travel at the higher of the two standing heights: clears a step riser
    // and a slope, and still meets walls, posts and low ceilings.
    return world.sweepCapsule({center:centre(x,Math.max(heightA,heightB),z),radius,halfHeight,
      direction:[dx,0,dz],maxDistance:Math.hypot(dx,dz),...filter})?'blocked':undefined;
  };
  return {width,depth,start,goal,startHeight,maxExpanded,counts,planar,ground,edge,links,factor};
}

/**
 * Lowest-cost 4-connected route on a host grid. Optimal on that discrete
 * graph for the stated agent; not a continuous shortest path.
 */
export function planPath(world,query){
  const q=compile(world,query), {width,depth,counts}=q, tick=world.tick;
  const key=([i,j])=>j*width+i, cellOf=index=>[index%width,Math.floor(index/width)];
  let expanded=0;
  const report=(status,extra={})=>({status,tick,expanded,...counts,cost:null,path:null,...extra});
  const first=q.ground(q.start,q.startHeight);
  if(first.height===undefined)return report(first.reason==='blocked'?'blocked-start':'unsupported-start');
  const size=width*depth, cost=new Float64Array(size).fill(Infinity), height=new Float64Array(size).fill(NaN);
  const parent=new Int32Array(size).fill(-1), closed=new Uint8Array(size), open=[], via=new Int16Array(size).fill(-1);
  const from=key(q.start), to=key(q.goal);
  cost[from]=0;height[from]=first.height;parent[from]=from;open.push(from);
  while(open.length){
    // Lowest cost, then lowest cell index: deterministic and replayable.
    let best=0;
    for(let n=1;n<open.length;n++)
      if(cost[open[n]]<cost[open[best]]||(cost[open[n]]===cost[open[best]]&&open[n]<open[best]))best=n;
    const current=open[best];
    open[best]=open.at(-1);open.pop();
    if(closed[current])continue;
    closed[current]=1;
    if(current===to){
      const path=[];
      for(let node=current;;node=parent[node]){
        const [x,z]=q.planar(cellOf(node));
        path.push({cell:cellOf(node),position:[x,height[node],z],...(via[node]<0?{}:{link:via[node]})});
        if(node===from)break;
      }
      return report('found',{cost:cost[current],path:path.reverse()});
    }
    if(expanded===q.maxExpanded)return report('budget');
    expanded++;
    const [i,j]=cellOf(current);
    for(const [di,dj] of [[1,0],[0,1],[-1,0],[0,-1]]){
      const next=[i+di,j+dj];
      if(next[0]<0||next[0]>=width||next[1]<0||next[1]>=depth)continue;
      const index=key(next);
      if(closed[index])continue;
      const found=q.ground(next,height[current]);
      if(found.height===undefined)continue;
      // One level per cell: a second, different height is another storey.
      if(!Number.isNaN(height[index])&&Math.abs(height[index]-found.height)>HEIGHT_TOLERANCE)continue;
      if(q.edge([i,j],height[current],next,found.height))continue;
      const [x,z]=q.planar([i,j]), [nx,nz]=q.planar(next);
      const total=cost[current]+q.factor(next)*Math.hypot(nx-x,found.height-height[current],nz-z);
      if(total<cost[index]){
        cost[index]=total;height[index]=found.height;parent[index]=current;via[index]=-1;open.push(index);
      }
    }
    for(let n=0;n<q.links.length;n++){
      const link=q.links[n];
      if(link.from[0]!==i||link.from[1]!==j)continue;
      const index=key(link.to);
      if(closed[index])continue;
      // The arrival must be standable at the declared height; the crossing itself is the host's word.
      const found=q.ground(link.to,link.toHeight);
      if(found.height===undefined||Math.abs(found.height-link.toHeight)>HEIGHT_TOLERANCE)continue;
      if(!Number.isNaN(height[index])&&Math.abs(height[index]-found.height)>HEIGHT_TOLERANCE)continue;
      const total=cost[current]+link.cost;
      if(total<cost[index]){
        cost[index]=total;height[index]=found.height;parent[index]=current;via[index]=n;open.push(index);
      }
    }
  }
  return report('unreachable');
}

/**
 * Re-probe a route against the world as it is now. A route planned at an
 * earlier tick must pass this before use.
 */
export function validatePath(world,query,path){
  if(!Array.isArray(path)||path.length<1||path.length>MAX_SIDE*MAX_SIDE)throw new TypeError('Invalid path');
  const q=compile(world,{...query,start:path[0]?.cell,goal:path.at(-1)?.cell}), tick=world.tick;
  const fail=(failedAt,reason)=>({valid:false,tick,failedAt,reason,...q.counts});
  let previous;
  for(let n=0;n<path.length;n++){
    const step=path[n];
    plain(step,['cell','position','link'],'path waypoint');
    const {cell,position}=step;
    if(!tuple(cell,2)||!int(cell[0],0,q.width-1)||!int(cell[1],0,q.depth-1)||!tuple(position,3)||!position.every(v=>finite(v,-1000,1000)))
      throw new TypeError('Invalid path waypoint');
    // A waypoint reached through a link must name a link the query still declares between those two cells.
    const link=step.link===undefined?undefined:q.links[step.link];
    if(step.link!==undefined&&(!previous||!link||link.from[0]!==previous.cell[0]||link.from[1]!==previous.cell[1]||link.to[0]!==cell[0]||link.to[1]!==cell[1]))
      throw new TypeError('Invalid path waypoint');
    if(!link&&previous&&Math.abs(cell[0]-previous.cell[0])+Math.abs(cell[1]-previous.cell[1])!==1)throw new TypeError('Invalid path waypoint');
    const found=q.ground(cell,link?link.toHeight:previous?previous.position[1]:position[1]);
    if(found.height===undefined)return fail(n,found.reason);
    if(Math.abs(found.height-position[1])>HEIGHT_TOLERANCE)return fail(n,'ground');
    if(previous&&!link){
      const reason=q.edge(previous.cell,previous.position[1],cell,found.height);
      if(reason)return fail(n,reason);
    }
    previous=step;
  }
  return {valid:true,tick,...q.counts};
}

/**
 * Where an agent at `position` should head to follow `path`: a unit
 * direction in the ground plane, slowed over the last stretch. `target` is
 * the waypoint being walked to; pass it back on the next call. Pure: it
 * reads no world and decides nothing but a direction.
 */
export function steerAlong(path,position,{target=1,reach=.15}={}){
  if(!Array.isArray(path)||path.length<1||path.length>MAX_SIDE*MAX_SIDE)throw new TypeError('Invalid path');
  if(!tuple(position,3)||!position.every(v=>finite(v,-1000,1000))||!finite(reach,.01,5)||!int(target,0,path.length))
    throw new TypeError('Invalid steering input');
  const last=path.length-1;
  let index=Math.min(target,last);
  const to=n=>[path[n].position[0]-position[0],path[n].position[2]-position[2]];
  // Only walking waypoints can be consumed by horizontal reach.
  while(index<last&&path[index].link===undefined&&Math.hypot(...to(index))<=reach)index++;
  const [dx,dz]=to(index),distance=Math.hypot(dx,dz);
  // Distance to the stretch being walked, in the ground plane.
  const a=path[Math.max(0,index-1)].position,b=path[index].position,sx=b[0]-a[0],sz=b[2]-a[2],length=sx*sx+sz*sz;
  const along=length?Math.min(1,Math.max(0,((position[0]-a[0])*sx+(position[2]-a[2])*sz)/length)):0;
  const offPath=Math.hypot(position[0]-a[0]-along*sx,position[2]-a[2]-along*sz);
  // Only the host advances past a link. For a final link, path.length
  // acknowledges the crossing without clamping the returned target back.
  const finalLinkAcknowledged=target===path.length&&path[last].link!==undefined;
  if(path[index].link!==undefined&&!finalLinkAcknowledged)return {move:[0,0],target:index,done:false,offPath,link:path[index].link};
  const done=index===last&&distance<=reach;
  const scale=done?0:index===last?Math.min(1,distance/(2*reach)):1;
  return {move:distance>1e-9?[dx/distance*scale,dz/distance*scale]:[0,0],target:finalLinkAcknowledged?target:index,done,offPath};
}
