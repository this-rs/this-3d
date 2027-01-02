import {onSphere,stride} from '../presentation/planet-rings.js';

// Offline-at-load refinement of the annuli of a fixed landing chart. Prioritise
// deviations visible from the site, in radians. A running angular horizon gives
// crests priority over likely hidden slopes without culling terrain behind them.
// No camera-dependent changes of topology during walking or during reflections.
export function refineTerrain(data,{half,levels,radius,minStep,height,
  firstLevel=1,lastLevel=levels-1,minElevation=-Infinity,
  tolerance=.002,splitsPerLevel=half*half*3,passes=2,contour}) {
  const {annuli,vertices,ringLength,ends}=data;
  const width=2*half+1, count=width*width, base=count*levels;
  if(![half,levels,firstLevel,lastLevel,splitsPerLevel,passes].every(Number.isSafeInteger) ||
    half<4 || half%2 || firstLevel<1 || lastLevel>=levels || lastLevel<firstLevel ||
    !(minStep>0 && radius>0 && tolerance>0 && Number.isFinite(minStep+radius+tolerance)) ||
    !(minElevation<Infinity) || splitsPerLevel<0 || passes<1 || passes>8 ||
    base*stride!==vertices.length || ringLength*levels!==annuli.length ||
    typeof height!=='function')throw new RangeError('Invalid terrain refinement settings');

  // An optional inner band follows a fixed elevation contour, even where
  // the terrain is hidden from the site origin. Its absolute error budget
  // and samples are independent of the angular skyline calculation.
  if(contour && (!Number.isSafeInteger(contour.firstLevel)||contour.firstLevel<1||
    contour.firstLevel>=firstLevel||!Number.isSafeInteger(contour.splitsPerLevel)||
    contour.splitsPerLevel<0||!(contour.tolerance>0&&contour.band>0)||
    !Number.isFinite(contour.elevation+contour.tolerance+contour.band)))
    throw new RangeError('Invalid contour settings');
  const inner=contour?firstLevel-contour.firstLevel:0;
  const landSplits=contour?.landSplitsPerLevel??0;
  if(!Number.isSafeInteger(landSplits)||landSplits<0)throw new RangeError('Invalid land refinement budget');
  // In flight the eye can look down behind the skyline. Reuse the
  // mountain budget for the same contour in the outer rings. Beyond
  // the last mountain only spend *unused* splits, nearest belts first.
  const coastEnd=contour?.lastLevel??firstLevel-1;
  if(!Number.isSafeInteger(coastEnd)||coastEnd<firstLevel-1||coastEnd>=levels)
    throw new RangeError('Invalid contour extent');
  let remaining=(lastLevel-firstLevel+1)*splitsPerLevel;
  const capacity=base+remaining+inner*(contour?.splitsPerLevel??0)+Math.max(0,inner-1)*landSplits;
  if(capacity>2**26)throw new RangeError('Terrain too large for exact edge keys');
  const v=new Float32Array(capacity*stride);
  v.set(vertices);
  const x=new Float32Array(capacity),z=new Float32Array(capacity);
  const horizon=new Float32Array(half*8).fill(-Infinity);
  const skyline=new Float32Array(horizon.length);
  const visited=new Uint8Array(count);
  const bin=(a,b)=>Math.floor((Math.atan2(b,a)/(2*Math.PI)+.5)*horizon.length)%horizon.length;
  const edge=(a,b)=>a<b?a*capacity+b:b*capacity+a;
  function subdivide(indices,offsets,split,added){
    const out=new Uint32Array(indices.length+3*added);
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
    return out;
  }
  const blockEnds=[],children=[];
  let next=base;
  // The fan of a bisected edge is rarely symmetric. Its area normal
  // tilts towards the larger triangles even on a smooth parabolic slope.
  // Use a centred stencil in chart metres, as on the original lattice.
  // Half a cell reuses the midpoints already tested for subdivision.
  function slope(k,l,u,w,step){
    const sample=(a,b)=>{
      if(Number.isInteger(a)&&Number.isInteger(b)&&Math.max(Math.abs(a),Math.abs(b))<half)
        return v[(l*count+(b+half)*width+a+half)*stride+3];
      return height(a*step,b*step);
    };
    const du=Math.min(.5,half-Math.abs(u)),dw=Math.min(.5,half-Math.abs(w));
    const dx=(sample(u-du,w)-sample(u+du,w))/(2*du*step);
    const dz=(sample(u,w-dw)-sample(u,w+dw))/(2*dw*step);
    const scale=1/Math.hypot(dx,1,dz);
    if(!(scale>0))throw new RangeError('Non-finite terrain sample');
    v[k+4]=dx*scale;v[k+5]=scale;v[k+6]=dz*scale;
  }
  // Folded rings share a physical edge but use distinct vertex IDs.
  // Split both copies and the cap that replaces the finer ring. The new
  // knot has the COARSER level so it stays fixed while the inner ring
  // vanishes, then morphs with its neighbours when the cap takes over.
  const joins=new Map(),caps=new Map();
  function insert(table,level,key,id){
    if(!table.has(level))table.set(level,new Map());
    table.get(level).set(key,id);
  }
  if(contour?.splitsPerLevel)for(let l=contour.firstLevel;l<firstLevel-1;l++){
    const step=minStep*2**l;
    const at=(u,w)=>l*count+(w+half)*width+u+half;
    const outer=(u,w)=>at(u/2,w/2)+count;
    function stitch(u,w,du,dw){
      if(caps.get(l+1)?.size>=contour.splitsPerLevel)return;
      const a=outer(u-du,w-dw),b=outer(u+du,w+dw);
      const ha=v[a*stride+3],hb=v[b*stride+3];
      if(Math.min(ha,hb)>contour.elevation+contour.band||
         Math.max(ha,hb)<contour.elevation-contour.band)return;
      const h=height(u*step,w*step);
      if(!Number.isFinite(h))throw new RangeError('Non-finite terrain sample');
      if(Math.abs(h-(ha+hb)*.5)<=contour.tolerance)return;
      const id=next++,k=id*stride;
      v.set(onSphere(step*u,step*w,h,radius),k);
      v[k+3]=h;
      v[k+7]=l+1;
      slope(k,l+1,u/2,w/2,step*2);
      for(let j=8;j<15;j++)v[k+j]=(v[a*stride+j]+v[b*stride+j])*.5;
      insert(joins,l,edge(at(u-du,w-dw),at(u+du,w+dw)),id);
      insert(joins,l+1,edge(a,b),id);
      insert(caps,l+1,edge(a,b),id);
    }
    for(let i=1-half;i<half;i+=2)for(const j of [-half,half]){
      stitch(i,j,1,0);
      stitch(j,i,0,1);
    }
  }
  // Each added point bisects exactly two triangles, even across block boundaries.
  const result=new Uint32Array(annuli.length+6*(capacity-base));
  let cursor=0;
  for(let l=0;l<levels;l++) {
    let indices=annuli.subarray(l*ringLength,(l+1)*ringLength);
    const local=l<firstLevel&&l>=firstLevel-inner;
    const land=local&&l>contour.firstLevel?landSplits:0;
    const distant=l>lastLevel;
    const coast=l>=firstLevel&&l<=coastEnd;
    const limit=local?contour.splitsPerLevel-(caps.get(l)?.size??0):
      distant&&coast?Math.min(remaining,contour.splitsPerLevel):splitsPerLevel;
    if(l<firstLevel-inner || (distant&&!coast) || (!limit&&!land&&!joins.has(l))) {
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
    // The same knot belongs to six faces on average. Visit each once
    // for the angular skyline, before adding any refinement vertices.
    visited.fill(0);
    if(!local&&!distant)for(const i of indices) {
      if(visited[i-l*count])continue;
      visited[i-l*count]=1;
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
    const join=joins.get(l);
    if(join){
      for(const [key,id] of join){
        const a=Math.floor(key/capacity),b=key%capacity;
        x[id]=(x[a]+x[b])*.5;
        z[id]=(z[a]+z[b])*.5;
      }
      indices=subdivide(indices,offsets,join,join.size);
    }
    // Keep the broad crossings first in line. Busy coasts can still spend
    // their whole allowance in two passes. On a sparse shore let the new
    // edges compete for leftover splits, down to a quarter of a cell.
    const iterations=distant?Math.min(4,passes):passes;
    const allocationPasses=distant?Math.min(2,passes):passes;
    let shorelineSplits=0;
    function bisect(candidates,budget) {
      const split=new Map();
      for(const {key,a,b,u,w,h,shoreline} of candidates) {
        if(split.size===budget)break;
        if(shoreline){
          if(shorelineSplits>=contour.splitsPerLevel)continue;
          shorelineSplits++;
        }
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
      indices=subdivide(indices,offsets,split,2*split.size);
    }
    for(let pass=0;pass<iterations&&next-start<limit;pass++) {
      const candidates=[];
      const minEdgeSquared=2**(-pass);
      const pitch=step*Math.sqrt(minEdgeSquared);
      const belt=coast?Math.min(contour.band,pitch*.012):0;
      // On kilometre cells an eight-metre chord error cuts across entire
      // inlets. Only tighten the offshore test, outside the skyline solve.
      const threshold=coast?Math.max(contour.tolerance,pitch*(distant?.003:.008)):0;
      const shoreQuota=coast?contour.splitsPerLevel-shorelineSplits:0;
      function measure(a,b) {
        // Every interior edge belongs to two oppositely wound faces.
        // Process a single orientation instead of hashing the entire
        // mesh per pass. The unpaired ring boundaries are fixed below.
        if(a>b)return;
        const A=a*stride,B=b*stride;
        const low=Math.min(v[A+3],v[B+3]),high=Math.max(v[A+3],v[B+3]);
        const shoreline=shoreQuota>0&&low<=contour.elevation+belt&&high>=contour.elevation-belt;
        if(local||shoreline){
          // Give broad faces the first splits. Recursively bisecting
          // a short side while the opposite side stays coarse can
          // create an artificial cliff in an otherwise smooth bank.
          if((x[a]-x[b])**2+(z[a]-z[b])**2<minEdgeSquared)return;
          if(local&&(low>contour.elevation+contour.band||high<contour.elevation-contour.band))return;
        }else if(distant||low<minElevation)return;
        if((x[a]===x[b] && (Math.abs(x[a])===half ||
           (Math.abs(x[a])===half/2 && Math.max(Math.abs(z[a]),Math.abs(z[b]))<=half/2))) ||
           (z[a]===z[b] && (Math.abs(z[a])===half ||
           (Math.abs(z[a])===half/2 && Math.max(Math.abs(x[a]),Math.abs(x[b]))<=half/2))))return;
        const u=(x[a]+x[b])*.5,w=(z[a]+z[b])*.5;
        const h=height(u*step,w*step);
        if(!Number.isFinite(h))throw new RangeError('Non-finite terrain sample');
        if(!local&&!shoreline&&h<minElevation)return;
        const error=Math.abs(h-(v[A+3]+v[B+3])*.5);
        // A steep crossing can have a midpoint well above sea level.
        // Prioritise its chord error, then nearby same-side sandbars.
        const d=local||shoreline?0:step*Math.hypot(u,w);
        const priority=local?error/(contour.tolerance*(1+5*Math.abs(h-contour.elevation)/contour.band)):
          shoreline?error/(threshold*(1+3*Math.max(0,low-contour.elevation,contour.elevation-high)/belt)):
          (error/d)/(tolerance+.075*Math.max(0,skyline[bin(u,w)]-h/d));
        if(priority>1)candidates.push({key:edge(a,b),a,b,u,w,h,priority,shoreline});
      }
      for(let i=0;i<indices.length;i+=3) {
        const a=indices[i],b=indices[i+1],c=indices[i+2];
        measure(a,b);measure(b,c);measure(c,a);
      }
      const budget=Math.min(limit,Math.floor(limit*(pass+1)/allocationPasses))-(next-start);
      if(!candidates.length)break;
      if(candidates.length>budget||(shoreQuota>0&&candidates.length>shoreQuota))
        candidates.sort((a,b)=>b.priority-a.priority);
      if(!budget)continue;
      bisect(candidates,budget);
    }
    if(land){
      // The first local belt retains the fine contact grid. Farther out,
      // a long diagonal can bridge a hollow or slice off a crest. Only
      // visit intact pairs (a,c,d), (a,d,b) from gridIndices, after all
      // contour work. One centre sample gives four well-shaped triangles
      // without changing any cell boundary, folded edge or cap.
      const candidates=[],dry=contour.elevation+contour.band;
      for(let i=0;i<indices.length-3;i+=3){
        const a=indices[i],b=a+1,c=a+width,d=c+1;
        if(a>=base||indices[i+1]!==c||indices[i+2]!==d||
           indices[i+3]!==a||indices[i+4]!==d||indices[i+5]!==b)continue;
        i+=3;
        const A=a*stride,D=d*stride;
        const ha=v[A+3],hb=v[b*stride+3],hc=v[c*stride+3],hd=v[D+3];
        if(Math.min(ha,hb,hc,hd)<=dry)continue;
        const u=x[a]+.5,w=z[a]+.5,range=step*Math.hypot(u,w);
        // Screen out nearly planar cells before querying the height field.
        // Estimate midpoint error from the Hermite endpoint tangents and
        // the discrepancy between diagonals. Allow a factor of two for
        // unresolved curvature. Only measured error can earn a split.
        const bend=step*.125*Math.abs((v[A+4]+v[A+6])/v[A+5]-(v[D+4]+v[D+6])/v[D+5]);
        const twist=.25*Math.abs(ha+hd-hb-hc);
        if(Math.max(bend,twist)<.5*tolerance*range)continue;
        const h=height(u*step,w*step);
        if(!Number.isFinite(h))throw new RangeError('Non-finite terrain sample');
        if(h<=dry)continue;
        const priority=Math.abs(h-(ha+hd)*.5)/range;
        if(priority>tolerance)candidates.push({key:edge(a,d),a,b:d,u,w,h,priority});
      }
      if(candidates.length>land)candidates.sort((a,b)=>b.priority-a.priority);
      if(candidates.length)bisect(candidates,land);
    }
    if(!local)remaining-=next-start;
    for(let id=start;id<next;id++){
      const k=id*stride;
      slope(k,l,x[id],z[id],step);
      if(l===levels-1)for(let j=0;j<7;j++)v[k+8+j]=v[k+j];
    }
    for(let i=0;i<offsets.length;i++)offsets[i]+=cursor;
    children[l]=offsets;
    blockEnds.push(ends.map(stop=>offsets[stop/3]));
    result.set(indices,cursor);
    cursor+=indices.length;
  }
  const mesh={...data,vertices:v.subarray(0,next*stride),annuli:result.subarray(0,cursor),blockEnds,children};
  if(caps.size){
    const {centers,coreLength}=data;
    let length=centers.length;
    for(const split of caps.values())length+=3*split.size;
    mesh.centers=new Uint32Array(length);
    mesh.coreChildren=[];
    mesh.coreEnds=new Uint32Array(levels+1);
    for(let l=0;l<levels;l++){
      let indices=centers.subarray(l*coreLength,(l+1)*coreLength);
      const start=mesh.coreEnds[l],split=caps.get(l);
      if(split){
        const offsets=Uint32Array.from({length:coreLength/3+1},(_,i)=>i*3);
        indices=subdivide(indices,offsets,split,split.size);
        mesh.coreChildren[l]=offsets.map(i=>start+i);
      }
      mesh.centers.set(indices,start);
      mesh.coreEnds[l+1]=start+indices.length;
    }
  }
  return mesh;
}
