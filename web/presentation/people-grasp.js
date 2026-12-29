// The tool socket is expressed in the palm of the actual 53-joint People
// rig. A raised arm solves in the character's frame, not camera space.
import {CylinderGeometry,Group,MathUtils,Matrix4,Mesh,MeshStandardMaterial,
  Quaternion,SphereGeometry,SpotLight,Vector3} from 'three';

import {fitHandle} from './people-fingers.js';
import {girdle} from './people-shoulder.js';

const {clamp,smoothstep}=MathUtils;
const v=(x=0,y=0,z=0)=>new Vector3(x,y,z);

export function toolMass(kind,kg){
  const nominal=kind==='mic'?.32:kind==='lamp'?.48:kind==='weight'?4:0;
  return nominal&&Number.isFinite(kg)?clamp(kg,0,12):nominal;
}

function instrument(kind){
  const root=new Group();
  root.name=kind;
  const metal=new MeshStandardMaterial({color:0x39464d,metalness:.85,roughness:.28});
  const rubber=new MeshStandardMaterial({color:0x202426,roughness:.76});
  const trim=new MeshStandardMaterial({color:0xc79555,metalness:.72,roughness:.31});
  const led=new MeshStandardMaterial({color:0xc0e2e8,roughness:.18});
  function part(geometry,material,y,z=0){
    const mesh=new Mesh(geometry,material);
    mesh.castShadow=mesh.receiveShadow=true;
    mesh.position.set(0,y,z);
    root.add(mesh);
    return mesh;
  }
  const cylinder=(bottom,top,h,y,m)=>part(new CylinderGeometry(top,bottom,h,28),m,y);
  cylinder(.013,.016,.159,-.008,rubber);
  cylinder(.0136,.0136,.007,-.087,metal);
  cylinder(.016,.016,.012,.066,metal);
  for(const y of [-.08,.06,.073])cylinder(y<0?.0136:.0162,y<0?.0136:.0162,.0023,y,trim);
  let light,button;
  const discs=[];
  if(kind==='weight'){
    // Hammer curl. Each pair of plates is centred about the same point
    // on the handle so a mass adjustment does not move its centre.
    for(const side of [-1,1]){
      cylinder(.024,.024,.009,side*.084-.008,metal);
      const stack=new Group();
      stack.position.y=side*.088-.008;
      if(side<0)stack.rotation.x=Math.PI;
      root.add(stack);
      discs.push(stack);
      const rim=(bottom,top,h,y,m)=>stack.add(cylinder(bottom,top,h,y,m));
      rim(.046,.051,.005,.0025,rubber);
      rim(.051,.051,.033,.0215,rubber);
      rim(.0511,.0511,.002,.031,trim);
      rim(.051,.046,.005,.0405,rubber);
      rim(.037,.037,.001,.043,metal);
      rim(.017,.015,.006,.046,trim);
      rim(.011,.011,.002,.05,metal);
    }
  }else if(kind==='mic'){
    cylinder(.016,.021,.022,.085,metal);
    const head=part(new SphereGeometry(.027,32,28),metal.clone(),.109);
    head.scale.y=1.12;
    // The interlaced wires of the grille fade at sub-pixel coverage.
    head.material.onBeforeCompile=shader=>{
      shader.vertexShader='varying vec2 grille;\n'+shader.vertexShader.replace(
        '#include <begin_vertex>','$&\ngrille=uv*vec2(102.,54.);');
      shader.fragmentShader='varying vec2 grille;\n'+shader.fragmentShader.replace(
        '#include <color_fragment>',`$&
        vec2 wire=sin(grille*6.283185);
        float coverage=max(fwidth(grille.x),fwidth(grille.y));
        diffuseColor.rgb*=mix(.24+1.4*smoothstep(-.4,.74,max(wire.x,wire.y)),.92,smoothstep(.15,.55,coverage));`);
    };
    cylinder(.0275,.0275,.002,.111,rubber);
    part(new SphereGeometry(.0025,10,8),led,.067,.015);
  }else{
    cylinder(.017,.018,.052,.098,metal);
    for(let i=0;i<5;i++)cylinder(.019,.019,.002,.076+i*.004,rubber);
    button=cylinder(.011,.011,.006,.126,trim);
    part(new CylinderGeometry(.019,.019,.02,32),trim,.104,.017).rotation.x=Math.PI/2;
    part(new CylinderGeometry(.015,.015,.003,32),led,.104,.028).rotation.x=Math.PI/2;
    light=new SpotLight(0xffefd7,0,9,.315,.68,2);
    light.position.set(0,.104,.034);
    light.target.position.set(0,.008,1);
    root.add(light,light.target);
  }
  return {root,activate(power,kg){
    const scale=Math.cbrt(Math.max(.12,kg/4));
    for(const disc of discs)disc.scale.setScalar(scale);
    led.emissive.setHex(kind==='mic'?0x3ee2a3:0xffe6bc);
    led.emissiveIntensity=power*(light?5:1);
    if(light){
      light.intensity=power*26;
      button.position.y=.126-.0016*power;
    }
  },dispose(){
    root.removeFromParent();
    const materials=new Set();
    root.traverse(o=>{if(o.isMesh){o.geometry.dispose();materials.add(o.material);}});
    for(const m of materials)m.dispose();
    light?.dispose();
  }};
}

// Plane of the elbow is selected with a pole on the outside of the ribs.
// Clamp the requested wrist to the annulus reachable by the two bones.
export function solveElbow(shoulder,wrist,a,b,elbow,dir){
  dir.subVectors(wrist,shoulder);
  const length=clamp(dir.length(),Math.abs(a-b)+.004,a+b-.002);
  if(dir.lengthSq()<1e-10)dir.set(0,-1,0);
  dir.normalize();
  const projection=(a*a+length*length-b*b)/(2*length);
  wrist.copy(shoulder).addScaledVector(dir,length);
  elbow.set(-.58,-1,-.28);
  elbow.addScaledVector(dir,-elbow.dot(dir));
  if(elbow.lengthSq()<1e-8)elbow.set(0,0,1).cross(dir);
  return elbow.setLength(Math.sqrt(Math.max(0,a*a-projection*projection)))
    .addScaledVector(dir,projection).add(shoulder);
}

export function createGrasp(root){
  const get=n=>root.getObjectByName('Right'+n);
  const arm=get('Arm'),fore=get('ForeArm'),hand=get('Hand'),head=root.getObjectByName('Head');
  const index=get('HandIndex1'),pinky=get('HandPinky1'),middle=get('HandMiddle1');
  if(!arm||!fore||!hand||!head||!index||!pinky||!middle)
    return {restore(){},update(){},dispose(){}};
  const socket=new Group();
  socket.name='People grip';
  const along=middle.position.clone().normalize();
  const up=v().subVectors(index.position,pinky.position);
  up.addScaledVector(along,-up.dot(along)).normalize();
  const inward=v().crossVectors(up,along).normalize();
  // Fit the tapered 26–32 mm handle against the skinned finger pads.
  // Offset, rake and joint angles were solved together in the bind pose.
  socket.position.copy(index.position).lerp(pinky.position,.5)
    .addScaledVector(inward,.03041).addScaledVector(along,.00269);
  socket.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(inward,up,along));
  socket.rotateX(.228);
  hand.add(socket);
  const chains=[],thumb=[v(-.135,.637,.759),v(.291,.827,-.480),v(.7,-.5,-.35)];
  for(const [name,angles] of Object.entries({
    Index:[.244,1.113,.287],Middle:[.483,.826,.682],Ring:[.326,.713,.567],Pinky:[.059,.496,.717],
    Thumb:[.321,.415,.558],
  })){
    const chain=[];
    for(let i=0;i<3;i++){
      const bone=get('Hand'+name+(i+1));
      if(!bone)continue;
      const axis=name==='Thumb'?thumb[i].normalize():up;
      const rate=name==='Thumb'?(i===0?-1:0):[1,.74,.36][i];
      chain.push({bone,angle:angles[i],rate,axis,turn:new Quaternion().setFromAxisAngle(axis,angles[i])});
    }
    if(chain.length)chains.push(chain);
  }
  const fingers=chains.flat();
  let fitted=false;
  const collar=get('Shoulder');
  const saved=[arm,fore,hand,...(collar?[collar]:[]),...fingers.map(f=>f.bone)].map(bone=>({bone,raw:new Quaternion()}));
  const shoulder=v(),wrist=v(),elbow=v(),dir=v(),axis=v(),pole=v(),target=v(),top=v(),forward=v();
  const frame=new Matrix4(),turn=new Quaternion(),rotation=new Quaternion(),held=new Quaternion();
  const parent=new Quaternion(),inverse=new Quaternion(),bind=socket.quaternion.clone().invert();
  let active,posed=false;
  function restore(){
    if(!posed)return;
    for(const {bone,raw} of saved)bone.quaternion.copy(raw);
    posed=false;
  }
  function toRoot(bone,point){
    return root.worldToLocal(bone.getWorldPosition(point));
  }
  function orient(bone,child,start,end,amount){
    parent.copy(inverse).multiply(bone.parent.getWorldQuaternion(rotation));
    rotation.copy(parent).multiply(bone.quaternion);
    axis.copy(child.position).normalize().applyQuaternion(rotation);
    turn.setFromUnitVectors(axis,dir.subVectors(end,start).normalize());
    rotation.premultiply(turn).premultiply(parent.invert());
    bone.quaternion.slerp(rotation,amount);
  }
  function update(seconds,{tool=null,lift=1,power=false,massKg}={}){
    restore();
    if(active?.root.name!==tool){
      active?.dispose();
      active=undefined;
      if(toolMass(tool)>0){
        active=instrument(tool);
        socket.add(active.root);
      }
    }
    if(!active)return;
    for(const {bone,raw} of saved)raw.copy(bone.quaternion);
    posed=true;
    const t=clamp(lift,0,1),mic=tool==='mic';
    active.activate(Number(power)*smoothstep(t,.66,.94),toolMass(tool,massKg));
    if(!fitted){
      fitHandle(root,hand,socket,inward,chains);
      for(const {bone,raw} of saved)bone.quaternion.copy(raw);
      fitted=true;
    }
    for(const {bone,turn} of fingers)bone.quaternion.multiply(turn);
    if(t===0)return;
    inverse.copy(root.getWorldQuaternion(rotation)).invert();
    toRoot(arm,shoulder);
    toRoot(head,target);
    // Keep the grille below the lips. The lamp, by contrast, aims out
    // of the portrait, over the ground ahead of the character.
    if(mic){
      top.set(.26,.425,-.87);
      forward.set(.48,.84,.28);
      target.add(pole.set(-.067,-.104,.285));
    }else{
      top.set(.035,.997,.045);
      forward.set(tool==='weight'?0:.16*Math.sin(seconds*1.52),-.09,1);
      target.copy(shoulder).add(tool==='weight'?pole.set(-.092,-.155,.30):pole.set(-.045,-.225,.465));
    }
    top.normalize();
    forward.addScaledVector(top,-forward.dot(top)).normalize();
    held.setFromRotationMatrix(frame.makeBasis(axis.crossVectors(top,forward),top,forward)).multiply(bind);
    wrist.copy(target).sub(axis.copy(socket.position).applyQuaternion(held));
    const a=fore.position.length(),b=hand.position.length();
    if(collar){
      // A first pass estimates the shoulder excursion. Solve again from
      // the moving socket without moving the target along with the chest.
      solveElbow(shoulder,pole.copy(wrist),a,b,elbow,dir);
      parent.copy(inverse).multiply(collar.parent.getWorldQuaternion(rotation));
      dir.subVectors(elbow,shoulder).normalize().applyQuaternion(parent.invert());
      girdle(turn,-1,Math.acos(clamp(-dir.y,-1,1)),dir.z,t);
      rotation.copy(collar.quaternion);
      collar.quaternion.premultiply(turn);
      arm.quaternion.premultiply(parent.copy(collar.quaternion).invert().multiply(rotation));
      toRoot(arm,shoulder);
    }
    solveElbow(shoulder,wrist,a,b,elbow,dir);
    orient(arm,fore,shoulder,elbow,t);
    orient(fore,hand,elbow,wrist,t);
    parent.copy(inverse).multiply(fore.getWorldQuaternion(rotation));
    hand.quaternion.slerp(parent.invert().multiply(held),t);
    // Keep the handle aligned with the forearm during the lift. The
    // endpoints retain the author's orientation and full IK precision.
    dir.copy(along).applyQuaternion(hand.quaternion);
    axis.copy(hand.position).normalize();
    const bend=axis.angleTo(dir);
    if(bend>.24){
      const limit=.24+.11*Math.tanh((bend-.24)/.11);
      const weight=smoothstep(t,0,.2)*(1-smoothstep(t,.8,1));
      turn.setFromUnitVectors(dir,axis).slerp(rotation.identity(),1-weight*(1-limit/bend));
      hand.quaternion.premultiply(turn);
    }
  }
  return {socket,restore,update,dispose(){restore();active?.dispose();active=undefined;socket.removeFromParent();}};
}
