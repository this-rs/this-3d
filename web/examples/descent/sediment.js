import {radius} from './site.js';

// Skew the planet into a tetrahedral lattice. Split in double precision
// before upload: adding a centimetre to an Earth radius in a shader would
// lose it. The integer part is used only for hashing, never UVs.
const spacing=1.5;
export function depositChart({basis}) {
  const centre=basis.slice(3,6).map(x=>x*radius/spacing);
  const skew=(centre[0]+centre[1]+centre[2])/3;
  const cell=centre.map(x=>Math.floor(x+skew));
  return {
    depositCell:{value:new Float32Array(cell)},
    depositOffset:{value:new Float32Array(centre.map((x,i)=>x+skew-cell[i]))},
    depositFrame:{value:new Float32Array(basis)},
  };
}

// A single, continuous 3D field for dry ground, submerged ground, and
// the refracted and reflected views. The surface cuts the lattice at
// different angles around the planet, without chart edges at the poles.
// Define sampleTrailNormal and sampleTrailColour before this chunk.
// The packed and two-texture versions share the full lattice and filter.
export const groundScanGLSL=/* glsl */`
uniform mat3 depositFrame;
const float depositSpacing=${spacing};
const vec3 trailMean=vec3(.575414,.503332,.418161); // rocky_trail.jpg, as stored

// Integer PCG3D mixing avoids phase and precision loss at large keys.
uvec3 depositHash(ivec3 cell){
  uvec3 h=uvec3(cell)*1664525u+1013904223u;
  h.x+=h.y*h.z; h.y+=h.z*h.x; h.z+=h.x*h.y;
  h^=h>>16u;
  h.x+=h.y*h.z; h.y+=h.z*h.x; h.z+=h.x*h.y;
  return h;
}

vec3 deposit(ivec3 cell,vec3 delta,mat2 dp,
             bool lighting,bool pigment,inout vec2 slope,inout float variance){
  // Inverse skew. A vertex vanishes with zero derivative by the time
  // its opposite face is crossed. Neighbours share all surviving taps.
  vec3 d=delta-dot(delta,vec3(1./6.));
  float w=.5-dot(d,d);
  if(w<=0.)return vec3(0.);
  w*=w;
  variance+=w*w;
  uvec3 hash=depositHash(cell);
  vec3 h=vec3(hash>>9u)*(1./8388608.);
  // Project a per-corner axis into the tangent plane. A landing a few
  // metres away (even over the date line) retains the same orientation.
  vec3 direction=vec3(hash&511u)-255.5;
  vec2 u=(direction*depositFrame).xz;
  u=dot(u,u)>.00001?normalize(u):vec2(1.,0.);
  mat2 axis=mat2(u,u.y,-u.x);
  float scale=.38+.21*h.z;
  vec2 uv=scale*depositSpacing*(axis*(d*depositFrame).xz)+h.xy;
  // Do not differentiate across hashed UVs. Transport the pixel instead.
  mat2 footprint=scale*axis*dp;
  if(lighting){
    vec2 n=sampleTrailNormal(uv,footprint[0],footprint[1]).rg-.5;
    slope+=w*(axis*n);
  }
  if(!pigment)return vec3(0.);
  return w*(sampleTrailColour(uv,footprint[0],footprint[1]).rgb-trailMean);
}

void depositLattice(vec2 p,out ivec3 cell,out vec3 f,out vec3 i,out vec3 j){
  float sag=dot(p,p)/${(2*radius).toFixed(1)};
  vec3 q=depositFrame*vec3(p.x,-sag,p.y)/(depositSpacing*(1.+sag/${(2*radius).toFixed(1)}));
  q+=depositOffset+dot(q,vec3(1./3.));
  cell=ivec3(depositCell)+ivec3(floor(q));
  f=fract(q);
  // Rank xyz, breaking ties in xyz order. The four corners of this
  // simplex are 000, largest, largest + middle, and 111.
  vec3 g=vec3(step(f.y,f.x),step(f.z,f.y),1.-step(f.z,f.x)),l=1.-g;
  i=min(g,l.zxy);j=max(g,l.zxy);
}

vec3 groundScan(vec2 p,mat2 dp,bool lighting,bool pigment,out vec2 slope){
  ivec3 cell;
  vec3 f,i,j;
  depositLattice(p,cell,f,i,j);
  slope=vec2(0.);
  float v=0.;
  // Keep the simplex order and the original footprint. One call site
  // for the hash, tangent frame and explicit gradients is sufficient
  // for both the inland scan and the refracted bed.
  vec3 colour=vec3(0.);
  vec3 corners[4]=vec3[4](vec3(0.),i,j,vec3(1.));
  for(int tap=0;tap<4;tap++){
    vec3 offset=corners[tap];
    colour+=deposit(cell+ivec3(offset),f-offset,dp,lighting,pigment,slope,v);
  }
  // Normalise both colour residuals and slopes by the RMS gain. Linear
  // averaging would leave a recurring lattice of low-contrast patches.
  float gain=inversesqrt(v);
  slope*=gain;
  return clamp(trailMean+colour*gain,0.,1.);
}

`;

export const sedimentGLSL=/* glsl */`
uniform vec3 depositCell,depositOffset;
// Array layers never interpolate into one another, even at grazing
// angles. Each keeps its native resolution, footprint and mip chain.
uniform highp sampler2DArray minerals;
vec4 grainSample(vec2 uv){return texture(minerals,vec3(uv,0.));}
// The fine silt and larger gravel bars are separate from the rock scan.
// Bend the bars using two static channels on a broader oblique chart.
// The same chart is seen directly underwater and through refraction.
vec4 sedimentBars(vec2 p,mat2 dp,sampler2D terrain){
  const mat2 turn=mat2(.912,.41,-.41,.912);
  vec2 drift=dayWaterSample(terrain,turn*p,turn*dp,vec2(162.7,238.1)).ba-.5;
  const float inv=1./19.2;
  return textureGrad(minerals,vec3((p+vec2(2.4,1.55)*drift)*inv,0.),dp[0]*inv,dp[1]*inv);
}

vec4 sampleTrailNormal(vec2 uv,vec2 dx,vec2 dy){return textureGrad(minerals,vec3(uv,2.),dx,dy);}
vec4 sampleTrailColour(vec2 uv,vec2 dx,vec2 dy){return textureGrad(minerals,vec3(uv,1.),dx,dy);}
${groundScanGLSL}
// Shallow deposits are mostly sorted quartz with patches of larger
// clasts. Transport the same world-space footprint through refraction
// and direct observation. Fine grains lose contrast at subpixel scale.
vec3 bedSediment(vec2 p,mat2 dp,vec4 bars,vec3 gravel,float depth,float cut,out float fine){
  float w=1.-smoothstep(1.7,4.8,depth);
  fine=0.;
  if(w<=0.)return gravel;
  const mat2 axis=mat2(1.73,.85,-.85,1.73);
  mat2 footprint=axis*dp;
  vec4 grains=textureGrad(minerals,vec3(axis*p,0.),footprint[0],footprint[1]);
  float pocket=smoothstep(.44,1.,bars.g+.35*(bars.a-.5)+.28*(grains.b-.5));
  fine=w*(.86-.32*pocket);
  float settled=1.-exp(-70.*max(0.,cut));
  float tint=.94+.15*(bars.r-.5)+(.42*(grains.b-.5)+.19*(grains.r-.5))*(1.-.6*settled);
  vec3 sand=vec3(.236,.183,.126)*tint;
  return mix(gravel,sand,fine);
}

vec3 sediment(vec2 p,mat2 dp,bool lighting,out vec2 slope){
  return dayLinear(groundScan(p,dp,lighting,true,slope));
}
`;
