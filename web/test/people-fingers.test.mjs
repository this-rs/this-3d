import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {Bone,Quaternion,Vector3} from 'three';
import {createFingers,hasFingerPose} from '../presentation/people-fingers.js';
import {fingerMeasures} from './people-fingers.metrics.mjs';

function fixture(sign){
  const hand=new Bone(),keys=['Index','Middle','Ring','Pinky','Thumb'];
  hand.name=(sign===1?'Left':'Right')+'Hand';
  for(const [k,name] of keys.entries()){
    let p=hand;
    for(let i=1;i<=3;i++){
      const b=new Bone();
      b.name=hand.name+name+i;
      b.position.set(-sign*.008,-.064/i,i===1?.02*(2-k):0);
      p.add(b);
      p=b;
    }
  }
  const get=key=>hand.getObjectByName(hand.name+key);
  const rotate=createFingers(hand,hand,new Vector3(0,0,1),sign);
  const angle=key=>get(key).quaternion.angleTo(new Quaternion());
  function pose(a){
    hand.traverse(b=>b.quaternion.identity());
    rotate(a);
  }
  return {get,pose,angle};
}

test('finger controls override the cascade and preserve segment lengths',()=>{
  equal(hasFingerPose({digits:{index:NaN,middle:-1}}),false);
  ok(hasFingerPose({digits:{ring:.2}}));
  const right=fixture(-1),left=fixture(1);
  for(const {get,pose,angle} of [right,left]){
    const length=get('Index3').position.length();
    pose({fingers:.4});
    ok(angle('Pinky1')>angle('Index1'));
    ok(angle('Middle2')>angle('Middle3'));
    pose({fingers:.55,digits:{index:0,ring:1}});
    equal(angle('Index2'),0);
    ok(angle('Ring2')>1&&angle('Middle2')<1);
    pose({digits:{pinky:1}});
    equal(angle('Middle1'),0);
    equal(angle('Thumb1'),0);
    ok(angle('Pinky3')>.55);
    pose({pinch:1});
    ok(angle('Thumb3')>.8&&angle('Index2')>.8);
    equal(angle('Pinky1'),0);
    ok(angle('Index3')<angle('Index2'));
    for(let i=0;i<30;i++)pose({fingers:1,pinch:i/29});
    equal(get('Index3').position.length(),length);
  }
  for(const k of ['Thumb1','Thumb2','Thumb3','Index1','Index2','Index3']){
    const {x,y,z,w}=right.get(k).quaternion;
    const mirrored=left.get(k).quaternion;
    ok(mirrored.angleTo(new Quaternion(x,-y,-z,w))<1e-6);
  }
  left.pose({});
  deepEqual(left.get('Index1').quaternion.toArray(),[0,0,0,1]);
});

const dir=process.env.THIS_3D_ANATOMY_DIR;
test('native hands clear the thumb and palm during closure, opposition and lifting both tools',
  {skip:!dir},async()=>{
    let n=0;
    for await(const row of fingerMeasures(dir,8)){
      n++;
      const detail=JSON.stringify(row);
      ok(row.triangles>1000&&row.compressed<row.triangles*.006&&row.stretched<row.triangles*.008,detail);
      equal(row.crossings,0,detail);
      if(row.name==='pinch'&&row.t===0)ok(row.padMm>.04&&row.padMm<2,detail);
      if(row.gaps)ok(row.gaps.every(d=>d>=0&&d<=2),detail);
    }
    ok(n>=60);
  });
