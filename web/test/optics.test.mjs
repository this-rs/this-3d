import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createOpticsRenderer} from '@this-rs/3d/optics';

const bytes = await readFile(new URL('../build/optics.wasm', import.meta.url));
const box = () => ({
  version:'2', camera:{kind:'perspective',position:[0,0,5],target:[0,0,0],fov:90},
  nodes:[{id:'sample',position:[0,0,0],primitive:{kind:'box',width:2,height:2,depth:1}}],
});
const fresh = async t => {
  const renderer = await createOpticsRenderer(bytes);
  t.after(() => renderer.dispose());
  return renderer;
};

test('a self-contained WASM module and JS entry can render with no Three dependency', async () => {
  const module = await WebAssembly.compile(bytes);
  deepEqual(WebAssembly.Module.imports(module), []);
  await rejects(createOpticsRenderer(bytes.buffer), /bytes/);
  await rejects(createOpticsRenderer(Uint8Array.of(0,97,115,109,1,0,0,0)), /ABI/);
  // A fresh module graph ensures Three was never resolved, even at import time.
  const hook = 'export function resolve(id, ctx, next) { if (id === "three" || id.startsWith("three/")) throw Error(id); return next(id,ctx); }';
  execFileSync(process.execPath,['--input-type=module','-e',`
    import {register} from 'node:module';
    import {readFile} from 'node:fs/promises';
    register('data:text/javascript,'+encodeURIComponent(${JSON.stringify(hook)}));
    const {createOpticsRenderer}=await import('@this-rs/3d/optics');
    const renderer=await createOpticsRenderer(await readFile('build/optics.wasm'));
    renderer.render(${JSON.stringify(box())},8,8);
    renderer.dispose();
  `],{cwd:new URL('../',import.meta.url)});
});

test('a refractive sphere inverts a two-colour backdrop when IOR changes, with identical first hits', async t => {
  const renderer = await fresh(t);
  const scene = {
    version:'2', camera:{position:[0,0,5],target:[0,0,0],fov:30},lights:[],
    materials:[
      {id:'glass',baseColor:'#fff',transmission:1,roughness:0,ior:1,thickness:2},
      {id:'red',baseColor:'#000',emissive:'#ff0000',emissiveIntensity:1},
      {id:'blue',baseColor:'#000',emissive:'#0000ff',emissiveIntensity:1},
    ],
    nodes:[
      {id:'lens',material:'glass',primitive:{kind:'sphere',radius:1}},
      ...['red','blue'].map((id,i)=>({id,material:id,position:[i?2:-2,0,-3.1],
        primitive:{kind:'box',width:4,height:4,depth:.2}})),
    ],
  };
  const n = 81, middle = (n*n-1)/2;
  const before = renderer.render(scene,n,n);
  const {ids} = renderer.guides();
  scene.materials[0].ior = 1.52;
  const after = renderer.render(scene,n,n);
  deepEqual(renderer.guides().ids, ids);
  for (const sign of [-1,1]) {
    const i = middle+10*sign;
    equal(ids[i], ids[middle]);
    const blueness = rgba => rgba[4*i+2]-rgba[4*i];
    ok(sign*blueness(before)>100,'index-matched sphere preserves the side of each colour');
    ok(sign*blueness(after)<-100,'light crosses the axis beyond the sphere');
  }
});

test('detached guides track the same material point through object and camera motion', async t => {
  const a = await fresh(t), b = await fresh(t), scene = box();
  const n = 45, count = n*n, center = (count-1)/2;
  throws(() => a.guides(),/frame/);
  const original = a.render(scene,n,n);
  ok(original instanceof Uint8ClampedArray);
  equal(original.length,count*4);
  const g = a.guides();
  ok(g.ids instanceof Uint32Array && g.ids[center] > 0 && g.ids[0] === 0);
  equal(g.depth[center],4.5);
  equal(g.previousDepth[center],0);
  for (const [k,stride] of Object.entries({color:3,depth:1,motion:2,previousDepth:1})) {
    ok(g[k] instanceof Float32Array);
    equal(g[k].length,stride*count);
    ok(g[k].every(Number.isFinite));
    g[k].fill(NaN);
    ok(a.guides()[k].every(Number.isFinite));
  }
  g.ids.fill(0);
  ok(a.guides().ids[center]>0);
  // At z=4.5 with a 90° vertical FOV, 0.2 m is exactly one pixel.
  scene.nodes[0].position = [.2,.2,0];
  const moved = a.render(scene,n,n,{historyWeight:.75});
  const check = (x,y) => {
    const frame = a.guides();
    ok(Math.abs(frame.motion[2*center]-x)<1e-4);
    ok(Math.abs(frame.motion[2*center+1]-y)<1e-4);
    equal(frame.previousDepth[center],4.5);
  };
  check(-1,1);
  scene.camera.position = [.2,.2,5];
  scene.camera.target = [.2,.2,0];
  a.render(scene,n,n,{historyWeight:.95});
  check(1,-1);
  deepEqual(a.render(scene,n,n,{reset:true,historyWeight:.95}), b.render(scene,n,n));
  equal(a.guides().previousDepth[center],0);
  a.render(scene,256,256); // can grow WASM memory
  equal(a.guides().previousDepth[128*256+128],0);
  deepEqual(original,b.render(box(),n,n));
  ok(moved.some((x,i) => x !== original[i]));
  a.dispose();
  a.dispose();
  throws(() => a.render(scene,n,n), /disposed/);
  throws(() => a.guides(), /disposed/);
});

test('temporal weight changes the displayed image while leaving raw guides intact', async t => {
  const renderer = await fresh(t);
  const scene = box(), n = 45;
  scene.lights = [{kind:'point',position:[1,1,1.5],intensity:3}];
  renderer.render(scene,n,n);
  scene.nodes[0].position = [.2,.2,0];
  const blended = renderer.render(scene,n,n,{historyWeight:.95});
  const raw = renderer.guides().color;
  const reset = renderer.render(scene,n,n,{historyWeight:.95,reset:true});
  deepEqual(renderer.guides().color,raw);
  // The point now at the centre was farther from the light in the previous frame.
  const center = 4*((n*n-1)/2);
  ok(blended[center] < reset[center]);
  deepEqual(renderer.render(scene,n,n),reset);
  scene.lights[0].intensity = 1;
  renderer.render(scene,n,n,{historyWeight:.95});
  ok(renderer.guides().previousDepth.every(z => z === 0));
});

test('invalid input and nested host calls fail without poisoning later renders', async t => {
  const r = await fresh(t);
  const render = (options = {}) => r.render(box(),8,8,options);
  const expected = render();
  for (const [w,h] of [[-1,2],[0,2],[1,4097],[4096,257],[NaN,2],[1,2.1],['8',8]])
    throws(() => r.render(box(),w,h), /dimensions/);
  for (const options of [{extra:1},{historyWeight:1},{historyWeight:NaN},{reset:1},null])
    throws(() => render(options), /options|history/);
  throws(() => r.render({...box(),version:'3'},8,8), /version/);
  // Valid SceneV2, outside the ray tracer's supported set (no orthographic projection).
  const latest = r.guides();
  throws(() => r.render({...box(),camera:{kind:'orthographic'}},8,8),/perspective/);
  deepEqual(r.guides(),latest);
  const mesh = {positions:Array(120000).fill(.12345),indices:[0,1,2]};
  throws(() => r.render({...box(),nodes:[{id:'big',mesh}]},8,8),/512 KiB/);
  for (const get of [() => render(), () => r.dispose(), () => r.guides()]) {
    const scene = box();
    Object.defineProperty(scene,'title',{enumerable:true,get});
    throws(() => r.render(scene,8,8), /in progress/);
  }
  deepEqual(render(),expected);
});
