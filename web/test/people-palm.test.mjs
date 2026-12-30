import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Bone,BufferGeometry,Float32BufferAttribute,MathUtils,Matrix4,Vector3,Vector4} from 'three';
import {bindKnuckles,palmFrames} from '../presentation/people-knuckles.js';
import {digitalFrames} from '../presentation/people-surface.js';
import {tessellatePad} from '../presentation/people-papillae.js';
import {fingerActors} from './people-fingers.metrics.mjs';

// A tilted neutral pose with unequal hands, opposed thumbs and bent
// phalanges. Distinguish the position test from the direction test by
// sampling a crease whose normal turns all the way towards the palm.
function fixture(){
  const geometry=new BufferGeometry(),bones=[],boneInverses=[],samples=[];
  const xyz=[],normals=[],indices=[],weights=[];
  const rotate=new Matrix4().makeRotationZ(.84).multiply(new Matrix4().makeRotationX(-.37));
  for(const [side,name] of ['LeftHand','RightHand'].entries()){
    const scale=side?1.12:.9;
    const wrist=new Vector3(side?-.23:.23,1,.04);
    const dorsal=new Vector3(side?-1:1,0,0),radial=new Vector3(0,0,1),forward=new Vector3(0,-1,0);
    function bone(name,p){
      const b=new Bone();b.name=name;
      bones.push(b);
      boneInverses.push(new Matrix4().setPosition(p.clone().applyMatrix4(rotate)).invert());
    }
    function add(label,p,n,covered,palm=false){
      const i=xyz.length/3;
      xyz.push(...p.clone().applyMatrix4(rotate).toArray());
      normals.push(...n.clone().transformDirection(rotate).toArray());
      indices.push(bones.length-1,0,0,0);weights.push(1,0,0,0);
      samples.push({i,side,label,covered,palm});
    }
    bone(name,wrist);
    const palm=wrist.clone().addScaledVector(forward,scale*.042).addScaledVector(radial,scale*.014);
    add('palm',palm.clone().addScaledVector(dorsal,-.018),dorsal.clone().negate(),true,true);
    add('back',palm.clone().addScaledVector(dorsal,.016),dorsal,false,true);
    add('edge',palm.clone().addScaledVector(radial,.018),radial,false,true);
    add('wrist',wrist.clone().addScaledVector(dorsal,-.018),dorsal.clone().negate(),false);
    for(const [digit,d] of ['Thumb','Index','Middle','Ring','Pinky'].entries()){
      const thumb=digit===0;
      const back=thumb?radial:dorsal;
      const origin=wrist.clone().addScaledVector(forward,scale*(thumb ? .024 : .07851))
        .addScaledVector(radial,scale*.019*(2-digit));
      for(let k=1;k<=3;k++){
        bone(name+d+k,origin);
        const axis=forward.clone().addScaledVector(back,k===1?-.22:-.92).normalize();
        const nail=back.clone().projectOnPlane(axis).normalize();
        const edge=nail.clone().cross(axis);
        const p=origin.clone().addScaledVector(axis,.009);
        if(thumb&&k===1){
          add('thenar',p.addScaledVector(dorsal,-.018),dorsal.clone().negate(),true,true);
        }else{
          const volar=nail.clone().negate(),base=p.clone().addScaledVector(nail,.007);
          add('pad',p.clone().addScaledVector(nail,-.008),volar,true);
          add('dorsal',base,nail,false);
          add('crease',base,volar,false);
          for(const sign of [-1,1]){
            const lateral=edge.clone().multiplyScalar(sign);
            add('flank',p.clone().addScaledVector(lateral,.008),lateral,false);
          }
          if(k===3)add('pole',p.clone().addScaledVector(axis,.008),axis,false);
        }
        origin.addScaledVector(axis,.022);
      }
    }
  }
  for(const [name,data,size] of [['position',xyz,3],['normal',normals,3],['skinIndex',indices,4],['skinWeight',weights,4]])
    geometry.setAttribute(name,new Float32BufferAttribute(data,size));
  geometry.setIndex([]);
  return {mesh:{geometry,skeleton:{bones,boneInverses}},samples};
}

test('volar support follows each phalanx, excludes the sides, dorsal folds and wrist',()=>{
  const {mesh,samples}=fixture();
  bindKnuckles(mesh);
  const {digitPad:pad,position}=mesh.geometry.attributes;
  const {palmAxes,palmScale}=digitalFrames(mesh);
  for(const {i,side,label,covered,palm} of samples){
    ok(covered?pad.getZ(i)>.8:pad.getZ(i)<.24,label);
    equal(pad.getW(i),Number(palm),label);
    if(label==='palm'){
      const point=new Vector4(position.getX(i),position.getY(i),position.getZ(i),1);
      const scale=side?1.12:.9;
      ok(Math.abs(palmScale.value.getComponent(side)-scale)<1e-6);
      ok(Math.abs(palmAxes.value[2*side].dot(point)-14*scale)<.001);
      ok(Math.abs(palmAxes.value[2*side+1].dot(point)-42*scale)<.001);
    }
  }
  const rest=pad.array.slice();
  for(const bone of mesh.skeleton.bones){
    bone.rotation.x=1.18;
    bone.updateMatrixWorld(true);
  }
  bindKnuckles(mesh);
  deepEqual(mesh.geometry.attributes.digitPad.array,rest);
});

test('a remote finger influence cannot carve an unprinted notch into a metacarpal',()=>{
  const {mesh,samples}=fixture();
  const {skinIndex,skinWeight}=mesh.geometry.attributes;
  for(const {i,side,label} of samples){
    const hand=side*16;
    if(label==='palm'){
      skinIndex.setXYZ(i,hand,hand+7,hand+13);
      skinWeight.setXYZ(i,.85,.075,.075);
    }
    if(label==='wrist'){
      skinIndex.setXY(i,hand,hand+1);
      skinWeight.setXY(i,.72,.28);
    }
  }
  bindKnuckles(mesh);
  const {digitPad:pad,digitChart:fold}=mesh.geometry.attributes;
  for(const {i,label} of samples){
    if(label==='palm'){
      equal(pad.getW(i),1);
      ok(pad.getZ(i)>.9);
    }
    if(label==='wrist'){
      equal(pad.getW(i),0);
      equal(fold.getY(i),0);
    }
  }
});

test('both the hand and macro patches retain the signed mask independently of their taper',()=>{
  const {mesh}=fixture();
  bindKnuckles(mesh);
  const g=mesh.geometry,src=g.attributes.digitPad;
  // A fan of triangles on one distal section with a shared interior vertex.
  const i=Array.from(g.attributes.skinIndex.array).indexOf(6)/4;
  g.setIndex([i,i+3,i+4,i,i+4,i+1,i,i+1,i+5,i,i+5,i+3]);
  src.setW(i,.35);
  for(let m=i;m<i+6;m++)g.attributes.skinIndex.setY(m,5);
  for(const id of [6,new Set([6])]){
    const {source,geometry,a,b}=tessellatePad(g,id,.65);
    const d=geometry.attributes.digitPad;
    ok(d.count>source.length);
    if(id instanceof Set)for(let m=0;m<d.count;m++){
      equal(geometry.attributes.skinIndex.getY(m),5);
      equal(geometry.attributes.skinWeight.getY(m),0);
    }
    for(const k of id instanceof Set?[0,1,2,3]:[2,3]){
      for(let m=0;m<source.length;m++)equal(d.getComponent(m,k),src.getComponent(source[m],k));
      for(let m=source.length;m<d.count;m++){
        const expected=.5*(d.getComponent(a[m],k)+d.getComponent(b[m],k));
        ok(Math.abs(d.getComponent(m,k)-expected)<1e-5);
      }
    }
    geometry.dispose();
  }
});

// Test the *render* transition, not just vertices owned by one bone.
// On active root edges the palm corner must carry the same digit frame
// as its neighbour. A disagreement inside a pure palm triangle is inert.
function checkRoots(body,hand,label){
  const {index,attributes:{skinIndex:j,normal:n,digitPad:d,position:p}}=body.geometry;
  const {id,dorsal,origin,forward,length}=hand;
  const v=new Vector3(),facing=i=>-v.fromBufferAttribute(n,i).normalize().dot(dorsal);
  const mask=i=>MathUtils.smoothstep(d.getZ(i),.575,.765);
  let bridges=0,roots=0,thenar=0,central=0;
  for(let i=0;i<j.count;i++)if(j.getX(i)===id&&facing(i)>.85){
    const t=v.fromBufferAttribute(p,i).sub(origin).dot(forward)/length;
    if(t>.65&&t<1.1){
      central++;
      ok(mask(i)>.7,label+' gap in distal palm '+i);
    }
  }
  for(let f=0;f<index.count;f+=3){
    const first=j.getX(index.getX(f))-id;
    if(first<0||first>15)continue;
    const ids=[index.getX(f),index.getX(f+1),index.getX(f+2)];
    const bones=ids.map(i=>j.getX(i)-id);
    if(bones.every(k=>k>=4&&k<=13&&k%3===1)&&bones.some(k=>k!==first)){
      bridges++;
      for(const i of ids)equal(d.getW(i),1,label+' two prints across a web');
    }
    const a=ids[bones.indexOf(0)];
    if(a===undefined)continue;
    for(const i of ids){
      const k=j.getX(i)-id;
      if(k<1||k>13||k%3!==1||d.getW(a)+d.getW(i)>=1.99)continue;
      if(facing(a)+facing(i)<=1.1||mask(a)+mask(i)<=.5)continue;
      if(k===1)thenar++;else roots++;
      equal(j.getY(a),id+k,label+' inconsistent MCP chart '+a+'→'+i);
    }
  }
  ok(roots&&thenar&&bridges&&central,label+' missing root samples');
}

const dir=process.env.THIS_3D_ANATOMY_DIR;
test('exported fingertip and palm charts exclude the dorsal shell and flanks after refinement',
  {skip:!dir},async()=>{
    for await(const {file,actor,body} of fingerActors(dir)){
      const {normal,position,skinIndex,digitPad}=body.geometry.attributes;
      const {bones,boneInverses}=body.skeleton;
      // Use the independent nail survey for each fingertip, including
      // opposed thumbs. Sample the finished mesh in its material frame.
      const regions=actor.nails.plates.map(({id,up,lateral,axis,tipM})=>
        ({id,up,lateral,axis,length:tipM}));
      for(const hand of palmFrames(body)){
        const {id,dorsal,radial,forward,length}=hand;
        checkRoots(body,hand,file+' '+bones[id].name);
        regions.push({id,up:dorsal,lateral:radial,axis:forward,length});
      }
      equal(regions.length,12,file);
      const n=new Vector3(),p=new Vector3();
      for(const {id,up,lateral,axis,length} of regions){
        const origin=new Vector3().setFromMatrixPosition(boneInverses[id].clone().invert());
        const label=file+' '+bones[id].name;
        let edge=0,back=0,centre=0,coverage=0;
        for(let i=0;i<position.count;i++){
          if(skinIndex.getX(i)!==id)continue;
          n.fromBufferAttribute(normal,i).normalize();
          const facing=-n.dot(up),side=Math.abs(n.dot(lateral));
          const mask=MathUtils.smoothstep(digitPad.getZ(i),.575,.765);
          if(facing<0||side>.88){
            if(facing<0)back++;else edge++;
            equal(mask,0,label+' lateral or dorsal vertex '+i);
          }else if(facing>.8){
            const y=p.fromBufferAttribute(position,i).sub(origin).dot(axis)/length;
            if(y>.2&&y<.85){centre++;coverage+=mask;}
          }
        }
        ok(back&&edge&&centre,label+' missing samples');
        ok(coverage/centre>.6,label+' lost the central pad');
      }
    }
  });
