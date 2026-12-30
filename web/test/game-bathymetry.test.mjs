import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {BoxGeometry,BufferGeometry,Float32BufferAttribute,Group,InstancedMesh,Matrix4,Mesh} from 'three';
import {gameBathymetry} from '../examples/descent/game-bathymetry.js';

const close=(a,b)=>ok(Math.abs(a-b)<1e-5,`${a} vs ${b}`);
const spec={position:[10,4,-20],size:[24,24],depth:12,segments:48};
function block(x,y,z){
  const mesh=new Mesh(new BoxGeometry(3,3,3));
  mesh.position.set(x,y,z);
  return mesh;
}

test('the water uses its local origin and asks the measured terrain in world coordinates',()=>{
  const fallback=gameBathymetry({});
  equal(fallback.x,0);equal(fallback.z,0);
  equal(fallback.width,20);equal(fallback.length,20);
  equal(fallback.sampleBed(0,0).depth,2);
  equal(gameBathymetry(spec),null);
  const local=gameBathymetry(spec,{ground:(x,z)=>x<10?null:1+(x-10)/10+(z+20)/8});
  equal(local.size,spec.segments);
  close(local.sampleBed(-5,0).depth,12);
  const bed=local.sampleBed(4,2);
  close(bed.depth,3-.4-.25);close(bed.slopeX,.1);close(bed.slopeZ,.125);
  equal(gameBathymetry({segments:512}).size,160);
});

test('projected islands block the current while a dry deck, buoy and moving descendants leave no trace',()=>{
  const raft=new Group(),child=block(16,3,-20);
  raft.add(child);
  const objects=new Map([
    ['deck',block(10,6,-20)],['buoy',block(5,3,-20)],['child',child],['raft',raft],
    ['below',block(12,-14,-21)],['hidden',Object.assign(block(10,4,-20),{visible:false})],
  ]);
  const exclude=new Set(['buoy','raft']);
  equal(gameBathymetry(spec,{objects,exclude}),null);
  objects.set('island',block(10,3,-26));
  const chart=gameBathymetry(spec,{objects,exclude});
  for(const x of [-5,0,6])close(chart.sampleBed(x,0).depth,12);
  close(chart.sampleBed(0,-6).depth,-.5);
  equal(chart.sample(0,-6,{currentX:1}).currentX,0);
  ok(chart.residual<1.01e-8);
});

test('instance rows, reflected parents and child transforms are composed before projection',()=>{
  const parent=new Group(),rocks=new InstancedMesh(new BoxGeometry(2,3,2),undefined,2);
  parent.position.set(10,1,-20);
  parent.rotation.y=Math.PI/2;
  parent.scale.x=-2;
  parent.add(rocks);
  rocks.position.x=1;
  rocks.setMatrixAt(0,new Matrix4().makeTranslation(2,2,0));
  rocks.setMatrixAt(1,new Matrix4().makeTranslation(-4,-2,0));
  const objects=new Map([['parent',parent],['rocks',rocks]]);
  const flow=gameBathymetry(spec,{objects});
  close(flow.sampleBed(0,6).depth,-.5);
  close(flow.sampleBed(0,-6).depth,3.5);
  close(flow.sampleBed(0,0).depth,12);
  equal(gameBathymetry(spec,{objects,exclude:new Set(['rocks'])}),null);
});

test('a non-indexed triangle contributes its plane, never its entire bounding box',()=>{
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new Float32BufferAttribute([
    -6,-1,-6, 6,1,-6, -6,0,6,
    -6,3,-6, 6,3,-6, -6,3,6,
  ],3));
  geometry.setDrawRange(0,3);
  const mesh=new Mesh(geometry);
  mesh.position.set(10,1,-20);
  const flow=gameBathymetry(spec,{objects:new Map([['reef',mesh]])});
  const bed=flow.sampleBed(-2,-2);
  close(bed.depth,3);close(bed.slopeX,1/6);close(bed.slopeZ,1/12);
  close(flow.sampleBed(3,3).depth,12);
  const raised=gameBathymetry(spec,{objects:new Map([['reef',mesh]]),ground:()=>2});
  close(raised.sampleBed(-2,-2).depth,2);
});
