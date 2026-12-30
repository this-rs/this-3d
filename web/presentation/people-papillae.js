import {bindPadLoad} from './people-pad-load.js';
import {BufferAttribute,BufferGeometry,DynamicDrawUsage,Matrix4,SkinnedMesh,Vector3} from 'three';

// The solver, the nail and the collision queries retain the original
// cage. Fit a single hand in close views or the terminal phalanx
// under the optical axis in macro. Every generated point carries its
// two parents in topological order. Source positions are metres, the
// resolution target is in mm.
const budget=165000;
const clamp=t=>Math.max(0,Math.min(1,t));
const ease=t=>clamp(t)**2*(3-2*clamp(t));
const edge=(a,b)=>a<b?a*budget+b:b*budget+a;

// A fitted arc can fold a sliver back on itself. Projected doubled
// area on the reference face has the form 1 + b*t + c*t², where t
// interpolates the fitted displacement. Bound the negative terms
// over the entire interval, retaining the original cage as t=0.
function preserveOrientation(p,first,size,a,b,faces,weld,original,macro,seat){
  const flat=new Float64Array(3*size);
  flat.set(original);
  for(let i=first;i<size;i++)for(let d=0;d<3;d++)
    flat[3*i+d]=.5*(flat[3*a[i]+d]+flat[3*b[i]+d]);
  // Sag is inherited down the subdivision tree. Bound total travel
  // under the nail rim, including motion inherited from an unpinned
  // parent on the far side of the free edge.
  if(seat){
    const {center,axis,lateral,up,sides,low,pinch}=seat;
    // Keep the thumb and index pinned under the plate. Opposition
    // puts their corners under load and needs a wider transition.
    const margin=pinch?.35:.18,depth=pinch?.0013:.0008;
    const blend=pinch?.0011:.00065,lip=pinch?.00008:.00006,fade=pinch?.001:.00073;

    const point=new Vector3();
    for(let i=0;i<size;i++){
      point.fromArray(flat,3*i).sub(center);
      const z=point.dot(up);
      if(z<low-depth)continue;
      const x=point.dot(lateral),y=point.dot(axis);
      let over=0;
      for(const f of sides)over=Math.max(over,(x-f.x)*f.u+(y-f.y)*f.v-margin*f.margin);
      if(over>=lip+fade)continue;
      // Saturate travel continuously instead of flattening the bed.
      // Moving towards keratin consumes the smaller clearance first.
      const k=3*i,dx=p[k]-flat[k],dy=p[k+1]-flat[k+1],dz=p[k+2]-flat[k+2];
      const motion=dx*up.x+dy*up.y+dz*up.z;
      const clearance=motion<0?.000049:.000023;
      const attenuation=pinch?1:1-clearance/Math.sqrt(clearance*clearance+dx*dx+dy*dy+dz*dz);
      const keep=1-attenuation*ease((z-low+depth)/blend)*(1-ease((over-lip)/fade));
      for(let d=3*i;d<3*i+3;d++)p[d]=flat[d]+keep*(p[d]-flat[d]);
    }
  }
  const x=new Vector3(),u=new Vector3(),v=new Vector3(),ref=new Vector3();
  const du=new Vector3(),dv=new Vector3(),temp=new Vector3();
  const c1=new Vector3(),c2=new Vector3(),b1=new Vector3(),b2=new Vector3();
  const limit=new Float32Array(size),delta=new Float64Array(3*size);
  for(let attempt=0;attempt<4;attempt++){
    // The three cage corners can themselves move. Their interpolated
    // positions define a second, coarser reference for each child.
    for(let i=0;i<3*first;i++)delta[i]=p[i]-flat[i];
    for(let i=first;i<size;i++)for(let d=0;d<3;d++)
      delta[3*i+d]=.5*(delta[3*a[i]+d]+delta[3*b[i]+d]);
    limit.fill(1);
    let scale=1;
    for(let f=0;f<faces.length;f+=3){
      const i=3*faces[f],j=3*faces[f+1],k=3*faces[f+2];
      x.fromArray(flat,i);
      u.fromArray(flat,j).sub(x);v.fromArray(flat,k).sub(x);
      ref.crossVectors(u,v);
      const area2=ref.lengthSq();
      if(!area2)continue;
      x.fromArray(p,i);
      du.fromArray(p,j).sub(x).sub(u);dv.fromArray(p,k).sub(x).sub(v);
      c1.crossVectors(du,v).add(temp.crossVectors(u,dv));
      c2.crossVectors(du,dv);
      x.fromArray(delta,i);
      du.fromArray(delta,j).sub(x);dv.fromArray(delta,k).sub(x);
      b1.crossVectors(du,v).add(temp.crossVectors(u,dv));
      b2.crossVectors(du,dv);
      // Signed area vectors of the coarse and detailed surfaces are
      // B(t)=ref+b1*t+b2*t² and C(t)=ref+c1*t+c2*t². Keep at least
      // half the area in both frames: (C-ref/2)·ref and (C-B/2)·B
      // must stay positive. Their constant term is |ref|²/2.
      const k1=c1.dot(ref),k2=c2.dot(ref);
      const k3=k2+c1.dot(b1)-.5*b1.lengthSq();
      const k4=c2.dot(b1)+c1.dot(b2)-b1.dot(b2);
      const k5=c2.dot(b2)-.5*b2.lengthSq();
      const loss=Math.max(0,-k1)+Math.max(0,-k2,
        Math.max(0,-k3)+Math.max(0,-k4)+Math.max(0,-k5));
      let weight=loss<=.5*area2?1:.45*area2/loss;
      if(macro&&attempt===0){
        // A sliver that flexes across the joint can change its normal
        // almost completely under load. Limit even the transverse
        // change in area vector for altitudes below 5% of the span.
        const span=Math.max(u.lengthSq(),v.lengthSq(),u.distanceToSquared(v));
        if(area2<.0025*span*span){
          const drift=c1.length()+c2.length();
          if(drift>0)weight=Math.min(weight,.3*Math.sqrt(area2)/drift);
        }
      }
      if(weight===1)continue;
      scale=Math.min(weight,scale);
      for(let j=f;j<f+3;j++)limit[faces[j]]=Math.min(limit[faces[j]],weight);
    }
    if(scale===1)return;
    // Extend the bound over just the affected cage triangles. Transfer
    // the same ramp through split texture charts and check its gradient.
    if(attempt<3){
      for(let i=size-1;i>=first;i--)if(limit[i]<1){
        limit[a[i]]=Math.min(limit[a[i]],limit[i]);
        limit[b[i]]=Math.min(limit[b[i]],limit[i]);
      }
      for(let i=0;i<first;i++)limit[weld[i]]=Math.min(limit[weld[i]],limit[i]);
      for(let i=0;i<first;i++)limit[i]=limit[weld[i]];
      for(let i=first;i<size;i++)limit[i]=.5*(limit[a[i]]+limit[b[i]]);
    }else limit.fill(.9*scale);
    for(let i=0;i<size;i++)if(limit[i]<1)for(let d=i*3;d<i*3+3;d++)
      p[d]=flat[d]+limit[i]*(p[d]-flat[d]);
  }
}

// For a smooth arc the chord is perpendicular to the sum of its
// endpoint normals. Use that identity on a physical disc, including
// samples beyond UV cuts. Triangle area weights compensate for the
// nonuniform refinement near the fingertip and nail.
function fairCap(p,n,size,source,faces,joints,mask,cap,palm,weld,a,guard){
  const area=new Float64Array(source.length);
  const x=new Vector3(),u=new Vector3(),v=new Vector3();
  for(let f=0;f<faces.length;f+=3){
    const i=faces[f],j=faces[f+1],k=faces[f+2];
    x.fromArray(p,i*3);
    const s=u.fromArray(p,j*3).sub(x).cross(v.fromArray(p,k*3).sub(x)).length();
    area[weld[i]]+=s;area[weld[j]]+=s;area[weld[k]]+=s;
  }
  const clouds=[];
  for(let i=0;i<source.length;i++)if(cap[i]>.18&&weld[i]===i){
    const id=joints.getX(source[i]);
    (clouds[id]??=[]).push(i);
  }
  const root=new Uint32Array(size),delta=new Float64Array(size);
  const h=.0048; // metres, less than the width of the narrowest pad
  for(let i=0;i<size;i++){
    root[i]=i<source.length?i:root[a[i]];
    // Remain exactly on the solver at the perimeter and under the
    // nail. Carry the correction over the tip beyond the free edge.
    const side=ease((palm[i]+.71)/.39),pole=ease((cap[i]-.87)/.09);
    const free=guard?1-ease((guard[i]-.22)/.46):1;
    const weight=mask[i]*ease((cap[i]-.33)/.30)*Math.max(side,pole)*free;
    if(!weight)continue;
    const list=clouds[joints.getX(source[root[i]])];
    if(!list)continue;
    const k=3*i;
    let s=0,w=0;
    for(const j of list){
      const l=j*3;
      const dx=p[l]-p[k],dy=p[l+1]-p[k+1],dz=p[l+2]-p[k+2];
      const r=1-(dx*dx+dy*dy+dz*dz)/(h*h);
      if(r<=0)continue;
      const g=r*r*r*area[j];
      s+=g*(dx*(n[k]+n[l])+dy*(n[k+1]+n[l+1])+dz*(n[k+2]+n[l+2]));
      w+=g;
    }
    if(w>1.e-14)delta[i]=weight*Math.max(-.00048,Math.min(.00048,.5*s/w));
  }
  for(let i=0;i<size;i++)for(let d=0;d<3;d++)p[3*i+d]+=n[3*i+d]*delta[i];
}

export function tessellatePad(g,id,step=.105,groups){
  const {position,normal,skinIndex,digitChart}=g.attributes;
  const hand=id instanceof Set;
  const source=[],map=new Map(),skip=[],twins=new Map();
  const weld=[],counts=new Map();
  // Mark the two rings either side of a joint. Their circumference
  // is as visible in a fist as the arcs crossing between the bones.
  const ring=new Set(),moves=[],hinges=[];
  let faces=[];
  function take(i){
    if(map.has(i))return map.get(i);
    const k=source.length;
    source.push(i);map.set(i,k);
    const name=position.getX(i)+','+position.getY(i)+','+position.getZ(i);
    if(!twins.has(name))twins.set(name,k);
    weld.push(twins.get(name));
    return k;
  }
  for(let i=0;i<g.index.count;i+=3){
    const a=g.index.getX(i),b=g.index.getX(i+1),c=g.index.getX(i+2);
    const lead=skinIndex.getX(a);
    // A macro patch keeps its perimeter on the original solution.
    if(hand ? !id.has(lead) : lead!==id)continue;
    const u=skinIndex.getX(b),v=skinIndex.getX(c);
    if(u!==lead||v!==lead){
      if(!hand||!groups?.[lead]||groups[u]!==groups[lead]||groups[v]!==groups[lead]||
        Math.max(lead,u,v)-Math.min(lead,u,v)!==1)continue;
      ring.add(weld[take(a)]);ring.add(weld[take(b)]);ring.add(weld[take(c)]);
    }
    const x=take(a),y=take(b),z=take(c);
    skip.push(i);faces.push(x,y,z);
    for(const k of [edge(weld[x],weld[y]),edge(weld[y],weld[z]),edge(weld[z],weld[x])])
      counts.set(k,(counts.get(k)??0)+1);
  }
  if(!faces.length||source.length>(hand?15000:4096))return;
  // A seam can have two UVs. Geometric twins must use the same height
  // and subdivision on both sides. A real open edge is never split.
  const boundary=new Set();
  for(const [k,n] of counts)if(n!==2){
    boundary.add(Math.floor(k/budget));boundary.add(k%budget);
  }
  const p=new Float64Array(3*budget),n=new Float32Array(3*budget);
  const a=new Uint32Array(budget),b=new Uint32Array(budget);
  const mask=new Float32Array(budget),palm=new Float32Array(budget);
  // A central ray can face the last few millimetres of pulp end-on.
  // Palmar coverage alone would make this region as coarse as the
  // nail bed. Measure its position along this particular fingertip.
  const pad=g.attributes.digitPad;
  const ends=[];
  if(pad)for(const i of source)if(digitChart.getX(i)>3&&pad.getY(i)>1){
    const bone=skinIndex.getX(i);
    ends[bone]=Math.max(ends[bone]??0,pad.getY(i));
  }
  // Each finger has its own lengths, including the thumb. Keep
  // the palm-wide patch coarse except where a distal pole turns.
  const cap=ends.length?new Float32Array(budget):null;
  for(const [k,i] of source.entries()){
    const u=source[weld[k]];
    for(let d=0;d<3;d++){
      p[3*k+d]=position.getComponent(u,d);
      n[3*k+d]=normal.getComponent(u,d);
    }
    mask[k]=boundary.has(weld[k])?0:1;
    palm[k]=digitChart.getZ(u);
    if(cap&&ends[skinIndex.getX(u)])cap[k]=pad.getY(u)/ends[skinIndex.getX(u)];
  }
  // The scanned bed and its folded lip already have a surface. Pin
  // all copies of the same physical seam, even on a split UV island.
  const seat=!hand&&g.userData.nailSeats?.[id];
  const bed=!seat&&g.userData.nailGuard;
  const guard=bed&&new Float32Array(budget);
  if(guard){
    for(const [k,i] of source.entries())guard[weld[k]]=Math.max(guard[weld[k]],bed[i]);
    for(let i=0;i<source.length;i++)guard[i]=guard[weld[i]];
  }
  let size=source.length;
  const midpoints=new Map(),moving=[];
  // UV cuts duplicate frontiers, including the opposite triangles
  // used to limit the arc. Match their descendants in geometric space.
  const mates=new Map(),physical=ring.size?weld.slice():null;
  function split(i,j,pass,other){
    const x=i*3,y=j*3,key=edge(i,j);
    if(midpoints.has(key)){
      const k=midpoints.get(key);
      if(moving[k])moving[k].far=other;
      return k;
    }
    // Every descendant of a moving midpoint uses its posed parents.
    // In particular a diagonal can inherit two different bone frames.
    const live=ring.size&&(moving[i]||moving[j]||
      (ring.has(weld[i])&&ring.has(weld[j])));
    const w=.5*(mask[i]+mask[j]);
    if(w===0)return -1;
    const v=.5*(palm[i]+palm[j]);
    const axial=cap ? .5*(cap[i]+cap[j]) : 0;
    const dome=ease((axial-.79)/.125);
    const coverage=Math.max(ease((v+.16)/.36),.95*dome);
    // Keep dorsal structures and the transition at the distal crease
    // coarser. There is no ridge field beneath the keratin.
    const spacing=(hand ? step*(1-.65*ease((axial-.43)/.34)) :
      step+(1-coverage)*.47)+(1-w)**2*2.7;
    const dx=p[y]-p[x],dy=p[y+1]-p[x+1],dz=p[y+2]-p[x+2];
    const d2=dx*dx+dy*dy+dz*dz;
    // Bound the dynamic work at hand distance. Still put an arc
    // across each original chord, even on a short compressed edge.
    const target=live?Math.max(1.36,spacing):spacing;
    if((d2<1e-6*target*target&&!(live&&pass===0))||size===budget)return -1;
    const k=size++,z=k*3;
    a[k]=i;b[k]=j;mask[k]=w;palm[k]=v;
    if(physical){
      const key=edge(physical[i],physical[j]);
      const mate=mates.get(key);
      if(mate===undefined)mates.set(key,k);
      physical[k]=mate??k;
    }
    if(live){
      const arc={i,j,k,near:other,far:other};
      const twin=moving[physical[k]];
      if(twin){twin.far=other;arc.far=twin.near;}
      moves.push(arc);moving[k]=arc;
      if(pass===0&&skinIndex.getX(source[i])!==skinIndex.getX(source[j]))hinges.push(arc);
    }
    if(cap)cap[k]=axial;
    if(guard)guard[k]=.5*(guard[i]+guard[j]);
    const nx=n[x]+n[y],ny=n[x+1]+n[y+1],nz=n[x+2]+n[y+2];
    const length=Math.sqrt(nx*nx+ny*ny+nz*nz);
    const inv=1/Math.max(1.e-7,length);
    n[z]=nx*inv;n[z+1]=ny*inv;n[z+2]=nz*inv;
    // Signed sagitta from the endpoint tangent planes. Fade it under
    // the plate so the contact probes remain valid at the lateral nail.
    const curve=dx*(n[y]-n[x])+dy*(n[y+1]-n[x+1])+dz*(n[y+2]-n[x+2]);
    // The cage already follows flexion at the hinge. Allow larger
    // arcs only at the pole, including its lateral silhouette.
    const blend=cap ? .26+.74*ease((axial-.43)/.33) : 1;
    const capWeight=Math.max(dome,ease((v+.61)/.67));
    const outside=hand?1:Math.max(ease((v+.57)/.5),ease((axial-.864)/.063));
    const max=Math.min(.00023+dome*.00029,(.076+dome*.054)*Math.sqrt(d2),
      .00004+outside*.00048);
    const bend=hand ? .86 : blend*Math.max(capWeight,.89);
    const free=guard?1-ease((guard[k]-.22)/.46):1;
    const sag=!live&&pass<(cap?5:4) ? bend*w*free*Math.max(-max,Math.min(max,curve/8)) : 0;
    p[z]=.5*(p[x]+p[y])+sag*n[z];
    p[z+1]=.5*(p[x+1]+p[y+1])+sag*n[z+1];
    p[z+2]=.5*(p[x+2]+p[y+2])+sag*n[z+2];
    midpoints.set(key,k);
    return k;
  }
  function length(i,j){
    const x=3*i,y=3*j;
    return (p[x]-p[y])**2+(p[x+1]-p[y+1])**2+(p[x+2]-p[y+2])**2;
  }
  const baseFaces=faces;
  for(let pass=0;pass<8;pass++){
    const next=[],prev=size;
    midpoints.clear();mates.clear();
    function two(i,j,k,u,v){
      next.push(i,u,v);
      if(length(u,k)<length(j,v))next.push(u,j,k,u,k,v);
      else next.push(u,j,v,v,j,k);
    }
    for(let f=0;f<faces.length;f+=3){
      const i=faces[f],j=faces[f+1],k=faces[f+2];
      const u=split(i,j,pass,k),v=split(j,k,pass,i),w=split(k,i,pass,j);
      if(u>=0&&v>=0&&w>=0)next.push(i,u,w,u,j,v,w,v,k,u,v,w);
      else if(u>=0&&w>=0)two(i,j,k,u,w);
      else if(v>=0&&u>=0)two(j,k,i,v,u);
      else if(w>=0&&v>=0)two(k,i,j,w,v);
      else if(u>=0)next.push(i,u,k,u,j,k);
      else if(v>=0)next.push(j,v,i,v,k,i);
      else if(w>=0)next.push(k,w,j,w,i,j);
      else next.push(i,j,k);
    }
    if(size===prev)break;
    // Coarsen uniformly instead of truncating one side of a UV seam.
    if(size>=budget){
      const maxStep=hand?1.6:.19;
      return step>0&&step<maxStep?tessellatePad(g,id,step*(step<.11?1.09:1.24),groups):undefined;
    }
    faces=next;
  }
  const original=p.slice(0,source.length*3);
  if(cap)fairCap(p,n,size,source,baseFaces,skinIndex,mask,cap,palm,weld,a,guard);
  preserveOrientation(p,source.length,size,a,b,faces,weld,original,!hand,seat);
  const geometry=new BufferGeometry();
  geometry.setIndex(new BufferAttribute(new Uint32Array(faces),1));
  for(const [name,src] of Object.entries(g.attributes)){
    const width=src.itemSize;
    const dst=new BufferAttribute(new src.array.constructor(size*width),width,src.normalized);
    geometry.setAttribute(name,dst);
    if(name==='position'||name==='normal')dst.array.set((name==='position'?p:n).subarray(0,3*size));
    else if(!hand&&name==='digitPad'){
      // X is spare on this private geometry. ZW must follow the
      // anatomical masks even when the patch replaces the whole hand.
      for(let i=0;i<size;i++)dst.setX(i,mask[i]);
      for(let d=2;d<width;d++){
        for(let i=0;i<source.length;i++)dst.setComponent(i,d,src.getComponent(source[i],d));
        for(let i=source.length;i<size;i++)
          dst.setComponent(i,d,.5*(dst.getComponent(a[i],d)+dst.getComponent(b[i],d)));
      }
    }else if(name==='skinIndex'||name==='skinWeight'||name==='liveLink'){
      const value=name==='skinIndex'?id:name==='skinWeight'?1:65535;
      if(hand&&name==='skinIndex'){
        // The second index carries the root's chart across the hand
        // boundary. Its skin weight stays zero on this render patch.
        for(let i=0;i<source.length;i++)dst.setXY(i,skinIndex.getX(source[i]),skinIndex.getY(source[i]));
        for(let i=source.length;i<size;i++)dst.setXY(i,dst.getX(a[i]),dst.getY(a[i]));
      }else for(let i=0;i<size;i++)dst.setX(i,value);
    }else if(name==='fingerOffset'||name==='fingerTurn')dst.setUsage(DynamicDrawUsage);
    else if(!['jointOffset','jointTurn'].includes(name)){
      for(const [k,i] of source.entries())dst.copyAt(k,src,i);
      for(let k=source.length;k<size;k++)for(let d=0;d<width;d++)
        dst.setComponent(k,d,.5*(dst.getComponent(a[k],d)+dst.getComponent(b[k],d)));
    }
  }
  return {geometry,source,skip,hinges,moves,a:a.slice(0,size),b:b.slice(0,size),step};
}

// Never duplicate the CPU joint or tissue solve at ridge resolution.
// Transport the residual of each deformed source corner relative to
// its terminal bone, then prolong that vector field onto the patch.
function prolong(attr,first,a,b){
  const values=attr.array;
  for(let k=first;k<attr.count;k++){
    const i=a[k]*3,j=b[k]*3,t=k*3;
    values[t]=.5*(values[i]+values[j]);
    values[t+1]=.5*(values[i+1]+values[j+1]);
    values[t+2]=.5*(values[i+2]+values[j+2]);
  }
  attr.needsUpdate=true;
}

function follow(mesh,id,part){
  const {geometry,source,a,b}=part;
  const updateLoad=bindPadLoad(mesh,id,part);
  const frames=[],sample=new Vector3(),p=new Vector3();
  const indices=new Set(id instanceof Set?id:[id]);
  const {normal,fingerOffset,fingerTurn,skinIndex}=geometry.attributes;
  const src=mesh.geometry.attributes;
  const {bones,boneInverses}=mesh.skeleton;
  const direction=new Vector3(),dominant=new Vector3(),posed=new Vector3();
  const axis=new Vector3(),swing=new Vector3();
  if(fingerTurn)for(const i of source)for(let k=1;k<4;k++)
    if(src.skinWeight.getComponent(i,k))indices.add(src.skinIndex.getComponent(i,k));
  for(const k of indices)frames[k]=new Matrix4();
  // On the mixed strip a rigid terminal normal can be several tens of
  // degrees away from the adjacent skin when making a fist. Carry the
  // weighted shading direction and the solver turns in the same Cayley
  // coordinates as the hand shader. Leave the authored rest frame intact.
  function rotate(attr,i){
    if(!attr)return;
    axis.fromBufferAttribute(attr,i);
    if(!axis.lengthSq())return;
    swing.crossVectors(axis,posed);
    posed.addScaledVector(swing.add(sample.crossVectors(axis,swing)),2/(1+axis.lengthSq()));
  }
  function orient(i,frame){
    const j=source[i];
    direction.fromBufferAttribute(normal,i);
    dominant.copy(direction).transformDirection(frame);
    posed.copy(dominant).multiplyScalar(src.skinWeight.getX(j));
    for(let k=1;k<4;k++){
      const weight=src.skinWeight.getComponent(j,k);
      if(weight)posed.addScaledVector(sample.copy(direction)
        .transformDirection(frames[src.skinIndex.getComponent(j,k)]),weight);
    }
    posed.normalize();
    rotate(src.fingerTurn,j);
    rotate(src.jointTurn,j);
    axis.crossVectors(dominant,posed).divideScalar(Math.max(.01,1+dominant.dot(posed)));
    axis.toArray(fingerTurn.array,3*i);
  }
  const skin=geometry.attributes.position;
  // Encode neighbours once, in evaluation order. The first slots
  // are the moving midpoints. A shared parent only needs its posed
  // position and normal evaluated once per frame.
  const offsets=new Uint32Array(5*part.moves.length),anchors=[];
  if(part.moves.length){
    const slot=new Uint32Array(skin.count);
    let next=0;
    for(const {k} of part.moves)slot[k]=++next;
    function address(k){
      if(!slot[k]){anchors.push(k);slot[k]=++next;}
      return 6*(slot[k]-1);
    }
    let h=0;
    for(const {i,j,k,near,far} of part.moves){
      offsets[h++]=address(i);offsets[h++]=address(j);
      offsets[h++]=address(near);offsets[h++]=address(far);offsets[h++]=k;
    }
  }
  const cache=new Float64Array(6*(part.moves.length+anchors.length));
  function area(t,x,y,z,dx,dy,dz){
    const u=cache[t]-x,v=cache[t+1]-y,w=cache[t+2]-z;
    const a=v*dz-w*dy,b=w*dx-u*dz,c=u*dy-v*dx;
    return Math.sqrt(a*a+b*b+c*c);
  }
  function arc(h){
    const t=h*5,i=offsets[t],j=offsets[t+1],k=offsets[t+4];
    const x=cache[i],y=cache[i+1],z=cache[i+2];
    const dx=cache[j]-x,dy=cache[j+1]-y,dz=cache[j+2]-z;
    const d=Math.max(1e-10,Math.sqrt(dx*dx+dy*dy+dz*dz));
    // Bound the offset by the smaller incident altitude, including
    // when the inside of a knuckle collapses down to a thin sliver.
    const limit=Math.min(.00062,d*.124,
      area(offsets[t+2],x,y,z,dx,dy,dz)*.084/d,
      area(offsets[t+3],x,y,z,dx,dy,dz)*.084/d);
    const rise=(dx*(cache[j+3]-cache[i+3])+dy*(cache[j+4]-cache[i+4])+
      dz*(cache[j+5]-cache[i+5]))*.125;
    const sag=Math.max(-limit,Math.min(limit,rise));
    posed.set(cache[i+3]+cache[j+3],cache[i+4]+cache[j+4],cache[i+5]+cache[j+5]).normalize();
    const frame=frames[skinIndex.getX(k)];
    p.fromBufferAttribute(skin,k).applyMatrix4(frame);
    const target=fingerOffset.array,l=6*h;
    cache[l]=x+.5*dx+posed.x*sag;
    cache[l+1]=y+.5*dy+posed.y*sag;
    cache[l+2]=z+.5*dz+posed.z*sag;
    posed.toArray(cache,l+3);
    target[3*k]=cache[l]-p.x;target[3*k+1]=cache[l+1]-p.y;target[3*k+2]=cache[l+2]-p.z;
    if(fingerTurn){
      dominant.fromBufferAttribute(normal,k).transformDirection(frame);
      axis.crossVectors(dominant,posed).divideScalar(Math.max(.01,1+dominant.dot(posed)));
      axis.toArray(fingerTurn.array,3*k);
    }
  }
  return ()=>{
    for(const k of indices)frames[k].multiplyMatrices(mesh.bindMatrixInverse,bones[k].matrixWorld)
      .multiply(boneInverses[k]).multiply(mesh.bindMatrix);
    for(let i=0;i<source.length;i++){
      const frame=frames[skinIndex.getX(i)];
      // Transfer motion relative to the cage point. Subtracting the
      // faired position would pull every corner back onto its facet.
      p.fromBufferAttribute(src.position,source[i]).applyMatrix4(frame);
      mesh.getVertexPosition(source[i],sample).sub(p).toArray(fingerOffset.array,3*i);
      if(fingerTurn)orient(i,frame);
    }
    if(updateLoad)updateLoad(frames[id]);
    prolong(fingerOffset,source.length,a,b);
    if(fingerTurn)prolong(fingerTurn,source.length,a,b);
    for(let i=0;i<anchors.length;i++){
      const k=anchors[i],frame=frames[skinIndex.getX(k)],offset=6*(part.moves.length+i);
      p.fromBufferAttribute(skin,k).applyMatrix4(frame)
        .add(sample.fromBufferAttribute(fingerOffset,k)).toArray(cache,offset);
      posed.fromBufferAttribute(normal,k).transformDirection(frame);
      rotate(fingerTurn,k);
      posed.toArray(cache,offset+3);
    }
    for(let i=0;i<part.moves.length;i++)arc(i);
  };
}

function raisedMaterial(src){
  const m=src.clone();
  m.defines={...src.defines,PEOPLE_RAISED:1,PEOPLE_DIGIT_FRAME:1};
  m.onBeforeCompile=src.onBeforeCompile;
  m.onBeforeRender=src.onBeforeRender;
  m.customProgramCacheKey=()=>src.customProgramCacheKey()+'-papillae';
  return m;
}

export function createPapillae(root){
  let body;
  root.traverse(o=>{if(o.isSkinnedMesh&&o.material.name==='body')body=o;});
  if(!body?.geometry.attributes.fingerOffset||!body.material.defines.PEOPLE_DIGIT_FRAME)return;
  const g=body.geometry,base=g.index,s=body.skeleton;
  if(!base||g.groups.length)return;
  const direction=new Vector3(),eye=new Vector3(),ray=new Vector3(),center=new Vector3();
  const tips=[];
  for(const [i,bone] of s.bones.entries())if(/Hand(Thumb|Index|Middle|Ring|Pinky)3$/.test(bone.name)){
    const start=new Vector3().setFromMatrixPosition(s.boneInverses[i].clone().invert());
    const axis=start.clone().sub(new Vector3().setFromMatrixPosition(s.boneInverses[i-1].clone().invert())).normalize();
    const length=bone.name.endsWith('Pinky3') ? .011 : .014;
    tips.push({i,bone,local:start.addScaledVector(axis,length).applyMatrix4(s.boneInverses[i])});
  }
  const groups=s.bones.map(b=>/Hand(Thumb|Index|Middle|Ring|Pinky)[123]$/.test(b.name)?b.name.slice(0,-1):null);
  const hands=[];
  for(const name of ['LeftHand','RightHand']){
    const bone=s.bones.find(b=>b.name===name+'Middle1');
    if(!bone)continue;
    const i=new Set();
    s.bones.forEach((b,k)=>{if(b.name.startsWith(name))i.add(k);});
    hands.push({name,bone,i});
  }
  // Keep the original BufferAttribute registered with Three so its GL
  // storage is reused when zooming and released with the rig. Solver
  // references still point to the immutable CPU triangle list.
  const triangles=base.array;
  const raycast=body.raycast,ownCast=Object.hasOwn(body,'raycast');
  function probe(ray,hits){
    const visible=base.array;
    base.array=triangles;
    try{return raycast.call(body,ray,hits);}
    finally{base.array=visible;}
  }
  let active,patch,move,mask,materials;
  function clear(){
    if(!patch)return;
    base.array=triangles;
    base.needsUpdate=true;
    if(ownCast)body.raycast=raycast;
    else delete body.raycast;
    patch.removeFromParent();
    patch.geometry.dispose();
    active=patch=move=undefined;
  }
  function show(tip){
    const hand=tip.i instanceof Set;
    const part=tessellatePad(g,tip.i,hand?1.06:.105,groups);
    if(!part)return;
    mask??=new triangles.constructor(triangles.length);
    mask.set(triangles);
    for(const i of part.skip)mask[i+1]=mask[i+2]=mask[i];
    const standard=[body.material,body.customDepthMaterial,body.customDistanceMaterial];
    if(!hand)materials??=standard.map(raisedMaterial);
    const passes=hand?standard:materials;
    patch=new SkinnedMesh(part.geometry,passes[0]);
    patch.customDepthMaterial=passes[1];patch.customDistanceMaterial=passes[2];
    patch.name='People • '+(tip.name??tip.bone.name);
    patch.skeleton=s;patch.bindMatrix.copy(body.bindMatrix);
    patch.castShadow=body.castShadow;patch.receiveShadow=body.receiveShadow;
    patch.renderOrder=body.renderOrder;patch.layers.mask=body.layers.mask;patch.frustumCulled=false;
    // This child contains render samples only. Keep the parent for
    // full-resolution control probes and the solver's contact cage.
    patch.raycast=()=>{};
    body.raycast=probe;
    move=follow(body,tip.i,part);
    body.add(patch);
    base.array=mask;
    base.needsUpdate=true;
    active=tip;
  }
  function update(camera,height){
    if(!camera?.isPerspectiveCamera||!height){clear();return;}
    camera.getWorldPosition(eye);camera.getWorldDirection(direction);
    let winner,score=Infinity;
    for(const t of tips){
      center.copy(t.local).applyMatrix4(t.bone.matrixWorld);
      ray.subVectors(center,eye);
      const z=ray.dot(direction);
      if(z<=0||z>.54||2*z/camera.projectionMatrix.elements[5]>.085)continue;
      const pitch=2000*z/(height*camera.projectionMatrix.elements[5]);
      if(pitch>(t===active ? .14 : .112))continue;
      const miss=ray.addScaledVector(direction,-z).length();
      if(miss>.011+.00014*pitch*height)continue;
      const cost=(miss+.072*z)*(t===active ? .82 : 1);
      if(cost<score){score=cost;winner=t;}
    }
    if(!winner)for(const h of hands){
      center.setFromMatrixPosition(h.bone.matrixWorld);
      ray.subVectors(center,eye);
      const z=ray.dot(direction),span=2*z/camera.projectionMatrix.elements[5];
      if(z<=0||z>1.3||span>(active===h ? .43 : .37))continue;
      const miss=ray.addScaledVector(direction,-z).length();
      if(miss>.084+.12*span)continue;
      const cost=(miss+.072*z)*(active===h ? .82 : 1);
      if(cost<score){score=cost;winner=h;}
    }
    if(active!==winner){
      clear();
      if(winner)show(winner);
    }
    if(patch){
      patch.updateMatrixWorld(true);
      move();
    }
  }
  return {update,get active(){return active?.name??active?.bone.name;},
    get vertices(){return patch?.geometry.attributes.position.count??0;},
    dispose(){clear();mask=undefined;for(const m of materials??[])m.dispose();}};
}
