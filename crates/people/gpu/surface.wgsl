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
