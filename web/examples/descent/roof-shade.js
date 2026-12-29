// The terrain already reads a metre-resolution sun mask around the
// landing. Extrude each rectangular footprint away from the sun in that
// mask. Up close, the normal depth pass resolves the actual eaves and deck.
export function shadeBanks({data,width,height},buildings,sun){
  if(sun.y<.03)return;
  for(const {corners,height:h} of buildings){
    const [[ax,az],[bx,bz],,[dx,dz]]=corners;
    const w=Math.hypot(bx-ax,bz-az),d=Math.hypot(dx-ax,dz-az);
    if(!(w>0&&d>0&&h>0))continue;
    const ux=(bx-ax)/w,uz=(bz-az)/w,vx=(dx-ax)/d,vz=(dz-az)/d;
    const cast=.82*h/Math.max(.09,sun.y);
    const sx=-sun.x*cast,sz=-sun.z*cast;
    const du=sx*ux+sz*uz,dv=sx*vx+sz*vz;
    const x0=width/2+ax-.5,z0=height/2+az-.5;
    const left=Math.max(0,Math.floor(x0+Math.min(0,sx)+Math.min(0,bx-ax)+Math.min(0,dx-ax)));
    const right=Math.min(width-1,Math.ceil(x0+Math.max(0,sx)+Math.max(0,bx-ax)+Math.max(0,dx-ax)));
    const top=Math.max(0,Math.floor(z0+Math.min(0,sz)+Math.min(0,bz-az)+Math.min(0,dz-az)));
    const bottom=Math.min(height-1,Math.ceil(z0+Math.max(0,sz)+Math.max(0,bz-az)+Math.max(0,dz-az)));
    // Intersect the interval [0,1] along the light ray with both
    // footprint slabs. The one-metre mask is filtered on the GPU.
    for(let z=top;z<=bottom;z++)for(let x=left;x<=right;x++){
      const u=(x-x0)*ux+(z-z0)*uz,v=(x-x0)*vx+(z-z0)*vz;
      if(!du&&(u<0||u>w)||!dv&&(v<0||v>d))continue;
      const a=du?u/du:0,b=du?(u-w)/du:1;
      const c=dv?v/dv:0,e=dv?(v-d)/dv:1;
      const enter=Math.max(0,Math.min(a,b),Math.min(c,e));
      const exit=Math.min(1,Math.max(a,b),Math.max(c,e));
      if(enter<=exit){
        const k=z*width+x;
        data[k]=Math.min(data[k],62);
      }
    }
  }
}
