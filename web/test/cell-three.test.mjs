// The stage of tiles in a Three scene, without a graphics processor: what is
// shared, what is sent when, and what goes with whom. In a real browser, byte
// by byte: `scripts/open-country-browser.mjs`.
import test from 'node:test';
import {deepEqual, equal, notEqual, ok, throws} from 'node:assert/strict';
import {Matrix4, MeshStandardMaterial, Object3D, Vector3} from 'three';
import {createTileStage} from '@this-rs/3d/cell-three';
import {decodeTile, tileMesh} from '@this-rs/3d/cell-tiles';
import {tileFile} from '../support/country-fixture.mjs';

const answer=(cell,level,options)=>{const tile=decodeTile(tileFile(cell,level)), mesh=tileMesh(tile,options);return {tile:{...tile,heights:undefined},mesh};};
// What Three does with a mesh it draws, and with the list of a geometry that goes: `WebGLGeometries` frees it.
const draw=({visual})=>visual.onBeforeRender();
const watch=row=>{row.freed=[];row.visual.geometry.addEventListener('dispose',({target})=>row.freed.push(target.index));return row;};

test('one list of triangles for all the tiles of as many cells; it goes with the last that was drawn, and no other',()=>{
  const parent=new Object3D(), stage=createTileStage({parent,material:new MeshStandardMaterial()});
  const [a,b,c,never]=[[0,0],[1,0],[2,0],[3,0]].map(cell=>watch(stage.visual(cell,answer(cell,1),{level:1}))), coarse=watch(stage.visual([4,0],answer([4,0],2),{level:2})), bare=watch(stage.visual([5,0],answer([5,0],1,{skirt:0}),{level:1}));
  const list=a.visual.geometry.index;
  for(const row of [b,c,never])equal(row.visual.geometry.index,list);
  for(const row of [coarse,bare])notEqual(row.visual.geometry.index,list,'other cells, or no skirt: another list');
  equal(stage.shared(),0,'nothing is drawn yet');
  [a,b,c].forEach(draw);draw(a);
  equal(stage.shared(),list.array.byteLength);
  draw(coarse);equal(stage.shared(),list.array.byteLength+coarse.visual.geometry.index.array.byteLength);
  // Two go, one that was never drawn goes, and the last: with it alone goes the list.
  for(const [row,freed] of [[b,null],[never,list],[a,null],[c,list]]){row.dispose();row.dispose();deepEqual(row.freed.map(index=>index===freed),[true]);}
  equal(stage.shared(),coarse.visual.geometry.index.array.byteLength);
  // The next one has a list of its own again.
  const next=stage.visual([6,0],answer([6,0],1),{level:1});
  notEqual(next.visual.geometry.index,list);equal(next.visual.geometry.index.array.length,list.array.length);
  for(const row of [coarse,bare,next])row.dispose();
  equal(stage.shared(),0);
});

test('a tile takes what it says, is sent when it is shown, and stands where it is put',()=>{
  const parent=new Object3D(), made=[], stage=createTileStage({parent,receiveShadow:true,material:(cell,{level})=>{made.push([...cell,level]);return new MeshStandardMaterial();}});
  parent.position.set(0,5,0);parent.updateMatrixWorld();
  const {tile,mesh}=answer([7,-2],0), row=stage.visual([7,-2],{tile,mesh}), {visual,bytes}=row, {geometry}=visual;
  deepEqual([bytes.gpu,made,visual.userData,visual.receiveShadow,visual.castShadow],[mesh.positions.byteLength+mesh.normals.byteLength,[[7,-2,0]],{cell:[7,-2],level:0},true,false]);
  ok(bytes.ram>bytes.gpu&&bytes.ram<bytes.gpu+6000);
  equal(bytes.gpu,geometry.attributes.position.array.byteLength+geometry.attributes.normal.array.byteLength);
  equal(geometry.attributes.normal.normalized,true);
  // The box and the sphere hold every vertex, skirt and all.
  const corner=new Vector3();
  for(let n=0;n<geometry.attributes.position.count;n++){corner.fromBufferAttribute(geometry.attributes.position,n);ok(geometry.boundingBox.containsPoint(corner)&&geometry.boundingSphere.distanceToPoint(corner)<1e-4);}
  // Drawn once wherever one looks, then only when it is in sight.
  equal(visual.frustumCulled,false);
  stage.show([7,-2],visual,[448,0,-128]);
  equal(visual.parent,parent);deepEqual(new Vector3().setFromMatrixPosition(visual.matrix).toArray(),[448,0,-128]);
  draw(row);equal(visual.frustumCulled,true);
  stage.move([7,-2],visual,[48,1,-28]);
  deepEqual(visual.matrix.elements,new Matrix4().makeTranslation(48,1,-28).elements);
  // A finer or a coarser one in its place, and then none.
  const other=stage.visual([7,-2],answer([7,-2],3),{level:3});
  stage.swap([7,-2],other.visual,visual,[48,1,-28]);
  deepEqual([parent.children,visual.parent],[[other.visual],null]);
  stage.hide([7,-2],other.visual);equal(parent.children.length,0);
  other.dispose();row.dispose();
  for(const bad of [{},{parent},{parent:{},material:new MeshStandardMaterial()},{parent,material:'grey'}])throws(()=>createTileStage(bad),/cell three/);
});
