// Fixed landing site. The stereographic chart is tangent at the landing
// point. Unlike global float XYZ, its small ordinates survive down to cm.
export function onSphere(x, z, height, radius) {
  const d = (x*x + z*z) / (4*radius*radius);
  const k = (1 + height/radius) / (1 + d);
  return [x*k, (height - (2*radius + height)*d) / (1 + d), z*k];
}

const clamp = t => Math.max(0, Math.min(1, t));
export const smooth = t => clamp(t)**2 * (3 - 2*clamp(t));

// The minimum step follows the buffer resolution, not the CSS size.
// Refine a full octave before dropping the parent's central patch again.
// A cell width is a sampling target, not a bound on the height error.
export function selectRings(levels, minStep, clearance, focal, pixelStep = 12) {
  if (!(Number.isInteger(levels) && levels > 0) ||
      ![minStep, clearance, focal, pixelStep].every(v => Number.isFinite(v) && v > 0))
    throw new RangeError('Expected positive finite scales and a positive level count');
  const log = Math.log2(clearance * pixelStep / (minStep * focal));
  const level = Math.min(levels - 1, Math.max(0, Math.floor(log)));
  return {level, spacing:minStep * 2**level, blend:level === levels-1 ? 1 : smooth(level+1-log)};
}

// Each step shares one diagonal, even across a 2:1 change. Collapse the odd
// outer edge vertices onto even ones. This eliminates T junctions, while
// leaving each fine triangle entirely within one of the coarse triangles.
export function gridIndices(half) {
  if (!Number.isInteger(half) || half < 4 || half % 2) throw new RangeError('Expected an even grid radius');
  const width = 2*half+1, ring = [], core = [];
  function index(x,z) {
    if (Math.abs(x) === half) z -= z & 1;
    if (Math.abs(z) === half) x -= x & 1;
    return (z+half)*width + x+half;
  }
  // Keep the twelve outer blocks contiguous for conservative culling.
  const ends = [];
  for (let row=-half;row<half;row+=half/2) for (let col=-half;col<half;col+=half/2) {
    const out = Math.max(Math.abs(col+half/4), Math.abs(row+half/4)) < half/2 ? core : ring;
    for (let z=row; z<row+half/2; z++) for (let x=col; x<col+half/2; x++) {
      const a=index(x,z), b=index(x+1,z), c=index(x,z+1), d=index(x+1,z+1);
      if (a!==c && c!==d && d!==a) out.push(a,c,d);
      if (a!==b && b!==d && d!==a) out.push(a,d,b);
    }
    if (out===ring) ends.push(out.length);
  }
  return {ring,core,ends};
}

// A single interleaved buffer stores both endpoints of the morph. Keep
// sunlight and elevation continuous along with position. The parent of an
// odd-odd vertex is on the NW-SE diagonal, never a four-corner average.
export const stride = 16;
export function buildRings({half, levels, minStep, radius, height, reuseKnots=false, relief}) {
  const {ring,core,ends} = gridIndices(half);
  if (!Number.isInteger(levels) || levels<1 || ![minStep,radius].every(v=>v>0 && Number.isFinite(v)))
    throw new RangeError('Invalid ring dimensions');
  const width = 2*half+1, count = width*width;
  const vertices = new Float32Array(count*levels*stride);
  // At altitude a float elevation can step by half a millimetre. On a
  // 3 cm lattice those steps make even a plane alternate between slopes.
  // Difference the original samples before packing the normal for the GPU.
  let samples=new Float64Array(count),coarse=reuseKnots?new Float64Array(count):samples;
  const displaced=relief?new Float64Array(count):null;
  const annuli = new Uint32Array(ring.length*levels), centers = new Uint32Array(core.length*levels);
  const at = (x,z) => (z+half)*width+x+half;
  for (let l=levels-1;l>=0;--l) {
    const step = minStep*2**l, first = l*count;
    const shaped=relief && step<relief.maxStep;
    for (let i=0;i<ring.length;i++) annuli[l*ring.length+i] = first+ring[i];
    for (let i=0;i<core.length;i++) centers[l*core.length+i] = first+core[i];
    for (let z=-half;z<=half;z++) for (let x=-half;x<=half;x++) {
      const i = (first+at(x,z))*stride;
      // For a fixed geographic field, even knots coincide exactly with
      // interior vertices of the parent (never one of its folded edges).
      // Only position and elevation coincide. Recompute the normal below.
      if(reuseKnots && l<levels-1 && !((x|z)&1)){
        const parent=at(x>>1,z>>1),j=(first+count+parent)*stride;
        samples[at(x,z)]=coarse[parent];
        vertices[i]=vertices[j];vertices[i+1]=vertices[j+1];
        vertices[i+2]=vertices[j+2];vertices[i+3]=vertices[j+3];
        vertices[i+7]=l;
        continue;
      }
      const h = height(x*step,z*step);
      samples[at(x,z)]=h;
      if(!shaped){
        vertices.set(onSphere(x*step,z*step,h,radius),i);
        vertices[i+3] = h;
      }
      vertices[i+7] = l;
    }
    // Keep samples/coarse pristine for coincident knots. The same point
    // can carry a different amount of material on the two morph endpoints.
    const bed=shaped?displaced:samples;
    if(shaped)for(let z=-half;z<=half;z++)for(let x=-half;x<=half;x++){
      const k=at(x,z),i=(first+k)*stride;
      const left=k-(x>-half?1:0),right=k+(x<half?1:0);
      const top=k-(z>-half?width:0),bottom=k+(z<half?width:0);
      const dx=(samples[left]-samples[right])/((right-left)*step);
      const dz=(samples[top]-samples[bottom])/((bottom-top)/width*step);
      const up=1/Math.sqrt(1+dx*dx+dz*dz);
      const h=bed[k]=samples[k]+relief.sample(x*step,z*step,samples[k],up,step);
      if(!Number.isFinite(h))throw new RangeError('Non-finite material height');
      vertices.set(onSphere(x*step,z*step,h,radius),i);
      vertices[i+3]=h;
    }
    for (let z=-half;z<=half;z++) for (let x=-half;x<=half;x++) {
      const i = (first+at(x,z))*stride;
      const k=at(x,z);
      const left=k-(x>-half?1:0),right=k+(x<half?1:0);
      const top=k-(z>-half?width:0),bottom=k+(z<half?width:0);
      const dx=(bed[left]-bed[right])/((right-left)*step);
      const dz=(bed[top]-bed[bottom])/((bottom-top)/width*step);
      const s = 1/Math.hypot(dx,1,dz);
      vertices[i+4]=dx*s;
      vertices[i+5]=s;
      vertices[i+6]=dz*s;
    }
    const previous=coarse;
    coarse=samples;
    samples=previous;
    // Finish all finite differences before snapping any boundary samples.
    for (let z=-half;z<=half;z++) for (let x=-half;x<=half;x++) {
      const i = (first+at(x,z))*stride;
      const outer = Math.max(Math.abs(x),Math.abs(z)) === half;
      if (l === levels-1) {
        for(let k=0;k<7;k++) vertices[i+8+k]=vertices[i+k];
      } else {
        const a = (first+count+at(x>>1,z>>1))*stride;
        const b = (first+count+at((x+1)>>1,(z+1)>>1))*stride;
        for(let k=0;k<7;k++) {
          const base = (vertices[a+k]+vertices[b+k])*.5;
          vertices[i+8+k]=base;
          if (outer) vertices[i+k]=base;
        }
      }
    }
  }
  return {vertices,annuli,centers,ends,ringLength:ring.length,coreLength:core.length};
}
