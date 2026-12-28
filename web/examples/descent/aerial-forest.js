// Overhead coverage of the same stems used for the ground view. Keep
// premultiplied irradiance beside coverage so the existing mip chain
// averages many small crowns without turning their edges black.
const side=1024;
export const canopyPitch=1.8;
export const canopySpan=side*canopyPitch;
// Full near-field geometry, then transfer its coverage to the land
// material. Keep the receiver's baked shadows on the very same ramp.
export const groveNear=80,groveFar=260;

export function createAerialForest(sun){
  const data=new Uint8Array(2*side*side);
  const toPixel=1/canopyPitch;
  function stamp(x,z,height,width,low,tint){
    const cx=side*.5+x*toPixel,cz=side*.5+z*toPixel;
    const radius=height*width*toPixel*(.232+.066*low);
    const extent=radius*1.22+.5;
    // Crown axis and aspect are traits of this tree. Its outline
    // should not be aligned to either the texel axes or the sun.
    const angle=height*19.17+tint*25.33;
    const a=Math.cos(angle),b=Math.sin(angle),aspect=.78+low*.18;
    const inv=1/Math.max(radius,.1),area=Math.min(1,Math.PI*radius*radius*aspect);
    for(let j=Math.floor(cz-extent);j<=cz+extent;j++)for(let i=Math.floor(cx-extent);i<=cx+extent;i++){
      if(i<0||j<0||i>=side||j>=side)continue;
      const u=i+.5-cx,v=j+.5-cz;
      const p=a*u-b*v,q=(b*u+a*v)/aspect;
      const r=Math.sqrt(p*p+q*q);
      const cover=area*Math.min(1,Math.max(0,radius+.5-r));
      if(!cover)continue;
      const k=2*(i+j*side),alpha=Math.round(255*cover);
      // Keep the dominant visible crown where two footprints overlap.
      if(alpha<=data[k])continue;
      const top=Math.max(0,1-r*inv);
      const direct=Math.max(0,(sun.x*u+sun.z*v)*inv+sun.y*(.58+.42*top));
      const light=.19+.18*top+.62*direct+.13*tint;
      data[k]=alpha;
      data[k+1]=Math.round(alpha*Math.min(1,Math.max(0,light)));
    }
  }
  return {data,stamp};
}
