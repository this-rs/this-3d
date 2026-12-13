import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createSceneEditor} from '@this-rs/3d/scene-editor';
import {validateSceneV2} from '@this-rs/3d/scene-schema';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {createWorld} from '@this-rs/3d/world';

const near=(actual,expected)=>ok(Math.abs(actual-expected)<2e-6,`${actual} vs ${expected}`);
const source={version:'2',nodes:[{id:'reference',primitive:{kind:'box'}}]};
const entries=[
  {kind:'box',width:2}, {kind:'sphere',radius:.7}, {kind:'cylinder',height:2},
  {kind:'capsule',radius:.3,halfHeight:.8}, {kind:'plane',width:2,depth:3},
  {kind:'quad',width:2,height:3}, {kind:'arrow',length:2},
];

test('every public visual primitive survives atomic authoring, rendering and undo/redo',()=>{
  const editor=createSceneEditor(source);
  const ops=entries.map((primitive,i)=>({kind:'addPrimitive',id:'part-'+i,primitive,position:[i*4,1,0]}));
  equal(editor.applyTopology(0,ops),1);
  const written=editor.snapshot();
  deepEqual(written.nodes.slice(1).map(n=>n.primitive),entries);
  validateSceneV2(JSON.parse(JSON.stringify(written)));
  const built=buildSceneV2(written);
  try{
    for(const {id} of ops)ok(built.objects.get(id).geometry.attributes.position.count>0);
    const quad=built.objects.get('part-5').geometry;
    quad.computeBoundingBox();
    deepEqual(quad.boundingBox.min.toArray(),[-1,-1.5,0]);
    deepEqual(quad.boundingBox.max.toArray(),[1,1.5,0]);
    equal(quad.index.count,6);
    deepEqual(Array.from(quad.attributes.normal.array.slice(0,3)),[0,0,1]);
    const plane=built.objects.get('part-4').geometry;
    plane.computeBoundingBox();
    near(plane.boundingBox.min.y,0);
    near(plane.boundingBox.max.z,1.5);
  }finally{built.dispose();}
  equal(editor.applyTopology(1,ops.map(({id})=>({kind:'remove',id}))),2);
  deepEqual(editor.snapshot(),source);
  equal(editor.undo(2),3);
  deepEqual(editor.snapshot(),written);
  equal(editor.redo(3),4);
  deepEqual(editor.snapshot(),source);
});

test('bad capsule or quad dimensions reject the whole batch and preserve redo',()=>{
  const editor=createSceneEditor(source);
  const good={kind:'addPrimitive',id:'good',primitive:{kind:'quad'}};
  editor.applyTopology(0,[good]);
  editor.undo(1);
  for(const primitive of [
    {kind:'capsule',radius:0},{kind:'capsule',halfHeight:Infinity},{kind:'capsule',height:1},
    {kind:'quad',height:.001},{kind:'quad',depth:1},{kind:'toString'},
  ]){
    throws(()=>validateSceneV2({version:'2',nodes:[{id:'bad',primitive}]}),/primitive/i);
    throws(()=>editor.applyTopology(2,[good,{kind:'addPrimitive',id:'bad',primitive}]),/primitive/i);
    equal(editor.revision,2);
    equal(editor.canRedo,true);
    deepEqual(editor.snapshot(),source);
  }
});

test('visual capsule and explicit Rapier capsule share the Y-axis and cylindrical half-height',async()=>{
  const shape={kind:'capsule',radius:.3,halfHeight:.8};
  const scene={version:'2',nodes:[{id:'solid',primitive:shape,position:[0,1,0]},
    {id:'visual-only',primitive:{kind:'quad'},position:[2,1,0]}]};
  const world=await createWorld({format:'this.world/1',scene,simulation:{
    bodies:[{id:'solid',mode:'fixed',shape}],
  }});
  try {
    for(const quality of ['standard','high']){
      const built=buildSceneV2(scene,{quality});
      try{
        const {geometry}=built.objects.get('solid');
        geometry.computeBoundingBox();
        near(geometry.boundingBox.max.y,1.1);
        near(geometry.boundingBox.min.y,-1.1);
        near(geometry.boundingBox.max.x,.3);
        near(geometry.boundingBox.min.z,-.3);
      }finally{built.dispose();}
    }
    const hit=world.raycast({origin:[0,4,0],direction:[0,-1,0],maxDistance:10});
    equal(hit.id,'solid');
    near(hit.position[1],2.1);
    equal(world.raycast({origin:[2,1,5],direction:[0,0,-1],maxDistance:10}),undefined);
  }finally{world.dispose();}
});
