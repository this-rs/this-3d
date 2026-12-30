import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {Bone,Quaternion,Vector3} from 'three';
import {createFingers,hasFingerPose} from '../presentation/people-fingers.js';
import {fingerMeasures} from './people-fingers.metrics.mjs';
import {pressureMeasures} from './people-fingers.pressure.mjs';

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
  return {get,pose,angle,rotate};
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

test('squeeze folds the IP joints before the thumb pad arrives and releases exactly',()=>{
  equal(hasFingerPose({squeeze:NaN}),false);
  equal(hasFingerPose({squeeze:.8}),true);
  const a=fixture(1),b=fixture(-1);
  const keys=['Thumb','Index','Middle','Ring','Pinky'].flatMap(d=>[1,2,3].map(i=>d+i));
  const history=keys.map(()=>new Quaternion());
  const lengths=keys.map(k=>a.get(k).position.length());
  for(let i=0;i<=60;i++){
    a.pose({squeeze:i/60});
    b.pose({squeeze:i/60});
    for(const [j,key] of keys.entries()){
      const q=a.get(key).quaternion;
      const r=b.get(key).quaternion;
      ok(q.angleTo(history[j])<.17,key+' changes too abruptly');
      history[j].copy(q);
      ok(q.angleTo(new Quaternion(r.x,-r.y,-r.z,r.w))<1e-6,key);
      equal(a.get(key).position.length(),lengths[j]);
    }
    if(i===30)ok(a.angle('Middle2')>.6&&a.angle('Thumb3')<.01);
  }
  for(const key of ['Thumb3','Middle3','Pinky3','Index3']){
    const squeezed=a.angle(key);
    b.pose({fingers:1});
    ok(squeezed>b.angle(key)+.04,key);
    b.pose({squeeze:1,fingers:1,pinch:1,digits:{index:0}});
    ok(Math.abs(b.angle(key)-squeezed)<1e-6);
  }
  a.pose({squeeze:0});
  for(const key of keys)equal(a.angle(key),0);
});

test('the fitted fist replaces the incoming walk curl at full load on either hand',()=>{
  for(const sign of [-1,1]){
    const {pose,rotate,get}=fixture(sign);
    const joints=['Index','Middle','Ring','Pinky','Thumb'].flatMap(d=>[1,2,3].map(i=>get(d+i)));
    pose({squeeze:1});
    const fitted=joints.map(b=>b.quaternion.clone());
    pose({fingers:.56});
    rotate({squeeze:1});
    for(const [i,b] of joints.entries())ok(b.quaternion.angleTo(fitted[i])<1e-6,b.name);
  }
});

test('power grip reproduces the relative PIP half times of the first recorded grasp',()=>{
  const half={Index:404,Middle:375,Ring:360,Pinky:378};
  for(const sign of [-1,1]){
    const {pose,angle}=fixture(sign);
    for(const [name,time] of Object.entries(half)){
      pose({squeeze:1});
      const full=angle(name+'2');
      let previous=0;
      for(let ms=0;ms<=830;ms+=10){
        pose({squeeze:ms/830});
        const current=angle(name+'2')/full;
        ok(current>=previous-1e-6,name+' PIP reverses at '+ms);
        previous=current;
      }
      pose({squeeze:time/830});
      ok(Math.abs(angle(name+'2')/full-.5)<.004,name+' half time');
    }
  }
});

test('the power grip recruits the MCP joints and finishes a curled index without a snap',()=>{
  for(const sign of [-1,1]){
    const {pose,get,angle}=fixture(sign);
    pose({fingers:1});
    const mcp=angle('Middle1');
    const history=[1,2,3].map(i=>get('Index'+i).quaternion.clone());
    for(let i=1;i<=80;i++){
      pose({fingers:1,squeeze:i/80});
      history.forEach((previous,j)=>{
        const next=get('Index'+(j+1)).quaternion;
        ok(next.angleTo(previous)<.025);
        previous.copy(next);
      });
    }
    ok(angle('Middle1')>mcp+.15);
    pose({squeeze:1});
    history.forEach((q,j)=>ok(get('Index'+(j+1)).quaternion.angleTo(q)<1e-6));
  }
});

test('the thumb clears the index once during a continuous transition from relaxed curl to squeeze',()=>{
  for(const sign of [-1,1]){
    const {get,pose}=fixture(sign),thumb=get('Thumb1').quaternion;
    pose({fingers:1});
    const relaxed=thumb.clone();
    pose({fingers:1,squeeze:.5});
    ok(thumb.angleTo(relaxed)<1e-6,'the existing opening already clears the index');
    for(const fingers of [0,.38,.55,.72,1]){
      const previous=new Quaternion();
      for(let i=0;i<=180;i++){
        pose({fingers,squeeze:i/180});
        if(i)ok(thumb.angleTo(previous)<.05,'abrupt thumb motion');
        previous.copy(thumb);
      }
      pose({squeeze:1});
      ok(thumb.angleTo(previous)<1e-6,'full pressure must reach the same endpoint');
    }
  }
});

test('all 15 hand-region pairs and joint patches on the calibrated body stay measurable',
  {skip:!dir},async()=>{
    let fists=0,transfers=0;
    for await(const row of pressureMeasures(dir,6)){
      const message=row.file+' '+row.side+' '+row.name+' '+row.t;
      equal(row.contacts.length,15);
      equal(row.joints.length,15);
      equal(row.joints.filter(j=>j.length>0).length,10);
      equal(row.joints.filter(j=>j.reach>0).length,5);
      const full=row.name==='squeeze'&&row.t===1;
      for(const c of row.contacts){
        const detail=message+' '+c.a+' / '+c.b;
        equal(c.crossings,0,detail);
        ok(Number.isFinite(c.mm)&&c.mm>=0,detail);
        if(full&&((c.a==='Palm'&&c.b!=='Thumb')||(c.a==='Thumb'&&c.b==='Index')))
          ok(c.tipMm>.03&&c.tipMm<1.5,detail+' '+c.tipMm+' mm');
        // Pinching the radial edge can satisfy index contact while
        // leaving the thumb alongside the fingers instead of across.
        if(full&&c.a==='Thumb'&&c.b==='Middle')
          ok(c.mm>.03&&c.mm<10,detail+' '+c.mm+' mm');
      }
      for(const j of row.joints){
        ok(j.faces>0&&Number.isFinite(j.max)&&j.min>0,message);
        const detail=message+' '+j.digit+' '+j.art;
        equal(j.narrow,0,detail+' compressed');
        equal(j.large,0,detail+' stretched');
        equal(j.reversed,0,detail+' reversed');
        ok(j.drift===null||j.drift<1e-6,message);
        ok(j.angle>=0&&j.angle<110,message);
      }
      if(full)fists++;
      if(row.name==='curlToFist')transfers++;
    }
    ok(fists>=2);
    equal(transfers,2*fists);
  });
