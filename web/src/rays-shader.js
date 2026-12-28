// The Rust tracer in GLSL: what crates/optics does with a ray (trace.rs), a surface (scene_material.rs, chart.rs), its light
// (interface.rs) and its facets (facets.rs), for a graphics processor. The two are one law written twice, and are held to one
// picture. A page draws the surfaces of a document with it, and what they mirror and let through (`rays-three.js`); a view
// draws a whole picture (`rays-view.js`), from a page or from Rust (crates/optics/src/gpu.rs). `rays-scene.js` and gpu.rs write
// the document where it is read here.
//
// Where the tracer tells a ray from the face it leaves by a hundred-millionth of a metre, single precision cannot: a ray knows
// here which solid it leaves, and by which side.
//
// What a scene has none of is not compiled: RA_MESHES, RA_ARROWS, RA_PATTERNS and RA_CLEAR say what there is, RA_SKY, RA_AROUND
// and RA_FOG what air is around it, RA_GATHERED that clear bodies gather the light of its lamp, and RA_LAYERS that there are
// effects to go through (`effects-shader.js`, whose law comes before this one then), RA_WATERS, RA_MISTS and RA_SHELLS that water,
// mist and rims are among them, and RA_SQUARES particles and signs. RA_SOFT says that the edge of shadows is mixed.
export const RAYS = String.raw`
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
uniform sampler2D raData;
#ifdef RA_MESHES
  // The triangles, and the trees over those of each mesh.
  uniform sampler2D raMeshes;
  vec4 raPiece(int k) { return texelFetch(raMeshes, ivec2(k & 1023, k >> 10), 0); }
#endif
#if defined(RA_PATTERNS) && !defined(RA_BITMAP_ONLY)
  uniform sampler2DArray raPatterns;
#endif
#ifdef RA_BITMAPS
  uniform sampler2DArray raBitmaps;
  uniform int raBitmapInfo;
#endif
// Where the solids, the tree over them, the matters and the lamps start in 'raData', and the list of the clear solids.
uniform ivec4 raFrom;
uniform int raClear;
// How many solids, clear ones, and lamps.
uniform ivec3 raMany;
uniform vec3 raEmpty;
uniform vec3 raRight, raUp, raFront;
vec4 raGet(int k) { return texelFetch(raData, ivec2(k & 1023, k >> 10), 0); }

const float RA_FAR = 1e20, RA_PI = 3.141592653589793;
const int RA_BALL = 0, RA_BOX = 1, RA_SHEET = 2, RA_ROD = 3, RA_CAPSULE = 4, RA_ARROW = 5, RA_MESH = 6;
const int RA_CASTS = 1, RA_RECEIVES = 2, RA_BOTH = 4, RA_UPRIGHT = 8, RA_GLASS = 16, RA_HOLED = 32;
// Proportions of an arrow: the radius of its head over that of its shaft, and where the head starts.
const float RA_HEAD = 2.6, RA_NECK = .34;
float raMost(vec3 v) { return max(max(v.x, v.y), v.z); }
float raLeast(vec3 v) { return min(min(v.x, v.y), v.z); }
// How far aside a ray starts from the face it leaves: a few steps of single precision there.
float raStep(vec3 p) { return 2e-6 * max(1., raMost(abs(p))); }

// A solid: the way from the world to the frame where it is one high, its middle, its shape.
struct RaSolid { int id; vec3 x, y, z, centre; int shape, flags; float cap; int tree; };
RaSolid raSolid(int i) {
  int k = raFrom.x + 7 * i;
  vec4 a = raGet(k), b = raGet(k + 1), c = raGet(k + 2), d = raGet(k + 3);
  return RaSolid(i, a.xyz, b.xyz, c.xyz, vec3(a.w, b.w, c.w), int(d.x), int(d.y), d.z, int(d.w));
}
vec3 raInto(RaSolid s, vec3 v) { return vec3(dot(s.x, v), dot(s.y, v), dot(s.z, v)); }
// A covector of that frame, in the world.
vec3 raOut(RaSolid s, vec3 n) { return s.x * n.x + s.y * n.y + s.z * n.z; }

// A ray, the solid it leaves if it leaves one, by which side (1 into it, -1 out of it), and by which piece of a mesh.
struct RaRay { vec3 from, along; int own, side, piece; };
// Where it meets one, and how far along the ray the last of its sides is, if that was asked for.
struct RaHit { int solid, piece; float t, last; vec3 point, outward, shading, shares; };

// Where a line enters a convex solid and where it leaves it: the way each side looks, and how far.
struct RaChord { vec4 enter, leave; };
bool raRoots(vec3 o, vec3 d, out vec2 at) {
  float a = dot(d, d);
  at = vec2(0.);
  if (a == 0.) return false;
  float middle = -dot(o, d) / a;
  vec3 v = o + middle * d;
  float chord = 1. - dot(v, v);
  if (chord < 0.) return false;
  float half_ = sqrt(chord / a);
  at = vec2(middle - half_, middle + half_);
  return true;
}
bool raTube(vec3 o, vec3 d, out RaChord c) {
  o.y = d.y = 0.;
  c = RaChord(vec4(0., 0., 0., -RA_FAR), vec4(0., 0., 0., RA_FAR));
  if (dot(d, d) == 0.) return dot(o, o) <= 1.;
  vec2 at;
  if (!raRoots(o, d, at)) return false;
  c = RaChord(vec4(o + at.x * d, at.x), vec4(o + at.y * d, at.y));
  return true;
}
bool raBetween(float base, float top, vec3 o, vec3 d, inout RaChord c) {
  if (d.y == 0.) return base <= o.y && o.y <= top;
  vec4 a = vec4(0., -1., 0., (base - o.y) / d.y), b = vec4(0., 1., 0., (top - o.y) / d.y), first = d.y > 0. ? a : b, last = d.y > 0. ? b : a;
  if (first.w >= c.enter.w) c.enter = first;
  if (last.w <= c.leave.w) c.leave = last;
  return c.enter.w < c.leave.w;
}
bool raEnd(vec3 o, vec3 d, float cap, bool leave, inout vec4 end) {
  float y = o.y + end.w * d.y, core = 1. - cap;
  if (abs(y) <= core) return true;
  o.y = (o.y - (y > 0. ? core : -core)) / cap;
  d.y /= cap;
  vec2 at;
  if (!raRoots(o, d, at)) return false;
  float t = leave ? at.y : at.x;
  vec3 p = o + t * d;
  end = vec4(p.x, p.y / cap, p.z, t);
  return true;
}
bool raConvex(int shape, float cap, vec3 o, vec3 d, out RaChord c) {
  if (shape == RA_BALL) {
    vec2 at;
    bool met = raRoots(o, d, at);
    c = RaChord(vec4(o + at.x * d, at.x), vec4(o + at.y * d, at.y));
    return met;
  }
  if (shape == RA_BOX) {
    bvec3 level = equal(d, vec3(0.));
    vec3 by = mix(d, vec3(1.), vec3(level)), a = (-1. - o) / by, b = (1. - o) / by;
    vec3 near = mix(min(a, b), vec3(-RA_FAR), vec3(level)), far = mix(max(a, b), vec3(RA_FAR), vec3(level));
    float enter = raMost(near), leave = raLeast(far);
    int k = enter == near.x ? 0 : enter == near.y ? 1 : 2, l = leave == far.x ? 0 : leave == far.y ? 1 : 2;
    c = RaChord(vec4(0., 0., 0., enter), vec4(0., 0., 0., leave));
    c.enter[k] = -sign(d[k]);
    c.leave[l] = sign(d[l]);
    return enter <= leave && !any(greaterThan(abs(mix(vec3(0.), o, vec3(level))), vec3(1.)));
  }
  if (!raTube(o, d, c)) return false;
  if (shape == RA_ROD) return raBetween(-1., 1., o, d, c);
  return raEnd(o, d, cap, false, c.enter) && raEnd(o, d, cap, true, c.leave);
}
#ifdef RA_ARROWS
// A cone under its tip at y = 1, one wide where the head of an arrow starts.
bool raCone(vec3 o, vec3 d, out RaChord c) {
  float slope = 1. / (1. - RA_NECK), shift = -dot(o, d) / dot(d, d);
  o += shift * d;
  float radius = slope * (1. - o.y), change = -slope * d.y, a = dot(d.xz, d.xz) - change * change, b = dot(o.xz, d.xz) - radius * change, e = dot(o.xz, o.xz) - radius * radius;
  c = RaChord(vec4(0., 0., 0., -RA_FAR), vec4(0., 0., 0., RA_FAR));
  float square = b * b - a * e;
  if (square < 0. && a > 0. || a == 0. && b == 0.) return false;
  float q = -(b + (b < 0. ? -1. : 1.) * sqrt(max(0., square))), v = q == 0. ? 0. : e / q, u = a == 0. ? v : q / a, first = min(u, v), last = max(u, v);
  vec3 p = o + first * d, r = o + last * d;
  vec4 near = vec4(p.x, slope * slope * (1. - p.y), p.z, first + shift), far = vec4(r.x, slope * slope * (1. - r.y), r.z, last + shift);
  if (a > 0.) c = RaChord(near, far);
  else if (d.y > 0.) c.leave = near;
  else c.enter = far;
  return true;
}
void raNearer(vec4 end, float low, inout float t, inout vec3 n) { if (end.w >= low && end.w < t) { t = end.w; n = end.xyz; } }
bool raArrow(vec3 o, vec3 d, bool both, float low, float high, out float t, out float last, out vec3 n) {
  RaChord shaft, head;
  vec3 wide = vec3(RA_HEAD, 1., RA_HEAD);
  bool a = raTube(o * wide, d * wide, shaft) && raBetween(-1., RA_NECK, o, d, shaft), b = raCone(o, d, head) && raBetween(RA_NECK, 1., o, d, head);
  // The disc between the two is no surface.
  bool up = a && b && shaft.leave.y > 0. && head.enter.y < 0., down = a && b && shaft.enter.y > 0. && head.leave.y < 0.;
  t = high; n = vec3(0.);
  last = max(a ? shaft.leave.w : -RA_FAR, b ? head.leave.w : -RA_FAR);
  if (a) { if (!down) raNearer(shaft.enter, low, t, n); if (both && !up) raNearer(shaft.leave, low, t, n); }
  if (b) { if (!up) raNearer(head.enter, low, t, n); if (both && !down) raNearer(head.leave, low, t, n); }
  return t < high;
}
#endif

// A node of a tree: its box, where what is under it starts, and how many pieces that is, or less than one by the axis that
// parts its two halves.
const int RA_DEEP = 32;
bool raBoxed(vec4 a, vec4 b, vec3 o, vec3 by, float low, float high) {
  vec3 p = (a.xyz - o) * by, q = (b.xyz - o) * by;
  return max(raMost(min(p, q)), low) <= min(raLeast(max(p, q)), high) * (1. + 1e-6) + 1e-12;
}
vec3 raBy(vec3 d) { return 1. / mix(d, vec3(1e-20), vec3(equal(d, vec3(0.)))); }
#ifdef RA_MESHES
// How far beside a triangle a ray may be and meet it, in parts of its height: none slips between two that share an edge.
const float RA_SEAM = 1e-5;
// 'side' is 1 for the triangles that are seen from the front, 0 for all. 'whole' asks for the last one that is met too.
bool raPieces(RaSolid s, vec3 o, vec3 d, float low, float high, float side, int but, bool whole, inout RaHit h) {
  int stack[RA_DEEP], top = 1;
  stack[0] = s.tree;
  // From the place of the ray that is nearest to the middle of the mesh: the shares of the corners are as fine as they get.
  float middle = -dot(o, d) / dot(d, d);
  o += middle * d; low -= middle; high -= middle;
  vec3 by = raBy(d);
  bool met = false;
  h.last = -RA_FAR;
  for (int turn = 0; turn < 8192 && top > 0; turn++) {
    int node = stack[--top];
    vec4 a = raPiece(node), b = raPiece(node + 1);
    if (!raBoxed(a, b, o, by, low, whole ? RA_FAR : high)) continue;
    int link = int(a.w), many = int(b.w);
    if (many <= 0) {
      bool back = d[-many] < 0.;
      if (top + 2 > RA_DEEP) continue;
      stack[top++] = back ? link : link + 2;
      stack[top++] = back ? link + 2 : link;
      continue;
    }
    for (int k = 0; k < many; k++) {
      int piece = link + 9 * k;
      if (piece == but) continue;
      vec3 p = raPiece(piece).xyz, e = raPiece(piece + 1).xyz - p, f = raPiece(piece + 2).xyz - p, g = cross(d, f);
      float det = dot(e, g);
      if (det == 0. || det * side < 0.) continue;
      vec3 r = o - p, q = cross(r, e);
      float u = dot(r, g) / det, v = dot(d, q) / det, t = dot(f, q) / det;
      if (u < -RA_SEAM || v < -RA_SEAM || u + v > 1. + RA_SEAM || t < low) continue;
      h.last = max(h.last, t + middle);
      if (t >= high) continue;
      high = t; met = true;
      h.piece = piece; h.t = t + middle; h.shares = vec3(1. - u - v, u, v);
    }
  }
  return met;
}
#endif
#ifdef RA_MESHES
// Which way a mesh looks where it is met.
void raTold(RaSolid s, inout RaHit h) {
  vec3 p = raPiece(h.piece).xyz, turned = raOut(s, raPiece(h.piece + 3).xyz * h.shares.x + raPiece(h.piece + 4).xyz * h.shares.y + raPiece(h.piece + 5).xyz * h.shares.z);
  h.outward = normalize(raOut(s, cross(raPiece(h.piece + 1).xyz - p, raPiece(h.piece + 2).xyz - p)));
  float leans = dot(turned, h.outward);
  h.shading = leans == 0. ? h.outward : normalize(leans < 0. ? -turned : turned);
  h.solid = s.id;
}
#endif
// Where a ray meets a solid, nearer than 'high'. 'whole' asks for the last of its sides too.
bool raMeet(RaSolid s, RaRay r, float low, float high, bool whole, inout RaHit h) {
  vec3 o = raInto(s, r.from - s.centre), d = raInto(s, r.along), n = vec3(0., 1., 0.);
  bool own = s.id == r.own, both = (s.flags & (RA_BOTH | RA_GLASS)) != 0;
  float t;
  #ifdef RA_MESHES
    if (s.shape == RA_MESH) {
      if (!raPieces(s, o, d, low, high, both ? 0. : 1., own ? r.piece : -1, whole, h)) return false;
      raTold(s, h);
      h.point = r.from + r.along * h.t;
      return true;
    }
  #endif
  if (s.shape == RA_SHEET) {
    if (own || d.y == 0. || d.y > 0. && !both) return false;
    t = h.last = -o.y / d.y;
    if (t < low || t >= high || any(greaterThan(abs(o.xz + t * d.xz), vec2(1.)))) return false;
  }
  #ifdef RA_ARROWS
    else if (s.shape == RA_ARROW) { if (!raArrow(o, d, both, own ? max(low, raStep(r.from)) : low, high, t, h.last, n)) return false; }
  #endif
  else {
    RaChord c;
    if (own && r.side < 0 || !raConvex(s.shape, s.cap, o, d, c)) return false;
    bool in_ = own || c.enter.w < low;
    if (in_ && !both) return false;
    vec4 end = in_ ? c.leave : c.enter;
    t = own ? max(0., end.w) : end.w;
    if (t < low || t >= high) return false;
    h.last = c.leave.w;
    n = end.xyz;
  }
  h.solid = s.id; h.piece = -1; h.t = t; h.point = r.from + r.along * t; h.shares = vec3(0.);
  h.outward = h.shading = normalize(raOut(s, n));
  return true;
}

#ifdef RA_BITMAP_FRAMES
vec3 raBitmapFrameColumn(RaSolid s, int at, int column, vec3 shares, vec3 half_) {
  vec3 local = raPiece(at + column).xyz * shares.x +
               raPiece(at + 3 + column).xyz * shares.y +
               raPiece(at + 6 + column).xyz * shares.z;
  // raOut transforms a covector of the bounds frame. Multiply by half extents
  // to recover pure object rotation. the admitted profile has isotropic positive scale.
  return normalize(raOut(s, local * half_));
}
#endif
// What is said of a surface. 'glass' is the share of light that a clear body lets in.
struct RaMatter { vec3 color, emission, absorbs, sheen; float metal, roughness, ior, glass, opacity, sheenRough, coat, coatRough; };
#ifdef RA_PATTERNS
#ifdef RA_BITMAPS
vec4 raBitmapTap(ivec4 d, ivec2 p, bool colour) {
  // The only potentially negative tap is -1. Add the image size before
  // integer remainder; the resulting texel cannot wrap into another image.
  p = (p + d.xy) % d.xy;
  int side = textureSize(raBitmaps, 0).x, pageSize = side * side;
  int i = d.w + p.y * d.x + p.x;
  int page = d.z + i / pageSize, k = i % pageSize;
  vec4 c = texelFetch(raBitmaps, ivec3(k % side, k / side, page), 0);
  // Decode each colour tap before filtering. The numeric roles remain linear.
  if (colour) c.rgb = mix(c.rgb / 12.92, pow((c.rgb + .055) / 1.055, vec3(2.4)), step(.04045, c.rgb));
  return c;
}
vec4 raBitmapFiltered(int layer, vec2 uv, bool decode_colour) {
  int at=raBitmapInfo + 2 * (layer - 1048576);
  ivec4 d = ivec4(raGet(at));
  ivec2 how = ivec2(raGet(at+1).xy);
  bool colour = decode_colour && how.x == 0;
  if (how.y == 0) {
    return raBitmapTap(d,min(ivec2(fract(uv)*vec2(d.xy)),d.xy-1),colour);
  }
  vec2 q=fract(uv)*vec2(d.xy)-.5;
  ivec2 p=ivec2(floor(q));
  vec2 f=fract(q);
  vec4 a=mix(raBitmapTap(d,p,colour),raBitmapTap(d,p+ivec2(1,0),colour),f.x);
  vec4 b=mix(raBitmapTap(d,p+ivec2(0,1),colour),raBitmapTap(d,p+ivec2(1,1),colour),f.x);
  return mix(a,b,f.y);
}
// Data uses the chosen sampler without colour decoding; the colour path decodes each tap.
vec4 raBitmap(int layer,vec2 uv) { return raBitmapFiltered(layer,uv,false); }
#endif
vec4 raPattern(float layer, vec2 uv) {
  #ifdef RA_BITMAP_ONLY
    return raBitmap(int(layer), uv);
  #else
    #ifdef RA_BITMAPS
      if (layer >= 1048576.) return raBitmap(int(layer), uv);
    #endif
    return texelFetch(raPatterns, ivec3(min(ivec2(fract(uv) * 128.), ivec2(127)), int(layer)), 0);
  #endif
}
// A colour as light: the patterns that hold colours are stored as a screen shows them.
vec4 raColour(float layer, vec2 uv) {
  #ifdef RA_BITMAPS
    // Native bitmap colour is already decoded per tap, not a second time.
    if (layer >= 1048576.) return raBitmapFiltered(int(layer), uv, true);
  #endif
  vec4 c = raPattern(layer, uv);
  return vec4(mix(c.rgb / 12.92, pow((c.rgb + .055) / 1.055, vec3(2.4)), step(.04045, c.rgb)), c.a);
}
float raTurn(float y, float x) { float t = atan(y, x) / (2. * RA_PI); return t < 0. ? t + 1. : t; }
// Where a point is on the texture of its solid, and what each of its two numbers rises by for a metre along the surface.
struct RaChart { vec2 uv; vec3 du, dv; };
vec3 raFall(vec3 q, float flat_) { float wide = max(flat_, 1e-20); return vec3(q.x * q.y / wide, -flat_, q.z * q.y / wide) / dot(q, q); }
bool raCharted(RaSolid s, RaHit h, out RaChart c) {
  vec3 q = raInto(s, h.point - s.centre), n = raInto(s, h.outward), du = vec3(0.), dv = vec3(0.);
  vec3 half_ = raGet(raFrom.x + 7 * s.id + 4).xyz;
  // Along the axes of the solid.
  n *= half_;
  vec3 a = abs(n);
  float around = 1. / (2. * RA_PI * max(dot(q.xz, q.xz), 1e-20));
  c = RaChart(vec2(0.), vec3(0.), vec3(0.));
  if (s.shape == RA_MESH) {
    #ifdef RA_MESHES
      int k = h.piece;
      if (k < 0) return false;
      vec4 p0 = raPiece(k), p1 = raPiece(k + 1), p2 = raPiece(k + 2), n0 = raPiece(k + 3), n1 = raPiece(k + 4), n2 = raPiece(k + 5);
      vec2 t0 = vec2(p0.w, p1.w), t1 = vec2(p2.w, n0.w), t2 = vec2(n1.w, n2.w);
      vec3 m = cross(p1.xyz - p0.xyz, p2.xyz - p0.xyz);
      m /= dot(m, m);
      vec3 b0 = cross(m, p2.xyz - p1.xyz), b1 = cross(m, p0.xyz - p2.xyz), b2 = cross(m, p1.xyz - p0.xyz);
      c.uv = t0 * h.shares.x + t1 * h.shares.y + t2 * h.shares.z;
      du = b0 * t0.x + b1 * t1.x + b2 * t2.x;
      dv = b0 * t0.y + b1 * t1.y + b2 * t2.y;
    #endif
  } else if (s.shape == RA_SHEET) {
    c.uv = vec2(.5 + q.x / 2., .5 - q.z / 2.); du = vec3(.5, 0., 0.); dv = vec3(0., 0., -.5);
  } else if (s.shape == RA_BOX) {
    vec3 u, v;
    if (a.x >= a.y && a.x >= a.z) { u = vec3(0., 0., -sign(n.x)); v = vec3(0., 1., 0.); }
    else if (a.y >= a.z) { u = vec3(1., 0., 0.); v = vec3(0., 0., -sign(n.y)); }
    else { u = vec3(sign(n.z), 0., 0.); v = vec3(0., 1., 0.); }
    c.uv = .5 + vec2(dot(q, u), dot(q, v)) / 2.; du = u / 2.; dv = v / 2.;
  } else if (s.shape == RA_BALL) {
    float flat_ = length(q.xz);
    c.uv = vec2(raTurn(q.z, -q.x), 1. - atan(flat_, q.y) / RA_PI); du = vec3(q.z, 0., -q.x) * around; dv = raFall(q, flat_) / -RA_PI;
  } else if (s.shape == RA_ROD) {
    if (a.y > .5) { float up = sign(n.y); c.uv = vec2(.5 + q.z / 2., .5 + q.x / 2. * up); du = vec3(0., 0., .5); dv = vec3(.5 * up, 0., 0.); }
    else { c.uv = vec2(raTurn(q.x, q.z), .5 + q.y / 2.); du = vec3(q.z, 0., -q.x) * around; dv = vec3(0., .5, 0.); }
  } else if (s.shape == RA_CAPSULE) {
    float core = (1. - s.cap) / s.cap, whole = 2. * (RA_PI / 2. + core), over = (abs(q.y) - (1. - s.cap)) / s.cap, v;
    if (over > 0.) {
      vec3 p = vec3(q.x, over, q.z);
      float flat_ = length(p.xz), left = atan(flat_, over), up = sign(q.y);
      vec3 by = raFall(p, flat_) * vec3(1., up / s.cap, 1.) / whole;
      v = up > 0. ? 1. - left / whole : left / whole;
      dv = up > 0. ? -by : by;
    } else { v = .5 + q.y / s.cap / whole; dv = vec3(0., 1. / s.cap / whole, 0.); }
    c.uv = vec2(raTurn(q.z, -q.x), v); du = vec3(q.z, 0., -q.x) * around;
  } else return false;
  du = raOut(s, du); dv = raOut(s, dv);
  c.du = du - h.outward * dot(du, h.outward);
  c.dv = dv - h.outward * dot(dv, h.outward);
  return true;
}
vec3 raSlopes(vec4 t, float strength) { vec3 n = t.xyz * 2. - 1.; return vec3(n.xy * strength, n.z); }
#endif
// The surface of a solid at a place, seen along 'd', and the way it looks there on the side of the ray, its relief included.
// Nothing where a texture leaves a hole.
bool raSeen(RaSolid s, RaHit h, vec3 d, out RaMatter m, out vec3 shading) {
  vec4 more = raGet(raFrom.x + 7 * s.id + 4);
  int k = raFrom.z + 8 * int(more.w);
  vec4 a = raGet(k), b = raGet(k + 1), c = raGet(k + 2), e = raGet(k + 3), f = raGet(k + 4), g = raGet(k + 5), i = raGet(k + 6), j = raGet(k + 7);
  int says = int(e.w);
  bool back = dot(d, h.outward) > 0.;
  shading = back ? -h.shading : h.shading;
  m = RaMatter(a.rgb, b.rgb, c.rgb, j.rgb, a.a, b.a, c.a, e.x, e.y, i.z, i.x, i.y);
  if (says == 0) { m.opacity = 1.; return true; }
  float alpha = m.opacity;
  #ifdef RA_MESHES
    if ((says & 4) != 0 && h.piece >= 0) m.color *= raPiece(h.piece + 6).rgb * h.shares.x + raPiece(h.piece + 7).rgb * h.shares.y + raPiece(h.piece + 8).rgb * h.shares.z;
  #endif
  #ifdef RA_PATTERNS
  // By the place in the object, or by its texture coordinates.
  bool across = (says & 8) != 0, charted = false;
  RaChart chart;
  vec3 place = vec3(0.), facing = vec3(0.), w = vec3(0.);
  vec3 half_ = more.xyz, origin = raGet(raFrom.x + 7 * s.id + 5).xyz, own = raGet(raFrom.x + 7 * s.id + 6).xyz;
  bool upright = (s.flags & RA_UPRIGHT) != 0;
  if (across) {
    place = origin + raInto(s, h.point - s.centre) * own;
    // A normal comes back by the scale that the points went by.
    facing = raInto(s, h.shading) * half_ * (half_ / own);
    if (upright) { place = vec3(place.x, -place.z, place.y); facing = vec3(facing.x, -facing.z, facing.y); }
    facing = normalize(facing);
    w = facing * facing; w *= w; w /= w.x + w.y + w.z;
    place *= g.z;
  } else if ((says & 16) != 0) charted = raCharted(s, h, chart);
  #define RA_READ(read, layer) (across ? read(layer, place.zy) * w.x + read(layer, place.xz) * w.y + read(layer, place.xy) * w.z : charted ? read(layer, chart.uv) : vec4(1.))
  if (f.x >= 0.) { vec4 t = RA_READ(raColour, f.x); m.color *= t.rgb; alpha *= t.a; }
  if ((says & 2) != 0 && alpha < e.z) return false;
  if (f.z >= 0.) m.roughness *= RA_READ(raPattern, f.z).g;
  if (f.w >= 0.) m.metal *= RA_READ(raPattern, f.w).b;
  if (f.y >= 0.) m.emission *= RA_READ(raColour, f.y).rgb;
  if (g.x >= 0.) {
    #ifdef RA_BITMAP_FRAMES
    if ((says & 32) != 0) {
      // Only the certified, authored frame route may use this bitmap normal.
      if (!charted || h.piece < 0) return false;
      int at = int(raPiece(h.piece + 6).w);
      if (at <= 0) return false;
      vec3 t = raBitmapFrameColumn(s,at,0,h.shares,half_);
      vec3 b = raBitmapFrameColumn(s,at,1,h.shares,half_);
      vec3 n = raBitmapFrameColumn(s,at,2,h.shares,half_);
      vec3 mapped = raSlopes(raPattern(g.x,chart.uv),g.y);
      shading = normalize((back ? -1. : 1.) * (t*mapped.x + b*mapped.y + n*mapped.z));
    } else
    #endif
    if (across) {
      vec3 x = raSlopes(raPattern(g.x, place.zy), g.y), y = raSlopes(raPattern(g.x, place.xz), g.y), z = raSlopes(raPattern(g.x, place.xy), g.y);
      x = vec3(x.xy + facing.zy, abs(x.z) * facing.x); y = vec3(y.xy + facing.xz, abs(y.z) * facing.y); z = vec3(z.xy + facing.xy, abs(z.z) * facing.z);
      vec3 n = normalize(x.zyx * w.x + y.xzy * w.y + z * w.z);
      if (upright) n = vec3(n.x, n.z, -n.y);
      n = normalize(raOut(s, n * own));
      shading = back ? -n : n;
    } else if (charted) {
      // Along the texture, across the normal: the longer of the two is of length one.
      vec3 du = chart.du - shading * dot(chart.du, shading), dv = chart.dv - shading * dot(chart.dv, shading), n = raSlopes(raPattern(g.x, chart.uv), g.y);
      float far = sqrt(max(dot(du, du), dot(dv, dv)));
      if (far > 0.) shading = normalize((du * n.x + dv * n.y) * ((back ? -1. : 1.) / far) + shading * n.z);
    }
  }
  #endif
  m.opacity = (says & 1) != 0 ? alpha : 1.;
  return true;
}
// What a search is for: a surface; what gets from a lamp; or the next thing that is light and no surface, for a ray that was
// turned, or for one that still goes as the eye sent it.
const int RA_SURFACE = 0, RA_LAMP = 1, RA_LAYER = 2, RA_STRAIGHT = 3;
// The lamp that casts shadows, by its place among them, or -1.
uniform int raShade;
// How far on its way to that lamp something may stand before a place, if that is where shadows are, and less than nothing if it
// is not: in a square across the light, 'extent' metres each way from the origin, and as deep above it as under it. The light that
// clear bodies gather knows no such box: its extent is told as none.
vec3 raRightOf(vec3 l) { vec3 right = vec3(l.z, 0., -l.x); float long_ = length(right); return long_ > 0. ? right / long_ : vec3(1., 0., 0.); }
float raReach(vec3 p, vec3 l, float extent) {
  if (extent == 0.) return RA_FAR;
  vec3 right = raRightOf(l);
  float deep = 4. * extent + 10., high = dot(p, l);
  return max(max(abs(dot(p, right)), abs(dot(p, cross(l, right)))) - extent, abs(high) - deep) <= 0. ? deep - high : -1.;
}
#ifdef RA_SOFT
  // Whether anything that casts is within the width of the edge of a ray to the lamp.
  const int RA_NEAR = -1;
  const int RA_PLACES = 64;
  // How much nearer to the lamp the plane of a face through a point is, for each metre to the right and up across the light. A
  // face that the light but grazes is taken for a less steep one.
  vec2 raSlope(vec3 face, vec3 l) {
    vec3 right = raRightOf(l);
    float falls = dot(face, l);
    vec2 slope = -vec2(dot(face, right), dot(face, cross(l, right))) / (falls < 0. ? min(falls, -1e-6) : max(falls, 1e-6));
    return slope * (20. / max(length(slope), 20.));
  }
  // One of the places around a point of a surface where the lamp is looked for: in the plane of that surface, and a little nearer
  // to the lamp by how far aside it is. The disc is as full everywhere.
  vec3 raAsked(int k, vec3 p, vec3 l, vec2 slope, vec2 box) {
    vec3 right = raRightOf(l);
    float far = box.y * sqrt((float(k) + .5) / float(RA_PLACES)), turn = 2.399963229728653 * float(k);
    vec2 at = far * vec2(cos(turn), sin(turn));
    return p + right * at.x + cross(l, right) * at.y + l * (dot(slope, at) + far / 16. + 8e-6 * (4. * box.x + 10.));
  }
#endif
#ifdef RA_LAYERS
// Where what a ray goes through starts, four texels each, the tree over it, for the rays that were turned, how much of it there
// is, and the tree over what of it is no square that faces the picture; and the moment.
uniform ivec4 raOver;
uniform float raMoment;
#ifdef RA_SQUARES
  // The squares that face the picture, by the places that it is parted in, for the rays that go as the eye sent them: where what
  // is said of each place starts, and how many there are across and up; and where the ray is in the picture, from its corner.
  uniform ivec3 raPlaces;
  vec2 raSpot;
#endif
const int RA_SQUARE = 0, RA_LAID = 1, RA_PIECE = 2, RA_SEA = 3, RA_MIST = 4, RA_RIM = 5, RA_ADDS = 8, RA_NONE = 0x7fffffff;
// A ray in the frame that three texels tell.
void raFramed(int k, inout vec3 from, inout vec3 along) {
  vec4 x = raGet(k), y = raGet(k + 1), z = raGet(k + 2);
  from -= vec3(x.w, y.w, z.w);
  from = vec3(dot(x.xyz, from), dot(y.xyz, from), dot(z.xyz, from));
  along = vec3(dot(x.xyz, along), dot(y.xyz, along), dot(z.xyz, along));
}
// Between which two places a line is in a box, half as large as that each way.
vec2 raWithinBox(vec3 o, vec3 d, vec3 half_, vec2 reach) {
  vec3 by = raBy(d), a = (-half_ - o) * by, b = (half_ - o) * by;
  return vec2(max(raMost(min(a, b)), reach.x), min(raLeast(max(a, b)), reach.y));
}
// Where a line goes through a triangle, told by a corner and the ways to the two others: how far, the shares of its corners, and
// whether it is seen from its front.
bool raPierced(vec3 o, vec3 d, vec3 p, vec3 e, vec3 f, float seam, out float t, out vec3 shares, out bool front) {
  vec3 g = cross(d, f), r = o - p, q = cross(r, e);
  float det = dot(e, g);
  front = det > 0.;
  t = 0.; shares = vec3(0.);
  if (det == 0.) return false;
  float u = dot(r, g) / det, v = dot(d, q) / det;
  t = dot(f, q) / det; shares = vec3(1. - u - v, u, v);
  return raLeast(shares) >= -seam;
}
// A corner of the grid that water is, in its frame, by where it is across.
// As in rays-layers.js and gpu.rs. No nested traversal loop: the last
// four modes fit a single vector. Intersection needs only the height.
vec3 raExtraWaves(int part, vec2 at) {
  vec4 a = raGet(part + 14);
  mat4 group = transpose(mat4(raGet(part + 15), raGet(part + 16), raGet(part + 17), raGet(part + 18)));
  float phase = dot(a.xy, at) + a.w;
  vec4 turns = group[0] * at.x + group[1] * at.y + group[3], lean = group[2] * cos(turns);
  return vec3(a.z * sin(phase) + dot(group[2], sin(turns)),
              a.z * cos(phase) * a.xy + vec2(dot(lean, group[0]), dot(lean, group[1])));
}
vec3 raWave(int part, vec2 at) {
  vec3 turns = raGet(part + 6).xyz * at.x + raGet(part + 7).xyz * at.y + raGet(part + 9).xyz;
  float high = dot(raGet(part + 8).xyz, sin(turns));
  if (raGet(part + 10).w > 0.) high += raExtraWaves(part, at).x;
  return vec3(at.x, high, at.y);
}
// Whether something of that rank is past the last one that was gone through, and nearer than another: of two at one distance the
// later one is before the other.
bool raNext(float t, int item, RaHit last, RaHit other) { return (t > last.t || t == last.t && item < last.solid) && (t < other.t || t == other.t && item > other.solid); }
#endif
// What a ray meets, past the holes of textures: the first surface; or, on the way to a lamp, what gets from there to where the ray
// starts, nothing through what is opaque, a part of each colour through what is clear; or the first effect past the 'last'. The
// one search is written here once, and called from one place: a compiler that puts every call in line has it once as well.
bool raTrace(RaRay r, float low, float high, int asks, RaHit last, out RaHit h, out vec3 left) {
  int stack[RA_DEEP], top = 1, again = -1, count = raMany.x;
  bool shade = asks == RA_LAMP;
  #ifdef RA_SOFT
    float wide = asks == RA_NEAR ? raGet(raFrom.w + 4 * raShade + 3).y : 0.;
  #else
    const float wide = 0.;
  #endif
  stack[0] = raFrom.y;
  vec3 by = raBy(r.along);
  float from = low, past = low;
  h.solid = -1; h.piece = -1; h.t = high; h.last = high;
  h.point = h.outward = h.shading = h.shares = vec3(0.);
  left = vec3(1.);
  #ifdef RA_LAYERS
    #ifdef RA_WATERS
      // Where the ray is on the grid of a water, which it goes over from cell to cell.
      ivec2 cell = ivec2(-1);
      vec2 reach = vec2(0.);
      vec3 o = vec3(0.), d = vec3(0.);
    #endif
    if (asks > RA_LAMP) { stack[0] = count = asks == RA_STRAIGHT ? raOver.w : raOver.y; h.solid = RA_NONE; past = last.t; }
  #endif
  if (count == 0) { h.solid = -1; return false; }
  // One loop and no other in it, for the solids and for what is behind their holes: within a second one the compiler of
  // Direct3D is lost.
  for (int turn = 0; turn < 8192 && (again >= 0 || top > 0); turn++) {
    if (again < 0) {
      int node = stack[--top];
      vec4 a = raGet(node), b = raGet(node + 1);
      if (!raBoxed(a - wide, b + wide, r.from, by, past, h.t)) continue;
      int link = int(a.w), many = int(b.w);
      if (many <= 0) {
        bool back = r.along[-many] < 0.;
        if (top + 2 > RA_DEEP) continue;
        stack[top++] = back ? link : link + 2;
        stack[top++] = back ? link + 2 : link;
        continue;
      }
      again = link; from = low;
    }
    float until = h.t;
    #ifdef RA_LAYERS
      #ifdef RA_SHELLS
        int rim = -1;
      #endif
      if (asks > RA_LAMP) {
        int item = again, k = raOver.x + 4 * item, piece = -1;
        vec4 a = raGet(k), b = raGet(k + 1), c = raGet(k + 2);
        int kind = int(a.w) & 7;
        again = -1;
        #ifdef RA_SHELLS
        if (kind == RA_RIM) {
          // Each side of its shell that looks this way: a solid, that no light meets.
          float hair = 4e-6 * max(1., last.t);
          rim = item; again = int(a.x); from = max(low, item < last.solid ? last.t : last.t + hair); until += 4e-6 * max(1., until);
        } else
        #endif
        {
          bool met = false, front = true;
          float t = 0.;
          vec3 place = vec3(0.);
          if (kind < RA_PIECE) {
            // A square that lies there, or one that faces whoever looks, where a ray was turned.
            vec3 across = b.xyz, up = c.xyz, normal;
            if (kind == RA_LAID) normal = cross(across, up);
            else {
              vec3 side = cross(r.along, raUp);
              float wide = dot(side, side);
              across = wide > 0. ? side * inversesqrt(wide) : raRight;
              normal = r.along; up = cross(across, normal) / b.y; across /= b.x;
            }
            float falls = dot(r.along, normal);
            if (falls == 0.) continue;
            t = dot(a.xyz - r.from, normal) / falls;
            vec3 p = r.from + r.along * t - a.xyz;
            place = vec3(dot(p, across), dot(p, up), 0.);
            // Nothing of a mark is out of its circle, but for a splash.
            met = max(abs(place.x), abs(place.y)) <= 1. && ((int(a.w) >> 4) == 6 || dot(place, place) <= 1.);
          } else if (kind == RA_PIECE) met = raPierced(r.from, r.along, a.xyz, b.xyz - a.xyz, c.xyz - a.xyz, 0., t, place, front) && place.x > 0.;
          #ifdef RA_MISTS
          else if (kind == RA_MIST) {
            vec3 from_ = r.from, along = r.along;
            int part = int(a.x);
            raFramed(part, from_, along);
            vec2 inside = raWithinBox(from_, along, raGet(part + 3).xyz, vec2(low, high));
            t = inside.x; met = inside.y > inside.x;
          }
          #endif
          #ifdef RA_WATERS
          else if (item != last.solid) {
            // The first of the waves that look this way, a cell of the grid each turn.
            int part = int(a.x);
            vec2 size = vec2(raGet(part + 3).w, raGet(part + 4).w);
            float many = raGet(part + 5).w;
            vec2 wide = size / many;
            if (cell.x < 0) {
              o = r.from; d = r.along;
              raFramed(part, o, d);
              reach = raWithinBox(o, d, vec3(size.x / 2., dot(abs(raGet(part + 8).xyz), vec3(1.)) + raGet(part + 10).w + 1e-5, size.y / 2.), vec2(low, high));
              if (reach.x > reach.y) continue;
              cell = ivec2(clamp(floor((o.xz + d.xz * reach.x) / wide + many / 2.), vec2(0.), vec2(many - 1.)));
            }
            vec2 corner = vec2(cell) * wide - size / 2.;
            vec3 p = raWave(part, corner), q = raWave(part, corner + vec2(0., wide.y)), u = raWave(part, corner + wide), v = raWave(part, corner + vec2(wide.x, 0.)), shares;
            float t2;
            bool front2;
            met = raPierced(o, d, p, q - p, v - p, 1e-5, t, place, front) && front && t >= low && t < high;
            bool second = raPierced(o, d, q, u - q, v - q, 1e-5, t2, shares, front2) && front2 && t2 >= low && t2 < high && (!met || t2 < t);
            if (second) { met = true; t = t2; place = shares; }
            piece = 2 * (cell.y * int(many) + cell.x) + (second ? 1 : 0);
            if (!met) {
              vec2 line = corner + wide * step(0., d.xz), away = mix((line - o.xz) / mix(d.xz, vec2(1.), vec2(equal(d.xz, vec2(0.)))), vec2(RA_FAR), vec2(equal(d.xz, vec2(0.))));
              cell += away.x <= away.y ? ivec2(d.x > 0. ? 1 : -1, 0) : ivec2(0, d.z > 0. ? 1 : -1);
              if (min(away.x, away.y) <= reach.y && all(greaterThanEqual(cell, ivec2(0))) && all(lessThan(cell, ivec2(many)))) { again = item; continue; }
            }
            cell = ivec2(-1);
          }
          #endif
          if (met && t >= low && raNext(t, item, last, h)) { h.solid = item; h.piece = piece; h.t = t; h.shares = place; }
          continue;
        }
      }
    #endif
    RaSolid s = raSolid(again);
    again = -1;
    #ifdef RA_SOFT
      if (asks == RA_NEAR) {
        // No solid without a hollow stands before a face of its own, nor is it met from within if it shows its outside alone.
        if ((s.flags & RA_CASTS) == 0 || s.id == r.own && s.shape != RA_MESH && s.shape != RA_ARROW && (r.side < 0 || (s.flags & (RA_BOTH | RA_GLASS)) == 0)) continue;
        h.solid = s.id;
        return true;
      }
    #endif
    if (shade && (s.flags & RA_CASTS) == 0) continue;
    bool tints = shade && (s.flags & RA_GLASS) != 0;
    RaHit next = h;
    if (!raMeet(s, r, from, until, tints, next)) continue;
    #ifdef RA_SHELLS
      if (rim >= 0) {
        // A hair nearer than it is: that of something flat is where that is.
        next.t -= 2e-6 * max(1., next.t);
        if (next.t >= low && raNext(next.t, rim, last, h)) { h = next; h.solid = rim; h.shares = vec3(dot(next.shading, r.along), 0., 0.); }
        continue;
      }
    #endif
    #if defined(RA_PATTERNS) || defined(RA_CLEAR)
      if (tints || (s.flags & RA_HOLED) != 0) {
        RaMatter m;
        vec3 shading;
        // Through a hole, the same solid once more from there.
        if (!raSeen(s, next, r.along, m, shading)) { again = s.id; from = next.t + raStep(next.point); continue; }
        if (tints) { left *= m.color * m.glass * exp(-(dot(next.outward, r.along) < 0. ? next.last - next.t : next.t) * m.absorbs); continue; }
      }
    #endif
    if (shade) { left = vec3(0.); return true; }
    h = next;
  }
  #ifdef RA_LAYERS
    if (h.solid == RA_NONE) h.solid = -1;
  #endif
  return h.solid >= 0;
}
#ifdef RA_LAYERS
#ifdef RA_MISTS
// The mist that a ray is in, which goes from one end of 'whole' to the other: its light, and how long a metre of the ray is in it.
vec4 raVeiled;
void raEnter(int item, RaRay r, vec2 whole) {
  int part = int(raGet(raOver.x + 4 * item).x);
  vec3 from = r.from, along = r.along;
  raFramed(part, from, along);
  float unit = length(along);
  vec4 m = raGet(part + 3), n = raGet(part + 4), color = raGet(part + 5);
  raVeiled = vec4(color.rgb, unit);
  fxEnter(FxMist(m.xyz, n.xyz, m.w, n.w, color.w, raGet(part + 6).x, raMoment), from, along / unit, whole * unit, RA_FAR);
}
// A piece of it: what it sends to the light of a path that starts there, and what it leaves that worth.
void raVeil(vec2 piece, float start, vec3 takes, inout vec3 light, inout vec3 worth) {
  float share = fxHides(piece * raVeiled.w);
  light += worth * raVeiled.rgb * share * exp(-(piece.x - start) * takes);
  worth *= 1. - share;
}
#endif
// What is there of any other effect that a ray goes through: light, and the share of it that is seen, which hides as much of what
// is behind, or 'adds' to that. 'wet' is for water.
vec4 raEffect(RaHit h, RaRay r, out bool adds, out bool wet) {
  int k = raOver.x + 4 * h.solid, says = int(raGet(k).w), kind = says & 7;
  vec4 a = raGet(k), b = raGet(k + 1), c = raGet(k + 2), e = raGet(k + 3);
  adds = (says & RA_ADDS) != 0; wet = kind == RA_SEA;
  if (kind < RA_PIECE) return vec4(e.rgb, e.a * fxMark(says >> 4, h.shares.xy, b.w));
  if (kind == RA_PIECE) return vec4(e.rgb, dot(h.shares, vec3(b.w, c.w, e.w)));
  #ifdef RA_SHELLS
  if (kind == RA_RIM) return fxRim(e.rgb, b.x, b.y, h.shares.x);
  #endif
  #ifdef RA_WATERS
  int part = int(a.x);
  // The way up from water is even between the corners of a triangle.
  vec4 x = raGet(part + 3), y = raGet(part + 4), z = raGet(part + 5), p = raGet(part + 6), q = raGet(part + 7), tall = raGet(part + 8), turn = raGet(part + 9);
  int many = int(z.w), cell = h.piece >> 1;
  vec2 wide = vec2(x.w, y.w) / z.w, corner = vec2(cell % many, cell / many) * wide - vec2(x.w, y.w) / 2.;
  vec2 at[3] = vec2[3]((h.piece & 1) == 0 ? corner : corner + vec2(0., wide.y), (h.piece & 1) == 0 ? corner + vec2(0., wide.y) : corner + wide, corner + vec2(wide.x, 0.));
  vec3 up = vec3(0.);
  float high = 0.;
  for (int i = 0; i < 3; i++) {
    vec3 turned = p.xyz * at[i].x + q.xyz * at[i].y + turn.xyz, leans = tall.xyz * cos(turned);
    vec3 surface = vec3(dot(tall.xyz, sin(turned)), dot(leans, p.xyz), dot(leans, q.xyz));
    if (raGet(part + 10).w > 0.) surface += raExtraWaves(part, at[i]);
    high += h.shares[i] * surface.x;
    up += h.shares[i] * normalize(y.xyz - x.xyz * surface.y - z.xyz * surface.z);
  }
  return fxSea(FxSea(raGet(part + 10).rgb, raGet(part + 11).rgb, raGet(part + 12).rgb, raGet(part + 13).rgb, p.w, q.w, tall.w, turn.w, raMoment), normalize(up), -r.along, r.from + r.along * h.t, high);
  #else
  return vec4(0.);
  #endif
}
// How far the nearest water is that the last ray of an eye went into.
float raWater;
#endif
#ifdef RA_CLEAR
bool raHolds(RaSolid s, vec3 p) {
  vec3 q = raInto(s, p - s.centre);
  if (s.shape == RA_BALL) return dot(q, q) < 1.;
  if (s.shape == RA_BOX) return raMost(abs(q)) < 1.;
  if (s.shape == RA_ROD) return abs(q.y) < 1. && dot(q.xz, q.xz) < 1.;
  if (s.shape == RA_CAPSULE) { q.y = max(0., (abs(q.y) - (1. - s.cap)) / s.cap); return dot(q, q) < 1.; }
  if (s.shape == RA_ARROW) { float r = q.y < RA_NECK ? 1. / RA_HEAD : (1. - q.y) / (1. - RA_NECK); return abs(q.y) < 1. && dot(q.xz, q.xz) < r * r; }
  #ifdef RA_MESHES
    if (s.shape == RA_MESH) {
      // Inside, the nearest side that way is seen from behind.
      RaHit h;
      vec3 way = vec3(.36, .48, .8);
      if (!raPieces(s, q, way, 0., RA_FAR, 0., -1, false, h)) return false;
      vec3 a = raPiece(h.piece).xyz;
      return dot(way, cross(raPiece(h.piece + 1).xyz - a, raPiece(h.piece + 2).xyz - a)) > 0.;
    }
  #endif
  return false;
}
// The innermost clear body there, or none. They are listed from the smallest.
int raWithin(vec3 p) {
  for (int k = 0; k < raMany.y; k++) {
    int i = int(raGet(raClear + (k >> 2))[k & 3]);
    if (raHolds(raSolid(i), p)) return i;
  }
  return -1;
}
void raBody(int i, out vec3 absorbs, out float ior) {
  absorbs = vec3(0.); ior = 1.;
  if (i < 0) return;
  vec4 c = raGet(raFrom.z + 8 * int(raGet(raFrom.x + 7 * i + 4).w) + 2);
  absorbs = c.rgb; ior = c.a;
}
#endif

// Of light that falls along the view on facets that reflect it all: what one bounce does not send back out, and what the
// grazing term weighs. A row for each step of roughness; written by scripts/gen-energy-table.mjs.
const vec2 BOUNCED[256] = vec2[256](
vec2(.0035571,.8485633),vec2(.0002327,.6108203),vec2(.0000821,.4274871),vec2(.0000408,.2909905),vec2(.0000239,.1918068),vec2(.0000153,.1217187),vec2(.0000104,.0738009),vec2(.0000073,.0423226),vec2(.0000052,.0226372),vec2(.0000038,.0110695),vec2(.0000027,.0048021),vec2(.0000019,.0017610),vec2(.0000013,.0005014),vec2(.0000008,.0000933),vec2(.0000004,.0000073),vec2(.0000001,.0000000),
vec2(.0484509,.7879678),vec2(.0067859,.6007236),vec2(.0026008,.4240966),vec2(.0015463,.2896661),vec2(.0004616,.1915877),vec2(.0002915,.1217619),vec2(.0001968,.0739276),vec2(.0001379,.0424545),vec2(.0000987,.0227435),vec2(.0000712,.0111428),vec2(.0000512,.0048460),vec2(.0000363,.0017834),vec2(.0000247,.0005106),vec2(.0000157,.0000959),vec2(.0000085,.0000077),vec2(.0000026,.0000000),
vec2(.1208722,.6397099),vec2(.0431213,.5461890),vec2(.0176483,.4037078),vec2(.0093803,.2813569),vec2(.0059074,.1881122),vec2(.0040981,.1206915),vec2(.0028016,.0739793),vec2(.0022855,.0428359),vec2(.0018414,.0231851),vec2(.0012011,.0115504),vec2(.0004299,.0051651),vec2(.0002925,.0019583),vec2(.0001980,.0005894),vec2(.0001256,.0001227),vec2(.0000683,.0000131),vec2(.0000221,.0000003),
vec2(.1160782,.5201005),vec2(.0979112,.4484452),vec2(.0553435,.3547238),vec2(.0324985,.2585993),vec2(.0207874,.1781603),vec2(.0143125,.1169542),vec2(.0103891,.0730964),vec2(.0078930,.0432274),vec2(.0061918,.0239344),vec2(.0049396,.0122206),vec2(.0040393,.0056228),vec2(.0031504,.0022636),vec2(.0028135,.0007421),vec2(.0024712,.0001860),vec2(.0016257,.0000415),vec2(.0001641,.0000102),
vec2(.0961883,.4157699),vec2(.1242151,.3525861),vec2(.0984465,.2881986),vec2(.0701669,.2205131),vec2(.0498169,.1586346),vec2(.0362020,.1080757),vec2(.0271861,.0698387),vec2(.0211266,.0426661),vec2(.0167698,.0244844),vec2(.0136365,.0130351),vec2(.0113125,.0063271),vec2(.0095172,.0027348),vec2(.0083104,.0010103),vec2(.0073156,.0003080),vec2(.0064031,.0000800),vec2(.0068983,.0000121),
vec2(.0812951,.3263846),vec2(.1245800,.2738021),vec2(.1240548,.2247262),vec2(.1063254,.1767864),vec2(.0863314,.1321414),vec2(.0689343,.0937760),vec2(.0553576,.0631312),vec2(.0449465,.0402378),vec2(.0371639,.0241425),vec2(.0313132,.0135165),vec2(.0269109,.0069751),vec2(.0236830,.0032558),vec2(.0214885,.0013402),vec2(.0205801,.0004729),vec2(.0200556,.0001370),vec2(.0171420,.0000292),
vec2(.0719269,.2539843),vec2(.1163358,.2113026),vec2(.1326742,.1725450),vec2(.1301641,.1370659),vec2(.1189654,.1048793),vec2(.1050999,.0768860),vec2(.0914879,.0537920),vec2(.0796059,.0357758),vec2(.0697569,.0225056),vec2(.0620257,.0132946),vec2(.0564321,.0072925),vec2(.0524097,.0036645),vec2(.0469097,.0016507),vec2(.0419370,.0006461),vec2(.0381445,.0002085),vec2(.0361044,.0000473),
vec2(.0666958,.1974307),vec2(.1092991,.1625814),vec2(.1342295,.1318905),vec2(.1444698,.1048136),vec2(.1447596,.0810783),vec2(.1394703,.0606669),vec2(.1316860,.0436761),vec2(.1231888,.0301094),vec2(.1152420,.0197613),vec2(.1073346,.0122559),vec2(.0971650,.0071172),vec2(.0885034,.0038190),vec2(.0815383,.0018550),vec2(.0761630,.0007926),vec2(.0704927,.0002798),vec2(.0660268,.0000686),
vec2(.0645185,.1542510),vec2(.1067321,.1253843),vec2(.1372534,.1008354),vec2(.1570459,.0798686),vec2(.1682954,.0619798),vec2(.1734386,.0468816),vec2(.1742224,.0343878),vec2(.1713789,.0243271),vec2(.1629582,.0164991),vec2(.1541626,.0106544),vec2(.1460132,.0064896),vec2(.1387357,.0036801),vec2(.1307604,.0019083),vec2(.1237916,.0008760),vec2(.1170647,.0003348),vec2(.1111670,.0000888),
vec2(.0648523,.1216394),vec2(.1096822,.0973110),vec2(.1457246,.0774552),vec2(.1736898,.0609799),vec2(.1943679,.0472635),vec2(.2084612,.0359045),vec2(.2142864,.0266102),vec2(.2136427,.0191416),vec2(.2114303,.0132935),vec2(.2082422,.0088483),vec2(.2031603,.0055956),vec2(.1971597,.0033207),vec2(.1909480,.0018153),vec2(.1845510,.0008864),vec2(.1779957,.0003629),vec2(.1716648,.0001042),
vec2(.0673725,.0970618),vec2(.1179334,.0762064),vec2(.1607601,.0599318),vec2(.1962536,.0468124),vec2(.2242488,.0361273),vec2(.2415982,.0274405),vec2(.2513292,.0204290),vec2(.2586418,.0148415),vec2(.2633115,.0104656),vec2(.2643578,.0071158),vec2(.2642013,.0046266),vec2(.2621056,.0028430),vec2(.2590426,.0016211),vec2(.2551993,.0008325),vec2(.2507639,.0003620),vec2(.2459374,.0001122),
vec2(.0716961,.0785461),vec2(.1307465,.0603833),vec2(.1816272,.0468318),vec2(.2243280,.0362079),vec2(.2554790,.0277563),vec2(.2755243,.0210137),vec2(.2927876,.0156523),vec2(.3061495,.0114225),vec2(.3155921,.0081279),vec2(.3226259,.0056048),vec2(.3274630,.0037166),vec2(.3303565,.0023427),vec2(.3317798,.0013802),vec2(.3319699,.0007382),vec2(.3312021,.0003381),vec2(.3295907,.0001125),
vec2(.0775902,.0645075),vec2(.1473351,.0484315),vec2(.2074051,.0369786),vec2(.2560047,.0282538),vec2(.2876401,.0214704),vec2(.3147067,.0161629),vec2(.3371410,.0120091),vec2(.3551225,.0087715),vec2(.3698861,.0062694),vec2(.3820301,.0043601),vec2(.3918169,.0029293),vec2(.3997250,.0018805),vec2(.4059813,.0011352),vec2(.4108115,.0006271),vec2(.4144494,.0002998),vec2(.4170743,.0001062),
vec2(.0847870,.0537978),vec2(.1671330,.0393377),vec2(.2367563,.0295162),vec2(.2871302,.0222491),vec2(.3247080,.0167329),vec2(.3572684,.0125038),vec2(.3836048,.0092460),vec2(.4061510,.0067395),vec2(.4253935,.0048225),vec2(.4419172,.0033693),vec2(.4561823,.0022820),vec2(.4684205,.0014838),vec2(.4790334,.0009120),vec2(.4882116,.0005164),vec2(.4961477,.0002556),vec2(.5029732,.0000958),
vec2(.0930054,.0455952),vec2(.1894359,.0323727),vec2(.2681228,.0238228),vec2(.3206554,.0176849),vec2(.3649556,.0131462),vec2(.4009430,.0097335),vec2(.4317462,.0071515),vec2(.4581707,.0051926),vec2(.4811048,.0037108),vec2(.5012191,.0025962),vec2(.5189700,.0017670),vec2(.5347575,.0011584),vec2(.5488206,.0007214),vec2(.5614570,.0004164),vec2(.5728246,.0002120),vec2(.5830801,.0000833),
vec2(.1022593,.0391934),vec2(.2137074,.0269593),vec2(.2989636,.0194177),vec2(.3568948,.0141786),vec2(.4057493,.0104047),vec2(.4461391,.0076269),vec2(.4803504,.0055613),vec2(.5099184,.0040159),vec2(.5358096,.0028610),vec2(.5586514,.0020008),vec2(.5789659,.0013648),vec2(.5972099,.0008995),vec2(.6136757,.0005654),vec2(.6286310,.0003309),vec2(.6422622,.0001723),vec2(.6547378,.0000705));
vec2 raAlbedo(float roughness, float cosine) {
  vec2 at = clamp(vec2(cosine, roughness) * 16. - .5, 0., 15.), low = min(floor(at), 14.);
  at -= low;
  int k = int(low.y) * 16 + int(low.x);
  return mix(mix(BOUNCED[k], BOUNCED[k + 1], at.x), mix(BOUNCED[k + 16], BOUNCED[k + 17], at.x), at.y);
}
float raGrazing(float cosine) { float g = 1. - clamp(cosine, 0., 1.), g2 = g * g; return g2 * g2 * g; }
vec3 raSchlick(vec3 f0, float cosine) { return f0 + (1. - f0) * raGrazing(cosine); }
float raLobe(float a2, float nl, float nv, float nh) {
  float spread = nh * nh * (a2 - 1.) + 1.;
  return a2 / (RA_PI * spread * spread) * .5 / max(nl * sqrt(a2 + (1. - a2) * nv * nv) + nv * sqrt(a2 + (1. - a2) * nl * nl), 1e-6);
}
float raFibres(float r, float cosine) {
  float inverse_ = 1. / (r + .1);
  return clamp(exp((-1.9362 + 1.0678 * r + .4573 * r * r - .8469 * inverse_) * cosine - .6014 + .5538 * r - .467 * r * r - .1255 * inverse_), 0., 1.);
}
// A surface seen from one side, ready for each of its lights: interface.rs says what each part is.
struct RaFace { vec3 body, clear, tinted, again, ambient, base, sheen, normal, view; float lost, grazing, metal, shine, roughness, seen, sheenRough, sheenSeen; };
RaFace raFace(RaMatter m, vec3 n, vec3 view, bool inside, float bend) {
  RaFace f;
  f.roughness = min(1., max(m.roughness, .045) + bend);
  f.seen = clamp(dot(n, view), 0., 1.);
  float r = (m.ior - 1.) / (m.ior + 1.);
  f.clear = vec3(r * r);
  f.tinted = mix(f.clear, m.color, m.metal);
  f.body = m.color * ((1. - m.metal) * (1. - m.glass) / RA_PI);
  vec2 table = raAlbedo(f.roughness, f.seen);
  f.lost = table.x; f.grazing = table.y;
  float kept = 1. - f.lost;
  vec3 once = f.clear * (kept - f.grazing) + f.grazing, mean = f.clear + (1. - f.clear) / 21., more = once * mean / (1. - f.lost * mean) * f.lost;
  f.ambient = f.body * (1. - once - more);
  f.sheen = m.sheen; f.sheenRough = max(m.sheenRough, 1e-4); f.sheenSeen = 0.;
  if (raMost(m.sheen) > 0.) {
    f.sheenSeen = raFibres(f.sheenRough, f.seen);
    f.ambient = f.ambient * (1. - raMost(m.sheen) * f.sheenSeen) + m.sheen * (f.sheenSeen / RA_PI);
  }
  f.again = inside ? vec3(0.) : 1. + f.tinted * (f.lost / kept);
  f.base = m.color; f.metal = m.metal; f.shine = inside ? 0. : 1. - m.glass;
  f.normal = n; f.view = view;
  return f;
}
vec3 raUnit(vec3 v) { float far = length(v); return far > 0. ? v / far : vec3(0.); }
vec3 raSends(RaFace f, vec3 light) {
  vec3 half_ = raUnit(light + f.view);
  float nl = clamp(dot(f.normal, light), 0., 1.), nh = clamp(dot(f.normal, half_), 0., 1.), vh = dot(f.view, half_), a2 = f.roughness * f.roughness;
  vec3 under = raSchlick(f.tinted, vh) * f.again * raLobe(a2 * a2, nl, f.seen, nh) + f.body * (1. - raSchlick(f.clear, vh));
  float most = raMost(f.sheen);
  if (most <= 0.) return under;
  float power = 1. / (f.sheenRough * f.sheenRough), sine2 = max(1. - nh * nh, .0078125);
  vec3 fibres = f.sheen * ((2. + power) * pow(sine2, power * .5) / (2. * RA_PI) * clamp(.25 / max(nl + f.seen - nl * f.seen, 1e-20), 0., 1.));
  return under * (1. - most * max(f.sheenSeen, raFibres(f.sheenRough, nl))) + fibres;
}
float raVarnish(float cosine) { return .04 + .96 * raGrazing(cosine); }

#ifdef RA_SKY
  #define raBeyond(way, disc) skyLight(way, disc)
#else
  #define raBeyond(way, disc) raEmpty
#endif
#ifdef RA_AROUND
// The light of the sky from all around that way, for a surface of that roughness.
vec3 raAround(vec3 way, float roughness);
uniform float raLit;
vec3 raGathers(vec3 n, vec3 view, float roughness) {
  vec3 mirror = n * (2. * dot(n, view)) - view;
  float r2 = roughness * roughness;
  return raAround(normalize(mix(mirror, n, r2 * r2)), roughness);
}
vec3 raSkylit(RaFace f) {
  vec3 even = raAround(f.normal, 1.), shine = raGathers(f.normal, f.view, f.roughness);
  float kept = 1. - f.lost - f.grazing;
  vec3 once = f.clear * kept + f.grazing, mean = f.clear + (1. - f.clear) / 21., more = once * mean / (1. - f.lost * mean) * f.lost;
  vec3 once_ = f.base * kept + f.grazing, mean_ = f.base + (1. - f.base) / 21., more_ = once_ * mean_ / (1. - f.lost * mean_) * f.lost;
  vec3 light = (shine * mix(once, once_, f.metal) + even * mix(more, more_, f.metal)) * f.shine + even * f.body * RA_PI * (1. - once - more);
  float most = raMost(f.sheen);
  if (most > 0.) light = light * (1. - most * f.sheenSeen) + even * f.sheen * f.sheenSeen;
  return light;
}
#endif
#ifdef RA_GATHERED
// The light of the lamp that casts shadows on a face, gathered by the clear bodies on its way: for each unit it sends.
vec3 raGathered(vec3 point, vec3 n, vec3 light);
#endif

// What the lamps send by a surface to the eye: from it, and from the varnish over it, which comes apart. 'n' shades, 'smooth_'
// does without the relief, 'face' is the side that is seen, and 'left' what gets there from the lamp that casts shadows.
void raDirect(RaSolid s, RaHit h, RaMatter m, vec3 n, vec3 smooth_, vec3 face, vec3 view, float bend, vec3 left, out vec3 sum, out vec3 over) {
  RaFace f = raFace(m, n, view, false, bend);
  float rough = min(1., max(m.coatRough, .045) + bend), a2 = rough * rough, seen = clamp(dot(smooth_, view), 0., 1.);
  a2 *= a2;
  sum = over = vec3(0.);
  for (int k = 0; k < raMany.z; k++) {
    int at = raFrom.w + 4 * k;
    vec4 a = raGet(at), b = raGet(at + 1), c = raGet(at + 2), d = raGet(at + 3);
    int kind = int(a.x);
    vec3 power = c.rgb, l = b.xyz;
    if (kind == 0) { sum += power * f.ambient; continue; }
    if (kind == 4) { sum += mix(d.rgb, power, .5 * n.y + .5) * f.ambient; continue; }
    if (kind != 1) {
      vec3 to = b.xyz - h.point;
      float len = length(to);
      if (len < 1e-8 || b.w > 0. && len >= b.w) continue;
      l = to / len;
      float near = len / b.w, fades = b.w > 0. ? 1. - near * near * near * near : 1.;
      power *= fades * fades / max(pow(len, c.w), .01);
      if (kind == 3) {
        float along = -dot(l, d.xyz);
        if (along <= d.w) continue;
        float x = a.w > d.w ? min(1., (along - d.w) / (a.w - d.w)) : 1.;
        power *= x * x * (3. - 2. * x);
      }
    }
    float cosine = dot(n, l), sent = 0.;
    if (m.coat > 0.) {
      vec3 half_ = raUnit(l + view);
      float nl = clamp(dot(smooth_, l), 0., 1.);
      sent = raVarnish(dot(view, half_)) * raLobe(a2, nl, seen, clamp(dot(smooth_, half_), 0., 1.)) * nl * m.coat;
    }
    if (cosine <= 0. && sent == 0.) continue;
    // Under a relief the light still falls on the face that carries it.
    float slant = cosine > 0. ? cosine : 1.;
    vec3 level = cosine > 0. ? n : smooth_, falls = vec3(dot(level, l));
    if (a.y > 0. && (s.flags & RA_RECEIVES) != 0) {
      #ifdef RA_GATHERED
      if (a.z > 0.) falls = raGathered(h.point, level, l) * left; else
      #endif
      falls *= left;
    }
    if (cosine > 0.) sum += raSends(f, l) * power * falls;
    if (sent > 0.) over += power * falls * (sent / max(slant, 1e-9));
  }
  #ifdef RA_AROUND
    sum += raSkylit(f) * raLit;
    if (m.coat > 0.) { vec2 table = raAlbedo(rough, seen); over += raGathers(smooth_, view, rough) * ((.04 * (1. - table.x - table.y) + table.y) * m.coat * raLit); }
  #endif
}

uint raMixed(uint h) { h = (h ^ (h >> 16)) * 0x7feb352du; h = (h ^ (h >> 15)) * 0x846ca68bu; return h ^ (h >> 16); }
// What the facets of a pixel are moved by, told by its column, its row from the top, and which of its rays this is.
uint raMoved(ivec2 at, int ray) { return raMixed(uint(at.x) ^ raMixed(uint(at.y) ^ raMixed(uint(ray)))); }
vec3 raMirror(vec3 d, vec3 n, vec3 face) { vec3 back = reflect(d, n); return dot(back, face) > 0. ? back : reflect(d, face); }
#ifdef RA_CLEAR
// What one face sends back of the light that comes along 'd', and the way the rest is bent.
float raSplits(vec3 d, vec3 n, float from, float to, out vec3 bent) {
  bent = d;
  if (from == to) return 0.;
  float ratio = from / to, near = clamp(-dot(d, n), 0., 1.), left = 1. - ratio * ratio * (1. - near * near);
  if (left <= 0.) return 1.;
  float far = sqrt(left), s = (from * near - to * far) / (from * near + to * far), p = (to * near - from * far) / (to * near + from * far);
  bent = normalize(ratio * d + (ratio * near - far) * n);
  return .5 * (s * s + p * p);
}
#ifndef RA_FACETS
  #define RA_FACETS 16
#endif
uniform uvec4 raEven[RA_FACETS];
// Of the facets that a face shows towards the eye, the one that a path takes (Dupuy and Benyoub, 2023).
vec3 raFacet(vec3 n, vec3 eye, float rough, int point, int faces, uint pixel) {
  uvec4 set = raEven[point];
  uvec2 at = (faces & 1) == 0 ? set.xy : set.zw, moved = uvec2(raMixed(pixel ^ raMixed(uint(2 * faces))), raMixed(pixel ^ raMixed(uint(2 * faces + 1))));
  vec2 u = vec2(at + moved) / 4294967296.;
  float s = n.z + .3 * n.x + .17 * n.y < 0. ? -1. : 1., a = -1. / (s + n.z), b = n.x * n.y * a;
  vec3 x = vec3(1. + s * n.x * n.x * a, s * b, -s * n.x), y = vec3(b, s + n.y * n.y * a, -n.y);
  vec3 seen = normalize(vec3(dot(eye, x) * rough, dot(eye, y) * rough, dot(eye, n)));
  float turn = 2. * RA_PI * u.x, up = (1. - u.y) * (1. + seen.z) - seen.z, across = sqrt(max(0., 1. - up * up));
  vec3 h = seen + vec3(across * cos(turn), across * sin(turn), up);
  return normalize(x * h.x * rough + y * h.y * rough + n * max(h.z, 0.));
}
#endif

// The rays of the pixels that a graphics processor shades with this one, beside it and over or under it, of any length.
struct RaBeside { vec3 eyeX, x, eyeY, y; };
// What a curved surface turns by from a pixel to those, along the axes of the view: the most of it. A highlight narrower than a
// pixel would come and go.
float raTurned(RaSolid s, RaHit h, RaBeside beside) {
  if (s.shape == RA_BOX || s.shape == RA_SHEET) return 0.;
  vec3 facing = raInto(s, h.outward) * raGet(raFrom.x + 7 * s.id + 4).xyz;
  if ((s.shape == RA_ROD || s.shape == RA_ARROW) && abs(facing.y) > .999) return 0.;
  vec3 a, b, c, p, q, r;
  #ifdef RA_MESHES
    if (s.shape == RA_MESH) {
      if (h.piece < 0) return 0.;
      a = raPiece(h.piece + 3).xyz; b = raPiece(h.piece + 4).xyz; c = raPiece(h.piece + 5).xyz;
      if (a == b && b == c) return 0.;
      p = raPiece(h.piece).xyz; q = raPiece(h.piece + 1).xyz; r = raPiece(h.piece + 2).xyz;
    }
  #endif
  float most = 0.;
  for (int k = 0; k < 2; k++) {
    vec3 way = k == 0 ? beside.x : beside.y, from = k == 0 ? beside.eyeX : beside.eyeY, v = raInto(s, from + way * (dot(h.point - from, h.outward) / dot(way, h.outward)) - s.centre), n = v;
    if (s.shape == RA_MESH) {
      vec3 m = cross(q - p, r - p);
      float all = dot(m, m);
      n = a * (dot(cross(q - v, r - v), m) / all) + b * (dot(cross(r - v, p - v), m) / all) + c * (dot(cross(p - v, q - v), m) / all);
    } else if (s.shape == RA_ROD) n.y = 0.;
    else if (s.shape == RA_CAPSULE) n.y = abs(facing.y) < 1e-6 ? 0. : sign(v.y) * max(0., (abs(v.y) - (1. - s.cap)) / s.cap) / s.cap;
    else if (s.shape == RA_ARROW) { float slope = 1. / (1. - RA_NECK); n.y = abs(facing.y) < 1e-6 ? 0. : slope * slope * (1. - v.y); }
    n = normalize(raOut(s, n));
    n = (dot(n, h.shading) < 0. ? -n : n) - h.shading;
    most = max(most, raMost(abs(vec3(dot(n, raRight), dot(n, raUp), dot(n, raFront)))));
  }
  return most;
}

#ifdef RA_FOG
uniform vec3 raFogColour;
// Where it starts and ends, or how dense it is and nothing.
uniform vec2 raFogBy;
float raFog(float far) {
  if (raFogBy.y > 0.) { float t = clamp((far - raFogBy.x) / (raFogBy.y - raFogBy.x), 0., 1.); return t * t * (3. - 2. * t); }
  float d = raFogBy.x * far;
  return 1. - exp(-d * d);
}
#endif

// A ray that is still to follow: what it is worth, how far light had come already, which body it is in (none, or -2 where that
// is not known yet), how many faces it may still leave from, which point of the even set it follows once a rough face has shared
// it, how many of these it met, which part of such a face comes next, and what it finds where it meets nothing: nothing, the sky
// without its sun, the sky, or that and it still goes as the eye sent it.
struct RaPath { RaRay ray; vec3 worth; float far; int body, left, point, faces, fan, beyond; };
const int RA_PATHS = 30, RA_LEFT = 14;
const float RA_FAINT = 5e-5;
RaPath raPaths[RA_PATHS];
int raCount;
void raAdd(RaPath p) { if (p.left > 0 && raMost(p.worth) > RA_FAINT && raCount < RA_PATHS) raPaths[raCount++] = p; }
/**
 * The light that comes to 'eye' along a ray, from 'low' to 'high'. What it meets first is 'first' where that is 'given', and is
 * told by it otherwise; 'only' asks for no more than that. 'pixel' is what its facets are moved by. Nothing comes, and 'hole'
 * is true, where what is given is a hole of a texture.
 */
vec3 raSee(vec3 eye, vec3 along, float low, float high, RaBeside beside, bool given, bool only, inout RaHit first, uint pixel, out bool hole) {
  vec3 light = vec3(0.), left = vec3(1.);
  float slant = dot(along, raFront);
  #ifdef RA_CLEAR
    const int somewhere = -2;
  #else
    const int somewhere = -1;
  #endif
  raCount = 1;
  raPaths[0] = RaPath(RaRay(eye, along, -1, 0, -1), vec3(1.), 0., somewhere, RA_LEFT, -1, 0, 0, 3);
  RaPath p = raPaths[0];
  RaRay ask = p.ray;
  RaHit h = first, last = first;
  // Each turn looks for one thing: what a path meets, then what it goes through before that, one after the other, then, if a lamp
  // may cast a shadow there, what gets from it to that place. What the eye sees first is looked for once, however many of its
  // facets are followed from there. Which body a path is in is known then, and which are on either side of the face it meets.
  int asks = RA_SURFACE, body = -1, a = -1, b = -1;
  #ifdef RA_MISTS
    // Whether the ray is in a mist, and since where that has not been counted.
    bool misty = false;
    float since = 0.;
  #endif
  hole = false;
  #ifdef RA_LAYERS
    raWater = RA_FAR;
  #endif
  vec4 box = raShade >= 0 ? raGet(raFrom.w + 4 * raShade + 3) : vec4(0.);
  #ifdef RA_SOFT
    // Which of the places around a point is next asked whether it sees the lamp, and what the others got of it.
    int spot = 0;
    vec3 got = vec3(0.), point = vec3(0.);
    vec2 slope = vec2(0.);
  #endif
  #ifdef RA_SQUARES
    // The list of the place of the picture that the eye looks through, four of them in a texel, and which of it comes next.
    ivec2 cell = clamp(ivec2(raSpot * vec2(raPlaces.yz)), ivec2(0), raPlaces.yz - 1);
    int place = cell.y * raPlaces.y + cell.x, next = 0;
    vec4 told = raGet(raPlaces.x + (place >> 1));
    ivec2 list = ivec2((place & 1) == 0 ? told.xy : told.zw);
  #endif
  for (int turn = 0; turn < 4096 && (asks != RA_SURFACE || raCount > 0); turn++) {
    if (asks == RA_SURFACE) { p = raPaths[--raCount]; ask = p.ray; }
    bool seen = p.far == 0., met = first.solid >= 0;
    RaHit found = first;
    vec2 reach = asks == RA_LAMP ? vec2(0., raReach(ask.from, ask.along, box.x)) : seen ? vec2(low, high) : vec2(0., RA_FAR);
    #ifdef RA_SOFT
      if (asks == RA_NEAR) reach = vec2(-box.y * length(slope), RA_FAR);
    #endif
    #ifdef RA_LAYERS
      if (asks > RA_LAMP && h.solid >= 0) reach.y = h.t;
    #endif
    left = vec3(1.);
    if (asks != RA_SURFACE || !seen || !given && p.fan == 0) met = raTrace(ask, reach.x, reach.y, asks, last, found, left);
    if (asks == RA_SURFACE) {
      h = found;
      if (seen) first = found;
      #ifndef RA_LAYERS
        if (only) return light;
      #endif
      body = p.body; a = b = -1;
      if (met) {
        bool entering = dot(p.ray.along, h.outward) < 0.;
        if (entering) b = h.solid; else a = h.solid;
        #ifdef RA_CLEAR
          int looks = (int(raGet(raFrom.x + 7 * h.solid + 3).y) & RA_GLASS) != 0 && raMany.y > 1 ? 3 : body == -2 ? 1 : 0;
          vec3 aside = (entering ? h.outward : -h.outward) * 4. * raStep(h.point);
          for (int k = 0; k < looks; k++) {
            if (k == 0 && body != -2) continue;
            int within = raWithin(k == 0 ? eye + along * low : k == 1 ? h.point + aside : h.point - aside);
            if (k == 0) body = within; else if (k == 1) a = within; else b = within;
          }
        #endif
      }
      #ifdef RA_LAYERS
        // The light of what is before a surface is told once, and what it leaves of that goes with the path.
        if (p.fan == 0) {
          last.t = reach.x; last.solid = RA_NONE; asks = p.beyond > 2 ? RA_STRAIGHT : RA_LAYER;
          #ifdef RA_MISTS
            misty = false;
          #endif
          #ifdef RA_SQUARES
            next = 0;
          #endif
          continue;
        }
      #endif
    }
    #ifdef RA_LAYERS
      if (asks > RA_LAMP) {
        bool adds = false, wet = false, fog = false;
        vec3 takes = vec3(0.);
        #ifdef RA_CLEAR
          float ior;
          raBody(body, takes, ior);
        #endif
        #ifdef RA_SQUARES
          // The squares that face the picture before that, or before the surface: they are listed from the nearest on.
          if (asks == RA_STRAIGHT && !only) for (; next < list.y && raMost(p.worth) > RA_FAINT; next++) {
            int at = list.x + next, item = int(raGet(at >> 2)[at & 3]), k = raOver.x + 4 * item;
            vec4 a = raGet(k), b = raGet(k + 1), e = raGet(k + 3);
            float t = dot(a.xyz - ask.from, raFront) / dot(ask.along, raFront), until = met ? found.t : reach.y;
            if (t > until || t == until && (!met || item < found.solid)) break;
            if (t < reach.x) continue;
            vec3 q = ask.from + ask.along * t - a.xyz;
            vec2 on = vec2(dot(q, raRight), dot(q, raUp)) / b.xy;
            int mark = int(a.w) >> 4;
            if (max(abs(on.x), abs(on.y)) > 1. || mark != 6 && dot(on, on) > 1.) continue;
            float share = e.a * fxMark(mark, on, b.w);
            if (share < .003) continue;
            #ifdef RA_MISTS
              if (misty) { raVeil(vec2(since, t), reach.x, takes, light, p.worth); since = t; }
            #endif
            light += p.worth * e.rgb * share * exp(-(t - reach.x) * takes);
            if ((int(a.w) & RA_ADDS) == 0) p.worth *= 1. - share;
          }
        #endif
        #ifdef RA_MISTS
          // What is in a mist is seen through as much of it as is before that. Of two of them one enters the first is over the other.
          fog = met && (int(raGet(raOver.x + 4 * found.solid).w) & 7) == RA_MIST;
          if (misty) { float until = met && !fog ? found.t : reach.y; raVeil(vec2(since, until), reach.x, takes, light, p.worth); since = until; }
          if (fog) { raEnter(found.solid, ask, reach); misty = true; since = found.t; last = found; continue; }
        #endif
        if (met) {
          last = found;
          vec4 sent = raEffect(found, ask, adds, wet);
          if (wet && seen) raWater = min(raWater, found.t);
          if (sent.a >= .003) {
            light += p.worth * sent.rgb * sent.a * exp(-(found.t - reach.x) * takes);
            if (!adds) p.worth *= 1. - sent.a;
          }
        }
        if (only && (wet || !met)) return light;
        bool faint = !only && raMost(p.worth) <= RA_FAINT;
        if (met && !faint) continue;
        asks = RA_SURFACE;
        if (faint) continue;
      }
    #endif
    if (asks == RA_SURFACE) {
      if (h.solid < 0) { if (p.beyond > 0) light += p.worth * raBeyond(p.ray.along, p.beyond > 1 ? 1. : 0.); continue; }
      int flags = int(raGet(raFrom.x + 7 * h.solid + 3).y);
      bool entering = dot(p.ray.along, h.outward) < 0.;
      if (raShade >= 0 && p.fan == 0 && (flags & RA_RECEIVES) != 0 && (entering || (flags & RA_GLASS) == 0)) {
        vec3 l = raGet(raFrom.w + 4 * raShade + 1).xyz, face = entering ? h.outward : -h.outward;
        // It leaves on the side of the lamp: a face that looks away from it, and is shaded as a part of something round or by
        // its relief, is not in its own shade.
        ask = RaRay(h.point + (dot(l, face) < 0. ? -face : face) * raStep(h.point), l, h.solid, dot(l, h.outward) < 0. ? 1 : -1, h.piece);
        asks = RA_LAMP;
        #ifdef RA_SOFT
          asks = RA_NEAR; spot = 0; got = vec3(0.); point = ask.from; slope = raSlope(face, l);
        #endif
        continue;
      }
    }
    #ifdef RA_SOFT
      if (asks == RA_LAMP || asks == RA_NEAR && met) {
        if (asks == RA_LAMP) { got += left; spot++; }
        if (spot < RA_PLACES) { ask = RaRay(raAsked(spot, point, ask.along, slope, box.xy), ask.along, -1, 0, -1); asks = RA_LAMP; continue; }
        left = got / float(RA_PLACES);
      }
    #endif
    asks = RA_SURFACE;
    RaSolid s = raSolid(h.solid);
    RaMatter m;
    vec3 relief, absorbs, d = p.ray.along;
    if (!raSeen(s, h, d, m, relief)) { hole = true; return vec3(0.); }
    bool entering = dot(d, h.outward) < 0., inside = m.glass > 0. && !entering;
    vec3 normal = entering ? h.outward : -h.outward, smooth_ = entering ? h.shading : -h.shading, shading = dot(d, relief) < 0. ? relief : normal, lit = relief == smooth_ ? shading : relief, worth = p.worth;
    float ior, step_ = raStep(h.point);
    int out_ = entering ? -1 : 1, straight = p.beyond > 2 ? 3 : 2;
    #ifdef RA_CLEAR
      if (body >= 0) { raBody(body, absorbs, ior); worth *= exp(-(seen ? h.t - low : h.t) * absorbs); }
    #endif
    float far = p.far + h.t;
    // What lies straight behind a veil, unrefracted.
    if (m.opacity < 1.) {
      if (p.fan == 0) raAdd(RaPath(RaRay(h.point - normal * step_, d, h.solid, -out_, h.piece), worth * (1. - m.opacity), far, body, p.left - 1, p.point, p.faces, 0, straight));
      worth *= m.opacity;
    }
    #ifdef RA_FOG
      if (!inside) { float share = raFog(far * slant); if (p.fan == 0) light += worth * share * raFogColour; worth *= 1. - share; }
    #endif
    if (!inside && p.fan == 0) {
      vec3 under, over;
      raDirect(s, h, m, lit, smooth_, normal, -d, seen ? raTurned(s, h, beside) : 0., left, under, over);
      if (m.coat > 0.) light += worth * over;
      light += worth * (m.coat > 0. ? 1. - m.coat * raVarnish(clamp(dot(smooth_, -d), 0., 1.)) : 1.) * under;
    }
    if (m.coat > 0.) worth *= 1. - m.coat * raVarnish(clamp(dot(smooth_, -d), 0., 1.));
    if (p.fan == 0) light += worth * m.emission;
    #ifdef RA_AROUND
      const bool skylit = true;
    #else
      const bool skylit = false;
    #endif
    #ifdef RA_CLEAR
    if (m.glass > 0.) {
      float from, to;
      raBody(a, absorbs, from); raBody(b, absorbs, to);
      vec3 n = shading, bent;
      int more = p.left, point = p.point, faces = p.faces;
      if (from != to && m.roughness > .045) {
        if (point < 0) {
          // The first rough face shares the ray between its facets: the ray comes again for each of the others.
          if (p.fan + 1 < RA_FACETS) { RaPath next = p; next.body = body; next.fan++; raPaths[raCount++] = next; }
          worth /= float(RA_FACETS); point = p.fan; more = RA_LEFT;
        }
        n = raFacet(shading, -d, m.roughness * m.roughness, point, faces, pixel);
        faces++;
      }
      float kept = raSplits(d, n, from, to, bent);
      if (kept < 1. && dot(bent, normal) >= 0.) kept = raSplits(d, normal, from, to, bent);
      if (entering) worth *= m.glass;
      raAdd(RaPath(RaRay(h.point + normal * step_, raMirror(d, n, normal), h.solid, out_, h.piece), worth * kept, far, a, more - 1, point, faces, 0, inside || !skylit ? 2 : 1));
      raAdd(RaPath(RaRay(h.point - normal * step_, bent, h.solid, -out_, h.piece), worth * (1. - kept) * (entering ? m.color : vec3(1.)), far, b, more - 1, point, faces, 0, bent == d ? straight : 2));
    } else
    #endif
    if (m.metal > 0. && p.fan == 0) {
      float dim = 1. - m.roughness;
      // Where the sky lights, what a metal shows of it is there already.
      raAdd(RaPath(RaRay(h.point + normal * step_, raMirror(d, shading, normal), h.solid, out_, h.piece), worth * m.color * (m.metal * dim * dim), far, body, p.left - 2, p.point, p.faces, 0, skylit ? 0 : 2));
    }
  }
  return light;
}
`;
