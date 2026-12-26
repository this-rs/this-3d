import {createVirtualGeometry, virtualView} from '../../web/src/virtual-geometry.js';
import {frame, modules} from '../../web/src/virtual-geometry-program.js';
const S = 'shade.wgsl', PATCH = {
  rest: [[S, '  let base = bones_of(it);\n  let looks', '  let base = select(bones_of(it), 0u, view.count > 0u);\n  let looks']],
  was: [['common.wgsl', 'vec4<f32>(place, 1.0) * carrying(it, vertex, base, true)', 'vec4<f32>(place, 1.0) * now_']],
  third: [['burn.wgsl', 'fn scrub(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {', 'fn scrub(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {\n  if (group.x % 3u != 0u) { return; }'],
    ['burn.wgsl', 'fn lay(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {', 'fn lay(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {\n  if (group.x % 3u != 0u) { return; }']],
  noburn: [['burn.wgsl', 'let there = index < min(now.many, now.room);', 'let there = index < min(now.many, now.room) && view.count == 0u;']],
  sun: [[S, 'sunshine(at.xy, deep, seen_as)', '1.0']],
  soft: [[S, 'if (view.sun.w > 0.0) {', 'if (false) {']],
  edged: [[S, 'let edged = is_edged(own, texel, spot.steep);', 'let edged = false;']],
  stirred: [[S, 'select(0.0, 1.0, is_stirred(at.xy, deep))', '0.0']],
  around: [[S, 'if ((view.flags & BOUNCED) != 0u) {', 'if (false) {']],
  fog: [[S, 'past_fog(sum, view.near / textureLoad(depth, vec2<u32>(at.xy), 0))', 'sum']],
  sky: [[S, 'select(sky_light(normalize(way_of(at.xy)), 1.0), decoded(view.behind.rgb), show != 0u)', 'decoded(view.behind.rgb)']],
  turns: [[S, 'let turns = max(right, up);', 'let turns = vec3<f32>(0.0);']],
  early: [[S, '  let agree = clamp(dot(face.agree, part), 0.0, 1.0) * worn.agree;', '  if (view.count > 0u) { return Told(vec4<f32>(normal * 0.5 + 0.5, 1.0), moved, vec2<f32>(1.0, 0.0)); }\n  let agree = clamp(dot(face.agree, part), 0.0, 1.0) * worn.agree;']],
  first: [[S, '  let it = drawn[who >> 7u];\n  let mesh', '  if (view.count > 0u) { return Told(vec4<f32>(f32(who & 127u) / 127.0), vec2<f32>(0.0), vec2<f32>(1.0, 0.0)); }\n  let it = drawn[who >> 7u];\n  let mesh']],
};
function patch(names) {
  names = names.filter(name => name !== 'still');
  for (const name of names) for (const [file, a, b] of PATCH[name]) { if (modules[file].split(a).length !== 2) throw new Error('patch ' + name + ' ' + modules[file].split(a).length); modules[file] = modules[file].replace(a, () => b); }
}
/** Each step of a pass as a pass of its own. */
function split() {
  frame.passes = frame.passes.flatMap(pass => pass.compute ? pass.compute.map(step => ({...pass, name: pass.name + ': ' + step.program, compute: [step]})) : [pass]);
}
import {FIGURE, FLOOR, FOV, NEAR, lights} from './crowd.js';

/** This engine: a surface that bends, a hundred times over, and a picture that is told from many frames. */
export async function open(canvas, {figures, folder, rowsOf}, {shadow, steady = true, share = 1, bends = true, patched = [], steps = false}) {
  patch(patched);
  if (steps) split();
  const still = patched.includes('still');
  const adapter = await navigator.gpu.requestAdapter({powerPreference: 'high-performance'});
  const {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage} = adapter.limits;
  const device = await adapter.requestDevice({requiredLimits: {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage}});
  const format = navigator.gpu.getPreferredCanvasFormat(), context = canvas.getContext('webgpu');
  context.configure({device, format, alphaMode: 'opaque'});
  // Without the figure its programs know nothing of what bends.
  const surfaces = await Promise.all(['floor.clus', ...bends ? ['figure.clus'] : []].map(async file => (await fetch(folder + file)).arrayBuffer()));
  const drawing = createVirtualGeometry(device, {surfaces, format});
  await drawing.ready();
  drawing.resize(canvas.width, canvas.height, share);
  drawing.make([FLOOR, FIGURE].map(({color, roughness}) => ({baseColor: color, roughness})));
  const four = v => [...v, 0], light = {sun: four(lights.sun), sunlight: four(lights.sunlight), above: four(lights.above), below: four(lights.below), behind: four(lights.above)};
  const floor = {surface: 0, rows: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], matter: 0}, things = figures.map(({rows}) => ({surface: 1, rows, matter: 1, bones: null}));
  return {
    name: 'this-3d, WebGPU',
    draw({eye, at}, time, count) {
      for (let k = 0; k < count; k++) things[k].bones = rowsOf(k, still ? 0 : time);
      drawing.stand([floor, ...things.slice(0, count)]);
      const encoder = device.createCommandEncoder();
      drawing.draw(encoder, {...light, ...virtualView({eye, at, fov: FOV, near: NEAR}, canvas.width, canvas.height), shadow, steady}, context.getCurrentTexture().createView());
      device.queue.submit([encoder.finish()]);
    },
    done: () => device.queue.onSubmittedWorkDone(),
    told: () => drawing.tell(),
    passes: drawing.passes,
    only: many => drawing.only(many),
    triangles: async () => (await drawing.tell()).triangles.reduce((a, b) => a + b, 0),
  };
}
