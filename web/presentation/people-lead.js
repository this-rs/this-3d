// The lead profile uses the People extension for individual strands. A
// trusted offline producer embeds one self-contained GLB with its notices.
// Keep the general-purpose SceneV2 catalogue and its crowd budgets unchanged.
import {AnimationMixer, Group, Quaternion, Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createFlesh,checkSupport} from './people-flesh.js';
import {flexures} from './people-flexure.js';
import {bindGrip} from './people-grip.js';
import {createSkin} from './people-skin.js';
import {dressLashes} from './people-lashes.js';
import {createGaze} from './people-gaze.js';
import {createFaceSun} from './people-sun.js';
import {faceResolution} from './people-face-relief.js';
import {refineBody} from './people-refine.js';
import {dressSurface,prepareFace} from './people-surface.js';
import {createPeopleHair} from './people-hair.js';

export function leadDocument(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<20||bytes.length>32*1024*1024)throw Error('Invalid People file size');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u32=i=>view.getUint32(i,true);
  if(u32(0)!==0x46546c67||u32(4)!==2||u32(8)!==bytes.length||u32(16)!==0x4e4f534a||
     u32(12)>bytes.length-28)throw Error('Expected a binary glTF 2.0 file');
  const json=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+u32(12))));
  if(json.buffers?.length!==1||json.buffers[0].uri!==undefined||
     !json.images?.every(image=>image.uri===undefined&&Number.isInteger(image.bufferView))||
     !json.skins?.some(skin=>skin.joints.length===53)||!json.meshes?.some(mesh=>mesh.extras?.this?.meches?.length)||
     !json.animations?.some(clip=>clip.name==='rest'))throw Error('Expected self-contained People lead with body, rest and hair');
  return json;
}

export function embeddedBytes(element){
  const text=atob(element.textContent.trim()),bytes=new Uint8Array(text.length);
  for(let i=0;i<text.length;i++)bytes[i]=text.charCodeAt(i);
  return bytes;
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
  // Measure each hip once on the fitted garment, before tessellation.
  const widths=[0,0];
  root.traverse(obj=>{
    if(obj.material?.name!=='leggings')return;
    const pos=obj.geometry.getAttribute('position');
    for(let i=0;i<pos.count;i++){
      const x=pos.getX(i),y=pos.getY(i),side=x>0?0:1;
      if(y>rest.y*.68&&y<rest.y*1.12)widths[side]=Math.max(widths[side],Math.abs(x));
    }
  });
  const limbs=['Left','Right'].map((side,i)=>{
    const get=part=>global.get(root.getObjectByName(side+part));
    const thigh=get('UpLeg'),shin=get('Leg'),foot=get('Foot');
    const arm=get('Arm'),forearm=get('ForeArm'),hand=get('Hand');
    const pad=rest.y+thigh.bone.position.y+shin.bone.position.y+foot.bone.position.y;
    const toe=root.getObjectByName(side+'ToeBase'),toeRest=toe?.quaternion.clone();
    const index=root.getObjectByName(side+'HandIndex1'),pinky=root.getObjectByName(side+'HandPinky1');
    const palm=index&&pinky?index.position.clone().lerp(pinky.position,.5):null;
    return {thigh,shin,foot,arm,forearm,hand,toe,toeRest,palm,width:widths[i],side:i===0?1:-1,pad,
      a:shin.bone.position.length(),b:foot.bone.position.length(),ankle:new Vector3()};
  });
  const dir=new Vector3(),pole=new Vector3(),axis=new Vector3(),turn=new Quaternion();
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
  const grip=bindGrip(root),wrist=new Vector3(),swing=new Quaternion();
  return Object.assign(function walk(matrices,soles){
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
      const limit=dir.y-Math.sqrt(Math.max(0,reach*reach-dir.x*dir.x-dir.z*dir.z));
      const sole=soles?.[side>0?1:0];
      // A hard reach limit holds the knee almost straight in late swing.
      // Blend the vertical constraints with a smooth maximum. Its positive
      // correction lowers the pelvis before full extension without moving
      // either ankle. Scale the transition by leg length and running gait.
      const width=.035*(a+b)*(sole?.run??0)*(sole?.motion??0)*(1-(sole?.swim??0));
      drop=Math.max(drop,limit)+(width>0?width*Math.log1p(Math.exp(-Math.abs(drop-limit)/width)):0);
    }
    hips.bone.position.y-=drop;
    for(const link of locals)locate(link);
    for(const {thigh,shin,foot,ankle,side,a,b,arm,forearm,hand,palm,width} of limbs){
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
      pole.set(side*.186,1.11,0).applyMatrix4(matrices[arm.joint]);
      wrist.set(side*.204,.85,0).applyMatrix4(matrices[forearm.joint]);
      const step=soles?.[side>0?1:0];
      const land=1-(step?.swim??0);
      if(width&&land){
        // Open the elbow through the low swing, then allow the hand to
        // travel back in front of the chest. Follow lateral weight shift.
        const lateral=width+side*(thigh.position.x-thigh.bone.position.x);
        const high=Math.max(0,wrist.y-hips.position.y-.035);
        const ahead=Math.max(0,wrist.z-Math.max(thigh.position.z,shin.position.z)-.145);
        const reach=land*Math.exp(-32*(high*high+ahead*ahead));
        const gap=lateral+.081-side*wrist.x;
        const open=reach*.5*(gap+Math.hypot(gap,.014));
        pole.x+=side*open*.64;
        wrist.x+=side*open;
      }
      aim(arm,forearm,pole);
      aim(forearm,hand,wrist);
      if(palm&&land){
        // A wider hip changes the forearm direction. Keep the metacarpals
        // aligned to that direction instead of bending the wrist inwards.
        axis.copy(palm).applyQuaternion(hand.rotation).normalize();
        dir.subVectors(hand.position,forearm.position).normalize();
        turn.setFromUnitVectors(axis,dir);
        hand.rotation.premultiply(swing.identity().slerp(turn,.84*land));
      }
    }
    for(const {bone,parent,rotation,rest} of locals){
      if(parent)bone.quaternion.copy(parent.rotation).invert().multiply(rotation);
      else bone.quaternion.copy(rotation);
      bone.quaternion.multiply(rest);
    }
    grip(soles);
  },{restore:grip.restore});
}

export async function createPeopleLead(bytes,options={}){
  leadDocument(bytes);
  const data=bytes.byteOffset||bytes.byteLength!==bytes.buffer.byteLength?bytes.slice().buffer:bytes.buffer;
  const gltf=await new GLTFLoader().parseAsync(data,'');
  const root=gltf.scene,group=new Group();
  group.add(root);
  const mixer=new AnimationMixer(root),walk=bindWalker(root);
  const rest=mixer.clipAction(gltf.animations.find(c=>c.name==='rest'));
  const gaze=createGaze(root,rest.getClip());
  const faceSun=createFaceSun(root),skin=createSkin(root,options);
  skin.bindExpressions(gltf.animations,mixer);
  const faceRanges=[],head=root.getObjectByName('Head');
  root.traverse(obj=>{
    if(!obj.isMesh||obj.material?.name!=='face')return;
    const g=obj.geometry,original=g.index;
    if(prepareFace(g,obj.morphTargetDictionary?.['eye-blink'])&&head)faceRanges.push({g,original});
  });
  const field={...gaze.uniforms,...faceSun.uniforms,...skin.uniforms,hippus:{value:0}};
  const view=gltf.parser.json.extras?.this?.live;
  let flesh,folds;
  if(Number.isInteger(view)){
    let bones;
    root.traverse(o=>{if(o.isSkinnedMesh&&o.material.name==='body')bones=o.skeleton.bones;});
    if(!bones)throw Error('Missing People tissue skeleton');
    const tissue=gltf.parser.json.extras.this.tissue;
    const response=Number.isInteger(tissue)?await gltf.parser.getDependency('bufferView',tissue):null;
    flesh=createFlesh(await gltf.parser.getDependency('bufferView',view),bones,response);
    field.dynamicBody=!!response;
    folds=flexures(bones);
    field.jointLoad={value:folds.load};
    field.livingBody={value:flesh.texture};
  }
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
    // GLTFLoader shares one material between the two eyeballs. The
    // opening and tear meniscus need each eye's own local orientation.
    if(obj.material.userData.this?.oeil){
      materials.add(obj.material);
      obj.material=obj.material.clone();
    }
    if(flesh&&obj.geometry.hasAttribute('_live')){
      checkSupport(obj.geometry,flesh.count);
      if(obj.material.name==='leggings'||obj.material.name==='body')refineBody(obj.geometry);
      folds.bind(obj.geometry);
    }
    dressSurface(obj,gaze.lid,field);
    if(obj.customDepthMaterial)materials.add(obj.customDepthMaterial);
    if(obj.customDistanceMaterial)materials.add(obj.customDistanceMaterial);
    const m=obj.material;
    materials.add(m);
    for(const v of Object.values(m))if(v?.isTexture)textures.add(v);
  });
  const levels=faceRanges.map(({g,original})=>faceResolution(g,original,head));
  faceRanges.length=0;
  const hair=createPeopleHair(gltf,skin.uniforms.softAge);
  await hair.ready;
  // A URL may open a paused portrait at t=0. Only crossfade subsequent
  // user changes, so the very first frame shows the selected pose.
  const initial=gltf.animations.find(c=>c.name===options.expression);
  let active=(initial?mixer.clipAction(initial):rest).play();
  function play(name){
    const clip=gltf.animations.find(c=>c.name===name);
    if(!clip)throw Error('Missing expression '+name);
    const next=mixer.clipAction(clip);
    if(next===active)return;
    active.fadeOut(.32);
    active=next.reset().fadeIn(.32).play();
  }
  function pose(avatar){
    group.position.copy(avatar.mesh.position);
    group.quaternion.copy(avatar.mesh.quaternion);
    walk(avatar.mesh.material.uniforms.joints.value,avatar.soles);
  }
  return {group,play,setSkin:skin.setSkin,shade:faceSun.shade,
    // Optional intermediate poses from a fixed-step controller. Only the
    // displayed pose rebuilds normals, uploads textures or runs the mixer.
    sampleMotion(seconds,avatar){
      pose(avatar);
      group.updateMatrixWorld(true);
      flesh?.sampleMotion(seconds,avatar);
      hair.sampleMotion?.(seconds,avatar);
    },
    update(camera,height,seconds,avatar,moving=!!avatar,exertion=avatar?.exertion){
      field.hippus.value=.063*Math.sin(seconds*2.7)+.031*Math.sin(seconds*4.32+.34);
      gaze.restore();
      walk.restore();
      mixer.setTime(seconds);
      if(avatar)pose(avatar);
      gaze.update(camera,seconds,rest.isRunning()?1-rest.getEffectiveWeight():1,moving);
      group.updateMatrixWorld(true);
      folds?.update();
      flesh?.update(seconds,avatar??(exertion?{exertion}:undefined));
      skin.update(seconds,moving);
      for(const select of levels)select(camera,height);
      hair.update(camera,height,seconds,avatar);
    },
    dispose(){
      group.removeFromParent();
      flesh?.dispose();
      faceSun.dispose();
      hair.dispose();
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      for(const resource of [...skeletons,...geometry,...materials,...textures])resource.dispose();
      for(const bitmap of new Set([...textures].map(t=>t.image)))bitmap?.close?.();
    },
  };
}
