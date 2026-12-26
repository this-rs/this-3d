// Cuts pieces out of a program, to see what each of them takes.
import {frame, modules} from './engine/virtual-geometry-program.js';
const S = 'shade.wgsl', PATCH = {
  first: [[S, '  let rows = things[it.thing].now;\n  let front', '  if (view.count > 0u) { return Told(vec4<f32>(f32(who & 127u) / 127.0), vec2<f32>(0.0), vec2<f32>(1.0, 0.0)); }\n  let rows = things[it.thing].now;\n  let front']],
  corners: [[S, '  let eye = normalize(view.eye - point);\n', '  if (view.count > 0u) { return Told(vec4<f32>(round_ * 0.5 + 0.5, 1.0), moved, vec2<f32>(1.0, 0.0)); }\n  let eye = normalize(view.eye - point);\n']],
  early: [[S, '  let agree = clamp(dot(face.agree, part), 0.0, 1.0) * worn.agree;', '  if (view.count > 0u) { return Told(vec4<f32>(normal * 0.5 + 0.5, 1.0), moved, vec2<f32>(1.0, 0.0)); }\n  let agree = clamp(dot(face.agree, part), 0.0, 1.0) * worn.agree;']],
  nopict: [[S, 'if (is_dressed(plain.sides) && looks == 2u) {', 'if (is_dressed(plain.sides) && looks == 2u && view.count == 0u) {']],
  nosun: [[S, 'sunshine(at.xy, deep, seen_as)', '1.0']],
  nostir: [[S, 'select(0.0, 1.0, is_stirred(at.xy, deep))', '0.0']],
  noaround: [[S, '    let around = from_around(at.xy, point, normal, reflect(-eye, normal), sky);', '    let around = Around(sky, sky, 1.0);']],
  nolamps: [[S, '  if (lamp_count() > 0u) {\n    let deep', '  if (lamp_count() > 0u && view.count == 0u) {\n    let deep']],
  nolook: [[S, 'fn lamplight(k: u32, lamp: Lamp, way: vec3<f32>, own: Own, pixel: f32) -> f32 {', 'fn lamplight(k: u32, lamp: Lamp, way: vec3<f32>, own: Own, pixel: f32) -> f32 {\n  if (view.count > 0u) { return 0.5; }']],
  // Trials of doing the same with less.
  pfront: [[S, 'return Corner(vec4<f32>(at.spot, 1.0) * front, put(rows, own),', 'let world = put(rows, own);\n  return Corner((view.clip * vec4<f32>(world, 1.0)).xyw, world,']],
  prest: [[S, 'let moved = gone(at.xy, view.before * vec4<f32>(put(things[it.thing].before, was), 1.0));', 'let moved = gone(at.xy, view.before * vec4<f32>(point, 1.0));']],
  pturns: [[S, 'let turns = max(right, up);', 'let turns = vec3<f32>(0.0);']],
  pown: [[S, '  return Own(world, point, normalize(out), rough + 1e-6 * whole, min(wide.x, min(wide.y, wide.z)), min(far.x, min(far.y, far.z)));', '  return Own(world, point, normalize(out), rough + 1e-5, 0.0, 1e9);']],
  psun1: [[S, 'fn looked_at(sun: Sun, level: u32, spot: Spot, own: Own) -> vec4<f32> {', 'fn looked_at(sun: Sun, level: u32, spot: Spot, own: Own) -> vec4<f32> {\n  if (view.count > 0u) { return vec4<f32>(fract(spot.high * 7.0 + spot.slope.x + spot.steep + own.rough), 0.0, 0.0, 1.0); }']],
  pone: [[S, 'if (sum.share <= 0.25) {', 'if (sum.share <= 0.0) {']],
  noloop: [[S, '        if (dot(off, off) >= there.w * there.w) {', '        if (dot(off, off) >= there.w * there.w || view.count > 0u) {']],
};
for (const name of (new URLSearchParams(location.search).get('essai') ?? '').split('+').filter(Boolean)) for (const [file, a, b] of PATCH[name]) {
  if (modules[file].split(a).length !== 2) throw new Error(`${name}: ${modules[file].split(a).length - 1}`);
  modules[file] = modules[file].replace(a, () => b);
}
