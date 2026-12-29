// Physical feature widths, in metres. Apply the same sampling criterion to
// each material. The mip chain integrates its pattern, then this envelope
// retires the whole band at two pixels per feature, with zero end slopes.
export const surfaceBands=Object.freeze({
  plate:.88, chip:.125, grit:.025, crust:.078, powder:.045, glint:.009,
  gravel:.072, fibres:.024, seam:.12, nail:.042, pore:.034,
});
export function solveSurfaceDetail(span) {
  if(!(Number.isFinite(span)&&span>=0))throw new RangeError('Expected a non-negative pixel span in metres');
  const result={};
  for(const [key,metres] of Object.entries(surfaceBands)){
    const x=Math.min(1,Math.max(0,(span/metres-.125)/.375));
    result[key]=1-x*x*(3-2*x);
  }
  return result;
}

export const surfaceDetailGLSL=/* glsl */`
${Object.entries(surfaceBands).map(([name,width])=>'const float width_'+name+'='+width+';').join('\n')}
float detailWeight(float span,float metres){
  return 1.-smoothstep(.125*metres,.5*metres,span);
}
// Derivatives must be taken before the shoreline, rock and snow tests.
// The long dimension bounds the span of an oblique pixel on a wall.
struct SurfacePixel {vec3 dx;vec3 dy;float span;};
SurfacePixel surfacePixel(vec3 p){
  vec3 dx=dFdx(p),dy=dFdy(p);
  return SurfacePixel(dx,dy,sqrt(max(dot(dx,dx),dot(dy,dy))));
}
`;
