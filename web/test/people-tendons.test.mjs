import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {Bone,Vector3} from 'three';
import {createFingers} from '../presentation/people-fingers.js';
import {handEffort,setHandResistance} from '../presentation/people-tendons.js';

const names=['Thumb','Index','Middle','Ring','Pinky'];
function rig(sign=1,scale=1){
  const wrist=new Bone();
  wrist.name=sign>0?'LeftHand':'RightHand';
  const lengths=[[40,31,32],[82,36,23],[79,41,26],[74,37,25],[71,29,19]];
  const joints=names.map((name,i)=>{
    let parent=wrist;
    return lengths[i].map((length,j)=>{
      const b=new Bone();
      b.name=wrist.name+name+(j+1);
      b.position.set(0,-length*.001*scale,0);
      parent.add(b);
      return parent=b;
    });
  });
  const control=createFingers(wrist,wrist,new Vector3(0,0,1),sign);
  const pose=action=>{
    wrist.traverse(b=>b.quaternion.identity());
    control(action);
    return structuredClone(handEffort(wrist));
  };
  return {wrist,joints,pose};
}

test('pad resistance feeds back into the articulated chain, on just the loaded digit',()=>{
  for(const sign of [-1,1])for(const scale of [.79,1,1.14]){
    const {wrist,joints,pose}=rig(sign,scale);
    const free=pose({squeeze:.56});
    const angle=joints[1][1].quaternion.clone();
    setHandResistance(wrist,[0,.8,0,0,0]);
    const loaded=pose({squeeze:.56});
    ok(angle.angleTo(joints[1][1].quaternion)>.005);
    for(const i of [0,2,3,4])deepEqual(loaded[i],free[i]);
    const a=free[1],b=loaded[1];
    ok(b.angles[1]<a.angles[1]&&b.angles[2]<a.angles[2]);
    ok(b.flexor>a.flexor&&b.intrinsic>a.intrinsic&&b.extensor>a.extensor);
    ok(b.tensionN[0]>a.tensionN[0]&&b.tensionN[1]>a.tensionN[1]);
    ok(b.excursionMm[0]<a.excursionMm[0]);
    deepEqual(pose({squeeze:.56}),free);
  }
});

test('both hands recruit all tendons at a fitted stop without moving any phalanx',()=>{
  const left=rig(),right=rig(-1);
  const free=left.pose({squeeze:1});
  const turns=left.joints.flat().map(b=>b.quaternion.toArray());
  const loaded=[left,right].map(({wrist,pose})=>{
    pose({squeeze:1});
    setHandResistance(wrist,[1,1,1,1,1]);
    return pose({squeeze:1});
  });
  deepEqual(loaded[0],loaded[1]);
  deepEqual(left.joints.flat().map(b=>b.quaternion.toArray()),turns);
  for(const [i,d] of loaded[0].entries()){
    deepEqual(d.angles,free[i].angles);
    ok(d.ligament>0&&d.ligament<=1);
    for(let k=0;k<4;k++)ok(d.tensionN[k]>free[i].tensionN[k]);
    ok(d.excursionMm[0]>d.excursionMm[1]&&d.excursionMm[3]<0);
    for(const key of ['flexor','extensor','intrinsic'])ok(d[key]>0&&d[key]<=1);
  }
});

test('releasing, restoring or replacing a pose invalidates effort and clears residual load',()=>{
  const {wrist,joints,pose}=rig();
  equal(handEffort(wrist),undefined);
  const initial=pose({squeeze:.68});
  joints[1][1].quaternion.identity();
  equal(handEffort(wrist),undefined);
  setHandResistance(wrist,[0,1,0,0,0]);
  equal(pose({}),undefined);
  deepEqual(pose({squeeze:.68}),initial);
  setHandResistance(wrist,[0,NaN,Infinity,-1]);
  deepEqual(pose({squeeze:.68}),initial);
});

test('all fifteen flexion axes traverse the loaded arc without reversal and release exactly',()=>{
  for(const sign of [-1,1])for(const scale of [.79,1.14]){
    const {wrist,pose}=rig(sign,scale);
    const cycle=[];
    for(let i=1;i<=80;i++){
      const squeeze=i/80;
      const load=Math.min(1,Math.max(0,10*(squeeze-.77)));
      setHandResistance(wrist,[load,load,load,load,load]);
      const row=pose({squeeze});
      const previous=cycle.at(-1);
      for(const [k,d] of row.entries())for(let j=0;j<3;j++){
        const step=d.angles[j]-(previous?.[k].angles[j]??0);
        ok(step>=-1e-8&&step<.11,names[k]+' '+j+' at '+squeeze);
      }
      cycle.push(row);
    }
    for(let i=79;i>0;i--){
      const squeeze=i/80,load=Math.min(1,Math.max(0,10*(squeeze-.77)));
      setHandResistance(wrist,[load,load,load,load,load]);
      deepEqual(pose({squeeze}),cycle[i-1]);
    }
    equal(pose({squeeze:0}),undefined);
  }
});
