import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {greeting,recordingPose} from '../examples/descent/people-controls.js';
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
