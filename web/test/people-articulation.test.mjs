import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Bone,Group,PerspectiveCamera,Quaternion,Vector3} from 'three';
import {createArticulation} from '../presentation/people-articulation.js';
import {createPeopleLead} from '../presentation/people-lead.js';

const xyz=bone=>bone.getWorldPosition(new Vector3());
const orientation=bone=>bone.getWorldQuaternion(new Quaternion());
const angle=(a,b,c)=>xyz(b).sub(xyz(a)).angleTo(xyz(c).sub(xyz(b)));

function fixture(size){
  const root=new Group();
  root.position.set(1,2,-1);
  root.rotation.y=.83;
  function add(parent,name,x,y,z){
    const bone=new Bone();
    bone.position.set(x,y,z).multiplyScalar(size);
    bone.name=name;
    parent.add(bone);
    return bone;
  }
  const hips=add(root,'Hips',0,.964,-.002);
  const waist=add(hips,'Spine',0,.019,-.031);
  const lumbar=add(waist,'Spine1',0,.108,.009);
  const thorax=add(lumbar,'Spine2',0,.106,-.029);
  const chest=add(thorax,'Spine3',0,.180,.001);
  const neck=add(chest,'Neck',0,.152,.020);
  add(neck,'Head',0,.059,.019);
  for(const [sign,side] of [[-1,'Right'],[1,'Left']]){
    const collar=add(chest,side+'Shoulder',sign*.025,.060,.094);
    const arm=add(collar,side+'Arm',sign*.124,-.043,-.090);
    const fore=add(arm,side+'ForeArm',sign*.024,-.296,-.024);
    const hand=add(fore,side+'Hand',sign*.059,-.253,.091);
    for(const [digit,z] of [['Index',.032],['Middle',.015],['Pinky',-.024]]){
      const base=add(hand,side+'Hand'+digit+'1',0,-.077,z);
      const phalanx=add(base,side+'Hand'+digit+'2',-sign*.015,-.038,.001);
      add(phalanx,side+'Hand'+digit+'3',-sign*.018,-.019,-.003);
    }
    const thigh=add(hips,side+'UpLeg',sign*.082,-.018,.005);
    const knee=add(thigh,side+'Leg',sign*.012,-.413,-.021);
    const foot=add(knee,side+'Foot',sign*.013,-.438,-.022);
    add(foot,side+'ToeBase',sign*.014,-.051,.132);
  }
  return {rig:createArticulation(root),get:name=>root.getObjectByName(name)};
}

test('curl, pronation and fist stay local to the chosen limb and release without drift',()=>{
  const {rig,get}=fixture(1);
  const hand=get('LeftHand'),finger=get('LeftHandMiddle3'),other=get('RightHandMiddle3');
  const rest=xyz(finger),still=xyz(other);
  const pose={side:'left',elbow:1};
  rig.update(pose);
  const wrist=xyz(hand),straight=xyz(finger),frame=orientation(hand);
  ok(angle(get('LeftArm'),get('LeftForeArm'),hand)>2.2);
  rig.update({...pose,wrist:1});
  ok(xyz(hand).distanceTo(wrist)<1e-8);
  ok(orientation(hand).angleTo(frame)>1);
  rig.update({...pose,fingers:1});
  ok(xyz(finger).distanceTo(straight)>.05);
  deepEqual(xyz(other),still);
  rig.update({side:'right',elbow:1,fingers:1,wrist:-1,tool:'mic'});
  deepEqual(xyz(other),still);
  deepEqual(xyz(finger),rest);
  rig.update({neck:1,nod:.7,spine:-1});
  ok(get('Neck').quaternion.y>0&&get('Head').quaternion.x>0&&get('Spine2').quaternion.y<0);
  rig.dispose();
  deepEqual(xyz(finger),rest);
  deepEqual(xyz(other),still);
});

test('bilateral squat follows segment lengths and preserves both toe positions and frames',()=>{
  for(const size of [.86,1.12]){
    const {rig,get}=fixture(size);
    const feet=['Left','Right'].map(side=>{
      const toe=get(side+'ToeBase');
      return {toe,point:xyz(toe),frame:orientation(toe)};
    });
    const pelvis=get('Hips'),rest=pelvis.position.clone();
    let previous=0;
    for(let i=0;i<=60;i++){
      rig.update({squat:i/60});
      const knee=angle(get('LeftUpLeg'),get('LeftLeg'),get('LeftFoot'));
      ok(knee>=previous&&knee-previous<.08);
      previous=knee;
      for(const {toe,point,frame} of feet){
        ok(xyz(toe).distanceTo(point)<1e-7);
        ok(orientation(toe).angleTo(frame)<1e-6);
      }
    }
    ok(previous>1.6&&previous<1.95);
    ok(pelvis.position.y<rest.y-.25*size);
    ok(pelvis.position.z<rest.z-.06*size);
    ok(Math.abs(feet[0].toe.rotation.x)>.07);
    rig.update({squat:1},true);
    deepEqual(pelvis.position,rest);
    rig.dispose();
  }
});

const file=process.env.THIS_3D_PEOPLE_GLB;
test('the full lead reserves the tool hand, clears the head and raises either side independently',
  {skip:!file},async t=>{
    const saved={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
    Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
    t.after(()=>Object.assign(globalThis,saved));
    const lead=await createPeopleLead(readFileSync(file));
    t.after(()=>lead.dispose());
    const camera=new PerspectiveCamera(35,1,.05,30);
    camera.position.set(-.35,1.66,1);
    const pose=options=>lead.update(camera,800,1,undefined,false,options);
    const point=name=>xyz(lead.group.getObjectByName(name));
    pose({});
    const right=point('RightHand'),foot=point('LeftToeBase');
    pose({reach:1,elbow:.5,wrist:.75,fingers:1,side:'left'});
    ok(point('LeftHand').y>point('Head').y);
    ok(point('RightHand').distanceTo(right)<1e-7);
    for(let i=0;i<=16;i++){
      pose({reach:i/16,elbow:1});
      for(const side of ['Left','Right']){
        for(const bone of ['Hand','HandMiddle1','HandThumb3'])
          ok(point(side+bone).distanceTo(point('Head'))>.15);
      }
    }
    pose({tool:'mic'});
    const grip=point('People grip');
    pose({tool:'mic',wrist:1,elbow:1,fingers:1});
    ok(point('People grip').distanceTo(grip)<1e-7);
    pose({squat:1,spine:.4,neck:.3});
    ok(point('LeftToeBase').distanceTo(foot)<1e-7);
    pose({});
    ok(point('RightHand').distanceTo(right)<1e-7);
    equal(lead.group.getObjectByName('People grip').children.length,0);
  });
