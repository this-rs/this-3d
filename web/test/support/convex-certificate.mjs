// Convex shapes told by closed forms alone: how far out a point is, and how
// wide a shape is along a direction. With them a distance needs no second
// solver to be checked: its two points and its plane prove it.
export const randomOf=seed=>()=>{seed=Math.imul(seed^seed>>>15,seed|1);seed^=seed+Math.imul(seed^seed>>>7,seed|61);return ((seed^seed>>>14)>>>0)/4294967296;};
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2], cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]], minus=(a,b)=>a.map((v,i)=>v-b[i]);
const turned=([x,y,z,w],[a,b,c])=>{const t=[2*(y*c-z*b),2*(z*a-x*c),2*(x*b-y*a)];return [a+w*t[0]+y*t[2]-z*t[1],b+w*t[1]+z*t[0]-x*t[2],c+w*t[2]+x*t[1]-y*t[0]];};

/** A shape of a kind, its size, its place and its turn at random; `turn` takes one of its own directions to the world's. */
export function randomShape(random,kind){
  const pick=(low,high)=>low+(high-low)*random(), q=[pick(-1,1),pick(-1,1),pick(-1,1),pick(-1,1)], n=Math.hypot(...q), rotation=q.map(v=>v/n);
  const shape=kind==='sphere'?{kind,radius:pick(.05,.5)}:kind==='box'?{kind,halfExtents:[pick(.05,.5),pick(.05,.5),pick(.05,.5)]}:kind==='capsule'||kind==='cylinder'?{kind,radius:pick(.05,.4),halfHeight:pick(.05,.5)}
    :{kind,points:Array.from({length:kind==='triangle'?3:4+Math.floor(random()*6)},()=>[pick(-.5,.5),pick(-.5,.5),pick(-.5,.5)])};
  return {shape,position:[pick(-3,3),pick(-3,3),pick(-3,3)],rotation,turn(v){return turned(rotation,v);}};
}
export const placedAt=({shape,position,rotation},placed,triangle)=>shape.kind==='triangle'?triangle(...corners({shape,position,rotation})):placed(shape,position,rotation);
const corners=({shape,position,rotation})=>shape.points.map(p=>turned(rotation,p).map((v,i)=>v+position[i]));

/** The least and the most that a shape reaches along a unit direction. */
export function width({shape,position,rotation},n){
  const at=dot(n,position), up=Math.abs(dot(n,turned(rotation,[0,1,0])));
  if(shape.points){const along=corners({shape,position,rotation}).map(p=>dot(n,p));return {low:Math.min(...along),high:Math.max(...along)};}
  const half=shape.kind==='sphere'?shape.radius:shape.kind==='capsule'?up*shape.halfHeight+shape.radius:shape.kind==='cylinder'?up*shape.halfHeight+Math.sqrt(Math.max(0,1-up*up))*shape.radius
    :[[1,0,0],[0,1,0],[0,0,1]].reduce((sum,axis,i)=>sum+Math.abs(dot(n,turned(rotation,axis)))*shape.halfExtents[i],0);
  return {low:at-half,high:at+half};
}

/** How far out of a shape a point is; zero or less inside it. */
export function member({shape,position,rotation},point){
  if(!shape.points){
    const [x,y,z]=turned([-rotation[0],-rotation[1],-rotation[2],rotation[3]],minus(point,position));
    if(shape.kind==='sphere')return Math.hypot(x,y,z)-shape.radius;
    if(shape.kind==='box')return Math.max(Math.abs(x)-shape.halfExtents[0],Math.abs(y)-shape.halfExtents[1],Math.abs(z)-shape.halfExtents[2]);
    if(shape.kind==='capsule')return Math.hypot(x,y-Math.min(shape.halfHeight,Math.max(-shape.halfHeight,y)),z)-shape.radius;
    return Math.max(Math.hypot(x,z)-shape.radius,Math.abs(y)-shape.halfHeight);
  }
  // A few points: out of their hull is out through one of the planes that hold three of them, or two in their own plane.
  const all=corners({shape,position,rotation});
  let out=-Infinity;
  const plane=n=>{const size=Math.hypot(...n);if(size<1e-12)return;const u=n.map(v=>v/size), along=all.map(p=>dot(u,p)), at=dot(u,point);out=Math.max(out,at-Math.max(...along),Math.min(...along)-at);};
  for(let i=0;i<all.length;i++)for(let j=i+1;j<all.length;j++)for(let k=j+1;k<all.length;k++)plane(cross(minus(all[j],all[i]),minus(all[k],all[i])));
  if(all.length===3){const n=cross(minus(all[1],all[0]),minus(all[2],all[0]));for(let i=0;i<3;i++)plane(cross(n,minus(all[(i+1)%3],all[i])));}
  return out;
}
