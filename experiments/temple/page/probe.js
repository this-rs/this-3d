// Cuts pieces out of a program, to see what each of them takes.
import {frame, modules} from './engine/virtual-geometry-program.js';
const S = 'shade.wgsl', PATCH = {
  first: [[S, '  let rows = things[it.thing].now;\n  let across', '  if (view.count > 0u) { return Told(vec4<f32>(f32(who & 127u) / 127.0), vec2<f32>(0.0), vec2<f32>(1.0, 0.0)); }\n  let rows = things[it.thing].now;\n  let across']],
  corners: [[S, '  let eye = normalize(view.eye - point);\n', '  if (view.count > 0u) { return Told(vec4<f32>(round_ * 0.5 + 0.5, 1.0), moved, vec2<f32>(1.0, 0.0)); }\n  let eye = normalize(view.eye - point);\n']],
  early: [[S, '  let agree = clamp(dot(face.agree, part), 0.0, 1.0) * worn.agree;', '  if (view.count > 0u) { return Told(vec4<f32>(normal * 0.5 + 0.5, 1.0), moved, vec2<f32>(1.0, 0.0)); }\n  let agree = clamp(dot(face.agree, part), 0.0, 1.0) * worn.agree;']],
  nopict: [[S, 'if (is_dressed(plain.sides) && it.uv_step > 0.0) {', 'if (is_dressed(plain.sides) && it.uv_step > 0.0 && view.count == 0u) {']],
  nosun: [[S, 'sunshine(at.xy, deep, seen_as, luck)', '1.0']],
  nostir: [[S, 'select(0.0, 1.0, is_stirred(at.xy, deep))', '0.0']],
  noaround: [[S, '    let around = from_around(at.xy, point, normal, reflect(-eye, normal), sky);', '    let around = Around(sky, sky, 1.0);']],
  nolamps: [[S, '  if (lamp_count() > 0u) {\n    let deep', '  if (lamp_count() > 0u && view.count == 0u) {\n    let deep']],
  nolook: [[S, 'fn lamplight(k: u32, lamp: Lamp, way: vec3<f32>, own: Own, pixel: f32, luck: f32) -> f32 {', 'fn lamplight(k: u32, lamp: Lamp, way: vec3<f32>, own: Own, pixel: f32, luck: f32) -> f32 {\n  if (view.count > 0u) { return 0.5; }']],
  // Trials of doing the same with less.
  pbook: [[S, 'level_at(deep, book.coarser);\n  let steep', 'level_at(deep, 0.0);\n  let steep'], [S, 'level_at(deep, book.coarser);\n  let at = from_sun', 'level_at(deep, 0.0);\n  let at = from_sun'], [S, '(book.anew & 1u) != 0u || ', '']],
  pturns: [[S, 'let turns = max(right, up);', 'let turns = vec3<f32>(0.0);']],
  pown: [[S, '  return Own(world, point, normalize(out), rough + 1e-6 * whole, min(wide.x, min(wide.y, wide.z)), min(far.x, min(far.y, far.z)));', '  return Own(world, point, normalize(out), rough + 1e-5, 0.0, 1e9);']],
  psun1: [[S, 'fn looked_at(sun: Sun, level: u32, spot: Spot, own: Own) -> vec4<f32> {', 'fn looked_at(sun: Sun, level: u32, spot: Spot, own: Own) -> vec4<f32> {\n  if (view.count > 0u) { return vec4<f32>(fract(spot.high * 7.0 + spot.slope.x + spot.steep + own.rough), 0.0, 0.0, 1.0); }']],
  pone: [[S, 'if (sum.share <= 0.25) {', 'if (sum.share <= 0.0) {']],
  noloop: [[S, '      if (dot(off, off) >= there.w * there.w) {', '      if (dot(off, off) >= there.w * there.w || view.count > 0u) {']],
  sameway: [[S, 'bits = lamp_word(heeded + 4u + ((own.x + 3u * own.y + 5u * view.count) % WAYS_TO_TAKE));', 'bits = lamp_word(heeded + 4u + ((5u * view.count) % WAYS_TO_TAKE));']],
  sameluck: [[S, 'var one = Looked(0.0, 0u, 0.0, 0.0, u.x, 1.0);', 'var one = Looked(0.0, 0u, 0.0, 0.0, fract(f32(view.count % 4096u) * 0.6180339887), 1.0);']],
  sameblock: [[S, 'let block = vec2<u32>(clamp(at.xy / side + u.yz - 0.5,', 'let block = vec2<u32>(clamp(at.xy / side,']],
  noblock: [[S, '  if (size > 0.0) {\n    // As wide as what shines is', '  if (size > 0.0 && view.count == 0u) {\n    // As wide as what shines is']],
  t8: [['lamps.wgsl', 'const TAKEN = 6u;', 'const TAKEN = 8u;']], t4: [['lamps.wgsl', 'const TAKEN = 6u;', 'const TAKEN = 4u;']],
};
// How many go side by side along the ways of light, and how much each may spend.
const groups = many => () => { for (const pass of frame.passes) for (const step of pass.compute ?? []) if (step.program === 'follow') step.groups = [many]; };
Object.assign(PATCH, {g32: [groups(32)], g128: [groups(128)], g192: [groups(192)], g256: [groups(256)], g512: [groups(512)],
  p20: [['follow.wgsl', 'const PATIENCE = 40u;', 'const PATIENCE = 20u;']], p80: [['follow.wgsl', 'const PATIENCE = 40u;', 'const PATIENCE = 80u;']],
  w32: [['follow.wgsl', '@compute @workgroup_size(64)\nfn follow()', '@compute @workgroup_size(32)\nfn follow()'], groups(256)]});
for (const name of (new URLSearchParams(location.search).get('essai') ?? '').split('+').filter(Boolean)) for (const cut of PATCH[name]) {
  if (typeof cut === 'function') { cut(); continue; }
  const [file, a, b] = cut;
  if (modules[file].split(a).length !== 2) throw new Error(`${name}: ${modules[file].split(a).length - 1}`);
  modules[file] = modules[file].replace(a, () => b);
}
