import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import test from 'node:test';
import {sampleSpatialAudio} from '@this-rs/3d/spatial-audio';

const at={position:[0,0,0],forward:[0,0,-1],up:[0,1,0]};
const source=(id,position,extra)=>({id,position,...extra});
const near=(x,y)=>ok(Math.abs(x-y)<1e-12,`${x} differs from ${y}`);
test('independent metre and pressure-amplitude oracle, including listener motion',()=>{
  const s=source('tone',[0,0,-4],{gain:.8,referenceDistance:2,maxDistance:10});
  const [a]=sampleSpatialAudio(at,[s]);
  const [b]=sampleSpatialAudio({...at,position:[0,0,-3.5]},[s]);
  equal(a.distanceMetres,4);equal(b.distanceMetres,.5);
  near(a.gain,.4);near(b.gain,.8);
  near(a.left,.4/Math.sqrt(2));near(a.right,a.left);
  const c=sampleSpatialAudio(at,[{...s,position:[0,0,-8]}])[0];
  near(c.gain/a.gain,.5);
});
test('listener-relative orientation, equal power, degenerate colocated case',()=>{
  const [r,l,e,c]=sampleSpatialAudio(at,[source('right',[1,0,0]),source('left',[-1,0,0]),source('angled',[3,0,-4]),source('coincident',[0,0,0])]);
  deepEqual([r.left,r.right,l.left,l.right],[0,1,1,0]);
  near(e.pan,3/5);near(e.left**2+e.right**2,.2**2);
  equal(c.pan,0);near(c.left,Math.SQRT1_2);
  const s=source('z',[0,0,-3]);
  const tilted=sampleSpatialAudio({...at,forward:[-5,0,0],up:[2,8,2]},[s])[0];
  near(tilted.pan,4/Math.sqrt(17));
});
test('bounded source lifecycle, exact cut-off and unavailable device supplied by host',()=>{
  const s=source('tone',[3,0,0],{maxDistance:3});
  const data=[
    [s,{},'out-of-range'],
    [{...s,muted:true},{},'muted'],
    [{...s,connected:false,muted:true},{},'disconnected'],
    [{...s,position:[2,0,0]},{outputAvailable:false},'unavailable'],
    [{...s,position:[2,0,0]},{maxVoices:0},'voice-limit'],
  ];
  for(const [src,opts,status] of data){
    const c=sampleSpatialAudio(at,[src],opts)[0];
    deepEqual([c.status,c.gain,c.left,c.right],[status,0,0,0]);
  }
  equal(sampleSpatialAudio(at,[{...s,position:[2.999,0,0]}])[0].status,'active');
});
test('voice quota is scored by attenuated amplitude and ties use stable ids',()=>{
  const sources=[source('z',[1,0,0]),source('near',[0,0,10]),source('a',[-1,0,0])];
  for(const ordered of [sources,[...sources].reverse()]){
    const cues=sampleSpatialAudio(at,ordered,{maxVoices:1});
    deepEqual(cues.map(c=>c.id),ordered.map(s=>s.id));
    deepEqual(cues.filter(c=>c.status==='active').map(c=>c.id),['a']);
  }
});
test('rejects malformed, duplicate and oversized input before returning any cues',()=>{
  const s=source('tone',[3,0,0]);
  for(const [listener,sources,options] of [
    [{...at,up:[0,0,2]},[s],{}],
    [{...at,forward:[0,0,0]},[s],{}],
    [at,[s,s],{}],[at,Array(65).fill(s),{}],
    [at,[{...s,position:Array(3)}],{}],
    [at,[{...s,position:[Infinity,0,0]}],{}],
    [at,[{...s,gain:2}],{}],[at,[{...s,connected:0}],{}],
    [at,[{...s,referenceDistance:4,maxDistance:3}],{}],
    [at,[s],{maxVoices:-1}],[at,[s],{outputAvailable:'false'}],
  ])throws(()=>sampleSpatialAudio(listener,sources,options));
});
test('sampling and changing flags do not mutate a frozen pose or retain prior output values',()=>{
  const s=Object.freeze(source('tone',Object.freeze([1,0,0])));
  const a=sampleSpatialAudio(at,Object.freeze([s]));
  a[0].left=300;
  const b=sampleSpatialAudio(at,[s],{outputAvailable:false});
  const c=sampleSpatialAudio(at,[s]);
  equal(b[0].right,0);equal(c[0].right,1);equal(c[0].left,0);
});

test('a directed source: cone factor against the closed form as the listener walks round it and as the source turns',()=>{
  const cone={innerDegrees:60,outerDegrees:180,outerGain:.25};
  const horn=(forward=[0,0,-1])=>({id:'horn',position:[0,0,0],forward,cone,referenceDistance:1});
  const around=degrees=>{const a=degrees*Math.PI/180;return {...at,position:[2*Math.sin(a),0,-2*Math.cos(a)]};};
  // Angle off the axis -> factor; the distance term is 1/2 at two metres.
  const expected=[[0,1],[30,1],[45,.8125],[60,.625],[75,.4375],[90,.25],[150,.25],[180,.25]];
  for(const [degrees,factor] of expected){
    const [cue]=sampleSpatialAudio(around(degrees),[horn()]);
    near(cue.directivity,factor);near(cue.gain,.5*factor);
    near(cue.left**2+cue.right**2,(.5*factor)**2);
    // Turning the source by the same angle the other way is the same thing.
    const a=degrees*Math.PI/180, [turned]=sampleSpatialAudio(around(0),[horn([-3*Math.sin(a),0,-3*Math.cos(a)])]);
    near(turned.directivity,factor);
  }
  // Above the axis counts like beside it; on the source itself there is no direction.
  near(sampleSpatialAudio({...at,position:[0,2,0]},[horn()])[0].directivity,.25);
  equal(sampleSpatialAudio(at,[horn()])[0].directivity,1);
  // Silent behind: the cue is muted, and the quota goes to a source that is heard.
  const mute={...horn([0,0,1]),id:'mute',cone:{innerDegrees:90,outerDegrees:90}};
  const [back,front]=sampleSpatialAudio(around(0),[mute,{...horn(),id:'front'}],{maxVoices:1});
  deepEqual([back.status,back.gain,back.directivity,front.status],['muted',0,0,'active']);
  // No cone, no field; a cone without a direction, or a malformed one, is refused.
  equal('directivity' in sampleSpatialAudio(at,[source('plain',[0,0,-2])])[0],false);
  equal('directivity' in sampleSpatialAudio(at,[source('aimed',[0,0,-2],{forward:[1,0,0]})])[0],false);
  throws(()=>sampleSpatialAudio(at,[source('a',[0,0,-2],{cone})]),TypeError);
  throws(()=>sampleSpatialAudio(at,[source('a',[0,0,-2],{forward:[0,0,0],cone})]),RangeError);
  throws(()=>sampleSpatialAudio(at,[source('a',[0,0,-2],{forward:[0,0,1],cone:{innerDegrees:90,outerDegrees:60}})]),RangeError);
  throws(()=>sampleSpatialAudio(at,[source('a',[0,0,-2],{forward:[0,0,1],cone:{innerDegrees:10,outerDegrees:60,outerGain:2}})]),RangeError);
  throws(()=>sampleSpatialAudio(at,[source('a',[0,0,-2],{forward:[0,0,1],cone:{innerDegrees:10,outerDegrees:60,falloff:1}})]),TypeError);
});
