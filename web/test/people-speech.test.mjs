import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {
  AnimationClip,AnimationMixer,BufferGeometry,Float32BufferAttribute,Group,
  Mesh,MeshStandardMaterial,NumberKeyframeTrack,Vector3,
} from 'three';
import {createSpeech,speechDuration} from '../presentation/people-speech.js';

const names=['jaw-open','mouth-close','mouth-round','mouth-smile','mouth-frown','eye-blink','brow-up','brow-down'];
const held=[.2,.03,.1,.4,.05,.35,.3,.2];
function fixture(){
  const root=new Group();
  const part=name=>{
    const geo=new BufferGeometry();
    // Two incisors, an immobile gum point and a strip of tongue, in metres.
    const positions=[0,1.66,.102,0,1.65,.098,.01,1.64,.07,
      -.007,1.64,.036,.007,1.64,.036,0,1.65,.0975];
    geo.setAttribute('position',new Float32BufferAttribute(positions,3));
    geo.setAttribute('_kind',new Float32BufferAttribute([3,3,1,2,2,2],1));
    geo.setIndex([0,2,1,3,5,4]);geo.computeVertexNormals();
    geo.morphTargetsRelative=true;
    geo.morphAttributes.position=names.map(name=>{
      const delta=new Float32BufferAttribute(new Float32Array(positions.length),3);
      if(name==='jaw-open'){delta.setY(1,-.027);delta.setY(5,-.029);}
      delta.name=name;
      return delta;
    });
    const mesh=new Mesh(geo,new MeshStandardMaterial({name}));
    mesh.name=name;mesh.morphTargetInfluences.fill(0);root.add(mesh);return mesh;
  };
  const face=part('face'),mouth=part('mouth');
  const clip=(name,pose)=>new AnimationClip(name,1,[face,mouth].map(mesh=>
    new NumberKeyframeTrack(mesh.name+'.morphTargetInfluences',[0,1],[...pose,...pose])));
  const clips=[clip('rest',Array(8).fill(0)),clip('smile',held)];
  const original=mouth.geometry,mixer=new AnimationMixer(root),speech=createSpeech(root,clips);
  return {face,mouth,speech,original,mixer,clips};
}
const sample=(speech,text,elapsed=.5,duration=1,jaw=0)=>speech.update(1,{text,elapsed,duration,jaw});
const point=(mesh,i)=>mesh.getVertexPosition(i,new Vector3());

test('French spelling groups, accents, punctuation and elision predict utterance time',()=>{
  equal(speechDuration('  …!'),0);
  equal(speechDuration(''),0);
  equal(speechDuration('EAUX'),speechDuration('ô'));
  equal(speechDuration('e\u0301'),speechDuration('é'));
  equal(speechDuration('ph'),speechDuration('f'));
  equal(speechDuration('1'),speechDuration('un'));
  equal(speechDuration('quartier'),speechDuration('quartié'));
  equal(speechDuration('a, i'),speechDuration('a, ')+speechDuration('i'));
  ok(speechDuration('Bonjour, Nadir !')>speechDuration('Bonjour Nadir'));
  ok(speechDuration('Bonne')>speechDuration('Bon'));
});

test('The jaw drives both face and incisors, preserving the held expression and blink',()=>{
  const {face,mouth,mixer,clips,speech}=fixture();
  mixer.clipAction(clips[1]).play();mixer.setTime(.4);
  const raw=face.morphTargetInfluences.slice(),upper=point(mouth,0),lower=point(mouth,1);
  speech.update(.4,{jaw:1.5});
  equal(face.morphTargetInfluences[0],1);
  equal(mouth.morphTargetInfluences[0],1);
  deepEqual(face.morphTargetInfluences.slice(3),raw.slice(3));
  deepEqual(upper,point(mouth,0));
  ok(lower.y-point(mouth,1).y>.02);
  speech.restore();mixer.setTime(.4);
  deepEqual(face.morphTargetInfluences,raw);
  deepEqual(mouth.morphTargetInfluences,raw);
  speech.update(.4,{jaw:NaN});
  deepEqual(face.morphTargetInfluences,raw);
});

test('Coarticulation closes p/b/m through a smile, rounds ou and spreads i',()=>{
  const {speech,mixer,clips,face}=fixture();
  mixer.clipAction(clips[1]).play();mixer.setTime(.2);
  const pose=face.morphTargetInfluences,raw=pose.slice();
  for(const consonant of ['p','b','m']){
    sample(speech,'a'+consonant+'a',.5,1,.9);
    ok(pose[0]<.05&&pose[1]>=pose[0]);
    ok(pose[3]<raw[3]*.15);
    deepEqual(pose.slice(5),raw.slice(5));
  }
  sample(speech,'ou');
  ok(pose[2]>.65&&pose[3]<.25);
  sample(speech,'i');
  ok(pose[3]>.65&&pose[2]<.02);
  sample(speech,'a');
  ok(pose[0]>.3);
  const before=pose.slice();
  sample(speech,'a',1,2);
  deepEqual(pose,before);
  sample(speech,'a',speechDuration('a')/2,0);
  deepEqual(pose,before);
  for(const t of [-1,0,1,2,NaN]){sample(speech,'a',t);deepEqual(pose,raw);}
});

test('Tongue tip reaches the ridge on L, independently of the jaw and without mixer drift',()=>{
  const {mouth,face,speech,original}=fixture();
  const tip=point(mouth,5),gum=point(mouth,2),start=original.attributes.position.array.slice();
  const normal=original.attributes.normal.array.slice();
  sample(speech,'l');
  const up=point(mouth,5),replay=mouth.geometry.attributes.position.array.slice();
  ok(up.y>tip.y+.008&&up.z<tip.z);
  deepEqual(point(mouth,2),gum);
  ok(Math.abs(point(face,5).y-tip.y+.029*face.morphTargetInfluences[0])<1e-8);
  deepEqual(original.attributes.position.array,start);
  ok(mouth.geometry.attributes.normal.array.every(Number.isFinite));
  sample(speech,'a');ok(point(mouth,5).y<tip.y);
  sample(speech,'l');deepEqual(mouth.geometry.attributes.position.array,replay);
  speech.restore();
  deepEqual(mouth.geometry.attributes.position.array,start);
  deepEqual(mouth.geometry.attributes.normal.array,normal);
  speech.dispose();
  equal(mouth.geometry,original);
  deepEqual(mouth.morphTargetInfluences,Array(8).fill(0));
});
