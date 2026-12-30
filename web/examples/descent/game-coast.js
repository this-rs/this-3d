// The gameplay mesh ends on a rectangular row of PlaneGeometry cells.
// A solver ring has a different number of knots and a square boundary.
// Walk both edges in winding order, sharing their exact vertex positions
// rather than filling the gap with a vertical skirt.
import {BufferAttribute} from 'three';

function edge(n,i,stride,first=0){
  const k=i%n;
  switch(Math.floor(i/n)%4){
    case 0:return first+k*stride;
    case 1:return first+n*stride+k;
    case 2:return first+(n-k)*stride+n;
    default:return first+n-k;
  }
}

export function joinCoast(geometry,half,local){
  const {widthSegments:n}=local.parameters,inner=4*n;
  const first=geometry.attributes.position.count;
  for(const [name,attribute] of Object.entries(geometry.attributes)){
    const {itemSize,array}=attribute;
    const extended=new Float32Array(array.length+inner*itemSize);
    extended.set(array);
    geometry.setAttribute(name,new BufferAttribute(extended,itemSize));
  }
  const {position,altitude,normal}=geometry.attributes;
  for(let i=0;i<inner;i++){
    position.copyAt(first+i,local.attributes.position,edge(n,i,n+1));
    altitude.setX(first+i,-1);
    normal.setXYZ(first+i,0,1,0);
  }
  const stride=2*half+1,corner=half/2*(stride+1);
  const old=geometry.index.array,indices=new Uint32Array(old.length+3*(inner+4*half));
  indices.set(old);
  let offset=old.length,a=first,b=corner;
  for(let i=0,j=0;i<inner||j<4*half;){
    const outside=(2*j+1)*n<=(2*i+1)*half;
    const c=outside?edge(half,++j,stride,corner):first+(++i%inner);
    indices[offset++]=a;indices[offset++]=b;indices[offset++]=c;
    if(outside)b=c;else a=c;
  }
  geometry.setIndex(new BufferAttribute(indices,1));
  return inner+4*half;
}

// Borrow only the programme and its inputs. The gameplay surface owns
// their lifecycle. No clock, wave phase or lighting is recomputed here.
export function coastalWater(effects,id){
  if(!id||!effects)return null;
  let water=null;
  effects.object.traverse(child=>{
    if(child.name===id&&child.material?.defines?.FX_WATER_LIGHT)water=child;
  });
  return water;
}

// Games display whole tiles even at the ends of odd-sized charts.
// Stitch only complete beds and keep worker buffers intact for replay.
export function joinGround(geometry,half,terrain,datum,sheet){
  const {cell,cote,etendue,surface,nadir}=terrain;
  if(!(cell>0&&cote>0&&etendue&&surface))return 0;
  const [x,z]=etendue.max.map(m=>Math.ceil(m/cote)*cote);
  const nx=2*x/cell,nz=2*z/cell;
  if(2*(nx+nz)>4096||![nx,nz].every(n=>Number.isInteger(n)&&n>0))return 0;
  for(let j=-z;j<z;j+=cote)for(let i=-x;i<x;i+=cote)
    if(!Number.isFinite(surface(i+.5*cote,j+.5*cote)))return 0;

  const stride=2*half+1,corner=half/2*(stride+1);
  const first=geometry.attributes.position.count;
  const guard=Math.abs(geometry.attributes.position.getX(corner));
  if(guard<=Math.max(x,z))return 0;
  const normal=new Float32Array(3),colour=new Uint8Array(3);
  // A positive boundary belongs to the first absent tile. Probe just
  // inside it while retaining the exact mesh coordinates.
  const right=x*(1-Number.EPSILON),bottom=z*(1-Number.EPSILON);
  // The water and collider can have different knot spacing. Keep the
  // *actual* wet knots of the displaced plane and dry knots of the bed
  // in order. Interpolating a fresh wave at each terrain knot would pull
  // apart two neighbouring triangles when a crest crosses the boundary.
  const sides=[];
  let inner=0;
  for(let side=0;side<4;side++){
    const n=side%2?nx:nz,m=sheet?.parameters.widthSegments??n;
    const points=[];
    for(let i=0,j=0;i<n||j<m;){
      const k=Math.min(i/n,j/m),t=2*k-1;
      const u=side===0?-1:side===1?t:side===2?1:-t;
      const v=side===0?t:side===1?1:side===2?-t:-1;
      const dry=i/n===k,wet=j/m===k;
      if(dry)i++;
      if(wet)j++;
      if(!dry||!wet){
        const y=surface(Math.min(right,x*u),Math.min(bottom,z*v));
        if(!Number.isFinite(y))return 0;
        if(wet!==(y+datum<0))continue;
      }
      points.push({k,u,v});
    }
    inner+=points.length;
    sides.push(points);
  }
  if(inner>4096)return 0;
  const added=inner+4*half;
  const attributes={};
  for(const [name,{itemSize,array}] of Object.entries(geometry.attributes)){
    const extended=new Float32Array(array.length+inner*itemSize);
    extended.set(array);
    attributes[name]=new BufferAttribute(extended,itemSize);
  }
  const {position,altitude,normal:slope,tint}=attributes;
  function adapt(id,u,v,blend,gap){
    const y=surface(Math.min(right,x*u),Math.min(bottom,z*v),normal,colour,0);
    if(!Number.isFinite(y))return false;
    const mix=(a,b)=>a+blend*(b-a);
    // Continue the sea plane across submerged border knots. Keep the
    // true depth for the optical path and the dry bank for the seam.
    position.setXYZ(id,mix(u*(x+gap),position.getX(id)),mix(nadir?Math.max(-datum,y):y,position.getY(id)),mix(v*(z+gap),position.getZ(id)));
    altitude.setX(id,mix(nadir?datum+y:Math.max(0,datum+y),altitude.getX(id)));
    for(let k=0;k<3;k++){
      slope.array[3*id+k]=mix(normal[k],slope.array[3*id+k]);
      tint.array[3*id+k]=mix(colour[k]/255,tint.array[3*id+k]);
    }
    return true;
  }
  // Bring the first ring to within one cell of the rectangle without
  // moving its folded outer edge or any subsequent coarser rings.
  // An aligned planetary window already meets the surveyed ring.
  // Leave the original samples in place, including the tree roots.
  if(!nadir||x!==z||guard>x+2*cell)for(let j=1-half;j<half;j++)for(let i=1-half;i<half;i++){
    const r=Math.max(Math.abs(i),Math.abs(j));
    if(r<half/2)continue;
    const t=2*r/half-1,w=t*t*(3-2*t);
    if(!adapt((j+half)*stride+i+half,i/r,j/r,w,cell+t*guard))return 0;
  }
  const old=geometry.index.array,indices=new Uint32Array(old.length+3*added);
  indices.set(old);
  let head=old.length,start=0;
  for(let side=0;side<4;side++){
    const points=sides[side],n=points.length;
    for(let i=0;i<n;i++){
      const {u,v}=points[i];
      if(!adapt(first+start+i,u,v,0,0))return 0;
    }
    // Merge the two ordered lists of edge midpoints on this side.
    let a=first+start,b=edge(half,side*half,stride,corner);
    for(let i=0,j=0;i<n||j<half;){
      const next=i===n?Infinity:points[i].k+(points[i+1]?.k??1);
      const outside=(2*j+1)<=next*half;
      const c=outside?edge(half,side*half+(++j),stride,corner):first+(start+(++i))%inner;
      indices[head++]=a;indices[head++]=b;indices[head++]=c;
      if(outside)b=c;else a=c;
    }
    start+=n;
  }
  for(const [name,attribute] of Object.entries(attributes))geometry.setAttribute(name,attribute);
  geometry.setIndex(new BufferAttribute(indices,1));
  geometry.boundingBox=geometry.boundingSphere=null;
  return added;
}
