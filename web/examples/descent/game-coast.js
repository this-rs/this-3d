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
