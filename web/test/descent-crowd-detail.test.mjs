import {test} from 'node:test';
import {deepEqual,equal} from 'node:assert/strict';
import {Float32BufferAttribute} from 'three';
import {compactRibbons,crowdLevel} from '../examples/descent/crowd-detail.js';

test('hair detail follows projected scale with hysteresis and handles a camera cut',()=>{
  equal(crowdLevel(0,240),0);
  equal(crowdLevel(0,220),1);
  equal(crowdLevel(1,240),1);
  equal(crowdLevel(1,300),0);
  equal(crowdLevel(0,70),2);
  equal(crowdLevel(2,100),2);
  equal(crowdLevel(2,113),1);
  equal(crowdLevel(2,500),0);
  equal(crowdLevel(2,0),0);
});

test('both edges bound the error and keep follicles, tips and changes of winding',()=>{
  const points=[];
  for(let i=0;i<6;i++)points.push(0,.01*i,0, .003,.01*i,i===1?.005:0);
  const position=new Float32BufferAttribute(points,3);
  const index=Uint16Array.of(0,1,2,1,3,2, 2,3,4,3,5,4,
    6,8,7,7,8,9, 8,10,9,9,10,11);
  const middle=compactRibbons(index,position,.003);
  deepEqual([...middle],[0,1,2,1,3,2, 2,3,4,3,5,4, 6,10,7,7,10,11]);
  const far=compactRibbons(index,position,.008);
  deepEqual([...far],[0,1,4,1,5,4, 6,10,7,7,10,11]);
  const twist=Uint32Array.of(0,1,2,1,3,2, 2,4,3,3,4,5, 4,6,5,5,6,7);
  deepEqual([...compactRibbons(twist,position,1)],[0,1,2,1,3,2, 2,6,3,3,6,7]);
  const custom=index.slice();
  custom[10]=8;
  equal(compactRibbons(custom,position,.008),custom);
  equal(compactRibbons(index,position,0),index);
});
