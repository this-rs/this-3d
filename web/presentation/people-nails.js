// The atlas also contains a painted nail. Reconstruct the plate against
// the actual distal pad of each export, including the reduced street mesh.
import {BufferAttribute,BufferGeometry,Color,DoubleSide,DynamicDrawUsage,Mesh,
  MeshPhysicalMaterial,Matrix4,Vector3} from 'three';
const v=(x=0,y=0,z=0)=>new Vector3(x,y,z);
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
const names=['Thumb','Index','Middle','Ring','Pinky'];
const dot=(p,a)=>p.dot(a);
const NX=12,NY=14;

function fingertip(body,side,digit,mask){
  const {skeleton:s,geometry:{index,attributes:{position:p,skinIndex:j,uv}}}=body;
  const name=side+'Hand'+names[digit];
  const id=s.bones.findIndex(b=>b.name===name+'3');
  if(id<2||!uv||!index)return;
  const at=i=>v().setFromMatrixPosition(s.boneInverses[i].clone().invert());
  const joint=at(id),forward=joint.clone().sub(at(id-1)).normalize();
  const ids=[],points=new Map();
  let end=0;
  for(let i=0;i<p.count;i++){
    const bone=j.getX(i);
    if(bone!==id&&bone!==id-1)continue;
    const q=v().fromBufferAttribute(p,i).sub(joint);
    points.set(i,q);
    if(bone===id){ids.push(i);end=Math.max(end,dot(q,forward));}
  }
  if(ids.length<12||end<.009)return;
  const axis=v();
  for(const i of ids)if(dot(points.get(i),forward)>end*.84)axis.add(points.get(i));
  axis.normalize();
  const sign=side==='Left'?1:-1;
  const up=digit===0?v(.09*sign,0,.99):v(sign,0,(digit-2)*.049);
  up.addScaledVector(axis,-up.dot(axis)).normalize();
  const lateral=v().crossVectors(axis,up);
  const local=new Map();
  let donor,score=Infinity;
  end=0;
  for(const [i,p] of points){
    const q=v(dot(p,lateral),dot(p,axis),dot(p,up));
    local.set(i,q);
    end=Math.max(end,q.y);
    // A pigment sample from the same phalanx just behind the cuticle.
    const d=Math.hypot(q.x,q.y+.005,Math.min(q.z-.005,0));
    if(d<score){score=d;donor=i;}
  }
  const span=ids.map(i=>local.get(i)).filter(q=>q.y>.24*end&&q.y<.83*end);
  if(span.length<6)return;
  const low=Math.min(...span.map(q=>q.x)),high=Math.max(...span.map(q=>q.x));
  const radius=(high-low)*.5;
  if(radius<.003||radius>.02)return;
  const center=.5*(low+high);
  let width=radius*[.676,.664,.675,.667,.632][digit];
  const length=end*[.55,.535,.536,.513,.465][digit];
  let tip=end-.265*radius;
  const tri=[];
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
    const A=local.get(a),B=local.get(b),C=local.get(c);
    if(!A||!B||!C)continue;
    const det=(B.x-A.x)*(C.y-A.y)-(C.x-A.x)*(B.y-A.y);
    if(Math.abs(det)>1e-12)tri.push({a,b,c,A,B,C,det});
  }
  // Shoot along the local dorsal normal. Choosing the highest hit keeps
  // the plate on the dorsal shell even near the arched sides of the nail.
  function sample(x,y){
    let best;
    for(const {a,b,c,A,B,C,det} of tri){
      const u=((x-A.x)*(C.y-A.y)-(y-A.y)*(C.x-A.x))/det;
      const w=((B.x-A.x)*(y-A.y)-(B.y-A.y)*(x-A.x))/det;
      if(u<-.00001||w<-.00001||u+w>1.00001)continue;
      const z=A.z*(1-u-w)+B.z*u+C.z*w;
      if(!best||z>best.z)best={a,b,c,u,w,z};
    }
    return best;
  }
  const grid=[];
  // A coarser simplification may have shortened one of the lateral edges.
  // Refit the entire patch symmetrically rather than clipping one sample.
  for(let pass=0;pass<6;pass++){
    grid.length=0;
    rows: for(let row=0;row<=NY;row++){
      const t=row/NY;
      for(let col=0;col<=NX;col++){
        const r=2*col/NX-1;
        const shape=1-.19*(1-t)**6-.17*t**7+.017*Math.sin(t*Math.PI);
        const x=center+width*r*shape;
        const y=tip-length*(1-t)-width*r*r*(.27*t-.32*(1-t));
        const hit=sample(x,y);
        if(!hit)break rows;
        grid.push({...hit,r,t,x:x-center,y:y-tip+length*.5});
      }
    }
    if(grid.length===(NX+1)*(NY+1))break;
    width*=.953;
    tip-=.041*radius;
  }
  if(grid.length!==(NX+1)*(NY+1))return;
  // Keep the keratin arched but smooth out triangle joins. Under the
  // proximal fold it emerges flush. The free edge has an exposed underside.
  for(let i=0;i<grid.length;i++){
    const a=grid[i],j=i%(NX+1),k=Math.floor(i/(NX+1));
    let sum=0,n=0;
    for(let x=-1;x<=1;x++)for(let y=-1;y<=1;y++){
      if(j+x<0||j+x>NX||k+y<0||k+y>NY)continue;
      sum+=grid[i+x+y*(NX+1)].z;n++;
    }
    const arch=1-a.r*a.r;
    const cuticle=Math.min(1,8*a.t);
    const delta=clamp(.65*(sum/n-a.z),-.00012,.00026);
    a.height=Math.max(.00005,delta+.00007+cuticle*(.00013+.00021*arch)+.00013*a.t**8);
  }
  for(const [i,q] of local){
    const back=clamp((q.z/radius+.42)*2.5,0,1);
    const distal=clamp((q.y-tip+length+.004)/.003,0,1);
    mask.setXYZ(i,uv.getX(donor),uv.getY(donor),back*distal);
  }
  return {name,id,grid,tri,skinUV:[uv.getX(donor),uv.getY(donor)],up,axis,lateral,widthM:2*width,lengthM:length,tipM:end,side};
}

function plateMaterial(skin){
  const m=new MeshPhysicalMaterial({name:'Keratin',color:0xffffff,roughness:.36,clearcoat:.32,
    clearcoatRoughness:.29,vertexColors:true,side:DoubleSide});
  m.onBeforeCompile=shader=>{
    shader.uniforms.pigment={value:skin};
    shader.vertexShader='attribute vec2 bedUv; varying vec2 donor; varying vec2 plate;\n'+shader.vertexShader.replace('#include <begin_vertex>','$&\nplate=uv; donor=bedUv;');
    shader.fragmentShader='uniform sampler2D pigment; varying vec2 donor; varying vec2 plate;\n'+shader.fragmentShader
      .replace('#include <color_fragment>',`$&
        float x=plate.x,y=plate.y;
        vec3 skinTint=texture2D(pigment,donor).rgb;
        float fold=step(1.5,y);
        float bed=smoothstep(.04,.19,y)*(1.-smoothstep(.76,.985,abs(x)));
        float moon=1.-smoothstep(.075,.17,y+.155*x*x);
        float freeEdge=smoothstep(.889,.94,y+.037*x*x-.011*sin(9.*x+donor.x*43.));
        float lines=sin(x*98.+.63*sin(x*17.)+y)*.55+.45*sin(x*53.+y*.21);
        float detail=1.-smoothstep(.008,.04,fwidth(x));
        diffuseColor.rgb*=mix(vec3(.74,.59,.56),vec3(1.),bed);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.69,.505,.435),.26*moon);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.71,.598,.506),.77*freeEdge);
        diffuseColor.rgb*=1.+.026*detail*lines;
        diffuseColor.rgb*=mix(vec3(.82),vec3(1.09),sqrt(skinTint));
        if(fold>.5)diffuseColor.rgb=skinTint*mix(.56,1.03,smoothstep(0.,.42,y-2.));
      `).replace('#include <roughnessmap_fragment>','$&\nroughnessFactor+=.027*detail*lines+.07*freeEdge+.24*fold;');
  };
  return m;
}

// One draw for all ten plates and proximal/lateral folds.
export function createNails(root){
  let body;
  root.traverse(m=>{if(m.isSkinnedMesh&&m.material.name==='body')body=m;});
  if(!body?.geometry.attributes.digitChart)return;
  const mask=new BufferAttribute(new Float32Array(body.geometry.attributes.position.count*3),3);
  const plates=[];
  for(const side of ['Left','Right'])for(let k=0;k<5;k++){
    const fit=fingertip(body,side,k,mask);
    if(fit)plates.push(fit);
  }
  if(!plates.length)return;
  body.geometry.setAttribute('nailSource',mask);
  body.material.defines.PEOPLE_NAILS=1;
  const layer=body.material.userData.nailLayer={value:1};
  const geometry=new BufferGeometry(),uv=[],donor=[],indices=[],rgb=[],samples=new Map();
  const colour=new Color(),n=(NX+1)*(NY+1);
  function point(i){
    if(!samples.has(i))samples.set(i,v());
    return samples.get(i);
  }
  for(const plate of plates){
    plate.start=uv.length/2;
    const projected=new Map();
    function local(i){
      if(!projected.has(i))projected.set(i,{source:point(i),pos:v()});
      return projected.get(i).pos;
    }
    for(const f of plate.tri){
      f.A=local(f.a);f.B=local(f.b);f.C=local(f.c);
    }
    plate.projected=[...projected.values()];
    const off=plate.start;
    const outline=[];
    for(const h of plate.grid){
      h.A=point(h.a);h.B=point(h.b);h.C=point(h.c);
      uv.push(h.r,h.t);
      colour.setRGB(.535+.026*h.t,.265+.046*h.t,.229+.038*h.t);
      rgb.push(...colour.toArray());
    }
    for(let y=0;y<NY;y++)for(let x=0;x<NX;x++){
      const a=off+x+(NX+1)*y,b=a+NX+1;
      indices.push(a,a+1,b,b,a+1,b+1);
    }
    for(let i=0;i<NX;i++)outline.push(i);
    for(let i=0;i<NY;i++)outline.push(NX+i*(NX+1));
    for(let i=0;i<NX;i++)outline.push(n-1-i);
    for(let i=0;i<NY;i++)outline.push((NY-i)*(NX+1));
    plate.outline=outline;
    for(let i=0;i<outline.length;i++){
      const h=plate.grid[outline[i]];
      uv.push(h.r,h.t,h.r,h.t);
      rgb.push(.44,.234,.19,.228,.103,.08);
      const a=off+n+2*i,b=off+n+2*((i+1)%outline.length);
      indices.push(a,a+1,b,b,a+1,b+1);
    }
    // A lip of skin covers the root and tapers along the two sides.
    // Keep a separate normal at the junction with the keratin.
    plate.fold=uv.length/2;
    for(let i=0;i<outline.length;i++){
      const a=plate.fold+i*4,b=plate.fold+((i+1)%outline.length)*4;
      for(let j=0;j<4;j++){
        uv.push(0,2+j/3);rgb.push(1,1,1);
        if(j<3)indices.push(a+j,a+j+1,b+j,b+j,a+j+1,b+j+1);
      }
    }
    while(donor.length<uv.length)donor.push(...plate.skinUV);
  }
  const coords=new BufferAttribute(new Float32Array(uv.length/2*3),3).setUsage(DynamicDrawUsage);
  geometry.setAttribute('position',coords);
  geometry.setAttribute('bedUv',new BufferAttribute(Float32Array.from(donor),2));
  geometry.setAttribute('color',new BufferAttribute(Float32Array.from(rgb),3));
  geometry.setAttribute('uv',new BufferAttribute(Float32Array.from(uv),2));
  geometry.setIndex(indices);
  const mesh=new Mesh(geometry,plateMaterial(body.material.map));
  mesh.name='People fingernails';
  mesh.frustumCulled=false;mesh.castShadow=mesh.receiveShadow=true;
  mesh.renderOrder=body.renderOrder;
  body.add(mesh);
  const p=v(),frame=new Matrix4();
  function anchor(h,out){
    return out.copy(h.A).multiplyScalar(1-h.u-h.w).addScaledVector(h.B,h.u).addScaledVector(h.C,h.w);
  }
  const hip=v(),origin=v(),xAxis=v(),yAxis=v(),zAxis=v(),outward=v(),rim=v();
  const lipWidth=[-.00009,.00006,.00029,.00063],lipHeight=[-.00009,.00007,.000035,-.00015];
  // The nail follows the rotation of the distal phalanx. Skin can slide
  // under the plate. Evaluate its depth along the dorsal axis in that
  // moving frame, caching the last supporting triangle at every sample.
  function depth(f,x,y){
    if(x<f.minX||x>f.maxX||y<f.minY||y>f.maxY||Math.abs(f.det)<1e-12)return;
    const {A,B,C}=f;
    const u=((x-A.x)*(C.y-A.y)-(y-A.y)*(C.x-A.x))/f.det;
    const w=((B.x-A.x)*(y-A.y)-(B.y-A.y)*(x-A.x))/f.det;
    if(u>=-1e-5&&w>=-1e-5&&u+w<=1.00001)return A.z+u*(B.z-A.z)+w*(C.z-A.z);
  }
  function seat({grid,projected,tri,id,lateral,axis,up}){
    const s=body.skeleton;
    frame.multiplyMatrices(body.bindMatrixInverse,s.bones[id].matrixWorld).multiply(s.boneInverses[id]).multiply(body.bindMatrix);
    xAxis.copy(lateral).transformDirection(frame);
    yAxis.copy(axis).transformDirection(frame);
    zAxis.copy(up).transformDirection(frame);
    anchor(grid[(n-1)/2],origin);
    for(const {pos,source} of projected){
      p.subVectors(source,origin);
      pos.set(xAxis.dot(p),yAxis.dot(p),zAxis.dot(p));
    }
    for(const f of tri){
      const {A,B,C}=f;
      f.minX=Math.min(A.x,B.x,C.x);f.maxX=Math.max(A.x,B.x,C.x);
      f.minY=Math.min(A.y,B.y,C.y);f.maxY=Math.max(A.y,B.y,C.y);
      f.det=(B.x-A.x)*(C.y-A.y)-(B.y-A.y)*(C.x-A.x);
    }
    const mid=grid[(n-1)/2].z;
    let lift=0;
    for(const h of grid){
      let height=h.face&&depth(h.face,h.x,h.y);
      if(height===undefined){
        height=-Infinity;
        for(const f of tri){
          const z=depth(f,h.x,h.y);
          if(z>height){height=z;h.face=f;}
        }
      }
      h.base=h.z-mid;
      h.clearance=h.base+h.height-height;
      lift=Math.max(lift,.00005-h.clearance);
    }
    origin.addScaledVector(zAxis,lift);
    for(const h of grid)h.clearance+=lift;
  }
  function update(camera){
    // At distance use the native texture and avoid skin probes on the crowd.
    mesh.visible=!camera||hip.setFromMatrixPosition(body.skeleton.bones[0].matrixWorld).distanceToSquared(camera.position)<6**2;
    layer.value=Number(mesh.visible);
    if(!mesh.visible)return;
    for(const [index,pt] of samples)body.getVertexPosition(index,pt);
    for(const plate of plates){
      const {grid,start,outline}=plate;
      seat(plate);
      for(let j=0;j<n;j++){
        const h=grid[j];
        p.copy(origin).addScaledVector(xAxis,h.x).addScaledVector(yAxis,h.y).addScaledVector(zAxis,h.base+h.height);
        coords.setXYZ(start+j,p.x,p.y,p.z);
      }
      for(let i=0;i<outline.length;i++){
        const j=start+n+2*i;
        p.fromBufferAttribute(coords,start+outline[i]);
        coords.setXYZ(j,p.x,p.y,p.z);
        const h=grid[outline[i]],depth=Math.min(.002,h.clearance);
        const strength=clamp((.88-h.t)*4.7,0,1);
        const before=grid[outline[(i+outline.length-1)%outline.length]],after=grid[outline[(i+1)%outline.length]];
        outward.copy(xAxis).multiplyScalar(after.y-before.y).addScaledVector(yAxis,before.x-after.x).normalize();
        for(let k=0;k<4;k++){
          const z=lipHeight[k]*strength-depth*(1-strength+strength*k*k/9);
          rim.copy(p).addScaledVector(outward,lipWidth[k]).addScaledVector(zAxis,z);
          coords.setXYZ(plate.fold+i*4+k,rim.x,rim.y,rim.z);
        }
        p.addScaledVector(zAxis,-Math.max(.00068,depth+.00021));
        coords.setXYZ(j+1,p.x,p.y,p.z);
      }
    }
    coords.needsUpdate=true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
  return {mesh,plates,update,dispose(){
    mesh.removeFromParent();geometry.dispose();mesh.material.dispose();
    body.geometry.deleteAttribute('nailSource');delete body.material.defines.PEOPLE_NAILS;delete body.material.userData.nailLayer;
  }};
}
