import * as THREE from 'three';

export const screenVertex = /* glsl */`
varying vec2 coord;
void main(){
  coord = uv;
  gl_Position = vec4(position.xy, 0., 1.);
}`;

// Adjacent slices are in RG so hardware interpolation performs two bilinear
// lookups at once. The same lattice supplies the small-scale structure of the sky.
export function noiseTable(){
  const data = new Uint8Array(256 * 256 * 2);
  let seed = 267381;
  for(let i=0; i<data.length; i+=2){
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  for(let y=0; y<256; ++y) for(let x=0; x<256; ++x){
    data[(x+y*256)*2+1] = data[2*(((x+37)&255) + ((y+17)&255)*256)];
  }
  const map = new THREE.DataTexture(data,256,256,THREE.RGFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export const noise3D = /* glsl */`
uniform sampler2D lattice;
float noise3(vec3 p){
  vec3 o=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  vec2 slice=textureLod(lattice,(o.xy+f.xy+o.z*vec2(37.,17.)+.5)/256.,0.).rg;
  return mix(slice.x,slice.y,f.z);
}
float turbulence(vec3 p){
  float n=0., a=.5;
  for(int i=0; i<5; ++i){
    n+=a*noise3(p);
    a*=.52;
    p=2.06*p.yzx+vec3(3.1,-13.7,4.2);
  }
  return n;
}`;

// Warp the sampling coordinates near vortices before evaluating the narrow
// cloud bands. Bake once so playback costs one fetch.
const bands = /* glsl */`
varying vec2 coord;
${noise3D}
vec3 eddy(vec3 p, vec3 axis, float radius, float turns){
  vec3 offset=p-axis;
  float d=length(offset*vec3(.69,1.34,.69))/radius;
  float a=turns*exp(-d*d);
  return p+(.54*axis.y+.46)*offset*(cos(a)-1.)+cross(axis,offset)*sin(a);
}
void main(){
  float lon=(coord.x-.5)*6.2831853, lat=(coord.y-.5)*3.14159265;
  vec3 p=vec3(cos(lon)*cos(lat),sin(lat),sin(lon)*cos(lat));
  vec3 axis=normalize(vec3(-.25,.23,1.));
  float radius=length((p-axis)*vec3(.76,1.7,.76));
  vec3 q=eddy(p,axis,.122,3.8);
  q=eddy(q,normalize(vec3(-.74,-.21,.66)),.10,-3.6);
  q=eddy(q,normalize(vec3(.39,.48,.75)),.088,-3.4);
  q=eddy(q,normalize(vec3(.02,-.52,.82)),.083,3.);
  q=eddy(q,normalize(vec3(.59,-.34,.72)),.06,5.);
  // Smaller counter-rotating wakes trail the storm along the shear layer.
  q=eddy(q,normalize(vec3(-.44,.19,.88)),.046,-3.3);
  q=eddy(q,normalize(vec3(-.51,.25,.83)),.052,3.8);
  q=eddy(q,normalize(vec3(-.59,.18,.79)),.037,-3.1);
  float jets=sin(q.y*32.+.8*sin(q.y*19.));
  vec3 s=vec3(q.x*5.,q.y*18.,q.z*5.);
  float a=turbulence(s+jets*.5)-.5;
  float b=turbulence(s.zxy*1.86+4.*a+vec3(0.,2.,11.))-.5;
  float curl=(a+.52*b)*(.061+.041*jets);
  float latBand=mix(p.y,q.y,.9)+curl;
  vec3 flow=vec3(q.x,latBand*3.,q.z)+vec3(.2*b,0.,.26*a);
  float billow=turbulence(flow*12.+jets)-.5;
  float belt=latBand+.015*billow;
  float fine=noise3(vec3(197.*belt,3.8,21.))-.5;
  float mist=turbulence(84.*flow+10.*billow+12.*b)-.5;
  float jet=.51+.23*sin(21.*belt+1.28*sin(9.*belt+3.))
                +.11*sin(47.*belt+1.3)+.09*sin(84.*belt)+.31*fine;
  float storm=1.-smoothstep(.049,.092,radius+.049*b);
  float ridge=exp(-abs(radius-.108+.023*b)*145.);
  float shade=clamp(jet+.56*billow+.37*mist+.24*a+.28*ridge,0.,1.);
  // Cool ammonia haze over ochre belts, with a warmer, turbulent core.
  vec3 color=mix(vec3(.085,.108,.122),vec3(.39,.27,.18),smoothstep(.0,.45,shade));
  color=mix(color,vec3(.68,.57,.42),smoothstep(.31,.73,shade));
  color=mix(color,vec3(.88,.85,.77),smoothstep(.60,1.,shade));
  float polar=smoothstep(.35,.91,abs(belt));
  color=mix(color,vec3(.25,.37,.45)*(.45+shade),polar*.71);
  color=mix(color,vec3(.56,.23,.095)*(.92+1.42*billow+.9*mist+.6*b),storm*.82);
  color*=1.+.30*b+.43*mist+.25*billow+.18*fine;
  gl_FragColor=vec4(color,1.);
}`;

export function bakeClouds(renderer, lattice, width){
  const clouds = new THREE.WebGLRenderTarget(width,width/2,{
    depthBuffer:false, generateMipmaps:true, minFilter:THREE.LinearMipmapLinearFilter,
    wrapS:THREE.RepeatWrapping
  });
  const shader = new THREE.ShaderMaterial({vertexShader:screenVertex,fragmentShader:bands,
    uniforms:{lattice:{value:lattice}}});
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2,2),shader);
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(clouds);
  renderer.render(quad,new THREE.Camera());
  renderer.setRenderTarget(previous);
  quad.geometry.dispose();
  shader.dispose();
  return clouds;
}

// Optical depth, brightness and ice tint. Mipmaps filter narrow ringlets
// when they project to less than one pixel.
export const ringWidth = 4096;
export function ringProfile(){
  const width = ringWidth;
  const data = new Uint8Array(width*4);
  const clamp = t=>Math.min(1,Math.max(0,t));
  const sin = Math.sin;
  const wake=d=>d>0 ? Math.exp(-d*23)*sin(d*(195+12700*d)) : 0;
  for(let i=0; i<width; ++i){
    const r=1+(i+.5)*1.5/width;
    const band=(a,b,edge=.002)=>clamp((r-a)/edge)*clamp((b-r)/edge);
    const density=.04*band(1.13,1.24,.025)+.17*band(1.245,1.515)
      +.93*band(1.516,1.927)+.13*band(1.935,1.984)+.56*band(1.992,2.286)
      +.2*band(2.292,2.31)+.17*band(2.363,2.367,.001);
    // Density waves wind up and decay on one side of each resonance.
    const wave=wake(r-1.34)+wake(r-1.57)+wake(r-1.72)+wake(r-1.825)+wake(r-2.03)+wake(r-2.21);
    const strands=.1*sin(103*r+.6*sin(14*r))+.059*sin(223*r)+.1*sin(37*r+sin(62*r));
    const grain=.055*sin(535*r)+.052*sin(934*r)+.071*sin(1545*r+4*sin(152*r))+.067*sin(3281*r);
    const gaps=1-.9*band(1.328,1.348)-.85*band(1.411,1.413)-.7*band(1.633,1.639)
      -.35*band(1.84,1.848)-.95*band(2.196,2.209)-.8*band(2.26,2.263);
    const thick=band(1.516,1.927,.018);
    const ice=.39+.21*sin(15*r)+.10*sin(32*r)+.09*thick;
    const depth=density*gaps*(.73+.34*wave+grain+strands);
    data[4*i]=Math.round(255*clamp(depth));
    data[4*i+1]=Math.round(255*clamp(.20+.43*density+.19*wave+grain+.71*strands));
    data[4*i+2]=Math.round(255*clamp(ice+.12*wave+grain+strands));
    data[4*i+3]=255;
  }
  const map=new THREE.DataTexture(data,width,1);
  map.minFilter=THREE.LinearMipmapLinearFilter;
  map.magFilter=THREE.LinearFilter;
  map.generateMipmaps=true;
  map.needsUpdate=true;
  return map;
}
