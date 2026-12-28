import {onSphere,stride} from '../presentation/planet-rings.js';

// Offline-at-load refinement of the annuli of a fixed landing chart. Prioritise
// deviations visible from the site, in radians. A running angular horizon gives
// crests priority over likely hidden slopes without culling terrain behind them.
// No camera-dependent changes of topology during walking or during reflections.
export function refineTerrain(data,{half,levels,radius,minStep,height,
  firstLevel=1,lastLevel=levels-1,minElevation=-Infinity,
  tolerance=.002,splitsPerLevel=half*half*3,passes=2}) {
  const {annuli,vertices,ringLength,ends}=data;
  const width=2*half+1, count=width*width, base=count*levels;
  if(![half,levels,firstLevel,lastLevel,splitsPerLevel,passes].every(Number.isSafeInteger) ||
    half<4 || half%2 || firstLevel<1 || lastLevel>=levels || lastLevel<firstLevel ||
    !(minStep>0 && radius>0 && tolerance>0 && Number.isFinite(minStep+radius+tolerance)) ||
    !(minElevation<Infinity) || splitsPerLevel<0 || passes<1 || passes>8 ||
    base*stride!==vertices.length || ringLength*levels!==annuli.length ||
    typeof height!=='function')throw new RangeError('Invalid terrain refinement settings');

  const capacity=base+(lastLevel-firstLevel+1)*splitsPerLevel;
  if(capacity>2**26)throw new RangeError('Terrain too large for exact edge keys');
  const v=new Float32Array(capacity*stride);
  v.set(vertices);
  const x=new Float32Array(capacity),z=new Float32Array(capacity);
  const horizon=new Float32Array(half*8).fill(-Infinity);
  const skyline=new Float32Array(horizon.length);
  const bin=(a,b)=>Math.floor((Math.atan2(b,a)/(2*Math.PI)+.5)*horizon.length)%horizon.length;
  const edge=(a,b)=>a<b?a*capacity+b:b*capacity+a;
  const blockEnds=[],children=[];
  let next=base;
  // Each added point bisects exactly two triangles, even across block boundaries.
  const result=new Uint32Array(annuli.length+6*(capacity-base));
  let cursor=0;
  for(let l=0;l<levels;l++) {
    let indices=annuli.subarray(l*ringLength,(l+1)*ringLength);
    if(l<firstLevel || l>lastLevel || !splitsPerLevel) {
      blockEnds.push(ends.map(stop=>cursor+stop));
      result.set(indices,cursor);
      cursor+=ringLength;
      continue;
    }
    const step=minStep*2**l,start=next;
    for(let i=0;i<count;i++) {
      x[l*count+i]=i%width-half;
      z[l*count+i]=Math.floor(i/width)-half;
    }
    for(const i of indices) {
      const k=bin(x[i],z[i]);
      horizon[k]=Math.max(horizon[k],v[stride*i+1]/(step*Math.hypot(x[i],z[i])));
    }
    // At a cardinal axis even the outermost lattice step subtends
    // more than one angular bin. Midpoints can land in the gap where
    // no original vertex ever lands, starving the rest of the ridge of
    // splits. Bound that gap by the lower of its two neighbours. Keep
    // these estimates out of the measured horizon for subsequent rings.
    for(let i=0,n=horizon.length;i<n;i++)skyline[i]=horizon[i]===-Infinity?
      Math.min(horizon[(i+n-1)%n],horizon[(i+1)%n]):horizon[i];
    // Preserve the contiguous descendants of every original triangle, for
    // both culling and local ground queries. Only subdivide interior edges.
    const offsets=Uint32Array.from({length:indices.length/3+1},(_,i)=>i*3);
    for(let pass=0;pass<passes;pass++) {
      const seen=new Set(),candidates=[];
      function measure(a,b) {
        const key=edge(a,b);
        if(seen.has(key))return;
        seen.add(key);
        if((x[a]===x[b] && (Math.abs(x[a])===half ||
           (Math.abs(x[a])===half/2 && Math.max(Math.abs(z[a]),Math.abs(z[b]))<=half/2))) ||
           (z[a]===z[b] && (Math.abs(z[a])===half ||
           (Math.abs(z[a])===half/2 && Math.max(Math.abs(x[a]),Math.abs(x[b]))<=half/2))))return;
        const A=a*stride,B=b*stride;
        if(Math.min(v[A+3],v[B+3])<minElevation)return;
        const u=(x[a]+x[b])*.5,w=(z[a]+z[b])*.5;
        const d=step*Math.hypot(u,w),h=height(u*step,w*step);
        if(!Number.isFinite(h))throw new RangeError('Non-finite terrain sample');
        if(h<minElevation)return;
        const error=Math.abs(h-(v[A+3]+v[B+3])*.5)/d;
        const below=Math.max(0,skyline[bin(u,w)]-h/d);
        const priority=error/(tolerance+.075*below);
        if(priority>1)candidates.push({key,a,b,u,w,h,priority});
      }
      for(let i=0;i<indices.length;i+=3) {
        const a=indices[i],b=indices[i+1],c=indices[i+2];
        measure(a,b);measure(b,c);measure(c,a);
      }
      const budget=Math.floor(splitsPerLevel*(pass+1)/passes)-(next-start);
      if(!candidates.length)break;
      if(candidates.length>budget) {
        candidates.sort((a,b)=>b.priority-a.priority);
        candidates.length=budget;
      }
      if(!budget)continue;
      const split=new Map();
      for(const {key,a,b,u,w,h} of candidates) {
        const id=next++,k=id*stride;
        x[id]=u;z[id]=w;
        split.set(key,id);
        v.set(onSphere(step*u,step*w,h,radius),k);
        v[k+3]=h;
        v[k+7]=l;
        // The entire split edge lies on the same parent face. Average all
        // parent attributes, including the unnormalised interpolated slope.
        for(let j=8;j<15;j++)v[k+j]=(v[a*stride+j]+v[b*stride+j])*.5;
      }
      const out=new Uint32Array(indices.length+6*split.size);
      const positions=new Uint32Array(indices.length/3+1);
      let head=0;
      function emit(a,b,c){out[head++]=a;out[head++]=b;out[head++]=c;}
      function two(a,b,c,p,q){emit(p,b,q);emit(a,p,q);emit(a,q,c);}
      for(let i=0;i<indices.length;i+=3) {
        positions[i/3]=head;
        const a=indices[i],b=indices[i+1],c=indices[i+2];
        const p=split.get(edge(a,b)),q=split.get(edge(b,c)),r=split.get(edge(c,a));
        if(p&&q&&r){emit(a,p,r);emit(b,q,p);emit(c,r,q);emit(p,q,r);}
        else if(p&&q)two(a,b,c,p,q);
        else if(q&&r)two(b,c,a,q,r);
        else if(r&&p)two(c,a,b,r,p);
        else if(p){emit(a,p,c);emit(p,b,c);}
        else if(q){emit(b,q,a);emit(q,c,a);}
        else if(r){emit(c,r,b);emit(r,a,b);}
        else emit(a,b,c);
      }
      if(head!==out.length)throw new RangeError('Unmatched terrain edge');
      positions[indices.length/3]=head;
      for(let i=0;i<offsets.length;i++)offsets[i]=positions[offsets[i]/3];
      indices=out;
    }
    // Area-weighted geometric normals in the tangent chart. Reuse the
    // sampled heights instead of evaluating four more samples per vertex.
    function add(id,dx,dy,dz) {
      if(id<start)return;
      const k=id*stride;
      v[k+4]+=dx;v[k+5]+=dy;v[k+6]+=dz;
    }
    for(let i=0;i<indices.length;i+=3) {
      const a=indices[i],b=indices[i+1],c=indices[i+2];
      const bx=(x[b]-x[a])*step,bz=(z[b]-z[a])*step,by=v[b*stride+3]-v[a*stride+3];
      const cx=(x[c]-x[a])*step,cz=(z[c]-z[a])*step,cy=v[c*stride+3]-v[a*stride+3];
      const nx=by*cz-bz*cy,ny=bz*cx-bx*cz,nz=bx*cy-by*cx;
      add(a,nx,ny,nz);add(b,nx,ny,nz);add(c,nx,ny,nz);
    }
    for(let id=start;id<next;id++) {
      const k=id*stride+4,s=1/Math.hypot(v[k],v[k+1],v[k+2]);
      v[k]*=s;v[k+1]*=s;v[k+2]*=s;
      if(l===levels-1)for(let j=-4;j<3;j++)v[k+8+j]=v[k+j];
    }
    for(let i=0;i<offsets.length;i++)offsets[i]+=cursor;
    children[l]=offsets;
    blockEnds.push(ends.map(stop=>offsets[stop/3]));
    result.set(indices,cursor);
    cursor+=indices.length;
  }
  return {...data,vertices:v.subarray(0,next*stride),annuli:result.subarray(0,cursor),blockEnds,children};
}
