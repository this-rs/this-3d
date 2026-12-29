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

// How far light wanders in the dermis before blood takes it, in millimetres, in red, green and blue: from its absorption and its scattering (`tissue::wanders`).
const LIVING_WANDERS: vec3f = vec3f(1.44, 0.44, 0.41);

// What goes through thin flesh lit from behind, `thick` millimetres of it: red goes far, green and blue stop.
fn living_through(base: vec3f, n: vec3f, l: vec3f, thick: f32) -> vec3f {
  return base / LIVING_PI * exp(-vec3f(thick) / LIVING_WANDERS) * clamp(0.3 - dot(n, l), 0.0, 1.0) * 0.8;
}

// How much of the light received this far away (the square of the distance, in square millimetres) comes out here: a steep part, of what turned back at once, and a tail that
// dies as light does in flesh. Red goes far; green and blue, which carry the pores, hardly move.
fn living_spread(d2: f32) -> vec3f {
  let r = max(sqrt(d2), 0.06); let a = LIVING_WANDERS / 3.0;
  return (exp(-vec3f(r) / a) + exp(-vec3f(r) / (3.0 * a))) / (a * r);
}

// A bell of this width, whose area is one.
fn living_bell(x: f32, wide: f32) -> f32 { return exp(-0.5 * x * x / (wide * wide)) / (2.5066283 * wide); }

// A hair, along `t`, inside a head of hair. Light meets it three ways: it glances off its scales (white, towards the root), goes through it (dyed once: hair glows against the
// light), or turns back inside it (dyed twice, towards the tip, wider). What the other hairs send on comes from everywhere, dyed by each. `free`: the part of the light that
// no hair stopped on its way here; `crossed`: how many it met.
fn living_hair_deep(base: vec3f, t: vec3f, n: vec3f, v: vec3f, l: vec3f, open: f32, free: f32, crossed: f32) -> vec3f {
  return living_hair_lived(base, t, n, v, l, open, free, crossed, vec4f(1.55, 0.0, 0.0, fract(living_luminance(base) * 4177.0)));
}
// The same, for a hair that is not the same all along (`_FIBRE` of a file: `fibre::Shade`). `fibre`: how much it bends light there (1.55 when it is new, less where its scales have
// lifted), how worn it is (it shines less, and wider), how much of the light goes through it (a white one stops none: a head of them glows against the sun), and the chance of this
// hair: how its scales are tilted, the same all along it.
fn living_hair_lived(base: vec3f, t: vec3f, n: vec3f, v: vec3f, l: vec3f, open: f32, free: f32, crossed: f32, fibre: vec4f) -> vec3f {
  let sl = clamp(dot(t, l), -1.0, 1.0); let sv = clamp(dot(t, v), -1.0, 1.0); let vl = dot(v, l);
  let cd = sqrt(max(0.5 + 0.5 * (sqrt(max(1.0 - sl * sl, 0.0)) * sqrt(max(1.0 - sv * sv, 0.0)) + sl * sv), 0.05));
  let lp = l - t * sl; let vp = v - t * sv;
  let cp = dot(lp, vp) * inverseSqrt(max(dot(lp, lp) * dot(vp, vp), 1e-6)); let half = sqrt(clamp(0.5 + 0.5 * cp, 0.0, 1.0));
  // (No two hairs have their scales tilted alike: a head of hair glitters, it does not shine like a sheet.)
  let tilt = 0.055 + 0.17 * (fibre.w - 0.5); let index = fibre.x; let worn = fibre.y; let clear = fibre.z; let wide = 0.10 * (1.0 + 1.1 * worn); let sum = sl + sv;
  // (A white hair gives back what it is given, and no more.)
  let colour = max(base * 1.6 / (1.0 + 1.1 * clear * base), vec3f(0.004));
  let f0 = pow((index - 1.0) / (index + 1.0), 2.0); let edge = 1.0 - sqrt(clamp(0.5 + 0.5 * vl, 0.0, 1.0));
  // Off its scales. (Half of what one hair alone would give: the others stand in the way of the light, or of the eye.)
  let r = living_bell(sum + 2.0 * tilt * 2.0 * half, wide * 1.2) * 0.10 * half * (f0 + (1.0 - f0) * pow(edge, 5.0)) * (1.0 - 0.45 * worn);
  // Through it.
  let bent = sqrt(index * index - 1.0 + cd * cd) / cd; let core = pow(index / 1.55, 2.0) * 1.19 * 1.19; let off = (1.0 + 0.6 * cp) * half / bent;
  let tt_f = pow(1.0 - (f0 + (1.0 - f0) * pow(1.0 - cd * sqrt(clamp(1.0 - off * off, 0.0, 1.0)), 5.0)), 2.0);
  let tt = living_bell(sum - tilt, wide * 0.6) * exp(-3.65 * cp - 3.98) * tt_f * pow(colour, vec3f(0.5 * sqrt(max(1.0 - off * off / core, 0.0)) / cd));
  // Back inside it.
  let trt = living_bell(sum - 4.0 * tilt, wide * 2.0) * exp(17.0 * cp - 16.78) * 0.045 * 6.0 * (1.0 - 0.6 * worn) * pow(colour, vec3f(0.8 / cd));
  // (White light glances white off one hair; what an eye sees between them has met a second one, and is half dyed.)
  let glance = mix(vec3f(1.0), colour / max(living_luminance(colour), 1e-3), 0.5);
  let own = (r * glance + trt) * smoothstep(-0.35, 0.35, dot(n, l)) + tt * (1.0 - 0.4 * worn) * mix(smoothstep(0.4, -0.5, dot(n, l) - 0.2), 1.0, 0.5 * clear);
  // From hair to hair.
  let y = max(living_luminance(colour), 1e-3); let across = normalize(vp + n * 0.5);
  let wrap = clamp((dot(across, l) + 1.0) * 0.25, 0.0, 1.0); let round = mix(wrap, 1.0 - abs(sl), 0.33);
  let passes = exp(-0.30 * crossed * (1.0 - 0.35 * clear)); let dyed = pow(min(colour / y, vec3f(3.0)), vec3f(clamp(0.6 + 0.12 * crossed, 0.0, 1.6)));
  let many = sqrt(colour) * dyed * sqrt(y) * round / LIVING_PI * passes * 1.4;
  return own * free * open + many * open;
}

// The same, for an engine that does not know what stands between a hair and the light.
fn living_hair(base: vec3f, t: vec3f, n: vec3f, v: vec3f, l: vec3f, open: f32) -> vec3f {
  let deep = 1.0 - smoothstep(-0.4, 0.5, dot(n, l));
  return living_hair_deep(base, t, n, v, l, open, 1.0 - deep, 6.0 * deep);
}

// An eye: its white gives light back as skin does, its iris is at the bottom of a cup (`deep`, the way it faces; `iris`, how much of it is here), and the tear that covers
// both only shines as much as the lids allow (`glint`).
fn living_eye_light(base: vec3f, n: vec3f, deep: vec3f, iris: f32, glint: f32, v: vec3f, l: vec3f, rough: f32, open: f32) -> vec3f {
  let w = vec3f(0.3, 0.18, 0.14); let white = pow(clamp((vec3f(dot(n, l)) + w) / (vec3f(1.0) + w), vec3f(0.0), vec3f(1.0)), vec3f(1.0) + w);
  let cup = 1.3 * max(dot(deep, l), 0.0) * smoothstep(-0.1, 0.25, dot(n, l));
  return base / LIVING_PI * mix(white, vec3f(cup), iris) * open + vec3f(min(living_gloss(n, v, l, 0.025, max(rough, 0.15)), 45.0) * glint);
}

// Cloth: threads, each a bundle of clear fibres with a dye in them. Light that meets one goes on along a cone around it: a part is thrown back at its surface, sharply; the rest goes
// in, is dyed, and comes out spread. (The two cones of Sadeghi and others, 2013.) `t`: where the fibres of the thread that is seen run; `apart`: how many ways they run there: at 1 a
// pixel holds as many threads that go up as threads that go across. `silk`: how smooth the fibre is (0 a cotton, 1 a filament).
fn living_cylinder(base: vec3f, t: vec3f, v: vec3f, l: vec3f, wide: f32, soft: f32) -> vec3f {
  let sl = clamp(dot(t, l), -0.999, 0.999); let sv = clamp(dot(t, v), -0.999, 0.999); let cl = sqrt(1.0 - sl * sl); let cv = sqrt(1.0 - sv * sv);
  let half = 0.5 * (asin(sl) + asin(sv)); let diff = cos(0.5 * (asin(sl) - asin(sv)));
  let turn = clamp(dot(l - t * sl, v - t * sv) / (cl * cv), -1.0, 1.0); let ch = sqrt(max(0.5 + 0.5 * turn, 0.0));
  let f0 = 0.036; let f = f0 + (1.0 - f0) * pow(1.0 - clamp(diff * ch, 0.0, 1.0), 5.0);
  let shine = f * ch * living_bell(half, wide) * 0.15;
  let inside = (1.0 - f0) * (1.0 - f0) * (0.66 * living_bell(half, soft) * 0.8862 + 0.34) / (cl + cv);
  return (vec3f(shine) + base * inside * 0.60) / max(diff * diff, 0.2) * cl;
}
fn living_cloth_light(base: vec3f, n: vec3f, t: vec3f, apart: f32, silk: f32, v: vec3f, l: vec3f, open: f32) -> vec3f {
  let nl = dot(n, l); let nv = max(dot(n, v), 0.05);
  // (Fibres stand out of it: light that skims it lights them, on both sides of its edge.)
  let comes = clamp((nl + 0.10) / 1.10, 0.0, 1.0);
  if (comes <= 0.0) { return vec3f(0.0); }
  let on = normalize(t - n * dot(t, n)); let across = cross(n, on); let wide = mix(0.34, 0.14, silk); let soft = mix(0.62, 0.42, silk);
  var c = living_cylinder(base, normalize(mix(t, on, apart)), v, l, wide, soft);
  if (apart > 0.02) { c = mix(c, 0.5 * (living_cylinder(base, normalize(on + across * 0.55), v, l, wide, soft) + living_cylinder(base, normalize(on - across * 0.55), v, l, wide, soft)) * 0.62 + 0.38 * living_cylinder(base, across, v, l, wide, soft), apart); }
  let fringe = 0.055 * pow(1.0 - nv, 3.0) * mix(vec3f(living_luminance(base)), sqrt(max(base, vec3f(0.0))), 0.7);
  return (c * comes + fringe * comes) * open;
}
