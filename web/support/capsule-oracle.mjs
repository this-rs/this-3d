// How far an upright capsule is from a shape, worked out from the shapes'
// definitions alone: no physics engine, no code of the package. Shared by the
// tests of actor locomotion. Not part of the published API.
const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0),length=a=>Math.sqrt(dot(a,a));
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const turnBack=([x,y,z,w],v)=>{const q=[-x,-y,-z],t=cross(q,v).map(c=>2*c),u=cross(q,t);return v.map((c,i)=>c+w*t[i]+u[i]);};

/** Signed distance from a point to a solid centred at the origin: negative inside. */
export const solids={
  box:half=>p=>{const d=p.map((v,i)=>Math.abs(v)-half[i]);return length(d.map(v=>Math.max(v,0)))+Math.min(Math.max(...d),0);},
  sphere:radius=>p=>length(p)-radius,
  cylinder:(radius,half)=>p=>{const d=[Math.hypot(p[0],p[2])-radius,Math.abs(p[1])-half];return Math.hypot(...d.map(v=>Math.max(v,0)))+Math.min(Math.max(...d),0);},
};
/** The same solid at a position and a rotation `[x, y, z, w]`. */
export const placed=(solid,position,rotation=[0,0,0,1])=>p=>solid(turnBack(rotation,sub(p,position)));

/** Distance from a point to a triangle. */
export function triangle(a,b,c){
  const sides=[[a,b],[b,c],[c,a]],n=cross(sub(b,a),sub(c,a));
  return p=>sides.every(([s,e])=>dot(cross(sub(e,s),sub(p,s)),n)>=0)?Math.abs(dot(sub(p,a),n))/length(n)
    :Math.min(...sides.map(([s,e])=>{const d=sub(e,s),t=Math.min(1,Math.max(0,dot(sub(p,s),d)/dot(d,d)));return length(sub(p,s.map((v,i)=>v+d[i]*t)));}));
}
/** The faces of the convex hull of a few points, as triangles: those that leave every point on one side. */
export function hullFaces(points){
  const faces=[];
  for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++)for(let k=j+1;k<points.length;k++){
    const n=cross(sub(points[j],points[i]),sub(points[k],points[i]));
    if(length(n)<1e-6)continue;
    const side=points.map(p=>dot(n,sub(p,points[i])));
    if(side.every(v=>v<=1e-7)||side.every(v=>v>=-1e-7))faces.push([points[i],points[j],points[k]]);
  }
  return faces;
}

/**
 * Clearance of the capsule whose axis runs from `half` below to `half` above
 * `at`. The distance to a convex shape is convex along the axis, so a ternary
 * search finds its least value, here to a hundredth of a millimetre.
 */
export function clearance(at,half,radius,shape){
  const from=t=>shape([at[0],at[1]+t,at[2]]);
  let low=-half,high=half;
  for(let i=0;i<26;i++){const a=low+(high-low)/3,b=high-(high-low)/3;if(from(a)<from(b))high=b;else low=a;}
  return Math.min(from((low+high)/2),from(-half),from(half))-radius;
}
