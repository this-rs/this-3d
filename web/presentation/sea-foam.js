import * as THREE from 'three';

// A periodic atlas of distorted bubble films. Channels encode coarse and
// fine films, the local thickness variation and grain. Averages in the mip
// chain preserve the fraction of a pixel occupied by subpixel bubbles.
export function foamMap(){
  const size=384;
  let seed=39641;
  const random=()=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  const table=Float32Array.from({length:256*256},()=>random()-.5);
  function noise(x,y,n){
    const u=x*n,v=y*n,i=Math.floor(u),j=Math.floor(v);
    const a=i%n,b=(i+1)%n,c=(j%n)*256,d=((j+1)%n)*256;
    const dx=u-i,dy=v-j;
    const s=dx*dx*(3-2*dx),t=dy*dy*(3-2*dy);
    return (1-t)*(table[c+a]*(1-s)+table[c+b]*s)+t*(table[d+a]*(1-s)+table[d+b]*s);
  }
  function cells(n){
    // Border entries repeat their opposite neighbours. This avoids
    // rewrapping the seeds on every distance calculation.
    const stride=n+4;
    const jitter=Float32Array.from({length:2*n*n},()=>.04+.92*random());
    const sites=new Float32Array(stride*stride*2);
    for(let j=0;j<stride;j++)for(let i=0;i<stride;i++){
      const src=2*((j%n)*n+i%n);
      const dst=2*(j*stride+i);
      sites[dst]=jitter[src]+i;
      sites[dst+1]=jitter[src+1]+j;
    }
    return (x,y,w)=>{
      const u=(x-Math.floor(x))*n+2,v=(y-Math.floor(y))*n+2;
      const base=2*((Math.floor(v)-2)*stride+Math.floor(u)-2);
      let nearest=10,second=10;
      for(let j=0;j<5;j++)for(let k=base+2*j*stride,i=k;i<k+10;i+=2){
        const dx=sites[i]-u,dy=sites[i+1]-v,d=dx*dx+dy*dy;
        if(d<nearest){second=nearest;nearest=d;}
        else if(d<second)second=d;
      }
      const thickness=(Math.sqrt(second)-Math.sqrt(nearest))/w;
      return Math.max(0,1-thickness);
    };
  }
  const large=cells(18),small=cells(47);
  const bytes=new Uint8ClampedArray(size*size*4);
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const u=i/size,v=j/size,k=4*(j*size+i);
    const clouds=noise(u,v,8)+.53*noise(v,u,15)+.25*noise(u,v,31);
    const fringe=noise(v,u,44)+.55*noise(u,v,85)+.4*noise(u,v,146);
    const x=u+.068*noise(v,u,6)+.019*noise(u,v,21)+.0065*fringe;
    const y=v+.058*noise(u,v,7)+.018*noise(v,u,23)+.006*noise(u,v,49);
    const width=Math.max(.045,.23+.155*clouds+.115*fringe);
    bytes[k]=255*large(x,y,width);
    bytes[k+1]=255*small(y,x,.235+.085*clouds);
    bytes[k+2]=128+219*clouds;
    bytes[k+3]=128+203*fringe+83*(random()-.5);
  }
  const texture=new THREE.DataTexture(new Uint8Array(bytes.buffer),size,size);
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  texture.generateMipmaps=true;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

export const foamShader=/* glsl */`
  uniform sampler2D lather;
  vec4 whitecaps(vec2 label,vec3 state,float secondsNow){
    // Use material coordinates across and along the wind. Sample the
    // undistorted pixel footprint before taking the clear-water shortcut.
    const mat2 windFrame=mat2(.913,.408,-.408,.913);
    vec2 p=windFrame*label;
    vec2 dx=dFdx(p),dy=dFdy(p);
    float fill=state.y+state.z;
    if(fill<=0.)return vec4(0.);
    float young=state.y/fill;
    float source=state.x/(state.x+3.);

    // Advect only the smooth field. Translating grain directly would
    // make each pore flicker. Whole texture turns meet across the time wrap.
    vec2 drift=vec2(17.,-23.)*(secondsNow/4096.);
    const vec2 a=vec2(.084,.117),b=vec2(.091,.077);
    vec2 eddy=vec2(textureGrad(lather,p*a+drift,dx*a,dy*a).b,
                   textureGrad(lather,p.yx*b-drift,dx.yx*b,dy.yx*b).b)-.5;
    vec4 curl=textureGrad(lather,p*vec2(.26,.17),dx*.26,dy*.26);
    vec2 sheet=p+vec2(.46,.45)*eddy+vec2(.16,.12)*(curl.ba-.5);
    const vec2 uv=vec2(.176,.342);
    vec4 core=textureGrad(lather,sheet*uv,dx*uv,dy*uv);
    vec2 pull=vec2(core.b-.5,eddy.x)*vec2(.115,-.18);
    const mat2 foldFrame=mat2(1.41,.63,-.63,1.41);
    const vec2 scale=vec2(.24,.353);
    vec2 v=foldFrame*(sheet+pull)*scale;
    vec4 folds=textureGrad(lather,v,dx*.44,dy*.44);
    vec4 froth=textureGrad(lather,(p+pull)*.89+.026*folds.ba,dx*.98,dy*.98);
    vec4 beads=textureGrad(lather,p*1.51+.016*core.ba,dx*1.16,dy*1.16);

    // Break the film into dense mounds at active sources, leaving a web
    // of thin bubble rims as the older foam drains.
    float clots=.32*core.b+.37*folds.b+.18*froth.b+.13*curl.b;
    float grain=.31*core.a+.33*folds.a+.36*froth.a;
    float tear=1.43*(clots-.5)+1.23*(grain-.5)+.52*(beads.b-.5);
    float ridge=core.r+.36*core.g+.74*folds.r+.4*folds.g+.45*froth.r;
    float web=smoothstep(.46,1.,ridge+.26*tear);
    float density=state.y*.95+state.z*.35;
    float mound=smoothstep(.115,.545,density+tear+.21*source);
    float film=mound+(1.-mound)*web*.92;
    float coverage=smoothstep(.017,.38,fill+.29*tear*min(1.,fill*6.))*film;

    // Estimate local occlusion from the next two centimetres of the same
    // fold towards the sun. Keep the highest frequencies out of the relief.
    vec2 offset=foldFrame*(windFrame*sun.xz)*scale*.02;
    vec4 litSide=textureGrad(lather,v+offset,dx*.44,dy*.44);
    float slope=1.56*(folds.b-litSide.b)+.58*(folds.r-litSide.r);
    float mass=.52*mound+.39*web+.36*grain;
    float tint=(.31+.66*mass+.4*beads.b+.56*(folds.b-.5))*clamp(1.+slope,.43,1.95);
    float relief=(.046*core.b+.063*folds.b+.014*froth.b+.007*web+.012*mound)*fill;
    return vec4(coverage,tint,young,relief);
  }
`;
