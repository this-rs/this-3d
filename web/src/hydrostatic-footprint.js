// Inputs have already passed the consuming model's geometry admission.
// Grid-coordinate overlap preserves full cells as exactly one.
export function axisCoverage(start,end,n,spacing){
  const first=start/spacing,last=end/spacing,coverage=[];
  for(let index=0;index<n;index++){
    const fraction=Math.min(index+1,last)-Math.max(index,first);
    if(fraction>0)coverage.push({index,fraction});
  }
  return coverage;
}

// Visit only positive-area intersections, in the original z-major order.
export function rectangleCoverage([x0,z0,x1,z1],nx,nz,dx,dz){
  const xs=axisCoverage(x0,x1,nx,dx),zs=axisCoverage(z0,z1,nz,dz),coverage=[];
  for(const z of zs)for(const x of xs){
    coverage.push({index:x.index+z.index*nx,fraction:x.fraction*z.fraction});
  }
  return coverage;
}
