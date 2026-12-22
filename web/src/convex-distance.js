// The distance between two convex shapes, in double precision. The backend's
// own is an iteration in single precision that stops early on curved shapes:
// two capsules can come out millimetres off (measured in docs/world-tools.md).
//
// A sphere, a capsule and every flat-faced shape are a few points and a
// radius: between two of those the iteration (Gilbert, Johnson and Keerthi)
// ends on the exact pair of features. A cylinder is curved all the way and is
// approached to a hundred-millionth of the distance.
const plus=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]], minus=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]], times=(a,s)=>[a[0]*s,a[1]*s,a[2]*s];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2], cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
/** The three axes of a frame turned by the quaternion [x, y, z, w]. */
export function axesOf([x,y,z,w]){
  const n=Math.hypot(x,y,z,w);x/=n;y/=n;z/=n;w/=n;
  return [[1-2*(y*y+z*z),2*(x*y+w*z),2*(x*z-w*y)],[2*(x*y-w*z),1-2*(x*x+z*z),2*(y*z+w*x)],[2*(x*z+w*y),2*(y*z-w*x),1-2*(x*x+y*y)]];
}

/**
 * A shape where it stands: `{centre, radius, support}`. `support(d)` is the
 * point of its core furthest along `d`, and the shape is that core grown by
 * `radius`. A core that is a point, a segment or a box also has its `edges`,
 * the half of each.
 */
export function placedShape(shape,position,rotation=[0,0,0,1]){
  const centre=[position[0],position[1],position[2]];
  if(shape.kind==='sphere')return {centre,radius:shape.radius,edges:[],support:()=>centre};
  const [x,y,z]=axesOf(rotation), local=d=>[dot(d,x),dot(d,y),dot(d,z)];
  const at=(a,b,c)=>[centre[0]+x[0]*a+y[0]*b+z[0]*c,centre[1]+x[1]*a+y[1]*b+z[1]*c,centre[2]+x[2]*a+y[2]*b+z[2]*c];
  if(shape.kind==='capsule'){
    const up=times(y,shape.halfHeight), top=plus(centre,up), low=minus(centre,up);
    return {centre,radius:shape.radius,edges:[up],support:d=>dot(d,up)>=0?top:low};
  }
  if(shape.kind==='box'){
    const [a,b,c]=shape.halfExtents;
    return {centre,radius:0,edges:[times(x,a),times(y,b),times(z,c)],support:d=>{const [u,v,w]=local(d);return at(u>=0?a:-a,v>=0?b:-b,w>=0?c:-c);}};
  }
  if(shape.kind==='cylinder'){
    const {radius,halfHeight}=shape;
    return {centre,radius:0,curved:true,support:d=>{
      const [u,v,w]=local(d), side=Math.hypot(u,w), out=side>0?radius/side:0;
      return at(u*out,v>=0?halfHeight:-halfHeight,w*out);
    }};
  }
  if(shape.kind==='convexHull')return {centre,...hullOf(shape.points.map(([a,b,c])=>at(a,b,c)))};
  return null;
}
const hullOf=points=>({radius:0,support:d=>{
  let best=points[0], furthest=-Infinity;
  for(const point of points){const along=dot(point,d);if(along>furthest){furthest=along;best=point;}}
  return best;
}});
/** The same for a triangle, by its corners. */
export const placedTriangle=(a,b,c)=>({centre:times(plus(plus(a,b),c),1/3),...hullOf([a,b,c])});

// The point of a simplex closest to the origin, as weights on its corners;
// corners that do not count are left out. A corner is {w, a, b}: w = a − b.
function closest(simplex){
  const [A,B,C,D]=simplex;
  if(simplex.length===1)return {corners:[A],weights:[1]};
  if(simplex.length===2)return onSegment(A,B);
  if(simplex.length===3)return onTriangle(A,B,C);
  // Of the faces that see the origin from outside, the nearest; inside, the shapes meet. One so flat that
  // rounding decides on which side a corner is has no inside, and all its faces are tried.
  const size=Math.max(...simplex.map(({w})=>Math.hypot(...w))), volume=dot(cross(minus(B.w,A.w),minus(C.w,A.w)),minus(D.w,A.w));
  const flat=Math.abs(volume)<=1e-14*size**3;
  let best=null, inside=true;
  for(const [a,b,c,d] of [[A,B,C,D],[A,C,D,B],[A,D,B,C],[B,D,C,A]]){
    const n=cross(minus(b.w,a.w),minus(c.w,a.w));
    if(!flat&&dot(n,minus(d.w,a.w))*-dot(n,a.w)>0)continue;
    inside=false;
    const face=onTriangle(a,b,c), at=point(face), distance=dot(at,at);
    if(!best||distance<best.distance)best={...face,distance};
  }
  return inside?null:best;
}
const point=({corners,weights})=>corners.reduce((sum,{w},i)=>plus(sum,times(w,weights[i])),[0,0,0]);
function onSegment(a,b){
  const d=minus(b.w,a.w), length=dot(d,d), t=length>0?-dot(a.w,d)/length:0;
  return t<=0?{corners:[a],weights:[1]}:t>=1?{corners:[b],weights:[1]}:{corners:[a,b],weights:[1-t,t]};
}
function onTriangle(a,b,c){
  const ab=minus(b.w,a.w), ac=minus(c.w,a.w), n=cross(ab,ac), area=dot(n,n);
  if(area>1e-24*dot(ab,ab)*dot(ac,ac)){
    const u=dot(cross(b.w,c.w),n)/area, v=dot(cross(c.w,a.w),n)/area, w=1-u-v;
    if(u>0&&v>0&&w>0)return {corners:[a,b,c],weights:[u,v,w]};
  }
  return [onSegment(a,b),onSegment(b,c),onSegment(c,a)].map(side=>{const at=point(side);return {side,distance:dot(at,at)};})
    .reduce((best,next)=>next.distance<best.distance?next:best).side;
}

/**
 * The distance between two placed shapes and the points of theirs that face
 * each other, or null when their cores meet: they then overlap by more than
 * their radii, and no distance says by how much. Negative while only the
 * radii overlap.
 */
export function shapeDistance(first,second){
  let towards=minus(second.centre,first.centre);
  if(dot(towards,towards)===0)towards=[1,0,0];
  const corner=d=>{const a=first.support(d), b=second.support(times(d,-1));return {w:minus(a,b),a,b};};
  let simplex=[corner(towards)], near={corners:simplex,weights:[1]}, v=point(near);
  const fine=first.curved||second.curved?1e-16:1e-13;
  for(let i=0;i<128;i++){
    const gap=dot(v,v);
    if(gap<1e-24)return null;
    const next=corner(times(v,-1));
    // No point of the difference lies further towards the origin: this is the closest.
    if(gap-dot(v,next.w)<=fine*gap||simplex.some(({w})=>w[0]===next.w[0]&&w[1]===next.w[1]&&w[2]===next.w[2]))break;
    const found=closest([...near.corners,next]);
    if(!found)return null;
    const to=point(found);
    // Single steps of rounding: no progress is the end as well.
    if(!(dot(to,to)<gap))break;
    near=found;simplex=near.corners;v=to;
  }
  const cores=Math.sqrt(dot(v,v)), normal=times(v,-1/cores);
  const mix=side=>near.corners.reduce((sum,each,i)=>plus(sum,times(each[side],near.weights[i])),[0,0,0]);
  return {distance:cores-first.radius-second.radius,normal,
    points:[plus(mix('a'),times(normal,first.radius)),minus(mix('b'),times(normal,second.radius))]};
}

/**
 * How far two placed shapes whose cores meet are in one another: the shortest
 * way out, for spheres, capsules and boxes; null for any other shape. The
 * difference of two such cores is bounded by faces that each hold two of
 * their edges, and the way out is through the nearest.
 */
export function shapeDepth(first,second){
  if(!first.edges||!second.edges)return null;
  const edges=[...first.edges,...second.edges], between=minus(second.centre,first.centre);
  let out=Infinity;
  for(let i=0;i<edges.length;i++)for(let j=i+1;j<edges.length;j++){
    const n=cross(edges[i],edges[j]), size=Math.hypot(...n);
    if(size<=1e-12*Math.hypot(...edges[i])*Math.hypot(...edges[j]))continue;
    out=Math.min(out,(edges.reduce((sum,edge)=>sum+Math.abs(dot(n,edge)),0)-Math.abs(dot(n,between)))/size);
  }
  return Math.max(0,out===Infinity?0:out)+first.radius+second.radius;
}
