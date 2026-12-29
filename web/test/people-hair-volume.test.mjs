import test from 'node:test';
import {ok,equal} from 'node:assert/strict';
import {hairVolume} from '../presentation/people-hair-volume.js';

test('a hanging bundle opens outwards on both sides and attenuates light in its centre',()=>{
  const points=new Uint16Array(80*160);
  for(let j=0;j<points.length;j+=4){
    points[j]=points[j+2]=33000;
    points[j+1]=13000+(j/4%20)*2000;
  }
  const map=hairVolume(points,160,.522);
  const channel=(x,k)=>map.image.data[4*(x+64*(32+64*32))+k];
  ok(channel(31,0)<100&&channel(33,0)>155);
  ok(channel(32,3)<channel(31,3)&&channel(31,3)<channel(28,3));
  equal(channel(28,3),255);
  map.dispose();
});
