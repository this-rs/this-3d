import test from 'node:test';
import {deepEqual, equal, throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createOpticsRenderer, encodeSrgbByte} from '@this-rs/3d/optics';

const bytes = await readFile(new URL('../build/optics.wasm', import.meta.url));
const scene = {
  version:'2', camera:{position:[0,0,4],target:[0,0,0],fov:90}, lights:[],
  materials:[{id:'white',emissive:'#fff'}],
  nodes:[
    {id:'bar',material:'white',position:[2.1,0,0],primitive:{kind:'box',width:4,height:10}},
    {id:'screen',position:[0,0,-1],primitive:{kind:'box',width:10,height:10}},
  ],
};

test('4× coverage is averaged in linear space and sampling changes discard history', async t => {
  const renderer = await createOpticsRenderer(bytes);
  t.after(() => renderer.dispose());
  const render = samples => [...renderer.render(scene,1,1,{samples,historyWeight:.95})];
  deepEqual(render(), [0,0,0,255]);
  deepEqual(render(4), [188,188,188,255]);
  const frame = renderer.guides();
  deepEqual([...frame.color], [.5,.5,.5]);
  equal(frame.ids[0], 2);
  equal(frame.previousDepth[0], 0);
  for (const bad of [0,2,1.1,'4',NaN,null,{}]) throws(() => render(bad), /samples/);
  deepEqual(renderer.guides(), frame);
  render(4);
  equal(renderer.guides().previousDepth[0], 4.5);
  deepEqual(render(1), [0,0,0,255]);
  equal(renderer.guides().previousDepth[0], 0);
});

test('older ABI 1 binaries keep the centre sample and reject unsupported 4× mode', async t => {
  // Hide only the optional export, leaving all function signatures unchanged.
  const legacy = Buffer.from(bytes);
  const index = legacy.indexOf('optics_render_samples_v1');
  if (index < 0) throw new Error('Missing sampling extension');
  legacy[index] = 'x'.charCodeAt(0);
  const renderer = await createOpticsRenderer(legacy);
  t.after(() => renderer.dispose());
  deepEqual([...renderer.render(scene,1,1)], [0,0,0,255]);
  throws(() => renderer.render(scene,1,1,{samples:4}), /Rebuild optics.wasm/);
  equal(renderer.guides().depth[0], 4.5);
});

test('JS display conversion reproduces WASM bytes including the high-index lens', async t => {
  const renderer = await createOpticsRenderer(bytes);
  t.after(() => renderer.dispose());
  const demo = JSON.parse(await readFile(new URL('../examples/optics/scene.json',import.meta.url)));
  demo.materials.find(m => m.id === 'glass').ior = 2.11;
  demo.nodes.find(n => n.id === 'lens').position[0] = .09;
  for (const samples of [1,4]) {
    const rgba = renderer.render(demo,120,80,{samples});
    const {color} = renderer.guides();
    for (let i=0, j=0; i<rgba.length; i+=4, j+=3) {
      for (let c=0; c<3; c++) equal(encodeSrgbByte(color[j+c]),rgba[i+c]);
    }
  }
  deepEqual([-1,0,.5,1,2].map(encodeSrgbByte),[0,0,188,255,255]);
});
