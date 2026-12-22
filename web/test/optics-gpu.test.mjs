import test from 'node:test';
import {deepEqual, equal, throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {mountGpuOptics,validateGpuOpticsScene} from '@this-rs/3d/optics/gpu';

const demo = JSON.parse(await readFile(new URL('../examples/optics/scene.json',import.meta.url)));
const lens = {id:'lens',material:'glass',primitive:{kind:'sphere'}};
const source = {version:'2', nodes:[lens], materials:[{id:'glass', transmission:1, ior:1.52}]};

test('GPU optics accepts a detached snapshot of the demo and analytic transformed solids',()=>{
  const snap = validateGpuOpticsScene(demo);
  deepEqual(snap,demo);
  snap.nodes[0].position[0]=0.09;
  snap.materials[0].ior=2.11;
  equal(demo.nodes[0].position[0],0);
  equal(demo.materials[0].ior,1.52);
  deepEqual(validateGpuOpticsScene(snap),snap);
  for (const kind of ['sphere','box','cylinder','capsule']) {
    const scene = {...source,nodes:[
      {...lens,primitive:{kind},rotation:[25,90,0],scale:[1,2,1.1]},
      {...lens,id:'hidden',visible:false},
      {id:'floor',primitive:{kind:'plane'}},
      {id:'mark',primitive:{kind:'arrow',length:2}},
    ]};
    deepEqual(validateGpuOpticsScene(scene),scene);
  }
  throws(()=>mountGpuOptics(null),/canvas/);
});

test('unsupported GPU inputs fail explicitly rather than losing scene content',()=>{
  const reject = (change,error)=>throws(()=>validateGpuOpticsScene({...source,...change}),error);
  reject({nodes:[lens,{...lens,id:'water'}]},/one visible/);
  reject({nodes:[{...lens,primitive:{kind:'plane'}}]},/closed/);
  reject({nodes:[{...lens,primitive:{kind:'arrow'}}]},/convex/);
  reject({nodes:[lens,{...lens,id:'child',parent:lens.id}]},/root/);
  reject({nodes:[{id:'tri',mesh:{positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2]}}]},/root/);
  reject({materials:[{id:'glass',opacity:0.5}]},/alpha/);
  reject({materials:[{id:'glass',alphaCutoff:0.5}]},/alpha/);
  reject({materials:[{id:'glass',transmission:1,ior:NaN}]},/ior/);
  reject({textures:[{id:'t',kind:'procedural',procedural:{type:'checker'}}]},/texture/);
  reject({lights:Array(9).fill({kind:'point'})},/8 lights/);
  reject({nodes:Array.from({length:25},(_,i)=>({id:String(i),primitive:{kind:'box'}}))},/24 nodes/);
});

test('analytic WebGL accepts finite opaque XY quads but rejects transmissive sheets',()=>{
  const node={id:'panel',primitive:{kind:'quad',width:2,height:3},rotation:[0,32,28],scale:[1.4,.65,4]};
  const scene={version:'2',nodes:[node]};
  deepEqual(validateGpuOpticsScene(scene),scene);
  throws(()=>validateGpuOpticsScene({...scene,nodes:[{...node,material:'glass'}],
    materials:[{id:'glass',transmission:1}]}),/closed/);
});
