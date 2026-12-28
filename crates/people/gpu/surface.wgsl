// What a person is made of, closer than any picture shows: the pores and the plates of the skin, an eye with its depth, the inside of a mouth. Pure functions: an engine puts
// this text before its own and calls them; every name begins with `living_`. They read one picture, a noise that repeats, 256 points across, whose four channels go from
// coarse to fine; the engine says how: `fn living_noise(at: vec2f, across: f32) -> vec4f`, at this place, for a pixel that covers `across` of it.

// The points a surface is sown with: the nearest one to `q`, on a grid of side one. xy: the way to it; z: its square distance; w: its own draw.
fn living_sown(q: vec2f) -> vec4f {
  let c = floor(q); var best = vec4f(0.0, 0.0, 9.0, 0.0);
  for (var i = -1; i <= 1; i++) { for (var j = -1; j <= 1; j++) {
    let k = c + vec2f(f32(i), f32(j));
    let z = fract(k * vec2f(0.1031, 0.1137)); let s = z + dot(z, z.yx + 33.33); let d = k + fract((s.x + s.y) * vec2f(s.x * 7.31, s.y * 5.17) * 13.7) - q; let l = dot(d, d);
    if (l < best.z) { best = vec4f(d, l, fract((s.x + s.y) * 3.71)); }
  } }
  return best;
}

// The pores of a skin, as slopes; `m`: metres, along the skin.
fn living_pores(m: vec2f) -> vec2f {
  let s = living_sown(m / 0.00125); let r = sqrt(s.z);
  return s.xy / max(r, 1e-3) * smoothstep(0.02, 0.12, r) * (1.0 - smoothstep(0.16, 0.34, r)) + 0.35 * s.xy;
}

// The skin from very near: fine lines that cross and cut it into small plates, further apart and deeper with age. `m`: metres, along the skin. xy: the slope; z: one at the
// bottom of a line.
fn living_plates(m: vec2f, age: f32) -> vec3f {
  let size = 0.00052 * (1.0 + 0.016 * max(age - 20.0, 0.0));
  let q = vec2f(m.x + 0.25 * m.y, m.y * 0.82) / size; let c = floor(q);
  var a = vec2f(9.0); var b = vec2f(9.0); var da = 99.0; var db = 99.0;
  for (var i = -1; i <= 1; i++) { for (var j = -1; j <= 1; j++) {
    let k = c + vec2f(f32(i), f32(j));
    let z = fract(k * vec2f(0.1031, 0.1137)); let s = z + dot(z, z.yx + 33.33); let v = k + 0.08 + 0.84 * fract((s.x + s.y) * vec2f(s.x * 7.31, s.y * 5.17) * 13.7) - q; let l = dot(v, v);
    if (l < da) { b = a; db = da; a = v; da = l; } else if (l < db) { b = v; db = l; }
  } }
  let way = normalize(b - a + vec2f(1e-4)); let edge = dot(0.5 * (a + b), way); let line = exp(-edge * edge / 0.017);
  // (Each plate is domed: light only shines on one side of it, and a skin shines by a thousand points, never in one glint.)
  let high = 0.55 + 0.9 * fract(dot(c + a, vec2f(0.713, 0.391)) * 5.17);
  return vec3f(way * line * edge * 9.0 - a * 0.85 * high * (1.0 - line), line);
}

// An eye. The gaze that goes in is bent by the cornea and only meets the iris three millimetres behind: it has depth, and moves as one goes around it. What the ball reflects
// is kept to what lids, lashes and brow let it see: without that, an eye in the shade reflects a sky it does not see, and glows.
struct LivingEye {
  // In the frame of the eye: its surface, and the way the bottom of the cup of its iris faces.
  normal: vec3f, deep: vec3f,
  base: vec3f, rough: f32,
  // How much of the iris is here; how much of a reflection the lids let through.
  iris: f32, glint: f32,
}
// `p`: millimetres around the axis of the iris; `v`: towards who looks, in the frame of the eye (z: out of it); `colour`: of the iris; `day`: how bright it is (the pupil closes);
// `fine`: millimetres in a pixel; `sees`, `opening`: how much of the outside this point of the ball sees, and in what direction.
fn living_eye(p: vec2f, v: vec3f, colour: vec3f, day: f32, fine: f32, sees: f32, opening: vec3f) -> LivingEye {
  let r = length(p);
  let cornea = vec3f(p, sqrt(max(60.84 - r * r, 1.0))) / 7.8; let ball = vec3f(p, sqrt(max(144.0 - r * r, 1.0))) / 12.0;
  let n = normalize(mix(cornea, ball, smoothstep(5.2, 6.6, r)));
  let d = refract(-v, normalize(cornea), 0.7485);
  let high = sqrt(max(60.84 - r * r, 1.0)) - 5.1 + 0.4;
  let q = p + d.xy * (high / max(-d.z, 0.25)); let ri = length(q) / 5.8;
  let turn = atan2(q.y, q.x) * 0.15915494;
  let f1 = living_noise(vec2f(turn * 3.0, ri * 0.22 + 0.31), fine * 0.109).a; let f2 = living_noise(vec2f(turn * 8.0, ri * 0.45), fine * 0.289).a;
  let pupil = mix(2.15, 1.35, day) / 5.8;
  var iris = colour * mix(0.35, 1.9, clamp((0.6 * f1 + 0.4 * f2 - 0.5) * 1.8 + 0.5, 0.0, 1.0)) * (1.35 - 0.5 * smoothstep(0.45, 0.95, ri));
  iris *= mix(vec3f(1.35, 1.05, 0.7), vec3f(1.0), smoothstep(pupil + 0.05, pupil + 0.24, ri)) * (1.0 - 0.82 * smoothstep(0.78, 1.0, ri));
  iris = mix(vec3f(0.0015), iris, smoothstep(pupil - 0.02, pupil + 0.03 + fine * 0.12, ri));
  // The white is not white: pink towards its corners, with vessels running over it.
  let vein = living_noise(p * 0.055 + 0.4, fine * 0.055); let thread = 1.0 - smoothstep(0.0, 0.05, abs(vein.b - 0.5));
  var white = vec3f(0.51, 0.43, 0.385) * (0.92 + 0.14 * vein.a);
  white = mix(white, vec3f(0.44, 0.17, 0.13), 0.45 * thread * smoothstep(6.2, 8.5, r)); white = mix(white, vec3f(0.5, 0.29, 0.24), 0.65 * smoothstep(7.5, 11.0, r));
  let m = 1.0 - smoothstep(5.3, 6.3, r);
  // (Between two lids the outside is a slit: wide, and the lower the less of it is left.)
  let back = reflect(-v, n); let away = length((back.xy - opening.xy) / vec2f(0.98, max(sees, 0.08))) + step(back.z, 0.0);
  // (The iris is a cup: the cornea gathers light on the side away from where it comes.)
  return LivingEye(n, normalize(mix(n, normalize(vec3f(-q * 0.1, 1.0)), m)), mix(white, iris, m), mix(0.2, 0.07, m), m, 1.0 - smoothstep(0.7, 1.12, away));
}

// The inside of a mouth: all is wet there; saliva lays a sharp glint over a flesh that drinks light.
struct LivingMouth {
  // Its slope along the picture; its flesh (0: thin; 1: thick); how much of the outside it sees.
  slope: vec2f, base: vec3f, rough: f32, thick: f32, open: f32,
}
// `kind`: what the point is made of (0 the lining, 1 a gum, 2 the tongue, 3 a tooth: `mouth::Matter`); `at`: its place on the picture, a decimetre wide; `across`: what a pixel
// covers of it; `sees`: how much of the outside it sees when the mouth is open; `opens`: how open it is.
fn living_mouth(kind: i32, colour: vec3f, at: vec2f, across: f32, sees: f32, opens: f32) -> LivingMouth {
  let near = 1.0 - smoothstep(0.15, 0.7, across * 100.0);
  let coarse = living_noise(at * 5.0, across * 5.0); let small = living_noise(at * 21.0, across * 21.0);
  // (Shut, it sees nothing; and the light that comes in is soon lost, but on the front teeth.)
  var s = LivingMouth(vec2f(0.0), colour, 0.3, 1.0, clamp(pow(sees, 1.15) * mix(0.55, 1.15, smoothstep(0.05, 0.75, opens)), 0.0, 1.0));
  if (kind == 3) {
    // Enamel: nearly polished, with fine waves across it; under it, ivory gives light back from afar.
    s.rough = 0.24 + 0.1 * coarse.a; s.slope = (small.xy - 0.5) * 0.05 + (coarse.xy - 0.5) * 0.09; s.thick = 0.55;
  } else if (kind == 2) {
    // The tongue: a velvet of papillae, and a few, larger and redder.
    let w = living_sown(at * 95.0); let r = sqrt(w.z); let large = step(0.93, w.w);
    s.slope = -w.xy * (1.0 - smoothstep(0.25, 0.6, r)) * mix(0.9, 1.6, large) * near; s.rough = 0.46;
    s.base *= mix(vec3f(1.0), mix(vec3f(1.12, 1.16, 1.16), vec3f(1.05, 0.55, 0.55), large) * (1.0 - 0.25 * smoothstep(0.3, 0.6, r)), near);
  } else if (kind == 1) { s.rough = 0.27; s.slope = ((coarse.xy - 0.5) * 0.35 + (small.xy - 0.5) * 0.3) * near; }
  else { s.rough = 0.25; s.slope = (coarse.xy - 0.5) * 0.4; }
  return s;
}

// ——— The folds that a face makes when it moves ———
// A ridge every `step`, sharp at the bottom and round on top, at `phase` (one from a fold to the next). x: how fast it rises along the phase, for a height of one; y: one at the
// bottom of a fold.
fn living_ridge(phase: f32) -> vec2f {
  let s = sin(LIVING_TURN * 0.5 * phase); let c = cos(LIVING_TURN * 0.5 * phase); let h = sqrt(s * s + 0.045);
  return vec2f(s * c * LIVING_TURN * 0.5 / h, exp(-s * s / 0.05));
}
const LIVING_TURN = 6.2831853;
// A fold along a line: `d`, the way from it; `wide`, how wide it is. xy: its slope; z: one at its bottom.
fn living_crease(d: vec2f, wide: f32) -> vec3f { let e = exp(-dot(d, d) / (wide * wide)); return vec3f(2.0 * d / (wide * wide) * e, e); }
fn living_to_line(p: vec2f, a: vec2f, b: vec2f) -> vec2f { let u = b - a; return p - (a + u * clamp(dot(p - a, u) / dot(u, u), 0.0, 1.0)); }
fn living_nearest(a: vec2f, b: vec2f) -> vec2f { return select(b, a, dot(a, a) < dot(b, b)); }
fn living_four(x: f32) -> vec4f { let v = floor(x + 0.5); return vec4f(v % 32.0, floor(v / 32.0) % 32.0, floor(v / 1024.0) % 32.0, floor(v / 32768.0)) / 31.0; }

// `at`: the place on the picture of the face; `wide`: how many metres that picture spreads over; `fine`: metres in a pixel; `much`: how much of each family (`folds::packed`);
// `age`: years. xy: the slope; z: one at the bottom of a fold, where less light comes.
fn living_folds(at: vec2f, wide: f32, fine: f32, much: vec3f, age: f32) -> vec3f {
  if (much.x + much.y + much.z < 0.5) { return vec3f(0.0); }
  let a = living_four(much.x); let b = living_four(much.y); let c = living_four(much.z);
  // (All faces have the same picture: places are told on it, in parts of 1024, folded on the right side.)
  let p = at * 1024.0; let left = p.x > 512.0; let q = vec2f(min(p.x, 1024.0 - p.x), p.y);
  let warp = living_noise(p * 0.0031, 0.004) - 0.5; let own = living_noise(p * 0.0013 + 0.37, 0.004) - 0.5;
  var g = vec2f(0.0); var low = 0.0;
  // The forehead: lines that follow the brows, broken and uneven.
  let up = select(a.x, a.y, left);
  if (up > 0.0 && q.y < 200.0) {
    let r = living_ridge((q.y + 0.00028 * (512.0 - q.x) * (512.0 - q.x) - 5.0 * cos((512.0 - q.x) * 0.021) + 30.0 * warp.x) / 27.0);
    let k = up * smoothstep(225.0, 300.0, q.x) * exp(-pow((q.y - 116.0) / 47.0, 2.0)) * clamp(0.85 + 1.6 * own.x, 0.25, 1.4);
    g.y += 0.52 * k * r.x / 27.0; low += k * r.y;
  }
  // Between the brows: two lines that stand, and one across the root of the nose.
  let frown = select(a.z, a.w, left);
  if (frown > 0.0 && q.x > 430.0 && q.y > 130.0 && q.y < 300.0) {
    let k = frown * exp(-pow((q.y - 218.0) / 34.0, 2.0));
    let x1 = living_crease(vec2f(q.x - 490.0 + 0.06 * (q.y - 215.0) + 6.0 * warp.y, 0.0), 6.5); let x2 = living_crease(vec2f(q.x - 468.0 + 0.2 * (q.y - 215.0) + 8.0 * warp.x, 0.0), 7.5);
    let y1 = living_crease(vec2f(0.0, q.y - 268.0 - 5.0 * warp.z), 6.0);
    g += 0.42 * k * x1.xy + 0.22 * k * x2.xy + 0.3 * frown * smoothstep(466.0, 492.0, q.x) * y1.xy; low += k * (x1.z + 0.5 * x2.z);
  }
  // The corner of the eye: rays; and under it, arcs.
  let eye = select(b.x, b.y, left);
  if (eye > 0.0 && q.x < 430.0 && q.y > 200.0 && q.y < 400.0) {
    let d = q - vec2f(304.0, 291.0); let r2 = max(dot(d, d), 1.0); let r = sqrt(r2); let turn = atan2(d.y, -d.x);
    let k = eye * smoothstep(8.0, 24.0, r) * smoothstep(92.0, 40.0, r) * smoothstep(1.2, 0.7, abs(turn - 0.12)) * step(d.x, 0.0) * clamp(0.9 + 1.4 * own.y, 0.3, 1.4);
    let ray = living_ridge(turn / 0.3 + 2.2 * warp.x + 0.5);
    g += 0.34 * k * ray.x / 0.3 * vec2f(d.y, -d.x) / r2 * smoothstep(0.0, 30.0, r); low += 0.8 * k * ray.y;
    let e = (q - vec2f(366.0, 268.0)) / vec2f(1.0, 0.62); let l = length(e); let arc = living_ridge(l / 11.5 + 1.2 * warp.y);
    let m = eye * exp(-pow((q.y - 324.0) / 13.0, 2.0)) * exp(-pow((q.x - 364.0) / 40.0, 2.0));
    g += 0.12 * m * arc.x / 11.5 * e / max(l, 1.0) / vec2f(1.0, 0.62); low += 0.5 * m * arc.y;
  }
  // The side of the nose.
  let nose = select(b.z, b.w, left);
  if (nose > 0.0 && abs(q.x - 476.0) < 80.0 && abs(q.y - 334.0) < 90.0) {
    let way = normalize(vec2f(0.42, 0.9)); let r = living_ridge(dot(q, way) / 13.0 + 1.6 * warp.x);
    let k = nose * exp(-dot((q - vec2f(480.0, 330.0)) / vec2f(27.0, 34.0), (q - vec2f(480.0, 330.0)) / vec2f(27.0, 34.0)));
    g += 0.3 * k * r.x / 13.0 * way; low += k * r.y;
  }
  // From the nose to the mouth, and, past the corner of the lips, a second one.
  let smile = select(c.x, c.y, left);
  if (smile > 0.0 && q.x < 470.0 && q.y > 420.0 && q.y < 680.0) {
    let w = vec2f(7.0 * warp.x, 0.0);
    let d = living_nearest(living_nearest(living_to_line(q + w, vec2f(432.0, 456.0), vec2f(404.0, 496.0)), living_to_line(q + w, vec2f(404.0, 496.0), vec2f(378.0, 548.0))), living_to_line(q + w, vec2f(378.0, 548.0), vec2f(370.0, 598.0)));
    let k1 = smile * smoothstep(620.0, 560.0, q.y); let x1 = living_crease(d, 7.0);
    let e = living_nearest(living_to_line(q + w, vec2f(362.0, 520.0), vec2f(345.0, 566.0)), living_to_line(q + w, vec2f(345.0, 566.0), vec2f(349.0, 616.0)));
    let k2 = smile * smile * smoothstep(505.0, 545.0, q.y) * smoothstep(630.0, 590.0, q.y); let x2 = living_crease(e, 8.0);
    g += 0.55 * k1 * x1.xy + 0.3 * k2 * x2.xy; low += k1 * x1.z + 0.5 * k2 * x2.z;
  }
  // Around lips that gather.
  if (c.z > 0.0 && abs(p.x - 512.0) < 210.0 && abs(p.y - 577.0) < 150.0) {
    let d = p - vec2f(512.0, 577.0); let rr = length(d / vec2f(118.0, 80.0)); let turn = atan2(d.y, d.x); let r = living_ridge(turn / 0.17 + 1.8 * warp.x);
    let k = c.z * smoothstep(0.9, 1.08, rr) * smoothstep(1.7, 1.2, rr) * mix(0.25, 1.0, smoothstep(24.0, 60.0, age));
    let s = 0.26 * k * r.x / 0.17 * vec2f(-d.y, d.x) / max(dot(d, d), 1.0); g += vec2f(select(s.x, -s.x, left), s.y); low += 0.7 * k * r.y;
  }
  // A chin that puckers: dimples.
  if (c.w > 0.0 && abs(p.x - 512.0) < 120.0 && abs(p.y - 695.0) < 80.0) {
    let k = c.w * exp(-dot((p - vec2f(512.0, 697.0)) / vec2f(56.0, 28.0), (p - vec2f(512.0, 697.0)) / vec2f(56.0, 28.0)));
    let h = living_noise(p * 0.0125, 0.012).b; let hx = living_noise((p + vec2f(3.0, 0.0)) * 0.0125, 0.012).b; let hy = living_noise((p + vec2f(0.0, 3.0)) * 0.0125, 0.012).b;
    let s = 1.7 * k * vec2f(hx - h, hy - h) / 3.0; g += vec2f(select(s.x, -s.x, left), s.y); low += k * smoothstep(0.5, 0.35, h);
  }
  // (So far in millimetres for a part of the picture; and what a pixel cannot show is not there.)
  let deep = mix(0.5, 1.7, clamp((age - 18.0) / 50.0, 0.0, 1.0)) * (1.0 - smoothstep(0.0009, 0.003, fine));
  g = clamp(-g * deep * 1.024 / wide, vec2f(-1.1), vec2f(1.1));
  return vec3f(select(g.x, -g.x, left), g.y, clamp(low * deep, 0.0, 1.0));
}

// ---- What is worn.

// A cord that goes up and down, seen from over it: its slope along `x`, and its height (0 to 1). `x` in turns.
fn living_round(x: f32) -> vec2f { let a = 6.2831853 * x; return vec2f(sin(a), 0.5 + 0.5 * cos(a)); }

// The threads of a cloth. `weave`: 1 a jersey, 2 a denim, 3 a wool, 4 a leather, 5 a rubber, 6 a cord, 7 a twill; `at`: where on its piece, in metres; `fine`: how many metres a pixel
// covers. xy: minus the gradient of its height, for the normal; z: what its shade and its dye make of its colour (around 1); w: how much rougher it is.
fn living_cloth(weave: i32, at: vec2f, fine: f32) -> vec4f {
  let n = living_noise(at / 0.061, fine / 0.061);
  if (weave == 1 || weave == 3) {
    // Knitted: columns of loops, each a V in the next.
    let size = select(vec2f(0.00072, 0.00058), vec2f(0.0041, 0.0033), weave == 3);
    let see = 1.0 - smoothstep(0.35, 0.95, fine / size.x);
    var o = vec4f(0.0, 0.0, 1.0 + 0.03 * (n.b - 0.5), 0.0);
    if (see > 0.0) {
      let wander = (living_noise(at / (size.x * 40.0), fine / (size.x * 40.0)).ba - 0.5) * 0.5;
      let q = at / size + wander; let u = fract(q.x) - 0.5; let side = sign(u);
      // (Each leg of the V is a strand: it leans, and is round.)
      let along = q.y - 0.9 * abs(u); let strand = living_round(along); let column = living_round(2.0 * abs(u) - 0.5 + 0.0);
      let gap = smoothstep(0.0, 0.16, abs(u)) * smoothstep(0.5, 0.36, abs(u));
      let h = (0.35 + 0.65 * strand.y) * gap;
      let fuzz = living_noise(at / (size.x * 5.0), fine / (size.x * 5.0));
      o.x = see * (0.55 * strand.x * -0.9 * side * gap - 0.55 * side * column.x * (1.0 - gap * 0.5)) + see * (fuzz.r - 0.5) * 0.35;
      o.y = see * 0.60 * strand.x * gap + see * (fuzz.g - 0.5) * 0.35;
      o.z *= mix(1.0, 0.66 + 0.52 * h + 0.16 * (fuzz.a - 0.5), see);
    }
    return o;
  }
  if (weave == 2 || weave == 7) {
    // Woven aslant: ribs of dyed threads, and between them, on a denim, the white of the others.
    let one = select(0.00058, 0.00092, weave == 2);
    let see = 1.0 - smoothstep(0.35, 0.95, fine / one);
    // (Threads are not all as thick: a denim shows it from afar, in streaks along them.)
    let streak = living_noise(vec2f(at.x / 0.0095, at.y / 0.24), fine / 0.0095); let slub = living_noise(vec2f(at.x / 0.0034, at.y / 0.10), fine / 0.0034);
    let own = select(0.03, 0.10, weave == 2) * (streak.b - 0.5) + select(0.04, 0.20, weave == 2) * (slub.a - 0.5);
    var o = vec4f(0.0, 0.0, 1.0 + own + 0.03 * (n.b - 0.5), 0.0);
    if (see > 0.0) {
      let q = at / one; let r = q.x * 0.62 + q.y; let t = q.x * 1.6 - q.y * 0.4 + 0.37 * floor(r);
      let rib = living_round(r); let bead = living_round(t);
      let h = 0.62 * rib.y + 0.38 * bead.y;
      o.x = see * (0.62 * 0.42 * rib.x + 0.5 * bead.x); o.y = see * (0.62 * rib.x - 0.16 * bead.x);
      o.z *= mix(1.0, 0.62 + 0.62 * h + select(0.0, 0.75, weave == 2) * smoothstep(0.30, 0.05, rib.y) * smoothstep(0.35, 0.8, bead.y), see);
    }
    return o;
  }
  if (weave == 4) {
    // Leather: a grain of small swellings between fine furrows, and creases where it bends.
    let see = 1.0 - smoothstep(0.0004, 0.0013, fine); let e = 0.004;
    let a = at / 0.0125; let f = fine / 0.0125;
    let g0 = living_noise(a, f); let gx = living_noise(a + vec2f(e, 0.0), f); let gy = living_noise(a + vec2f(0.0, e), f);
    let slope = vec2f(g0.a - gx.a, g0.a - gy.a) * 3.2 + vec2f(g0.b - gx.b, g0.b - gy.b) * 2.0;
    return vec4f(slope * see, 1.0 + 0.14 * (n.b - 0.5) + 0.20 * (g0.a - 0.5) * see, 0.16 * (n.a - 0.5) + 0.10 * (g0.b - 0.5));
  }
  if (weave == 5) { let g0 = living_noise(at / 0.008, fine / 0.008); return vec4f((g0.rg - 0.5) * 0.10, 1.0 + 0.10 * (n.b - 0.5), 0.10 * (n.a - 0.5)); }
  // A cord: strands that cross.
  let one = 0.0011; let see = 1.0 - smoothstep(0.35, 0.95, fine / one);
  let q = at / one; let a = living_round(q.x + q.y); let b = living_round(q.x - q.y); let over = living_over(q);
  let c = mix(a, b, over);
  return vec4f(see * 0.6 * c.x, see * 0.6 * c.x * mix(1.0, -1.0, over), mix(1.0, 0.62 + 0.55 * c.y, see), 0.0);
}
fn living_over(q: vec2f) -> f32 { return smoothstep(-0.2, 0.2, sin(6.2831853 * q.x) * sin(6.2831853 * q.y * 0.5)); }
