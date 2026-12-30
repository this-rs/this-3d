// A visible walker owns its own gait and foot history. A single scratch
// skeleton per admitted design packs poses into an instanced bone palette.
import * as T from 'three';
import {MeshoptSimplifier} from 'three/addons/libs/meshopt_simplifier.module.js';
import {bindWalker} from '../../presentation/people-lead.js';
import {gussetRows,restCopies,splitRims,textileSample} from '../../presentation/people-gusset.js';
import {daylightGLSL} from '../../src/daylight.js';
import {treeAirGLSL,treeAirUniforms} from './landscape-light.js';
import {sunMapGLSL} from './sun-map.js';
import {createAvatar} from './avatar.js';
import {compactRibbons,crowdLevel,ribbonError} from './crowd-detail.js';
import {crowdPose} from './sidewalk.js';

const vertex=treeAirGLSL+/* glsl */`
uniform highp sampler2D bones;
uniform int rigid;
attribute vec4 weights,indices;
attribute vec3 dye;
#ifdef SKIN_JOIN
  attribute vec3 skinJoin;
  varying vec3 peerChart;
#endif
varying vec3 site,face,air,scatter,cloth;
varying vec2 coord;
#ifdef DETAIL
  attribute float poseRow;
#endif
mat4 joint(float id){
  #ifdef DETAIL
    int row=int(poseRow);
  #else
    int row=gl_InstanceID;
  #endif
  int i=int(id)*4;
  return mat4(texelFetch(bones,ivec2(i,row),0),
    texelFetch(bones,ivec2(i+1,row),0),
    texelFetch(bones,ivec2(i+2,row),0),
    texelFetch(bones,ivec2(i+3,row),0));
}
void main(){
  #ifdef JOINTS
    mat4 skin=joint(indices.x)*weights.x+joint(indices.y)*weights.y;
    if(weights.z>0.)skin+=joint(indices.z)*weights.z;
    if(weights.w>0.)skin+=joint(indices.w)*weights.w;
  #else
    mat4 skin=joint(float(rigid));
  #endif
  mat4 world=instanceMatrix*skin;
  site=(world*vec4(position,1.)).xyz;
  face=mat3(world)*normal;
  coord=uv;
  #ifdef SKIN_JOIN
    peerChart=skinJoin;
  #endif
  cloth=dye;
  #ifdef TINT
    cloth*=instanceColor;
  #endif
  vec3 ray=site-cameraPosition;
  float d=max(.001,length(ray));
  landscapeTransport(ray/d,d,air,scatter);
  gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
}`;
const fragment=daylightGLSL+sunMapGLSL+/* glsl */`
varying vec3 site,face,air,scatter,cloth;
varying vec2 coord;
uniform sampler2D sheet;
#ifdef SKIN_JOIN
  varying vec3 peerChart;
  uniform sampler2D neighbourTint;
#endif
void main(){
  vec3 base=cloth;
  #ifdef MAP
    vec4 texel=texture2D(sheet,coord);
    #ifdef SKIN_JOIN
      // Use the two native UV charts already paired by joinSkinCharts.
      // Keep the cheaper diffuse-only shader for the instanced walkers.
      // Gradients must be evaluated before discard or divergent flow.
      vec2 peerUV=peerChart.xy/max(.01,peerChart.z);
      vec2 dx=dFdx(peerUV),dy=dFdy(peerUV);
      float blend=.5*smoothstep(.04,1.,peerChart.z);
      if(blend>0.)texel.rgb=mix(texel.rgb,textureGrad(neighbourTint,peerUV,dx,dy).rgb,blend);
    #endif
    if(texel.a<.32)discard;
    #ifdef TINT
      base*=clamp(dot(texel.rgb,vec3(.21,.72,.07))*5.,.26,1.35);
    #else
      base*=texel.rgb;
    #endif
  #endif
  vec3 n=normalize(face);
  if(!gl_FrontFacing)n=-n;
  vec3 vis=dayVisibility(site.xz);
  vec2 shade=throughTrees(site+.065*n,.06,.085);
  vis.r*=mix(1.,shade.x,shade.y);
  vec3 c=daySurface(base,n,normalize(cameraPosition-site),.63,vis)*air+scatter;
  gl_FragColor=vec4(cameraPosition.y<0.?c:dayDisplay(c),1.);
}`;

const clothes=[0xb3583e,0x44615d,0x7488a3,0xba9d72,0x35384a,0x904459,0x696b42,0xeee7d3,0x28272a];
export const ready=MeshoptSimplifier.ready;

function sections(mesh,actor){
  const g=mesh.geometry,index=actor.compactFaces.get(g)??g.index,raw=index.array;
  const name=mesh.material.name;
  if(name==='hair'||!MeshoptSimplifier.supported)return index;
  const ratio=name==='face'||name==='eyes'?.12:name==='body'?.22:.35;
  // Both sides of the skull seam must retain their shared samples.
  const flags=name==='face'||name==='head'?['LockBorder']:[];
  const [trimmed]=MeshoptSimplifier.simplify(raw,g.attributes.position.array,3,
    3*Math.floor(raw.length*ratio/3),.007,flags);
  return new T.BufferAttribute(trimmed,1);
}

// The near-field gussets are child meshes updated by the cloth solver.
// The compact walker instead stitches both moving rims into its single
// skinned draw. Resolve the rims *after* reduction, in the bind pose.
function stitchPanels(shape,source,ids){
  if(!source.attributes.uv||!source.attributes.skinIndex)return;
  const paths=splitRims({attributes:source.attributes,index:shape.index},ids);
  if(!paths.length)return;
  const p=shape.attributes.position,insert=[],copies=new Map(),ease=new Map();
  const index=Array.from(shape.index.array);
  function copy(i){
    if(!copies.has(i)){
      copies.set(i,p.count+insert.length);
      insert.push(i);
    }
    return copies.get(i);
  }
  for(const path of paths){
    // At low resolution the sample count no longer measures depth.
    // A long U-shaped opening needs separate sleeve and torso faces.
    const rim=path.left,a=new T.Vector3().fromBufferAttribute(p,rim[0]);
    const b=new T.Vector3().fromBufferAttribute(p,rim.at(-1));
    const low=Math.min(...rim.map(i=>p.getY(i)));
    const high=Math.min(a.y,b.y),width=a.distanceTo(b);
    const deep=high-low>.45*width;
    // A flat chord cuts into the ribs where the detailed patch bows.
    // Reserve one fold thickness near the low point of a deep opening.
    if(deep)for(const j of rim){
      const gap=Math.min(.004,width*.025)*T.MathUtils.smoothstep(high-p.getY(j),0,high-low);
      ease.set(ids[j],Math.sign(p.getX(j))*gap);
    }
    const rows=gussetRows(path,deep);
    for(let i=1;i<rows.length;i++){
      const [l,r]=rows[i-1],[u,v]=rows[i];
      if(l!==r)index.push(copy(l),copy(u),copy(r));
      if(u!==v)index.push(copy(r),copy(u),copy(v));
    }
  }
  // The sleeve and torso lie on distinct atlas islands. Preserve their
  // boundary motion but give the insert its own sample within the knit.
  const [u,v]=textileSample(source);
  for(const [key,attribute] of Object.entries(shape.attributes)){
    const attr=attribute.isInterleavedBufferAttribute?attribute.clone():attribute;
    const data=new attr.array.constructor((p.count+insert.length)*attr.itemSize);
    data.set(attr.array);
    const out=new T.BufferAttribute(data,attr.itemSize,attr.normalized);
    if(key==='position'&&ease.size)for(let i=0;i<p.count;i++){
      const dx=ease.get(ids[i]);
      if(dx)out.setX(i,p.getX(i)+dx);
    }
    insert.forEach((id,j)=>{
      if(key==='uv')out.setXY(p.count+j,u,v);
      else out.copyAt(p.count+j,out,id);
    });
    shape.setAttribute(key,out);
  }
  shape.setIndex(index);
}

// Compact walkers do not run the near-field textile solver. Allow for
// the lost thickness when a coarse outer panel spans the hip or armpit.
// The overlap comes from the fitted waistband, in this body's bind space.
function fitOuterPanel(shape,waist,material,source){
  const ids=restCopies(source.attributes.position);
  if(!(waist>0))return stitchPanels(shape,source,ids);
  const knit=material==='sweater'||material==='jacket';
  const p=shape.attributes.position.clone(),n=shape.attributes.normal;
  const scale=T.MathUtils.clamp(waist,.75,1.3);
  const v=new T.Vector3(),out=new T.Vector3();
  // A turned cuff or hem has two shading normals on the same stitch.
  // Offset along their bisector once so the fold cannot split open.
  const shared=new Map();
  for(let i=0;i<p.count;i++)if(ids[i]!==i){
    const root=ids[i];
    if(!shared.has(root))shared.set(root,new T.Vector3().fromBufferAttribute(n,root));
    shared.get(root).add(out.fromBufferAttribute(n,i));
  }
  for(let i=0;i<p.count;i++){
    if(ids[i]!==i){p.copyAt(i,p,ids[i]);continue;}
    v.fromBufferAttribute(p,i);
    out.fromBufferAttribute(n,i).normalize();
    const crease=shared.get(i);
    if(crease&&crease.lengthSq()>1e-8){
      crease.normalize();
      out.copy(crease.multiplyScalar(1/Math.max(.8,crease.dot(out))));
    }
    const lap=1-T.MathUtils.smoothstep(v.y,waist-.04*scale,waist+.12*scale);
    const allowance=scale*(knit?.0035+.0035*lap:.0015+.002*lap);
    v.addScaledVector(out,allowance);
    p.setXYZ(i,v.x,v.y,v.z);
  }
  shape.setAttribute('position',p);
  stitchPanels(shape,source,ids);
}

function batch(actor,capacity,{scene,sun,sunMap,light}){
  let skeleton,waist=0;
  const tints=new Map();
  const pieces=[];
  // The head and all garments retain the same indices through transitions.
  const tiers=ribbonError.map(()=>({parts:[],count:0,
    rows:new T.InstancedBufferAttribute(new Float32Array(capacity),1).setUsage(T.DynamicDrawUsage)}));
  actor.group.traverse(o=>{
    if(o.isSkinnedMesh&&o.material.name==='body')skeleton=o.skeleton;
    if(o.geometry?.attributes.skinJoin&&o.material.map)tints.set(o.material.name,o.material.map);
    if(o.isSkinnedMesh&&['jeans','leggings','trousers'].includes(o.material.name)){
      const p=o.geometry.attributes.position;
      for(let i=0;i<p.count;i++)waist=Math.max(waist,p.getY(i));
    }
  });
  const {bones,boneInverses}=skeleton;
  // Copy only the rig. The portrait retains its pose and tissue history.
  // The shared actor may already be walking, even at admission (or have
  // just been reparented on a lighting change). Recover local bind frames
  // from the immutable inverse matrices, not its current bone transforms.
  const root=new T.Group(),joints=bones.map(()=>new T.Bone());
  const bind=new T.Matrix4();
  for(const [i,b] of bones.entries()){
    const parent=bones.indexOf(b.parent),joint=joints[i];
    joint.name=b.name;
    bind.copy(boneInverses[i]).invert();
    if(parent!==-1)bind.premultiply(boneInverses[parent]);
    bind.decompose(joint.position,joint.quaternion,joint.scale);
    (joints[parent]??root).add(joint);
  }
  // The detailed rig has extra rotations around shoulders and elbows.
  // Bind these to our scratch chain, never to the live actor's bones.
  const arcs=[];
  for(const [i,b] of bones.entries())if(b.arm||b.elbow){
    arcs.push({joint:joints[i],target:joints[bones.indexOf(b.arm??b.elbow)],ratio:b.fraction??b.t});
  }
  const head=bones.findIndex(b=>b.name==='Head'),walk=bindWalker(root,actor.group);
  const buffer=new Float32Array(16*bones.length*capacity);
  const palette=new T.DataTexture(buffer,4*bones.length,capacity,T.RGBAFormat,T.FloatType);
  const matrix=new T.Matrix4(),scale=new T.Vector3(),shade=new T.Color();
  const uniforms={...treeAirUniforms(sun,light),...sunMap.uniforms,
    bones:{value:palette},rigid:{value:head}};
  actor.group.traverse(o=>{
    if(!o.isMesh||!o.geometry.index||o.isInstancedMesh)return;
    const m=o.material,g=o.geometry,a=g.attributes;
    if(!a.position||!a.normal||!m.name)return;
    if(!o.isSkinnedMesh&&o.name!=='hair'&&m.name!=='eyes')return;
    if(o.isSkinnedMesh&&!a.skinIndex)return;
    const shape=new T.BufferGeometry(),defines={};
    shape.setIndex(sections(o,actor));
    for(const k of ['position','normal','uv'])if(a[k])shape.setAttribute(k,a[k]);
    if(a.color)shape.setAttribute('dye',a.color);
    if(a.skinIndex){
      defines.JOINTS=1;
      shape.setAttribute('indices',a.skinIndex);
      shape.setAttribute('weights',a.skinWeight);
    }else if(m.name==='eyes'){
      // Rigid eye vertices use the eye's local origin. Transform them to
      // bind space once, as the head ribbons already are.
      shape.setAttribute('position',a.position.clone());
      shape.setAttribute('normal',a.normal.clone());
      shape.applyMatrix4(matrix.copy(boneInverses[head]).invert().multiply(actor.restEyes.get(o)));
    }
    if(['t-shirt','sweater','sports top','shirt','jacket'].includes(m.name)){
      defines.TINT=1;
      fitOuterPanel(shape,waist,m.name,g);
    }
    if(m.map)defines.MAP=1;
    const peer=tints.get(m.name==='face'?'head':'face');
    if(a.skinJoin&&peer&&m.map){
      defines.SKIN_JOIN=1;
      shape.setAttribute('skinJoin',a.skinJoin);
    }
    const hair=o.name==='hair'&&!o.isSkinnedMesh;
    const small=MeshoptSimplifier.supported&&(m.name==='eyes'||m.name==='mouth');
    if(hair||small)defines.DETAIL=1;
    const material=new T.ShaderMaterial({vertexShader:vertex,fragmentShader:fragment,
      defines,side:m.side,uniforms:{...uniforms,sheet:{value:m.map}}});
    if(defines.SKIN_JOIN)material.uniforms.neighbourTint={value:peer};
    material.defaultAttributeValues.dye=[1,1,1];
    const admit=(geometry,list)=>{
      const mesh=new T.InstancedMesh(geometry,material,capacity);
      mesh.name='People crowd '+m.name;
      mesh.frustumCulled=false;
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      mesh.visible=false;
      scene.add(mesh);
      list.push(mesh);
    };
    if(!defines.DETAIL){admit(shape,pieces);return;}
    const source=shape.index.array,position=shape.attributes.position;
    for(const [level,tier] of tiers.entries()){
      const geometry=level?new T.BufferGeometry():shape;
      if(level){
        for(const [name,attr] of Object.entries(shape.attributes))
          if(name!=='poseRow')geometry.setAttribute(name,attr);
        const error=ribbonError[level];
        const indices=hair?compactRibbons(source,position,error):
          MeshoptSimplifier.simplify(source,position.array,3,
            3*Math.floor(source.length*(level===1?.36:.15)/3),
            error/Math.max(.001,MeshoptSimplifier.getScale(position.array,3)))[0];
        geometry.setIndex(new T.BufferAttribute(indices,1));
      }
      geometry.setAttribute('poseRow',tier.rows);
      admit(geometry,tier.parts);
    }
  });
  let count=0;
  return {
    add(slot,avatar,level){
      const mesh=avatar.mesh;
      walk(mesh.material.uniforms.joints.value,avatar.soles);
      for(const {joint,target,ratio} of arcs){
        joint.position.copy(target.position);
        joint.quaternion.identity().slerp(target.quaternion,ratio);
      }
      root.updateMatrixWorld(true);
      for(const [j,bone] of joints.entries())
        matrix.multiplyMatrices(bone.matrixWorld,boneInverses[j]).toArray(buffer,(count*bones.length+j)*16);
      matrix.compose(mesh.position,mesh.quaternion,scale.setScalar(slot.scale));
      shade.setHex(clothes[Math.floor(slot.tone*clothes.length)]);
      for(const section of pieces){
        section.setMatrixAt(count,matrix);
        if(section.material.defines.TINT)section.setColorAt(count,shade);
      }
      const tier=tiers[level];
      tier.rows.setX(tier.count,count);
      for(const part of tier.parts)part.setMatrixAt(tier.count,matrix);
      tier.count++;
      count++;
    },
    upload(){
      let triangles=0;
      for(const part of pieces){
        part.count=count;
        part.visible=count>0;
        if(!count)continue;
        part.instanceMatrix.needsUpdate=true;
        if(part.instanceColor)part.instanceColor.needsUpdate=true;
        triangles+=part.geometry.index.count*count/3;
      }
      for(const tier of tiers){
        if(tier.count)tier.rows.needsUpdate=true;
        for(const part of tier.parts){
          part.count=tier.count;
          part.visible=tier.count>0;
          if(!tier.count)continue;
          part.instanceMatrix.needsUpdate=true;
          triangles+=part.geometry.index.count*tier.count/3;
        }
        tier.count=0;
      }
      if(count)palette.needsUpdate=true;
      count=0;
      return triangles;
    },
    dispose(){
      for(const p of pieces.concat(...tiers.map(t=>t.parts))){
        p.removeFromParent();p.geometry.dispose();p.dispose();
      }
      for(const p of pieces.concat(tiers[0].parts))p.material.dispose();
      palette.dispose();
    },
  };
}

// Short-range contact attenuation on the surveyed sidewalk. Directional
// articulated shadows remain reserved for the two full People solvers.
function footprints(scene,count){
  const shape=new T.PlaneGeometry(.82,1.04).rotateX(-Math.PI/2);
  const material=new T.ShaderMaterial({transparent:true,depthWrite:false,
    vertexShader:`varying vec2 v;
      void main(){v=2.*uv-1.;gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 v;
      void main(){gl_FragColor=vec4(.02,.015,.025,.42*exp(-4.*dot(v,v)));}`});
  const mesh=new T.InstancedMesh(shape,material,count);
  mesh.frustumCulled=false;
  scene.add(mesh);
  return mesh;
}

// Foot anchors live in metres of the reference body. Transform the
// entire query into that frame, including terrain samples and speed.
// Only scale the result back to world coordinates for the instance.
export function crowdWalker(options,slot){
  const {scale:s,phase}=slot;
  const walker=createAvatar({...options,height:(x,z)=>options.height(x*s,z*s)/s});
  return Object.assign(function update({x,z,base,yaw,speed,distance},time){
    walker.update({x:x/s,z:z/s,base:base/s,yaw,speed:speed/s,distance:distance/s,
      elapsed:time+phase,swim:0,grounded:true});
    walker.mesh.position.multiplyScalar(s);
    return walker;
  },{dispose:()=>walker.dispose()});
}

export function crowdBatches(options,people,slots){
  const {height,scene}=options;
  const batches=people.map(({actor})=>batch(actor,slots.length,options));
  const walkers=[],sphere=new T.Sphere(new T.Vector3(),1.24);
  const contact=footprints(scene,slots.length);
  const levels=new Uint8Array(slots.length);
  const transform=new T.Matrix4();
  return {
    draw(time,camera,frustum,active,stats,pixels=0){
      const focal=.5*pixels*camera.projectionMatrix.elements[5];
      const view=camera.matrixWorldInverse.elements;
      let visible=0,travel=0;
      stats.levels??=[0,0,0];
      stats.levels.fill(0);
      if(active)for(let i=people.length;i<slots.length;i++){
        const slot=slots[i],pose=crowdPose(slot,time);
        const {x,z,yaw,distance}=pose;
        travel+=distance;
        const base=height(x,z);
        sphere.center.set(x,base+1,z);
        if(camera.position.distanceToSquared(sphere.center)>95**2||!frustum.intersectsSphere(sphere))continue;
        const update=walkers[i]??=crowdWalker(options,slot);
        pose.base=base;
        const walker=update(pose,time);
        const depth=-(view[2]*x+view[6]*(base+1)+view[10]*z+view[14]);
        const projection=camera.isOrthographicCamera?focal:focal/Math.max(.01,depth-sphere.radius);
        const level=levels[i]=crowdLevel(levels[i],projection*slot.scale);
        stats.levels[level]++;
        batches[(slot.id+Math.floor(slot.phase*3))%batches.length].add(slot,walker,level);
        contact.setMatrixAt(visible++,transform.makeRotationY(yaw).setPosition(x,base+.006,z));
      }
      stats.triangles=0;
      for(const b of batches)stats.triangles+=b.upload();
      stats.travel=travel;
      contact.instanceMatrix.needsUpdate=true;
      contact.count=visible;
      contact.visible=visible>0;
      return visible;
    },
    dispose(){
      for(const b of batches)b.dispose();
      for(const w of walkers)w?.dispose();
      contact.removeFromParent();contact.material.dispose();contact.geometry.dispose();contact.dispose();
    }
  };
}
