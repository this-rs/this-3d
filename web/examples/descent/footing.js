import {stride} from '../../presentation/planet-rings.js';

// Level zero is never refined. Its triangle order, including folded
// seams, is shared by all sites. Keep just one compact index per realm.
// Copy the two short prefixes: a subarray would pin the previous mesh
// and would be detached when a worker transfers it.
let cached;
function topology(size,annuli,ringLength,centers,coreLength){
  const width=size+1;
  function same({order},indices,length){
    if(order.length!==length)return false;
    for(let i=0;i<length;i++)if(order[i]!==indices[i])return false;
    return true;
  }
  if(cached?.size===size&&same(cached.rings,annuli,ringLength)&&same(cached.cap,centers,coreLength))
    return cached;
  function lookup(indices,length) {
    const starts=new Uint32Array(size*size+1);
    // Count, then fill backwards from each exclusive end. This keeps
    // the original first-hit order even at a folded corner.
    function scan(triangles){
      for(let i=length-3;i>=0;i-=3){
        const a=indices[i],b=indices[i+1],c=indices[i+2];
        const x0=Math.min(a%width,b%width,c%width),x1=Math.max(a%width,b%width,c%width);
        const z0=Math.floor(Math.min(a,b,c)/width),z1=Math.floor(Math.max(a,b,c)/width);
        for(let z=z0;z<z1;z++)for(let x=x0;x<x1;x++){
          const k=z*size+x;
          if(triangles)triangles[--starts[k]]=i;
          else starts[k]++;
        }
      }
    }
    scan();
    for(let i=1;i<starts.length;i++)starts[i]+=starts[i-1];
    const triangles=new Uint32Array(starts.at(-1));
    scan(triangles);
    return {starts,triangles,order:indices.slice(0,length)};
  }
  return cached={size,rings:lookup(annuli,ringLength),cap:lookup(centers,coreLength)};
}

// Collision queries use the same triangles as the vertex shader, including
// the odd vertices folded into the outer 2:1 seam.
export function createFooting({half,minStep,levels},{vertices,annuli,centers,ringLength,coreLength,
  children,blockEnds,coreEnds,coreChildren}) {
  const size=2*half,{rings,cap}=topology(size,annuli,ringLength,centers,coreLength);
  let weight=1,active=0;
  function axis(offset) {
    // A stitched edge belongs to the coarser of the two rings.
    if(weight===1||vertices[offset-offset%stride+7]>active)return vertices[offset];
    return vertices[offset]*weight+vertices[offset+8]*(1-weight);
  }
  // Each lookup entry addresses an original triangle. On refined rings,
  // visit its contiguous descendants instead of probing the coarse plane.
  function probe({starts,triangles},key,indices,base,x,z,ranges,normal) {
    for(let t=starts[key];t<starts[key+1];t++) {
      const i=triangles[t];
      const first=ranges?ranges[i/3]:base+i;
      const end=ranges?ranges[i/3+1]:first+3;
      for(let k=first;k<end;k+=3) {
        const a=indices[k]*stride,b=indices[k+1]*stride,c=indices[k+2]*stride;
        const ax=axis(a),az=axis(a+2),dx=x-ax,dz=z-az;
        const bx=axis(b)-ax,bz=axis(b+2)-az,cx=axis(c)-ax,cz=axis(c+2)-az;
        const det=bx*cz-bz*cx;
        if(det===0)continue;
        const u=(dx*cz-dz*cx)/det,v=(dz*bx-dx*bz)/det;
        if(u>=-1e-7 && v>=-1e-7 && u+v<=1.0000001){
          // Interpolate the same slope attributes as groundVertex, including
          // at a folded seam. Leave normalization to the final consumer.
          if(normal)for(let k=4;k<=6;k++)
            normal[k-4]=axis(a+k)*(1-u-v)+axis(b+k)*u+axis(c+k)*v;
          return axis(a+1)*(1-u-v)+axis(b+1)*u+axis(c+1)*v;
        }
      }
    }
  }
  return (x,z,{level,blend},normal)=>{
    active=level;
    if(!ArrayBuffer.isView(normal))normal=undefined;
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
          const h=l===level && cap.starts[key]!==cap.starts[key+1]
            ?probe(cap,key,centers,coreEnds?.[l]??l*coreLength,x,z,coreChildren?.[l],normal)
            :probe(rings,key,annuli,ringBase,x,z,children?.[l],normal);
          if(h!==undefined)return h;
        }
      }
    }
    // Outside the local chart the walking controller must refuse a step.
    if(normal)normal[0]=normal[1]=normal[2]=NaN;
    return -Infinity;
  };
}
