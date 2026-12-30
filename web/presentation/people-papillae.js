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

// A fitted arc can fold a sliver back on itself even though its edge
// lengths are individually sensible. Interpolate between planar (t=0)
// and fitted positions (t=1). Projected doubled area on the reference
// face has the form 1 + b*t + c*t². Keep the whole interval safe by
// bounding both negative coefficients and sharing t across UV twins.
function preserveOrientation(p,first,size,a,b,faces){
  const flat=new Float64Array(3*size);
  flat.set(p.subarray(0,3*first));
  for(let i=first;i<size;i++)for(let d=0;d<3;d++)
    flat[3*i+d]=.5*(flat[3*a[i]+d]+flat[3*b[i]+d]);
  const x=new Vector3(),u=new Vector3(),v=new Vector3(),ref=new Vector3();
  const du=new Vector3(),dv=new Vector3(),temp=new Vector3();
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
    const linear=temp.crossVectors(du,v).dot(ref)+temp.crossVectors(u,dv).dot(ref);
    const quadratic=temp.crossVectors(du,dv).dot(ref);
    const loss=Math.max(0,-linear)+Math.max(0,-quadratic);
    if(scale*loss>.75*area2)scale=.75*area2/loss;
  }
  if(scale<1)for(let i=3*first;i<3*size;i++)p[i]=flat[i]+scale*(p[i]-flat[i]);
}

export function tessellatePad(g,id,step=.105){
  const {position,normal,skinIndex,digitChart}=g.attributes;
  const hand=id instanceof Set;
  const source=[],map=new Map(),skip=[],twins=new Map();
  const weld=[],counts=new Map();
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
    // Keep the mixed hinge strips on the original contact solution.
    if(hand ? !id.has(lead) : lead!==id)continue;
    if(skinIndex.getX(b)!==lead||skinIndex.getX(c)!==lead)continue;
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
  let end=0;
  if(!hand&&pad)for(const i of source)end=Math.max(end,pad.getY(i));
  const cap=end>1?new Float32Array(budget):null;
  for(const [k,i] of source.entries()){
    const u=source[weld[k]];
    for(let d=0;d<3;d++){
      p[3*k+d]=position.getComponent(u,d);
      n[3*k+d]=normal.getComponent(u,d);
    }
    mask[k]=boundary.has(weld[k])?0:1;
    palm[k]=digitChart.getZ(u);
    if(cap)cap[k]=pad.getY(u)/end;
  }
  let size=source.length;
  const midpoints=new Map();
  function split(i,j,pass){
    const x=i*3,y=j*3,key=edge(i,j);
    if(midpoints.has(key))return midpoints.get(key);
    const w=.5*(mask[i]+mask[j]);
    if(w===0)return -1;
    const v=.5*(palm[i]+palm[j]);
    const axial=cap ? .5*(cap[i]+cap[j]) : 0;
    const dome=ease((axial-.79)/.125);
    const coverage=Math.max(ease((v+.16)/.36),.95*dome);
    // Keep dorsal structures and the transition at the distal crease
    // coarser. There is no ridge field beneath the keratin.
    const spacing=step+(hand?0:(1-coverage)*.47)+(1-w)**2*2.7;
    const dx=p[y]-p[x],dy=p[y+1]-p[x+1],dz=p[y+2]-p[x+2];
    const d2=dx*dx+dy*dy+dz*dz;
    if(d2<1e-6*spacing*spacing||size===budget)return -1;
    const k=size++,z=k*3;
    a[k]=i;b[k]=j;mask[k]=w;palm[k]=v;
    if(cap)cap[k]=axial;
    const nx=n[x]+n[y],ny=n[x+1]+n[y+1],nz=n[x+2]+n[y+2];
    const length=Math.sqrt(nx*nx+ny*ny+nz*nz);
    const inv=1/Math.max(1.e-7,length);
    n[z]=nx*inv;n[z+1]=ny*inv;n[z+2]=nz*inv;
    // Signed sagitta from the endpoint tangent planes. Fade it under
    // the plate so the contact probes remain valid at the lateral nail.
    const curve=dx*(n[y]-n[x])+dy*(n[y+1]-n[x+1])+dz*(n[y+2]-n[x+2]);
    // On the hinge the cage already follows flexion. An aggressive
    // extra bend there can flatten the *whole* tip when the orientation
    // guard encounters a sliver. Allow larger arcs only at the pole.
    const blend=cap ? .26+.74*ease((axial-.43)/.33) : 1;
    const capWeight=Math.max(dome,ease((v+.61)/.67));
    const outside=hand?1:Math.max(ease((v+.57)/.5),ease((axial-.864)/.063));
    const max=Math.min(.00023+dome*.00029,(.076+dome*.054)*Math.sqrt(d2),
      .00004+outside*.00048);
    const bend=hand ? .86 : blend*capWeight;
    const sag=pass<(cap?5:4) ? bend*w*Math.max(-max,Math.min(max,curve/8)) : 0;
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
  for(let pass=0;pass<8;pass++){
    const next=[],prev=size;
    midpoints.clear();
    function two(i,j,k,u,v){
      next.push(i,u,v);
      if(length(u,k)<length(j,v))next.push(u,j,k,u,k,v);
      else next.push(u,j,v,v,j,k);
    }
    for(let f=0;f<faces.length;f+=3){
      const i=faces[f],j=faces[f+1],k=faces[f+2];
      const u=split(i,j,pass),v=split(j,k,pass),w=split(k,i,pass);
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
    if(size===budget)return step<.19?tessellatePad(g,id,step*(step<.11?1.09:1.24)):undefined;
    faces=next;
  }
  preserveOrientation(p,source.length,size,a,b,faces);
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
  return {geometry,source,skip,a:a.slice(0,size),b:b.slice(0,size),step};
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

function follow(mesh,id,{geometry,source,a,b}){
  const frames=[],sample=new Vector3(),p=new Vector3();
  const indices=new Set(id instanceof Set?id:[id]);
  const {position,normal,fingerOffset,fingerTurn,skinIndex}=geometry.attributes;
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
  return ()=>{
    for(const k of indices)frames[k].multiplyMatrices(mesh.bindMatrixInverse,bones[k].matrixWorld)
      .multiply(boneInverses[k]).multiply(mesh.bindMatrix);
    for(let i=0;i<source.length;i++){
      const frame=frames[skinIndex.getX(i)];
      p.fromBufferAttribute(position,i).applyMatrix4(frame);
      mesh.getVertexPosition(source[i],sample).sub(p).toArray(fingerOffset.array,3*i);
      if(fingerTurn)orient(i,frame);
    }
    prolong(fingerOffset,source.length,a,b);
    if(fingerTurn)prolong(fingerTurn,source.length,a,b);
  };
}

function raisedMaterial(src){
  const m=src.clone();
  m.defines={...src.defines,PEOPLE_RAISED:1,PEOPLE_DIGIT_FRAME:1};
  m.onBeforeCompile=src.onBeforeCompile;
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
    const part=tessellatePad(g,tip.i,hand?1.06:.105);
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
      if(miss>.025+.00038*pitch*height)continue;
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
