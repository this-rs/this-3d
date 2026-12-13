// Host recipe: unit-cost navigation on a small, single-height orthogonal grid.
export function planGrid(world,{width,depth,y,radius,start,goal,maxExpanded=64}){
  const int=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
  if(!int(width,1,16)||!int(depth,1,16)||!int(maxExpanded,1,256)||
     !Number.isFinite(y)||Math.abs(y)>100||!Number.isFinite(radius)||radius<.001||radius>1)
    throw new RangeError('Grid bounds');
  const inside=(x,z)=>int(x,0,width-1)&&int(z,0,depth-1);
  if(![start,goal].every(p=>Array.isArray(p)&&p.length===2&&inside(...p)))
    throw new RangeError('Grid endpoints');
  const tick=world.tick, point=(x,z)=>[x,y,z], key=(x,z)=>z*width+x;
  let expanded=0,sweeps=0;
  const report=(status,path=null)=>({status,tick,expanded,sweeps,path});
  for(const p of [start,goal]){
    if(world.overlapSphere({center:point(...p),radius,maxHits:1}).hits.length) return report('blocked-endpoint');
  }
  const parents=new Int16Array(width*depth).fill(-1);
  const a=key(...start), b=key(...goal), queue=[a];
  parents[a]=a;
  for(let front=0;front<queue.length;front++){
    const current=queue[front],x=current%width,z=Math.floor(current/width);
    if(current===b){
      const path=[[x,z]];
      for(let i=current;i!==a;){
        i=parents[i];path.push([i%width,Math.floor(i/width)]);
      }
      return report('found',path.reverse());
    }
    if(expanded===maxExpanded) return report('budget');
    expanded++;
    for(const [dx,dz] of [[1,0],[0,1],[-1,0],[0,-1]]){
      const nx=x+dx,nz=z+dz;
      if(!inside(nx,nz))continue;
      const next=key(nx,nz);
      if(parents[next]!==-1)continue;
      sweeps++;
      if(world.sweepSphere({center:point(x,z),radius,direction:[dx,0,dz],maxDistance:1}))continue;
      parents[next]=current;queue.push(next);
    }
  }
  return report('unreachable');
}
