// Project a static height mesh into two nested depth charts. Heights are
// relative to the water surface. The two channels share a mip chain so
// that a grazing ray can filter its footprint instead of reading one point
// far behind the actual intersection. Square-root encoding reserves most
// of the precision for the optically active upper few metres.
export function bakeWaterDepth({vertices,indices,stride,size,near,far,limit,heightOffset=1}) {
  if(!Number.isInteger(size)||size<2||size>4096||!Number.isInteger(stride)||stride<3
    ||!Number.isInteger(heightOffset)||heightOffset<0||heightOffset>=stride
    ||![near,far,limit].every(Number.isFinite)||!(near>0&&far>near&&limit>0)
    ||vertices.length%stride||indices.length%3)throw new RangeError('Invalid depth chart');
  const depths=new Uint8Array(2*size*size);
  const mid=(size-1)/2;
  for(let i=0;i<indices.length;i+=3) {
    const a=indices[i]*stride,b=indices[i+1]*stride,c=indices[i+2]*stride;
    const ha=vertices[a+heightOffset],hb=vertices[b+heightOffset],hc=vertices[c+heightOffset];
    if(ha>=0&&hb>=0&&hc>=0)continue;
    for(let layer=0;layer<2;layer++) {
      const scale=size/(layer?far:near);
      const ax=mid+vertices[a]*scale,az=mid+vertices[a+2]*scale;
      const bx=mid+vertices[b]*scale,bz=mid+vertices[b+2]*scale;
      const cx=mid+vertices[c]*scale,cz=mid+vertices[c+2]*scale;
      const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx))),x1=Math.min(size-1,Math.max(ax,bx,cx));
      const z0=Math.max(0,Math.ceil(Math.min(az,bz,cz))),z1=Math.min(size-1,Math.max(az,bz,cz));
      if(x0>x1||z0>z1)continue;
      const ux=bx-ax,uz=bz-az,vx=cx-ax,vz=cz-az;
      const det=ux*vz-uz*vx;
      if(!det)continue;
      for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++) {
        const u=((x-ax)*vz-(z-az)*vx)/det,v=(ux*(z-az)-uz*(x-ax))/det;
        if(u< -1e-8||v< -1e-8||u+v>1.00000001)continue;
        const depth=Math.max(0,-ha-u*(hb-ha)-v*(hc-ha));
        depths[2*(x+size*z)+layer]=Math.round(255*Math.sqrt(Math.min(1,depth/limit)));
      }
    }
  }
  return depths;
}
