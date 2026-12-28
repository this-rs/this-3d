import {stride} from '../../presentation/planet-rings.js';

// Collision queries use the same triangles as the vertex shader, including
// the odd vertices folded into the outer 2:1 seam. Index the common grid
// topology once, rather than doing a raycast against the whole planet.
export function createFooting({half,minStep,levels},{vertices,annuli,centers,ringLength,coreLength,children,blockEnds}) {
  const size=2*half,width=size+1;
  function lookup(indices,length) {
    const cells=Array.from({length:size*size},()=>[]);
    for(let i=0;i<length;i+=3) {
      const a=indices[i],b=indices[i+1],c=indices[i+2];
      const x0=Math.min(a%width,b%width,c%width),x1=Math.max(a%width,b%width,c%width);
      const z0=Math.floor(Math.min(a,b,c)/width),z1=Math.floor(Math.max(a,b,c)/width);
      for(let z=z0;z<z1;z++)for(let x=x0;x<x1;x++)cells[z*size+x].push(i);
    }
    return cells;
  }
  const rings=lookup(annuli,ringLength), cap=lookup(centers,coreLength);
  let weight=1;
  function axis(offset) {
    return vertices[offset]*weight+vertices[offset+8]*(1-weight);
  }
  // Each lookup entry addresses an original triangle. On refined rings,
  // visit its contiguous descendants instead of probing the coarse plane.
  function probe(tris,indices,base,x,z,ranges) {
    for(const i of tris) {
      const first=ranges?ranges[i/3]:base+i;
      const end=ranges?ranges[i/3+1]:first+3;
      for(let k=first;k<end;k+=3) {
        const a=indices[k]*stride,b=indices[k+1]*stride,c=indices[k+2]*stride;
        const ax=axis(a),az=axis(a+2),dx=x-ax,dz=z-az;
        const bx=axis(b)-ax,bz=axis(b+2)-az,cx=axis(c)-ax,cz=axis(c+2)-az;
        const det=bx*cz-bz*cx;
        if(det===0)continue;
        const u=(dx*cz-dz*cx)/det,v=(dz*bx-dx*bz)/det;
        if(u>=-1e-7 && v>=-1e-7 && u+v<=1.0000001)
          return axis(a+1)*(1-u-v)+axis(b+1)*u+axis(c+1)*v;
      }
    }
  }
  return (x,z,{level,blend})=>{
    const distance=Math.max(Math.abs(x),Math.abs(z));
    const estimate=Math.ceil(Math.log2(distance/(half*minStep)));
    // Include adjacent cells because the chart is curved and the mesh
    // stores the projected x,z, not their nominal grid coordinates.
    for(let l=Math.max(estimate-1,level);l<=Math.min(levels-1,Math.max(level,estimate+1));l++){
      const step=minStep*2**l;
      weight=l===level?blend:1;
      const i=Math.floor(x/step)+half,j=Math.floor(z/step)+half;
      const ringBase=l && blockEnds?blockEnds[l-1].at(-1):l*ringLength;
      for(let v=Math.max(0,j-1);v<=Math.min(size-1,j+1);v++) {
        for(let u=Math.max(0,i-1);u<=Math.min(size-1,i+1);u++) {
          const key=u+size*v;
          const h=l===level && cap[key].length
            ?probe(cap[key],centers,l*coreLength,x,z)
            :probe(rings[key],annuli,ringBase,x,z,children?.[l]);
          if(h!==undefined)return h;
        }
      }
    }
    // Outside the local chart the walking controller must refuse a step.
    return -Infinity;
  };
}
