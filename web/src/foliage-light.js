// Orthographic light-space sweep for static, porous canopies. Each spray
// contributes optical depth in a small disc. Sampling before adding farther
// discs preserves gaps in the crown and avoids shadowing the sunward tips.
// All coordinates, radii, biases and texel sizes share the caller's units.
// The bake can be discarded after folding the result into vertex colours.
export function createFoliageLight(sun,{texel=.075,maxSide=1024}={}) {
  const size=Math.hypot(sun.x,sun.y,sun.z);
  if(!(size>0 && Number.isFinite(size) && texel>0 && Number.isFinite(texel)
    && Number.isInteger(maxSide) && maxSide>=4 && maxSide<=4096))
    throw new RangeError('Invalid sun direction or canopy grid');
  const sx=sun.x/size,sy=sun.y/size,sz=sun.z/size;
  const horizontal=Math.hypot(sx,sz);
  const ux=horizontal?sz/horizontal:1,uz=horizontal?-sx/horizontal:0;
  const events=[];
  let minU=Infinity,minV=Infinity,maxU=-Infinity,maxV=-Infinity,count=0;
  function project(x,y,z,bias,radius,depth,id) {
    const u=x*ux+z*uz,v=x*sy*uz+y*horizontal-z*sy*ux,d=x*sx+y*sy+z*sz+bias;
    if(!Number.isFinite(u+v+d+radius+depth) || radius<0 || depth<0)
      throw new RangeError('Invalid canopy sample');
    events.push({u,v,d,radius,depth,id});
    if(id<0){
      minU=Math.min(minU,u-radius);maxU=Math.max(maxU,u+radius);
      minV=Math.min(minV,v-radius);maxV=Math.max(maxV,v+radius);
    }
  }
  return {
    cast(x,y,z,radius,depth) {
      if(!(radius>0))throw new RangeError('Expected positive canopy radius');
      project(x,y,z,0,radius,depth,-1);
    },
    receiver(x,y,z,bias=0) {
      project(x,y,z,bias,0,0,count);
      return count++;
    },
    bake() {
      const result=new Float32Array(count).fill(1);
      if(!count || minU===Infinity)return result;
      const spacing=Math.max(texel,(maxU-minU)/(maxSide-3),(maxV-minV)/(maxSide-3));
      const w=3+Math.ceil((maxU-minU)/spacing),h=3+Math.ceil((maxV-minV)/spacing);
      const grid=new Float32Array(w*h);
      // Coplanar receivers never see their own occluder, independent of
      // insertion order. A positive bias moves a receiver toward the sun.
      events.sort((a,b)=>b.d-a.d || b.id-a.id);
      for(const {u,v,radius,depth,id} of events) {
        const x=(u-minU)/spacing+1,y=(v-minV)/spacing+1;
        if(id>=0) {
          if(x<0 || y<0 || x>=w-1 || y>=h-1)continue;
          const i=Math.floor(x),j=Math.floor(y),k=i+w*j,fx=x-i,fy=y-j;
          const a=grid[k]*(1-fx)+grid[k+1]*fx;
          const b=grid[k+w]*(1-fx)+grid[k+w+1]*fx;
          result[id]=Math.exp(-((1-fy)*a+fy*b));
        } else {
          const r=radius/spacing,r2=Math.max(1,r*r),span=Math.sqrt(r2);
          // Keep the integrated extinction of sub-texel shoots finite.
          const gain=depth*Math.min(1,r*r);
          for(let j=Math.ceil(y-span);j<=y+span;j++)
            for(let i=Math.ceil(x-span);i<=x+span;i++) {
              const q=((x-i)**2+(y-j)**2)/r2;
              if(q<1)grid[i+w*j]+=gain*(1-q);
            }
        }
      }
      return result;
    },
  };
}
