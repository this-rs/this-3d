// Every pair of solids nearer than a reach, found in one pass: a sweep along x
// over their bounds, then the distance itself for the pairs whose bounds meet.
import {axesOf,placedShape,placedTriangle,shapeDepth,shapeDistance} from './convex-distance.js';

/** Half the size, along each axis of the world, of a shape turned by `rotation`; a hull is not centred, so its two sides are told. */
export function boundsOf(shape,[x,y,z],rotation){
  if(shape.kind==='sphere'){const r=shape.radius;return [[x-r,y-r,z-r],[x+r,y+r,z+r]];}
  const axes=axesOf(rotation), low=[0,0,0], high=[0,0,0], at=[x,y,z];
  for(let k=0;k<3;k++){
    if(shape.kind==='convexHull'){
      const along=shape.points.map(p=>axes[0][k]*p[0]+axes[1][k]*p[1]+axes[2][k]*p[2]);
      low[k]=at[k]+Math.min(...along);high[k]=at[k]+Math.max(...along);
      continue;
    }
    const up=Math.abs(axes[1][k]), half=shape.kind==='box'?Math.abs(axes[0][k])*shape.halfExtents[0]+up*shape.halfExtents[1]+Math.abs(axes[2][k])*shape.halfExtents[2]
      :shape.kind==='capsule'?up*shape.halfHeight+shape.radius:up*shape.halfHeight+Math.sqrt(Math.max(0,1-up*up))*shape.radius;
    low[k]=at[k]-half;high[k]=at[k]+half;
  }
  return [low,high];
}

/**
 * `solids`: `{rank, moves, reach, shape, position, rotation, …}`. A pair needs
 * two ranks and one solid that moves; it is told when its distance is no more
 * than the greater of the two reaches. `meshes` lists `{rank, near}`, sheets
 * that do not move: `near(low, high, visit)` tells their triangles.
 * `depth(a, b)` says how deep a cylinder or a hull and another solid are in one
 * another when they meet; `b` is null against the mesh.
 */
export function sweepPairs(solids,meshes,depth){
  const found=new Map(), ranks=1+Math.max(0,...meshes.map(mesh=>mesh.rank),...solids.map(solid=>solid.rank));
  const keep=(first,second,distance)=>{
    const key=first*ranks+second, known=found.get(key);
    if(known===undefined||distance<known)found.set(key,distance);
  };
  for(const solid of solids){
    const [low,high]=boundsOf(solid.shape,solid.position,solid.rotation);
    // Bounds are grown by the reach on both sides, so that two that do not meet are further apart than either.
    solid.low=low.map(v=>v-solid.reach);solid.high=high.map(v=>v+solid.reach);solid.placed=null;
  }
  const placed=solid=>solid.placed??=placedShape(solid.shape,solid.position,solid.rotation);
  const order=[...solids].sort((a,b)=>a.low[0]-b.low[0]);
  let open=[];
  for(const solid of order){
    const still=[];
    for(const other of open){
      if(other.high[0]<solid.low[0])continue;
      still.push(other);
      if(!(solid.moves||other.moves)||solid.rank===other.rank||other.high[1]<solid.low[1]||solid.high[1]<other.low[1]||other.high[2]<solid.low[2]||solid.high[2]<other.low[2])continue;
      const [first,second]=solid.rank<other.rank?[solid,other]:[other,solid], reach=Math.max(first.reach,second.reach);
      const a=placed(first), b=placed(second), met=shapeDistance(a,b), inside=met?0:shapeDepth(a,b);
      const distance=met?met.distance:-(inside??depth(first,second));
      if(distance<=reach)keep(first.rank,second.rank,distance);
    }
    still.push(solid);
    open=still;
  }
  for(const mesh of meshes)for(const solid of solids){
    if(!solid.moves)continue;
    let nearest=Infinity;
    mesh.near(solid.low,solid.high,(a,b,c)=>{
      const met=shapeDistance(placed(solid),placedTriangle(a,b,c));
      nearest=Math.min(nearest,met?met.distance:-depth(solid,null));
    });
    if(nearest<=solid.reach)keep(Math.min(solid.rank,mesh.rank),Math.max(solid.rank,mesh.rank),nearest);
  }
  return [...found].sort((a,b)=>a[0]-b[0]).map(([key,distance])=>[Math.floor(key/ranks),key%ranks,distance]);
}
