// How a person answers to a light: skin, that lets it in and gives it back a little further, the red most of all; an eye, wet, that only shines of what its lids let it
// see; a hair, a thread and not a surface. Pure functions: an engine puts this text before its own and calls them; every name begins with `living_`.
// Directions are unit vectors: `n` the surface, `v` towards the eye that looks, `l` towards the light. What comes back is to be multiplied by the light received.

const LIVING_PI = 3.14159265;
fn living_luminance(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

// What a wet or greasy surface reflects.
fn living_gloss(n: vec3f, v: vec3f, l: vec3f, f0: f32, rough: f32) -> f32 {
  let nl = max(dot(n, l), 0.0); if (nl <= 0.0) { return 0.0; }
  let a = rough * rough; let a2 = a * a;
  let h = normalize(l + v); let nv = max(dot(n, v), 1e-3); let nh = max(dot(n, h), 0.0); let vh = max(dot(v, h), 0.0);
  var d = nh * nh * (a2 - 1.0) + 1.0; d = a2 / (LIVING_PI * d * d);
  let seen = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2), 1e-5);
  // (A rough surface is never a mirror, even at a glance: its bumps hide one another. A temple against the light would be white.)
  return d * seen * (f0 + (mix(1.0, 0.3, smoothstep(0.2, 0.45, rough)) - f0) * pow(1.0 - vh, 5.0)) * nl;
}

// Skin. `open`: how much of the outside this point sees (0 to 1); `soft`: 1 when the engine has no room to spread the light through the flesh (seen from afar), 0 when it
// does. `rgb`: all that comes back; `a`: the part of it that never went in, to be put back, sharp, over what the flesh has spread.
fn living_skin(base: vec3f, n: vec3f, v: vec3f, l: vec3f, rough: f32, open: f32, soft: f32) -> vec4f {
  let w = vec3f(0.17, 0.10, 0.07) * soft;
  let nl = (vec3f(dot(n, l)) + w) / (vec3f(1.0) + w);
  let into = pow(clamp(nl, vec3f(0.0), vec3f(1.0)), vec3f(1.0) + w);
  // (Down covers all skin: seen from the side, it glows and no longer reflects. And in a hollow a light from the side does not come either.)
  let grazing = pow(1.0 - max(dot(n, v), 0.0), 3.0); let r = mix(rough, 0.82, grazing);
  let comes = clamp(max(dot(n, l), 0.0) + 2.0 * open * open - 0.75, 0.0, 1.0);
  let shine = comes * (0.85 * living_gloss(n, v, l, 0.028, min(r * 1.15, 1.0)) + 0.15 * living_gloss(n, v, l, 0.028, r * 0.72)) * open;
  return vec4f(base / LIVING_PI * into * pow(vec3f(comes), vec3f(0.75, 0.95, 1.0)) + vec3f(shine), shine);
}

// What goes through thin flesh lit from behind, `thick` millimetres of it: red goes far, green and blue stop.
fn living_through(base: vec3f, n: vec3f, l: vec3f, thick: f32) -> vec3f {
  return base / LIVING_PI * exp(-vec3f(thick) / vec3f(2.8, 0.95, 0.6)) * clamp(0.3 - dot(n, l), 0.0, 1.0) * 0.8;
}

// How much of the light received this far away (the square of the distance, in square millimetres) each colour takes from the flesh.
fn living_spread(d2: f32) -> vec3f { return exp(-vec3f(d2) / vec3f(2.3, 1.0, 0.6)) + vec3f(0.1, 0.3, 0.6) * exp(-vec3f(d2) / vec3f(0.25)); }

// A hair, along `t`: a narrow white glint on its surface, a second one, wider and dyed, that comes from inside.
fn living_hair(base: vec3f, t: vec3f, n: vec3f, v: vec3f, l: vec3f, open: f32) -> vec3f {
  let h = normalize(l + v); let nl = dot(n, l);
  let t1 = normalize(t + n * 0.1); let t2 = normalize(t - n * 0.12);
  let a = dot(t1, h); let b = dot(t2, h); let c = dot(t, l);
  let y = living_luminance(base);
  let dye = base / max(y, 0.02); let fair = clamp(0.35 + y * 9.0, 0.35, 1.25);
  let glint = (0.011 * pow(max(1.0 - a * a, 0.0), 70.0) + 0.02 * mix(vec3f(1.0), dye, 0.7) * pow(max(1.0 - b * b, 0.0), 16.0)) * fair * fair;
  return base / LIVING_PI * 0.9 * sqrt(max(1.0 - c * c, 0.0)) * clamp((nl + 0.4) / 1.4, 0.0, 1.0) + glint * smoothstep(-0.25, 0.6, nl) * open;
}

// An eye: its white gives light back as skin does, its iris is at the bottom of a cup (`deep`, the way it faces; `iris`, how much of it is here), and the tear that covers
// both only shines as much as the lids allow (`glint`).
fn living_eye_light(base: vec3f, n: vec3f, deep: vec3f, iris: f32, glint: f32, v: vec3f, l: vec3f, rough: f32, open: f32) -> vec3f {
  let w = vec3f(0.3, 0.18, 0.14); let white = pow(clamp((vec3f(dot(n, l)) + w) / (vec3f(1.0) + w), vec3f(0.0), vec3f(1.0)), vec3f(1.0) + w);
  let cup = 1.3 * max(dot(deep, l), 0.0) * smoothstep(-0.1, 0.25, dot(n, l));
  return base / LIVING_PI * mix(white, vec3f(cup), iris) * open + vec3f(min(living_gloss(n, v, l, 0.025, max(rough, 0.15)), 45.0) * glint);
}
