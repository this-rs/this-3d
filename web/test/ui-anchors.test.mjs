import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {Matrix4, OrthographicCamera, PerspectiveCamera} from 'three';
import {projectScenePoint} from '@this-rs/3d/three';
import {createInputActionSampler} from '@this-rs/3d/input-actions';
import {createWorld} from '@this-rs/3d/world';
import {UI_ANCHOR_FORMAT, createFocusRing, projectAnchors} from '@this-rs/3d/ui-anchors';
import {lab} from '../support/world-fixture.mjs';

const rect={left:40,top:20,width:800,height:600};
const viewProjection=camera=>{
  camera.updateMatrixWorld(true);
  return new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).elements;
};
const front=()=>{const camera=new PerspectiveCamera(50,rect.width/rect.height,.1,100);camera.position.set(0,0,6);camera.lookAt(0,0,0);return camera;};
// Three rows of three buttons: g<row><column>, row 0 at the top.
const grid=()=>[0,1,2].flatMap(row=>[0,1,2].map(column=>(
  {id:`g${row}${column}`,position:[column-1,1-row,0],label:`Cell ${row+1}, ${column+1}`,role:'button'})));

test('anchors land where the renderer’s own camera projects them, for perspective and orthographic views',()=>{
  const perspective=new PerspectiveCamera(55,rect.width/rect.height,.1,60);
  perspective.position.set(2,3,6);perspective.lookAt(0,.5,0);
  const orthographic=new OrthographicCamera(-4,4,3,-3,.1,40);
  orthographic.position.set(-3,4,5);orthographic.lookAt(0,0,0);
  let state=9, visible=0, hidden=0;
  const random=()=>(state=(Math.imul(state,1664525)+1013904223)>>>0)/2**32;
  for(const camera of [perspective,orthographic]){
    const points=Array.from({length:60},()=>[random()*24-12,random()*14-7,random()*30-18]);
    const projected=projectAnchors(points.map((position,index)=>({id:'p'+index,position,label:'point '+index})),{viewProjection:viewProjection(camera),rect});
    points.forEach((point,index)=>{
      const oracle=projectScenePoint(camera,point,rect), mine=projected[index];
      if(!oracle){ok(mine.state!=='visible'&&mine.x===null,`p${index} is not on screen`);hidden++;return;}
      equal(mine.state,'visible');visible++;
      ok(Math.abs(mine.x-oracle.clientX)<1e-6&&Math.abs(mine.y-oracle.clientY)<1e-6&&Math.abs(mine.depth-oracle.ndcDepth)<1e-6,
        `p${index}: ${mine.x},${mine.y} against ${oracle.clientX},${oracle.clientY}`);
    });
  }
  ok(visible>=20&&hidden>=20,`${visible} on screen, ${hidden} off`);
  // Straight ahead is the middle of the drawing area; behind the camera there is no position.
  const [centre,behind]=projectAnchors([{id:'c',position:[0,0,0],label:'centre',role:'button'},{id:'b',position:[0,0,9],label:'behind'}],
    {viewProjection:viewProjection(front()),rect});
  deepEqual([centre.x,centre.y,centre.state],[440,320,'visible']);
  deepEqual(centre.target,{left:418,top:298,width:44,height:44});
  deepEqual([behind.state,behind.x,behind.target],['behind',null,undefined]);
});

const families={
  keyboard:{device:'main',controls:{next:'Tab',previous:'KeyQ',left:'ArrowLeft',right:'ArrowRight',up:'ArrowUp',down:'ArrowDown',activate:'Enter'}},
  gamepad:{device:'p1',controls:{next:'RightShoulder',previous:'LeftShoulder',left:'DpadLeft',right:'DpadRight',up:'DpadUp',down:'DpadDown',activate:'South'}},
  touch:{device:'hud',controls:{next:'Next',previous:'Previous',left:'Left',right:'Right',up:'Up',down:'Down',activate:'Select'}},
};
const bindings=Object.entries(families).flatMap(([kind,{controls}])=>Object.entries(controls).map(([command,control])=>({kind,control,action:'ui.'+command})));
// One logical script played on one family: each step is pressed on its tick and released on the next,
// with an idle tick between steps unless `gap` is false (a release and a press in one tick are no new edge).
function play(kind,steps,{anchors=grid(),blurAt,gap=true}={}){
  const script=gap?steps.flatMap(step=>[step,[]]):steps;
  const sampler=createInputActionSampler(bindings), ring=createFocusRing(), {device,controls}=families[kind];
  const projected=projectAnchors(anchors,{viewProjection:viewProjection(front()),rect});
  const samples=[], history=[];
  let held=[], epoch=0;
  for(let tick=1;tick<=script.length+1;tick++){
    const events=held.map(command=>({type:'digital',kind,device,control:controls[command],down:false,epoch}));
    if(tick===blurAt){events.push({type:'focus',focused:false});}
    held=script[tick-1]??[];
    events.push(...held.map(command=>({type:'digital',kind,device,control:controls[command],down:true,epoch})));
    const sample=sampler.sample(tick,events);
    epoch=sample.epoch;
    samples.push({tick:sample.tick,held:sample.held,pressed:sample.pressed,released:sample.released});
    history.push(...ring.update(projected).map(event=>({tick,...event})),...ring.apply(sample).map(event=>({tick,...event})));
  }
  return {samples,history,ring};
}

test('the same script on keyboard, gamepad and touch gives the same actions, the same focus and the same activations',()=>{
  const script=[['next'],['next'],['right'],['down'],['activate'],['previous'],['up'],['left','activate'],['down','down'],['previous','previous']];
  const runs=Object.fromEntries(Object.keys(families).map(kind=>[kind,play(kind,script)]));
  deepEqual(runs.gamepad.samples,runs.keyboard.samples);deepEqual(runs.touch.samples,runs.keyboard.samples);
  deepEqual(runs.gamepad.history,runs.keyboard.history);deepEqual(runs.touch.history,runs.keyboard.history);
  // Worked out by hand on the grid.
  const step=tick=>(tick+1)/2;
  deepEqual(runs.keyboard.history.map(({tick,type,from,to,cause,id})=>type==='focus'?`${step(tick)}:${from}>${to}:${cause}`:`${step(tick)}:!${id}`),[
    '1:null>g00:next','2:g00>g01:next','3:g01>g02:right','4:g02>g12:down','5:!g12','6:g12>g11:previous','7:g11>g01:up',
    '8:g01>g00:left','8:!g00','9:g00>g10:down','10:g10>g02:previous',
  ]);
  // Edges stop, the order wraps.
  const edges=play('keyboard',[['next'],['left'],['up'],['previous'],['next'],['right'],['right'],['right']]);
  deepEqual(edges.history.map(event=>event.to),['g00','g22','g00','g01','g02']);
  const noWrap=createFocusRing({wrap:false});
  noWrap.update(projectAnchors(grid(),{viewProjection:viewProjection(front()),rect}));
  deepEqual(noWrap.apply({pressed:['ui.previous']}).map(event=>event.to),['g22']);
  deepEqual(noWrap.apply({pressed:['ui.next']}),[]);
  // Another action table for the same commands.
  const custom=createFocusRing({actions:{activate:'menu.ok',next:'menu.tab'}});
  custom.update(projectAnchors(grid(),{viewProjection:viewProjection(front()),rect}));
  deepEqual(custom.apply({pressed:['menu.tab','menu.ok','ui.activate']}),[{type:'focus',from:null,to:'g00',cause:'next'},{type:'activate',id:'g00'}]);
  throws(()=>createFocusRing({actions:{activate:'ui.next'}}),TypeError);
});

test('a tap focuses and activates the nearest target under it; outside every target nothing happens',()=>{
  const view={viewProjection:viewProjection(front()),rect};
  const anchors=[...grid(),{id:'near',position:[0,0,2],label:'In front',role:'button',target:[60,60]}];
  const projected=projectAnchors(anchors,view), ring=createFocusRing();
  ring.update(projected);
  const cell=projected.find(item=>item.id==='g21'), centre=projected.find(item=>item.id==='g11');
  deepEqual(ring.pointer({x:cell.x+21,y:cell.y-21}),[{type:'focus',from:null,to:'g21',cause:'pointer'},{type:'activate',id:'g21'}]);
  deepEqual(ring.pointer({x:cell.x+21,y:cell.y-21}),[{type:'activate',id:'g21'}],'already focused: only the activation');
  deepEqual(ring.pointer({x:cell.x+23,y:cell.y}),[],'one pixel past a 44 pixel target');
  equal(ring.focused,'g21');
  // Two targets overlap in the middle: the one nearer the camera takes the tap.
  ok(projected.find(item=>item.id==='near').depth<centre.depth);
  deepEqual(ring.pointer({x:centre.x,y:centre.y}).at(-1),{type:'activate',id:'near'});
  // The same place reached by keys ends on the same focus and the same activation.
  const keyed=play('keyboard',[['next'],['down'],['down'],['right'],['activate']]);
  deepEqual(keyed.history.slice(-2).map(({type,to,id})=>to??id),['g21','g21']);
  throws(()=>ring.pointer({x:NaN,y:0}),TypeError);
});

test('focus is dropped, never moved, when its anchor leaves the view or is disabled; a blurred window activates nothing',()=>{
  const view={viewProjection:viewProjection(front()),rect}, ring=createFocusRing();
  ring.update(projectAnchors(grid(),view));
  ring.apply({pressed:['ui.next','ui.next']});
  equal(ring.focused,'g00');
  ring.apply({pressed:['ui.next']});
  equal(ring.focused,'g01');
  const saved=ring.snapshot();
  // The focused anchor goes behind the camera.
  const moved=grid().map(anchor=>anchor.id==='g01'?{...anchor,position:[0,1,9]}:anchor);
  deepEqual(ring.update(projectAnchors(moved,view)),[{type:'focus',from:'g01',to:null,cause:'unavailable'}]);
  deepEqual(ring.apply({pressed:['ui.activate']}),[],'nothing is focused: nothing is activated');
  deepEqual(ring.describe().others.find(item=>item.id==='g01'),{id:'g01',role:'button',label:'Cell 1, 2',disabled:false,hidden:true,focused:false});
  // Restored on the original frame it is focused again; disabled, it is dropped again.
  ring.restore(saved);
  deepEqual(ring.update(projectAnchors(grid(),view)),[]);
  equal(ring.focused,'g01');
  deepEqual(ring.update(projectAnchors(grid().map(anchor=>anchor.id==='g01'?{...anchor,disabled:true}:anchor),view)).map(event=>event.cause),['unavailable']);
  deepEqual(ring.apply({pressed:['ui.next','ui.next']}).map(event=>event.to),['g00'],'a disabled anchor is skipped');
  ring.apply({pressed:['ui.next']});
  equal(ring.focused,'g02');
  // The window loses focus while Enter is held: released, and the stale press activates nothing.
  const blurred=play('keyboard',[['next'],['activate'],['activate'],['next']],{blurAt:3,gap:false});
  deepEqual(blurred.history.map(({tick,type})=>tick+':'+type),['1:focus','2:activate']);
  deepEqual(blurred.samples[2],{tick:3,held:[],pressed:[],released:['ui.activate']});
  // And the ring itself applies nothing from a sample taken while blurred, whatever it lists.
  deepEqual(ring.apply({pressed:['ui.next','ui.activate'],focused:false}),[]);
  equal(ring.focused,'g02');
});

test('every focusable anchor is described with a role, a name and its place; unnamed or too small targets are refused',()=>{
  const view={viewProjection:viewProjection(front()),rect}, ring=createFocusRing();
  const anchors=[
    {id:'go',position:[-1,0,0],label:'Start the level',role:'button',order:2},
    {id:'help',position:[1,0,0],label:'How to play',role:'link',order:1,target:[120,32]},
    {id:'mute',position:[0,1,0],label:'Mute sound',role:'checkbox',order:1},
    {id:'score',position:[0,-1,0],label:'Score: 40',role:'status'},
    {id:'off',position:[0,0,0],label:'Unavailable',role:'button',disabled:true},
  ];
  ring.update(projectAnchors(anchors,view));
  ring.apply({pressed:['ui.next']});
  const description=ring.describe();
  equal(description.format,UI_ANCHOR_FORMAT);equal(description.focused,'help');
  deepEqual(description.focusOrder.map(({id,role,label,position,of,focused})=>[id,role,label,position,of,focused]),[
    ['help','link','How to play',1,3,true],['mute','checkbox','Mute sound',2,3,false],['go','button','Start the level',3,3,false]]);
  deepEqual(description.focusOrder[0].target.width,120);
  deepEqual(description.others.map(({id,role,disabled,hidden})=>[id,role,disabled,hidden]),[['score','status',false,false],['off','button',true,false]]);
  ok(description.focusOrder.every(item=>item.label.trim()&&item.target.width>=24&&item.target.height>=24));
  const bad=(anchor,error)=>throws(()=>projectAnchors([{id:'a',position:[0,0,0],label:'A',...anchor}],view),error);
  bad({label:''},TypeError);bad({label:'   '},TypeError);bad({label:undefined},TypeError);
  bad({role:'button',target:[23,44]},RangeError);bad({role:'status',target:[44,44]},RangeError);
  bad({role:'slider'},TypeError);bad({position:[0,0]},TypeError);bad({order:-1},RangeError);bad({colour:'red'},TypeError);
  throws(()=>projectAnchors([{id:'a',position:[0,0,0],label:'A'},{id:'a',position:[0,0,0],label:'B'}],view),TypeError);
  throws(()=>projectAnchors(Array.from({length:257},(_,index)=>({id:'n'+index,position:[0,0,0],label:'n'})),view),RangeError);
  throws(()=>projectAnchors([],{viewProjection:[1,2,3],rect}),TypeError);
  throws(()=>projectAnchors([],{viewProjection:viewProjection(front()),rect:{...rect,width:0}}),TypeError);
});

test('a box says whether it is ticked, and a target can be chosen by its name, as assistive technology does',()=>{
  const view={viewProjection:viewProjection(front()),rect}, ring=createFocusRing();
  const anchors=checked=>[...grid(),{id:'mute',position:[2,0,0],label:'Mute sound',role:'checkbox',...(checked===undefined?{}:{checked})},{id:'off',position:[-2,0,0],label:'Unavailable',role:'button',disabled:true}];
  const box=()=>ring.describe().focusOrder.find(({id})=>id==='mute').checked;
  ring.update(projectAnchors(anchors(),view));equal(box(),false,'not ticked unless it says so');
  ring.update(projectAnchors(anchors(true),view));equal(box(),true);
  ok(ring.describe().focusOrder.every(item=>(item.role==='checkbox')===('checked' in item)));
  for(const wrong of [{role:'button',checked:true},{role:'checkbox',checked:'yes'},{role:'status',checked:false}])
    throws(()=>projectAnchors([{id:'a',position:[0,0,0],label:'A',...wrong}],view),TypeError);
  // By name: in focus, then activated; or only in focus.
  deepEqual(ring.choose('g11'),[{type:'focus',from:null,to:'g11',cause:'direct'},{type:'activate',id:'g11'}]);
  deepEqual(ring.choose('g11'),[{type:'activate',id:'g11'}]);
  deepEqual(ring.choose('mute',{activate:false}),[{type:'focus',from:'g11',to:'mute',cause:'direct'}]);
  deepEqual(ring.choose('mute',{activate:false}),[]);
  // What cannot be reached with keys cannot be chosen either.
  deepEqual([ring.choose('off'),ring.choose('nobody')],[[],[]]);
  equal(ring.focused,'mute');
  throws(()=>ring.choose(3),TypeError);throws(()=>ring.choose('g11',{activate:1}),TypeError);
});

test('anchors that follow world poses, with focus driven by the same input as the actor, leave the receipts untouched',async t=>{
  const plain=await createWorld(lab), shown=await createWorld(lab);
  t.after(()=>{plain.dispose();shown.dispose();});
  const camera=new PerspectiveCamera(60,rect.width/rect.height,.1,200);
  camera.position.set(0,6,12);camera.lookAt(0,0,0);
  const view={viewProjection:viewProjection(camera),rect}, ring=createFocusRing(), seen=new Set();
  let activations=0;
  for(let tick=0;tick<80;tick++){
    const move=tick<40?[1,0]:[0,1];
    deepEqual(shown.step([shown.actor('alpha').intent(move,shown.tick)]),plain.step([plain.actor('alpha').intent(move,plain.tick)]));
    const projected=projectAnchors(['alpha','beta'].map(id=>({id,position:shown.pose(id).position,label:'Player '+id,role:'button'})),view);
    ring.update(projected);
    for(const event of ring.apply({pressed:tick%7===0?['ui.next','ui.activate']:[]}))if(event.type==='activate')activations++;
    seen.add(Math.round(projected[0].x));
  }
  ok(activations>=10&&seen.size>10,'the anchor moved on screen with the actor and was activated');
  deepEqual(shown.journal(),plain.journal());
  deepEqual(shown.checkpoint(),plain.checkpoint());
});
