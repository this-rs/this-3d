// A visible walker owns its own gait and foot history. A single scratch
// skeleton per admitted design packs poses into an instanced bone palette.
import * as T from 'three';
import {MeshoptSimplifier} from 'three/addons/libs/meshopt_simplifier.module.js';
import {bindWalker} from '../../presentation/people-lead.js';
import {daylightGLSL} from '../../src/daylight.js';
import {treeAirGLSL,treeAirUniforms} from './landscape-light.js';
import {sunMapGLSL} from './sun-map.js';
import {createAvatar} from './avatar.js';
import {crowdPose} from './sidewalk.js';

const vertex=treeAirGLSL+/* glsl */`
uniform highp sampler2D bones;
uniform int rigid;
attribute vec4 weights,indices;
attribute vec3 dye;
varying vec3 site,face,air,scatter,cloth;
varying vec2 coord;
mat4 joint(float id){
  int i=int(id)*4;
  return mat4(texelFetch(bones,ivec2(i,gl_InstanceID),0),
    texelFetch(bones,ivec2(i+1,gl_InstanceID),0),
    texelFetch(bones,ivec2(i+2,gl_InstanceID),0),
    texelFetch(bones,ivec2(i+3,gl_InstanceID),0));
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
void main(){
  vec3 base=cloth;
  #ifdef MAP
    vec4 texel=texture2D(sheet,coord);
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

// Compact walkers do not run the near-field textile solver. Allow for
// the lost thickness when a coarse outer panel spans the hip or armpit.
// The overlap comes from the fitted waistband, in this body's bind space.
function fitOuterPanel(shape,waist,material){
  if(!(waist>0))return;
  const knit=material==='sweater'||material==='jacket';
  const p=shape.attributes.position.clone(),n=shape.attributes.normal;
  const scale=T.MathUtils.clamp(waist,.75,1.3);
  const v=new T.Vector3(),out=new T.Vector3();
  for(let i=0;i<p.count;i++){
    v.fromBufferAttribute(p,i);
    out.fromBufferAttribute(n,i).normalize();
    const lap=1-T.MathUtils.smoothstep(v.y,waist-.04*scale,waist+.12*scale);
    const allowance=scale*(knit?.0035+.0035*lap:.0015+.002*lap);
    v.addScaledVector(out,allowance);
    p.setXYZ(i,v.x,v.y,v.z);
  }
  shape.setAttribute('position',p);
}

function batch(actor,capacity,{scene,sun,sunMap,light}){
  let skeleton,waist=0;
  const pieces=[];
  actor.group.traverse(o=>{
    if(o.isSkinnedMesh&&o.material.name==='body')skeleton=o.skeleton;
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
      fitOuterPanel(shape,waist,m.name);
    }
    if(m.map)defines.MAP=1;
    const material=new T.ShaderMaterial({vertexShader:vertex,fragmentShader:fragment,
      defines,side:m.side,uniforms:{...uniforms,sheet:{value:m.map}}});
    material.defaultAttributeValues.dye=[1,1,1];
    const mesh=new T.InstancedMesh(shape,material,capacity);
    mesh.name='People crowd '+m.name;
    mesh.frustumCulled=false;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    mesh.visible=false;
    scene.add(mesh);
    pieces.push(mesh);
  });
  let count=0;
  return {
    add(slot,avatar){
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
      if(count)palette.needsUpdate=true;
      count=0;
      return triangles;
    },
    dispose(){
      for(const p of pieces){
        p.removeFromParent();p.material.dispose();p.geometry.dispose();p.dispose();
      }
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
  const transform=new T.Matrix4();
  return {
    draw(time,camera,frustum,active,stats){
      let visible=0,travel=0;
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
        batches[(slot.id+Math.floor(slot.phase*3))%batches.length].add(slot,walker);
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
