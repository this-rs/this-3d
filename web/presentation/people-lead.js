// The lead profile uses the People extension for individual strands. A
// trusted offline producer embeds one self-contained GLB with its notices.
// Keep the general-purpose SceneV2 catalogue and its crowd budgets unchanged.
import {AnimationClip,AnimationMixer, Group, Quaternion, Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {bindAnatomy} from './people-live.js';
import {createSkin} from './people-skin.js';
import {dressLashes} from './people-lashes.js';
import {createPosture} from './people-posture.js';
import {createArticulation} from './people-articulation.js';
import {createSpeech} from './people-speech.js';
import {createGrasp} from './people-grasp.js';
import {createExpressions} from './people-expressions.js';
import {addExpressionShapes} from './people-expression-shapes.js';
import {createGaze} from './people-gaze.js';
import {createFaceSun} from './people-sun.js';
import {dressSurface} from './people-surface.js';
import {createPapillae} from './people-papillae.js';
import {createNails} from './people-nails.js';
import {createPeopleHair} from './people-hair.js';

export function leadDocument(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<20||bytes.length>32*1024*1024)throw Error('Invalid People file size');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u32=i=>view.getUint32(i,true);
  if(u32(0)!==0x46546c67||u32(4)!==2||u32(8)!==bytes.length||u32(16)!==0x4e4f534a||
     u32(12)>bytes.length-28)throw Error('Expected a binary glTF 2.0 file');
  const json=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+u32(12))));
  // A bald Lead has no strand mesh. Its extra facial channels distinguish
  // the offline export from the compact Scene profile (catalogue only).
  const head=json.meshes?.some(mesh=>mesh.extras?.this?.meches?.length||
    mesh.primitives?.some(p=>p.extras?.this?.expressions&&json.materials?.[p.material]?.name==='face'));
  if(json.buffers?.length!==1||json.buffers[0].uri!==undefined||
     !json.images?.every(image=>image.uri===undefined&&Number.isInteger(image.bufferView))||
     !json.skins?.some(skin=>skin.joints.length===53)||!head||
     !json.animations?.some(clip=>clip.name==='rest'))throw Error('Expected self-contained People lead with body, rest and head');
  return json;
}

export function embeddedBytes(element){
  const text=atob(element.textContent.trim()),bytes=new Uint8Array(text.length);
  for(let i=0;i<text.length;i++)bytes[i]=text.charCodeAt(i);
  return bytes;
}

// Share compiled code. Each person owns independent working memory.
export async function embeddedAnatomy(){
  const kernel=document.getElementById('people-solver');
  if(!kernel)return ()=>undefined;
  const wasm=await WebAssembly.compile(embeddedBytes(kernel));
  return i=>{
    const body=document.getElementById('people-anatomy-'+i);
    if(!body)throw Error('Missing People Live body '+i);
    return {wasm,data:embeddedBytes(body)};
  };
}

// Matching the frame of the walker, not the shape of the walker. Skin
// matrices are global rotations about the joints of the reference body.
// Express them in the parent's frame, preserving the person's bone lengths.
const links=[
  ['Hips',0],['Spine',0],['Spine1',15],['Spine2',16],['Spine3',1],['Neck',1],['Head',2],
  ...['Left','Right'].flatMap((side,i)=>{
    const leg=i===0?9:3;
    return [[side+'Shoulder',1],[side+'Arm',leg+3],[side+'ForeArm',leg+4],[side+'Hand',leg+5],
      [side+'UpLeg',leg],[side+'Leg',leg+1],[side+'Foot',leg+2]];
  }),
];

export function bindWalker(root){
  const global=new Map(),locals=links.map(([name,joint])=>{
    const bone=root.getObjectByName(name);
    if(!bone)throw Error('Missing People joint '+name);
    const link={bone,joint,parent:global.get(bone.parent),rotation:new Quaternion(),
      position:new Vector3(),rest:bone.quaternion.clone()};
    global.set(bone,link);
    return link;
  });
  const hips=locals[0],rest=hips.bone.position.clone(),centre=new Vector3(0,.93,0);
  const limbs=['Left','Right'].map((side,i)=>{
    const get=part=>global.get(root.getObjectByName(side+part));
    const thigh=get('UpLeg'),shin=get('Leg'),foot=get('Foot');
    const arm=get('Arm'),forearm=get('ForeArm'),hand=get('Hand');
    // Shoulder of the reference 1.72 m runner in pelvis space. Retarget
    // deviations from the calibrated rig before solving both arm lengths.
    const delta=new Vector3(i===0?-.149:.149,-.430,.046);
    for(let link=arm;link!==hips;link=link.parent)delta.add(link.bone.position);
    const pad=rest.y+thigh.bone.position.y+shin.bone.position.y+foot.bone.position.y;
    const toe=root.getObjectByName(side+'ToeBase'),toeRest=toe?.quaternion.clone();
    return {thigh,shin,foot,arm,forearm,hand,toe,toeRest,side:i===0?1:-1,pad,
      a:shin.bone.position.length(),b:foot.bone.position.length(),ankle:new Vector3(),
      delta,upper:forearm.bone.position.length()-.298,lower:hand.bone.position.length()-.275};
  });
  const dir=new Vector3(),pole=new Vector3(),axis=new Vector3(),turn=new Quaternion(),offset=new Vector3();
  function locate(link){
    const {parent,position,bone}=link;
    if(parent)position.copy(bone.position).applyQuaternion(parent.rotation).add(parent.position);
    else position.copy(bone.position);
  }
  // Swing the authored link onto its target, keeping the source twist. The
  // People forearm already bends forward and outward in its bind pose.
  function aim(link,child,target){
    axis.copy(child.bone.position).applyQuaternion(link.rotation).normalize();
    dir.subVectors(target,link.position).normalize();
    link.rotation.premultiply(turn.setFromUnitVectors(axis,dir));
    locate(child);
  }
  return (matrices,soles)=>{
    hips.bone.position.copy(centre).applyMatrix4(matrices[0]).sub(centre).add(rest);
    for(const link of locals)link.rotation.setFromRotationMatrix(matrices[link.joint]);
    let drop=0;
    for(const {thigh,foot,ankle,side,pad,a,b,toe,toeRest} of limbs){
      // At push-off the metatarsal rolls over the ball. Counter-rotate
      // the articulated toe by the roll relative to the terrain, keeping
      // both the support plane and the ball fixed on a sloping path.
      const bend=Math.min(.95,Math.max(0,soles?.[side>0?1:0]?.pitchDelta??0));
      if(toe){
        toe.quaternion.copy(toeRest).multiply(turn.setFromAxisAngle(axis.set(1,0,0),-bend));
        const height=pad+toe.position.y;
        ankle.set(side*.102-toe.position.x,height*Math.cos(bend)-toe.position.y,
          .175-toe.position.z-height*Math.sin(bend));
      }else ankle.set(side*.094,pad,.02);
      ankle.applyMatrix4(matrices[foot.joint]);
      dir.copy(thigh.bone.position).applyQuaternion(hips.rotation).add(hips.bone.position).sub(ankle);
      const reach=a+b-.001;
      drop=Math.max(drop,dir.y-Math.sqrt(Math.max(0,reach*reach-dir.x*dir.x-dir.z*dir.z)));
    }
    hips.bone.position.y-=drop;
    for(const link of locals)locate(link);
    for(const {thigh,shin,foot,ankle,side,a,b,arm,forearm,hand,delta,upper,lower} of limbs){
      // Solve the two rigid lengths using the walker's knee plane. The
      // averaged forward axes keep the knee facing out through full stride.
      axis.subVectors(ankle,thigh.position);
      const span=Math.max(.0001,axis.length());
      axis.divideScalar(span);
      const along=(a*a-b*b+span*span)/(2*span);
      pole.setFromMatrixColumn(matrices[thigh.joint],2)
        .add(dir.setFromMatrixColumn(matrices[shin.joint],2));
      pole.addScaledVector(axis,-pole.dot(axis)).setLength(Math.sqrt(Math.max(0,a*a-along*along)));
      pole.addScaledVector(axis,along).add(thigh.position);
      aim(thigh,shin,pole);
      aim(shin,foot,ankle);
      // Transfer the arm swing along the source directions. Apply the
      // hip height correction vertically, even on a leaning runner.
      offset.copy(delta).applyQuaternion(arm.parent.rotation);
      offset.y+=rest.y-.964;
      offset.add(dir.set(0,-upper,0).applyQuaternion(arm.rotation));
      aim(arm,forearm,pole.set(side*.186,1.11,0).applyMatrix4(matrices[arm.joint]).add(offset));
      offset.add(dir.set(0,-lower,0).applyQuaternion(forearm.rotation));
      pole.set(side*.204,.85,0).applyMatrix4(matrices[forearm.joint]).add(offset);
      aim(forearm,hand,pole);
    }
    for(const {bone,parent,rotation,rest} of locals){
      if(parent)bone.quaternion.copy(parent.rotation).invert().multiply(rotation);
      else bone.quaternion.copy(rotation);
      bone.quaternion.multiply(rest);
    }
  };
}

export async function createPeopleLead(bytes,options={}){
  leadDocument(bytes);
  const data=bytes.byteOffset||bytes.byteLength!==bytes.buffer.byteLength?Uint8Array.from(bytes).buffer:bytes.buffer;
  return createPeopleRig(await new GLTFLoader().parseAsync(data,''),options);
}

// The two import paths differ in their trust and resource limits. From
// here on the same anatomical overlays operate on the decoded skeleton.
export async function createPeopleRig(gltf,options={}){
  const root=gltf.scene,group=new Group();
  group.add(root);
  const mixer=new AnimationMixer(root),walk=bindWalker(root);
  await addExpressionShapes(gltf);
  const rest=gltf.animations.find(c=>c.name==='rest');
  // Keep the entire living skeleton running. Expressions operate on
  // facial channels, never replacing the walk, eye or breathing clocks.
  const tracks=rest.tracks.filter(t=>!t.name.endsWith('.morphTargetInfluences'));
  mixer.clipAction(new AnimationClip('base',rest.duration,tracks)).play();
  const expressions=createExpressions(root,gltf.animations,options.expression);
  const gaze=createGaze(root,rest);
  const faceSun=createFaceSun(root),skin=createSkin(root,options);
  const field={...faceSun.uniforms,...skin.uniforms};
  const geometry=new Set(),materials=new Set(),textures=new Set(),skeletons=new Set();
  root.traverse(obj=>{
    if(!obj.isMesh)return;
    obj.frustumCulled=false;
    obj.castShadow=obj.receiveShadow=true;
    obj.renderOrder=-4;
    geometry.add(obj.geometry);
    if(obj.skeleton)skeletons.add(obj.skeleton);
    // Lashes and brows are strands on the skinned face, distinct from
    // the head ribbons. Preserve subpixel coverage around the eyelids.
    if(obj.isSkinnedMesh&&obj.material.name==='hair'){
      materials.add(obj.material);
      const lash=obj.material.clone();
      Object.assign(lash,{alphaTest:.04,opacity:.78,transparent:true,depthWrite:false,forceSinglePass:true});
      obj.material=lash;
      dressLashes(obj,lash,field);
      obj.castShadow=false;
    }
    dressSurface(obj,gaze.lid,field,skin.profile);
    if(obj.customDepthMaterial)materials.add(obj.customDepthMaterial);
    if(obj.customDistanceMaterial)materials.add(obj.customDistanceMaterial);
    const m=obj.material;
    materials.add(m);
    for(const v of Object.values(m))if(v?.isTexture)textures.add(v);
  });
  const hair=createPeopleHair(gltf,skin.uniforms.softAge,
    options.hairDetail?.seed===skin.profile.seed?options.hairDetail?.groups:undefined);
  await hair.ready;
  const posture=createPosture(root,{native:!!options.anatomy,redistribute:options.redistribute});
  const articulation=createArticulation(root);
  const anatomy=options.anatomy?bindAnatomy(gltf,options.anatomy):undefined;
  const nails=createNails(root,skin.profile);
  const papillae=createPapillae(root);
  const speech=createSpeech(root,gltf.animations),grasp=createGrasp(root);
  return {group,nails,papillae,profile:skin.profile,loads:anatomy?.loads,volume:anatomy?.volume,movement:anatomy?.movement,contacts:anatomy?.contacts,
    anatomyPoints:anatomy?.count??0,play:expressions.play,setSkin:skin.setSkin,shade:faceSun.shade,
    expressions:gltf.animations.map(clip=>clip.name),
    update(camera,height,seconds,avatar,moving=!!avatar,performance={}){
      // Undo the preceding overlays in reverse order. Three skips equal
      // samples, especially on held expressions and while paused.
      speech.restore();
      gaze.restore();
      grasp.restore();
      expressions.restore();
      articulation.restore();
      posture.restore();
      mixer.setTime(seconds);
      if(avatar){
        group.position.copy(avatar.mesh.position);
        group.quaternion.copy(avatar.mesh.quaternion);
        walk(avatar.mesh.material.uniforms.joints.value,avatar.soles);
      }
      posture.update(seconds,avatar?.mesh.material.uniforms.breathing?.value.y??moving,performance.breath,
        performance.tool?0:performance.reach,performance.side);
      articulation.update(performance,moving,avatar);
      const {held,focus}=expressions.update(seconds,moving);
      grasp.update(seconds,performance);
      gaze.update(camera,seconds,held,moving,focus);
      speech.update(seconds,performance);
      group.updateMatrixWorld(true);
      anatomy?.update(seconds,performance.tissueInterval,performance,grasp.socket);
      const loads=anatomy?.loads();
      // The follow camera is positioned from the freshly seated plate.
      // Its previous position may belong to a different actor, even
      // outside the nail LOD. A paused scene gets only one update.
      nails?.update(performance.deferPadCamera ? null : camera,seconds,loads,performance);
      skin.update(seconds,moving,loads);
      if(!performance.deferPadCamera)papillae?.update(camera,height);
      hair.update(camera,height,seconds);
    },
    dispose(){
      group.removeFromParent();
      faceSun.dispose();
      papillae?.dispose();
      nails?.dispose();
      grasp.dispose();
      anatomy?.dispose();
      articulation.dispose();
      posture.dispose();
      speech.dispose();
      hair.dispose();
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      for(const resource of [...skeletons,...geometry,...materials,...textures])resource.dispose();
      for(const bitmap of new Set([...textures].map(t=>t.image)))bitmap?.close?.();
    },
  };
}
