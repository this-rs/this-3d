import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {greeting,recordingPose,sampleMobilite,sampleHand} from '../examples/descent/people-controls.js';
import {speechDuration} from '../presentation/people-speech.js';

test('the offline line includes four speech intervals separated by silent holds',()=>{
  const words=[];
  for(const time of [.5,2,3.8,4.7]){
    const {text,elapsed,duration}=recordingPose(time);
    ok(speechDuration(text)>0&&elapsed>=0&&elapsed<duration);
    words.push(text);
  }
  equal(words.join(' '),greeting.replace(/ [!?]|\./g,''));
  for(const time of [0,.99,1.3,2.52,2.8,4.03,4.3,5.24,5.8])equal(recordingPose(time).text,'');
  equal(recordingPose(1.43).elapsed,0);
  equal(recordingPose(4.5).text,recordingPose(4.45).text);
});

test('the 16 second whole-body check is periodic, continuous, seekable and balanced',()=>{
  const rest={side:'both',reach:0,elbow:0,wrist:0,fingers:0,neck:0,nod:0,spine:0,squat:0};
  for(const t of [NaN,Infinity,-1,0,16,48])deepEqual(sampleMobilite(t),rest);
  equal(sampleMobilite(3).reach,1);
  const arms=sampleMobilite(5.1);
  ok(arms.reach<.22&&arms.elbow>.7&&arms.wrist>.6&&arms.fingers>.79);
  ok(sampleMobilite(6.2).wrist<-.4);
  ok(sampleMobilite(7).neck>.8);
  ok(sampleMobilite(9.15).nod>.75);
  ok(sampleMobilite(12).squat>.9);
  let before=rest;
  for(let i=1;i<=16*120;i++){
    const pose=sampleMobilite(i/120);
    const cycled=sampleMobilite(i/120+16);
    equal(pose.side,'both');
    for(const key of Object.keys(rest).filter(k=>k!=='side')){
      const min=['wrist','neck','nod','spine'].includes(key)?-1:0;
      ok(pose[key]>=min&&pose[key]<=1,key);
      ok(Math.abs(pose[key]-cycled[key])<1e-12,key);
      ok(Math.abs(pose[key]-before[key])<.025,key);
    }
    if(pose.squat>.7)ok(pose.reach<.2&&Math.abs(pose.spine)<.05);
    before=pose;
  }
});

test('the hand cycle is continuous across release, opposition and loop boundary',()=>{
  let last=sampleHand(0);
  deepEqual(sampleHand(8),last);
  for(let i=1;i<=480;i++){
    const pose=sampleHand(i/60);
    for(const key of ['wrist','elbow','pinch','fingers']){
      ok(Math.abs(last[key]-pose[key])<.03,key);
      ok(pose[key]>=0&&pose[key]<=1,key);
    }
    if(pose.pinch>.1)ok(pose.fingers<=.25);
    last=pose;
  }
  equal(sampleHand(6).pinch,1);
  ok(sampleHand(2).fingers>.9);
});
