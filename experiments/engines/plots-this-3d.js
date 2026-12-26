import {createVirtualGeometry, openPictures, virtualView} from '../../web/src/virtual-geometry.js';
import {FOV, NEAR} from './plots.js';
import {frame, modules} from '../../web/src/virtual-geometry-program.js';
const S = 'shade.wgsl', D = 'dressed.wgsl', PATCH = {
  looks: [[D, 'fn look_at(square: Square, at: vec2<f32>) -> Look {', 'fn look_at(square: Square, at: vec2<f32>) -> Look {\n  if (view.count > 0u) { return Look(vec4<f32>(0.5, 0.5, 0.5, 0.0), vec4<f32>(0.0, 0.0, 1.0, 0.9)); }']],
  hollow: [[D, 'out.hollow = textureSampleLevel(hollows, levels, on_sheet(square, spot.at), square.layer, 0.0).x;', 'out.hollow = 1.0;']],
  held: [[D, '  if (held == 0u) {\n    // Nothing', '  if (held == 0u || view.count > 0u) {\n    // Nothing']],
  level: [[D, 'if (!is_dressed(plain.sides)) {', 'if (!is_dressed(plain.sides) || view.count > 0u) {']],
  lean: [[S, 'if ((it.how & LAID_SO) != 0u) {', 'if (view.count > 0u) { normal = normalize(round_ + 1e-3 * worn.lean); } else if ((it.how & LAID_SO) != 0u) {']],
  corner: [[S, 'if (is_dressed(plain.sides) && looks == 2u) {', 'if (is_dressed(plain.sides) && looks == 2u && view.count == 0u) {']],
  sun: [[S, 'sunshine(at.xy, deep, seen_as)', '1.0']],
  early: [[S, '  let agree = clamp(dot(face.agree, part), 0.0, 1.0) * worn.agree;', '  if (view.count > 0u) { return Told(vec4<f32>(normal * 0.5 + 0.5, 1.0), moved, vec2<f32>(1.0, 0.0)); }\n  let agree = clamp(dot(face.agree, part), 0.0, 1.0) * worn.agree;']],
  first: [[S, '  let rows = things[it.thing].now;\n  let front', '  if (view.count > 0u) { return Told(vec4<f32>(f32(who & 127u) / 127.0), vec2<f32>(0.0), vec2<f32>(1.0, 0.0)); }\n  let rows = things[it.thing].now;\n  let front']],
};
function patch(names) {
  for (const name of names) for (const [file, a, b] of PATCH[name]) { if (modules[file].split(a).length !== 2) throw new Error('patch ' + name + ' ' + modules[file].split(a).length); modules[file] = modules[file].replace(a, () => b); }
}
function again(name, times) { const k = frame.passes.findIndex(pass => pass.name === name); frame.passes.splice(k, 0, ...Array.from({length: times}, (_, i) => ({...frame.passes[k], name: name + ' ' + i}))); }
function split() { frame.passes = frame.passes.flatMap(pass => pass.compute ? pass.compute.map(step => ({...pass, name: pass.name + ': ' + step.program, compute: [step]})) : [pass]); }


/** For how many pages there is room: with what else pictures take that is 157 MB where textures are in blocks. */
const ROOM = 45 * 49;
/** This engine: one file of pictures stands for as many as there are plots, each with its own pages, as if no two were alike. */
export async function open(canvas, {places, folder}, {side, lights, patched = [], steps = false, room = ROOM, asks = 0}) {
  patch(patched);
  if (asks) again('pictures, ask', asks);
  if (steps) split();
  const adapter = await navigator.gpu.requestAdapter({powerPreference: 'high-performance'}), {maxStorageBufferBindingSize, maxBufferSize} = adapter.limits;
  const device = await adapter.requestDevice({requiredLimits: {maxStorageBufferBindingSize, maxBufferSize}, requiredFeatures: ['texture-compression-bc'].filter(name => adapter.features.has(name))}), errors = [];
  device.addEventListener('uncapturederror', event => errors.push(event.error.message));
  const format = navigator.gpu.getPreferredCanvasFormat(), context = canvas.getContext('webgpu');
  context.configure({device, format, alphaMode: 'opaque'});
  let pictures = null, frozen = false;
  const waits = [];
  let asked = 0;
  if (side) {
    const file = await openPictures(folder + 'plot.pics'), [one] = file.pictures, long = one.pages.length;
    pictures = {pictures: places.map((_, k) => ({...one, first: k * long})), page: which => ++asked && frozen ? new Promise(done => waits.push(done)).then(() => file.page(which % long)) : file.page(which % long)};
  }
  const drawing = createVirtualGeometry(device, {surfaces: [await (await fetch(folder + 'plot.clus')).arrayBuffer()], format, pictures, rooms: {leaves: side ? room : 0}});
  await drawing.ready();
  drawing.resize(canvas.width, canvas.height);
  drawing.make(places.map((_, k) => side ? {picture: k, baseColor: [1, 1, 1], roughness: 1, metallic: 1} : {baseColor: [0.35, 0.3, 0.22], roughness: 0.9}));
  drawing.stand(places.map(([x, y, z], k) => ({surface: 0, rows: [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z], matter: k})));
  const four = v => [...v, 0], light = {sun: four(lights.sun), sunlight: four(lights.sunlight), above: four(lights.above), below: four(lights.below), shadow: false, steady: true};
  let calm = 0, since = 0;
  return {
    name: 'this-3d, WebGPU',
    draw({eye, at}) {
      const encoder = device.createCommandEncoder();
      drawing.draw(encoder, {...light, ...virtualView({eye, at, fov: FOV, near: NEAR}, canvas.width, canvas.height)}, context.getCurrentTexture().createView());
      device.queue.submit([encoder.finish()]);
    },
    freeze: own => { frozen = own; if (!own) for (const done of waits.splice(0)) done(); },
    done: () => device.queue.onSubmittedWorkDone(),
    passes: drawing.passes, only: many => drawing.only(many),
    // Each pixel is asked what it looks at in every sixteenth frame, and what it says takes some more to come back.
    async whole() {
      if (errors.length) throw new Error(errors[0]);
      const {waiting, lacking} = (await drawing.tell()).pictures;
      if (waiting || lacking) calm = 0;
      else if (calm++ === 0) since = performance.now();
      if (calm <= 24 && side) return false;
      calm = 0;
      return true;
    },
    calm: () => performance.now() - since,
    told: async () => (await drawing.tell()).pictures,
    asked: () => { const own = asked; asked = 0; return own; },
  };
}
