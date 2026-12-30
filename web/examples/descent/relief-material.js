import {radius} from './site.js';

// Keep the fault, both oblique folds and the close scans in phase without
// pushing a planet radius through a float varying. A shift by a whole tile
// on the first fold is generally fractional on the second one.
const back=[730931,445347];
export const plate=13.79,chip=2.183;
const split=a=>({value:new Float32Array(a.map(v=>v-Math.round(v)))});
export function reliefChart({basis}){
  const u=basis.slice(3,6),scale=2*radius/(1+Math.abs(u[1]));
  const [x,z]=[u[0],u[2]].map((v,i)=>v*scale+Math.min(0,u[1])*back[i]);
  const a=(x-.41*z)/2670,b=(z+.35*x)/2670;
  return {
    faultOrigin:split([(.826*x-.563*z)/131300,(.563*x+.826*z)/165700]),
    foldOrigin:split([a,b,.787*a-.673*b,.673*a+.787*b]),
    plateOrigin:split(u.map(v=>v*radius/plate)),
    chipOrigin:split(u.map(v=>v*radius/chip)),
  };
}

export const localFoldGLSL=/* glsl */`
uniform vec2 faultOrigin;
uniform vec4 foldOrigin;

// Exact difference of the two stereographic projections, including a
// crossing of the front/back charts. dy and da are both in metres.
vec2 residualChart(vec3 delta){
  vec3 u=planetBasis[1];
  float y=u.y*R+delta.y;
  float da=y*u.y<0.?abs(y)-abs(u.y)*R:(y>=0.?delta.y:-delta.y);
  vec2 p=2.*(delta.xz-u.xz*(da/(1.+abs(u.y))))/(1.+abs(y)/R);
  return p+(.5*(delta.y-da)/R)*vec2(${back[0]}.,${back[1]}.);
}
vec2 localFold(vec3 delta,float altitude,float span){
  vec2 p=residualChart(delta);
  vec2 fault=faultOrigin+mat2(.826,.563,-.563,.826)*p/vec2(131300.,165700.);
  float lod=log2(max(.00001,span)*256.);
  vec2 shift=textureLod(field,fault,max(0.,lod-17.)).ba-.5;
  vec2 fold=(mat2(1.,.35,-.41,1.)*p+vec2(.24,.58)*altitude+vec2(2100.,1300.)*shift)/2670.;
  float mip=max(0.,lod-11.2);
  vec2 a=textureLod(field,foldOrigin.xy+fold,mip).ba;
  vec2 b=textureLod(field,foldOrigin.zw+crossGrain*fold+.37-.81*shift.yx,mip).ba;
  return clamp(.5+.76*(a-.5)+.65*(b-.5),0.,1.);
}
`;

export const reliefMaterialGLSL=/* glsl */`
${localFoldGLSL}
uniform vec3 chipOrigin;
vec4 sampleCliff(vec2 uv,vec2 dx,vec2 dy){return textureGrad(rockFace,uv,dx,dy);}
${mineralScanGLSL()}
`;

// Each corner carries a translated patch of the *same* rock scan. Adjacent
// triangles share both edge patches. Compute the footprint before selecting
// a triangle, otherwise its discontinuous UV offsets print dark mip seams.
export function screeProjection(sample='textureGrad(rockFace,'){
  return /* glsl */`
vec2 slabOffset(ivec2 cell){
  uvec2 h=uvec2(cell)*uvec2(1664525u,22695477u)+1013904223u;
  h=(h^(h.yx>>16u))*2246822519u;
  return vec2((h^(h.yx>>13u))>>9u)*(1./8388608.);
}
vec4 screeAt(vec2 uv,vec2 dx,vec2 dy){
  vec2 lattice=mat2(2.35,0.,-1.35677,2.71355)*uv;
  ivec2 cell=ivec2(floor(lattice));
  vec2 f=fract(lattice);
  bool upper=f.x+f.y>1.;
  if(upper)f=1.-f;
  int s=upper?-1:1;
  if(upper)cell+=ivec2(1);
  vec3 w=vec3(1.-f.x-f.y,f);
  // Preserve the RMS relief through a blend, including at the junction
  // of three patches. RG are slopes, BA are tone and weathering.
  w=normalize(w*w);
  const vec4 mean=vec4(128./255.,128./255.,.44,.46);
  vec4 a=${sample}uv+slabOffset(cell),dx,dy);
  vec4 b=${sample}uv+slabOffset(cell+ivec2(s,0)),dx,dy);
  vec4 c=${sample}uv+slabOffset(cell+ivec2(0,s)),dx,dy);
  return clamp(mean+w.x*(a-mean)+w.y*(b-mean)+w.z*(c-mean),0.,1.);
}
vec4 scree(vec2 uv){return screeAt(uv,dFdx(uv),dFdy(uv));}
`;
}

// Both renderers provide a sampleCliff function and use these same
// projections, physical scales and subpixel filters.
export function mineralScanGLSL(frame='planetBasis',position='site'){
  return /* glsl */`
// Joint faces and chipped edges carry correlated slopes, reflectance and
// occlusion. Reconstruct in the planetary basis, including on vertical cuts.
// Use the unwarped footprint so a change of mip cannot magnify a fissure.
struct Mineral {vec3 slope;vec2 tone;};
Mineral cliffScan(vec3 uv,vec3 w,vec3 dx,vec3 dy){
  const vec4 mean=vec4(128./255.,128./255.,.427,.46);
  vec4 a=vec4(0.),b=a,c=a;
  if(w.x>0.)a=w.x*(sampleCliff(uv.yz,dx.yz,dy.yz)-mean);
  if(w.y>0.)b=w.y*(sampleCliff(uv.zx+.37,dx.zx,dy.zx)-mean);
  if(w.z>0.)c=w.z*(sampleCliff(uv.xy+.71,dx.xy,dy.xy)-mean);
  return Mineral(vec3(b.g+c.r,c.g+a.r,a.g+b.r),a.ba+b.ba+c.ba);
}
Mineral exposedMineral(vec3 face,SurfacePixel pixel,vec2 warp){
  float plates=detailWeight(pixel.span,width_plate);
  if(plates<=0.)return Mineral(vec3(0.),vec2(0.));
  vec3 w=max(vec3(0.),abs(${frame}*face)-.30);
  w=normalize(w*w);
  vec3 dx=${frame}*pixel.dx,dy=${frame}*pixel.dy;
  vec3 v=${frame}*${position};
  const float a=1./${plate},b=1./${chip};
  vec3 bend=vec3(warp.x,warp.y,-.67*warp.x+.73*warp.y);
  Mineral slab=cliffScan(plateOrigin+a*(v+1.65*bend),w,a*dx,a*dy);
  float chips=detailWeight(pixel.span,width_chip);
  if(chips>0.){
    vec3 split=vec3(slab.tone,.42*slab.tone.y-.55*slab.tone.x);
    Mineral edge=cliffScan(chipOrigin+b*(v-.45*bend+.11*split),w,b*dx,b*dy);
    slab.tone+=.66*chips*edge.tone;
    slab.slope+=.86*chips*edge.slope;
    // Resolve grain on a broken flake only at arm’s length. An integer
    // subdivision preserves phase across tangent frames and the seam.
    float grit=detailWeight(pixel.span,width_grit);
    if(grit>0.){
      Mineral flake=cliffScan(5.*chipOrigin+5.*b*(v+.08*bend-.018*split),w,5.*b*dx,5.*b*dy);
      slab.tone+=.58*grit*flake.tone;
      slab.slope+=.42*grit*flake.slope;
    }
  }
  return Mineral(plates*slab.slope*${frame},plates*slab.tone);
}
`;
}
