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
// What the years did to it (`extras.this.oeil.vecu` of a file): the white, and how much its vessels show; the pale ring in the edge of the cornea, above and below, then on its
// sides; how dark the edge of the iris is, and how much the iris has faded; the pupil in the dark and in the light (its radius, in millimetres); how much light the lens gives back; the yellow patches by the nose
// and by the temple.
struct LivingSight { white: vec3f, vessels: f32, ring: vec2f, rim: f32, haze: f32, pupil: vec2f, stain: vec2f, faded: f32, }
// An eye that nothing happened to.
fn living_new_sight() -> LivingSight { return LivingSight(vec3f(0.40, 0.335, 0.30), 0.45, vec2f(0.0), 0.82, 0.0, vec2f(2.15, 1.35), vec2f(0.0), 0.0); }
// `p`: millimetres around the axis of the iris; `v`: towards who looks, in the frame of the eye (z: out of it); `colour`: of the iris; `day`: how bright it is (the pupil closes);
// `fine`: millimetres in a pixel; `sees`, `opening`: how much of the outside this point of the ball sees, and in what direction.
fn living_eye(p: vec2f, v: vec3f, colour: vec3f, day: f32, fine: f32, sees: f32, opening: vec3f) -> LivingEye {
  return living_eye_seen(p, v, colour, day, fine, sees, opening, living_new_sight(), 1.0);
}
// The same, of someone who has an age. `side`: which way of `p.x` its temple is (1 or -1).
fn living_eye_seen(p: vec2f, v: vec3f, colour: vec3f, day: f32, fine: f32, sees: f32, opening: vec3f, life: LivingSight, side: f32) -> LivingEye {
  let r = length(p);
  let cornea = vec3f(p, sqrt(max(60.84 - r * r, 1.0))) / 7.8; let ball = vec3f(p, sqrt(max(144.0 - r * r, 1.0))) / 12.0;
  let n = normalize(mix(cornea, ball, smoothstep(5.2, 6.6, r)));
  let d = refract(-v, normalize(cornea), 0.7485);
  let high = sqrt(max(60.84 - r * r, 1.0)) - 5.1 + 0.4;
  let q = p + d.xy * (high / max(-d.z, 0.25)); let ri = length(q) / 5.8;
  let turn = atan2(q.y, q.x) * 0.15915494;
  let f1 = living_noise(vec2f(turn * 3.0, ri * 0.22 + 0.31), fine * 0.109).a; let f2 = living_noise(vec2f(turn * 8.0, ri * 0.45), fine * 0.289).a;
  let pupil = mix(life.pupil.x, life.pupil.y, day) / 5.8;
  // (Its fibres thin with the years: less colour, less from one to the next, and paler where it was dark.)
  let dull = mix(colour, vec3f(dot(colour, vec3f(0.21, 0.72, 0.07))), 0.45 * life.faded) * (1.0 - 0.10 * life.faded) + vec3f(0.010, 0.010, 0.009) * life.faded;
  let fibres = clamp((0.6 * f1 + 0.4 * f2 - 0.5) * 1.8 + 0.5, 0.0, 1.0);
  var iris = dull * mix(mix(0.35, 0.78, life.faded), mix(1.9, 1.45, life.faded), fibres) * (1.35 - 0.5 * smoothstep(0.45, 0.95, ri));
  iris *= mix(mix(vec3f(1.35, 1.05, 0.7), vec3f(1.1, 1.08, 1.0), life.faded), vec3f(1.0), smoothstep(pupil + 0.05, pupil + 0.24, ri)) * (1.0 - life.rim * smoothstep(0.78, 1.0, ri));
  iris = mix(mix(vec3f(0.0015), vec3f(0.011, 0.010, 0.007), life.haze), iris, smoothstep(pupil - 0.02, pupil + 0.03 + fine * 0.12, ri));
  // (What settles in a cornea is in the cornea: it does not move with what is behind it. It is a thread, less than a millimetre wide, that leaves the very edge clear, and what is
  // behind it shows: an eye has one iris, not a small one in a large one.)
  let cloud = living_noise(p * 0.09 + 0.13, fine * 0.09);
  let ring = mix(life.ring.y, life.ring.x, smoothstep(0.35, 0.9, abs(p.y) / max(r, 0.001))) * (0.82 + 0.36 * cloud.a);
  iris = mix(iris, vec3f(0.30, 0.30, 0.285), clamp(0.46 * ring * smoothstep(4.6 + 0.2 * cloud.b, 5.1, r) * (1.0 - smoothstep(5.25, 5.55, r)), 0.0, 0.6));
  // The white is not white: pink towards its corners, with vessels running over it.
  let vein = living_noise(p * 0.055 + 0.4, fine * 0.055); let thread = 1.0 - smoothstep(0.0, 0.05, abs(vein.b - 0.5));
  var white = life.white * (0.92 + 0.14 * vein.a);
  white = mix(white, vec3f(0.36, 0.14, 0.11), life.vessels * thread * smoothstep(6.2, 8.5, r)); white = mix(white, vec3f(0.42, 0.24, 0.20), (0.45 + 0.45 * life.vessels) * smoothstep(7.5, 11.0, r));
  let nose = vec2f(-p.x * side - 7.6, p.y) / vec2f(1.5, 1.7); let temple = vec2f(p.x * side - 7.6, p.y) / vec2f(1.5, 1.7);
  white = mix(white, vec3f(0.40, 0.29, 0.125), 0.7 * (0.75 + 0.5 * vein.a) * (life.stain.x * exp(-dot(nose, nose)) + life.stain.y * exp(-dot(temple, temple))));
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

// What a place of a cloth is made of, seen from a hand or from across a street.
struct LivingThread {
  slope: vec2f,   // minus the gradient of its height, for the normal
  shade: f32,     // what its shade and its dye make of its colour (around 1)
  rough: f32,     // how much rougher it is
  along: vec2f,   // where its fibres run, on the cloth
  apart: f32,     // how far they are from all running there (0: one thread; 1: all of them, together)
  open: f32,      // how much of a hole it is, through which what is under is seen
}

// A course of knitting is one thread that goes from loop to loop: its middle, from one loop (`u` a turn) to the next, in columns and rows, and how high it is there. (Its legs come
// to the front, its heads go behind the loops of the next row.)
fn living_loop(u: f32, tall: f32) -> vec3f { return vec3f(u / 6.2831853 - 0.215 * sin(2.0 * u), -0.5 * tall * cos(u), -cos(2.0 * u)); }
fn living_loop_way(u: f32, tall: f32) -> vec3f { return vec3f(0.15915494 - 0.43 * cos(2.0 * u), 0.5 * tall * sin(u), 2.0 * sin(2.0 * u)); }

// A thread seen from over it: `d`, how far from its middle (metres, across it), `r` its radius, `way` where it runs, `rise` how it climbs along itself, `s` how far along (metres).
// It is made of two strands that turn around each other, themselves of fibres that turn the other way.
fn living_ply(d: f32, r: f32, way: vec2f, rise: f32, s: f32, shade: f32, see: f32) -> LivingThread {
  let x = clamp(d / r, -0.97, 0.97); let across = vec2f(-way.y, way.x);
  let turn = living_round(s / (r * 7.0) + 0.30 * x);
  let round = x / sqrt(1.0 - x * x);
  let slope = across * clamp(round, -2.2, 2.2) - way * rise + (across * 0.35 + way * 0.75) * turn.x * 0.42;
  let lean = 0.42 * (1.0 - x * x); let fibre = normalize(way + across * lean);
  return LivingThread(slope * 0.95 * see, mix(1.0, shade * (0.80 + 0.26 * turn.y), see), 0.0, normalize(mix(vec2f(0.0, 1.0), fibre * sign(fibre.y + 1e-4), see)), 1.0 - 0.8 * see, 0.0);
}

fn living_knit(at: vec2f, fine: f32, pull: vec2f, size: vec2f, thick: f32) -> LivingThread {
  let real = size * pull; let see = 1.0 - smoothstep(0.30, 0.85, fine * max(pull.x, pull.y) / min(real.x, real.y));
  let n = living_noise(at / 0.061, fine / 0.061);
  // (Drawn out, its loops open: there is less thread over each place, and what is under shows.)
  let less = 1.0 / max(pull.x * pull.y, 0.7); let hole = clamp(0.03 + 0.55 * (1.0 - less), 0.0, 0.6);
  var o = LivingThread(vec2f(0.0), 1.0 + 0.03 * (n.b - 0.5), 0.0, vec2f(0.0, 1.0), 1.0, hole);
  if (see <= 0.0) { return o; }
  // (No two loops are alike: the thread slides, and thickens and thins.)
  let own = living_noise(at / (size.x * 46.0), fine / (size.x * 46.0)).ba - 0.5;
  let q = at / size + own * 0.34; let cell = floor(q); let f = q - cell;
  // A thread does not get longer: pulled sideways, its loops flatten; pulled down, they close.
  let tall = clamp(1.95 * mix(1.0, pull.y / pull.x, 0.18), 1.55, 2.3); let r = thick * (1.0 + 0.22 * own.x);
  var top = -9.0; var place = vec4f(9.0, 0.0, 0.0, 0.0); var way = vec3f(0.0, 1.0, 0.0);
  for (var row = -1; row <= 2; row++) {
    var best = 9.0; var u = 0.0; let to = vec2f(f.x, f.y - f32(row));
    for (var k = 0; k < 12; k++) {
      let w = -0.9 + 8.1 * f32(k) / 11.0; let e = (to - living_loop(w, tall).xy) * real; let d2 = dot(e, e); if (d2 < best) { best = d2; u = w; }
    }
    for (var k = 0; k < 3; k++) {
      let e = (to - living_loop(u, tall).xy) * real; let g = living_loop_way(u, tall).xy * real; u += clamp(dot(e, g) / max(dot(g, g), 1e-14), -0.4, 0.4);
    }
    let c = living_loop(u, tall); let e = (to - c.xy) * real; let d = length(e);
    if (d < r) {
      let h = c.z * 0.75 * r + sqrt(r * r - d * d);
      if (h > top) { top = h; let g = living_loop_way(u, tall); way = vec3f(g.xy * real, g.z * 0.75 * r); place = vec4f(e, u, f32(row)); }
    }
  }
  if (top < -8.0) {
    // Between the loops.
    o.shade = mix(o.shade, 0.30, see); o.open = mix(hole, 1.0, see); return o;
  }
  let l = length(way.xy); let on = way.xy / l; let d = dot(place.xy, vec2f(-on.y, on.x));
  let s = (place.z / 6.2831853 + cell.x) * real.x * 2.9;
  // (What lies deep is in the shade of what lies over it.)
  var p = living_ply(d, r, on, clamp(way.z / l, -0.9, 0.9), s, (0.34 + 0.84 * smoothstep(-0.75 * r, 1.65 * r, top)) * (1.0 + 0.05 * (n.b - 0.5)), see);
  let fuzz = living_noise(at / (size.x * 5.0), fine / (size.x * 5.0));
  p.slope += see * (fuzz.rg - 0.5) * 0.30; p.open = hole * (1.0 - see);
  return p;
}

// Woven: threads that go up (dyed) and threads that go across, one under the next so many. `over`: how many a thread of the first goes over before it goes under one.
fn living_woven(at: vec2f, fine: f32, pull: vec2f, size: vec2f, over: f32, dye: f32) -> LivingThread {
  let real = size * pull; let see = 1.0 - smoothstep(0.30, 0.85, fine * max(pull.x, pull.y) / min(real.x, real.y));
  let n = living_noise(at / 0.061, fine / 0.061);
  // (Threads are not all as thick: a denim shows it from afar, in streaks along them.)
  let streak = living_noise(vec2f(at.x / 0.0095, at.y / 0.24), fine / 0.0095); let slub = living_noise(vec2f(at.x / 0.0034, at.y / 0.10), fine / 0.0034);
  let own = mix(0.03, 0.10, dye) * (streak.b - 0.5) + mix(0.04, 0.20, dye) * (slub.a - 0.5);
  let far = 1.0 + own + 0.03 * (n.b - 0.5);
  var o = LivingThread(vec2f(0.0), far, 0.0, vec2f(0.0, 1.0), 1.0, 0.0);
  if (see <= 0.0) { return o; }
  let wander = (living_noise(at / (size.x * 60.0), fine / (size.x * 60.0)).ba - 0.5) * vec2f(0.42, 0.34);
  let q = at / size + wander; let cell = floor(q); let f = q - cell - 0.5; let turn = over + 1.0;
  let up = living_goes(cell, turn); let ahead = living_goes(cell + vec2f(0.0, sign(f.y)), turn); let beside = living_goes(cell + vec2f(sign(f.x), 0.0), turn);
  let bend = vec2f(smoothstep(0.12, 0.88, abs(f.x)), smoothstep(0.12, 0.88, abs(f.y)));
  let warp = mix(up, ahead, bend.y); let weft = -mix(up, beside, bend.x);
  let r = real * vec2f(0.56, 0.54) * (1.0 + 0.35 * (slub.a - 0.5)); let high = 0.45 * min(r.x, r.y);
  let a = f.x * real.x; let b = f.y * real.y;
  let ha = warp * high + 0.62 * sqrt(max(r.x * r.x - a * a, 0.0)); let hb = weft * high + 0.62 * sqrt(max(r.y * r.y - b * b, 0.0));
  let deep = min(r.x, r.y);
  if (ha >= hb) {
    let rise = (ahead - up) * sign(f.y) * high / real.y * step(abs(bend.y - 0.5), 0.499);
    return living_ply(a, r.x, vec2f(0.0, 1.0), rise, (q.y + cell.x * 0.37) * real.y, far * (0.52 + 0.60 * smoothstep(-0.4 * deep, 1.0 * deep, ha)), see);
  }
  let rise = -(beside - up) * sign(f.x) * high / real.x * step(abs(bend.x - 0.5), 0.499);
  // (On a denim, those that go across were never dyed.)
  return living_ply(-b, r.y, vec2f(1.0, 0.0), rise, (q.x + cell.y * 0.41) * real.x, far * (0.48 + 0.60 * smoothstep(-0.4 * deep, 1.0 * deep, hb)) * mix(1.0, 2.7, dye), see);
}
// Whether the thread that goes up is over the one that goes across (1), or under it (-1).
fn living_goes(cell: vec2f, turn: f32) -> f32 { let k = cell.x + cell.y; return select(1.0, -1.0, k - turn * floor(k / turn) < 0.5); }

// A cloth. `weave`: 1 a jersey, 2 a denim, 3 a wool, 4 a leather, 5 a rubber, 6 a cord, 7 a twill; `at`: where on its piece, in metres, as it was cut; `fine`: how many of those a
// pixel covers; `pull`: how much longer it is, worn, than it was cut, across and along.
fn living_thread(weave: i32, at: vec2f, fine: f32, pull: vec2f) -> LivingThread {
  let p = clamp(pull, vec2f(0.72), vec2f(1.9));
  if (weave == 1) { return living_knit(at, fine, p, vec2f(0.00068, 0.00052), 0.000135); }
  if (weave == 3) { return living_knit(at, fine, p, vec2f(0.0041, 0.0031), 0.00086); }
  if (weave == 2) { return living_woven(at, fine, p, vec2f(0.00040, 0.00056), 3.0, 1.0); }
  if (weave == 7) { return living_woven(at, fine, p, vec2f(0.00026, 0.00040), 2.0, 0.0); }
  let c = living_cloth(weave, at, fine);
  return LivingThread(c.xy, c.z, c.w, vec2f(0.0, 1.0), 1.0, 0.0);
}

// The same, for an engine that only draws relief and colour. xy: minus the gradient of its height; z: what its shade and its dye make of its colour (around 1); w: how much rougher it is.
fn living_cloth(weave: i32, at: vec2f, fine: f32) -> vec4f {
  let n = living_noise(at / 0.061, fine / 0.061);
  if (weave < 4 || weave == 7) { return living_flat(weave, at, fine); }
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
fn living_flat(weave: i32, at: vec2f, fine: f32) -> vec4f {
  var t: LivingThread; let p = vec2f(1.0);
  if (weave == 1) { t = living_knit(at, fine, p, vec2f(0.00068, 0.00052), 0.000135); }
  else if (weave == 3) { t = living_knit(at, fine, p, vec2f(0.0041, 0.0031), 0.00086); }
  else if (weave == 2) { t = living_woven(at, fine, p, vec2f(0.00040, 0.00056), 3.0, 1.0); }
  else { t = living_woven(at, fine, p, vec2f(0.00026, 0.00040), 2.0, 0.0); }
  return vec4f(t.slope, t.shade, 0.0);
}
