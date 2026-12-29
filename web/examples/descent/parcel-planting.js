// Occupied building footprints are actual generated source corners, not
// screen-space masks. Reject roots whose conservative growth envelope meets
// a footprint; outside roots are preserved byte-for-byte and in original order.
export function parcelPlantingMask(buildings,{audit=false}={}){
  const polygons=buildings.map(({id,corners})=>{
    if(typeof id!=='string'||corners.length!==4||!corners.every(p=>p.length===2&&p.every(Number.isFinite)))throw Error('Invalid source parcel planting footprint');
    const min=[Math.min(...corners.map(p=>p[0])),Math.min(...corners.map(p=>p[1]))];
    const max=[Math.max(...corners.map(p=>p[0])),Math.max(...corners.map(p=>p[1]))];
    const [a,b,,d]=corners,ux=b[0]-a[0],uz=b[1]-a[1],vx=d[0]-a[0],vz=d[1]-a[1];
    const w=Math.hypot(ux,uz),h=Math.hypot(vx,vz);
    if(!(w>0&&h>0))throw Error('Degenerate source footprint');
    if(audit&&(Math.abs(ux*vx+uz*vz)/(w*h)>1e-8||Math.hypot(a[0]+ux+vx-corners[2][0],a[1]+uz+vz-corners[2][1])>1e-6))throw Error('Independent metric footprint oracle requires exact home rectangles');
    return {id,corners,min,max,a,ux:ux/w,uz:uz/w,vx:vx/h,vz:vz/h,w,h};
  });
  const stats={checked:0};
  const mask=(x,z,r=0)=>{
    if(![x,z,r].every(Number.isFinite)||r<0)throw Error('Invalid candidate root envelope');
    let hit=null;
    for(const {id,corners,min,max} of polygons){
      if(x+r<min[0]||x-r>max[0]||z+r<min[1]||z-r>max[1])continue;
      let pos=false,neg=false,nearest=Infinity;
      for(let i=0;i<4;i++){
        const [ax,az]=corners[i],[bx,bz]=corners[(i+1)%4],dx=bx-ax,dz=bz-az;
        const cross=dx*(z-az)-dz*(x-ax);
        pos||=cross>1e-10;neg||=cross< -1e-10;
        const k=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz)));
        nearest=Math.min(nearest,(x-ax-k*dx)**2+(z-az-k*dz)**2);
      }
      if(!(pos&&neg)||nearest<=r*r){hit=id;break;}
    }
    if(audit){
      // Independent signed metric rectangle projection, not the edge/cross-product query.
      const oracle=polygons.some(p=>{
        const a=x-p.a[0],b=z-p.a[1],u=a*p.ux+b*p.uz,v=a*p.vx+b*p.vz;
        const du=Math.max(0,-u,u-p.w),dv=Math.max(0,-v,v-p.h);
        return du*du+dv*dv<=r*r;
      });
      if(oracle!==!!hit)throw Error('Source footprint exclusion disagrees with metric rectangle oracle');
      stats.checked++;
    }
    return hit;
  };
  mask.stats=stats;
  return mask;
}
