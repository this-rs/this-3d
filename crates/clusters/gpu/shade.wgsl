// The light of each pixel, from who is seen there.

@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var seen: texture_2d<u32>;
@group(1) @binding(2) var<storage, read> table: array<vec2<f32>>;
@group(1) @binding(3) var<storage, read> matters: array<Matter>;
@group(1) @binding(4) var<storage, read> fronts: array<mat3x4<f32>>;

@vertex
fn whole(@builtin(vertex_index) k: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(f32(k & 1u) * 4.0 - 1.0, f32(k >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

fn chance(k: u32) -> vec3<f32> {
  let h = (k ^ (k >> 15u)) * 0x9e3779b1u;
  return vec3<f32>(vec3<u32>(h, h >> 8u, h >> 16u) & vec3<u32>(255u)) / 255.0;
}

// The corners of the triangle that is seen: x, y and w on the screen, and where they are in the world.
struct Face {
  clip: array<vec3<f32>, 3>,
  world: array<vec3<f32>, 3>,
  normal: array<vec3<f32>, 3>,
  agree: vec3<f32>,
}
// The share that each corner has in a place of the screen, from where they are around it.
fn shares(face: Face, at: vec2<f32>) -> vec3<f32> {
  let a = face.clip[0].xy - at * face.clip[0].z;
  let b = face.clip[1].xy - at * face.clip[1].z;
  let c = face.clip[2].xy - at * face.clip[2].z;
  let part = vec3<f32>(b.x * c.y - b.y * c.x, c.x * a.y - c.y * a.x, a.x * b.y - a.y * b.x);
  return part / (part.x + part.y + part.z);
}
fn normal_at(face: Face, part: vec3<f32>) -> vec3<f32> {
  let share = part * face.agree;
  return normalize(face.normal[0] * share.x + face.normal[1] * share.y + face.normal[2] * share.z);
}

@fragment
fn shade(@builtin(position) at: vec4<f32>) -> @location(0) vec4<f32> {
  let who = textureLoad(seen, vec2<u32>(at.xy), 0).x;
  if (who == 0xffffffffu) {
    return vec4<f32>(encoded(view.behind.rgb), 1.0);
  }
  let it = drawn[who >> 7u];
  let mesh = mesh_of(things[it.thing].mesh);
  let rows = things[it.thing].now;
  let front = fronts[it.thing];
  // A normal goes with the planes that it is across, not with the ways along them.
  let x = vec3<f32>(rows[0].x, rows[1].x, rows[2].x);
  let y = vec3<f32>(rows[0].y, rows[1].y, rows[2].y);
  let z = vec3<f32>(rows[0].z, rows[1].z, rows[2].z);
  let across = mat3x3<f32>(cross(y, z), cross(z, x), cross(x, y));
  let looks = select(1u, 2u, mesh.uv_step > 0.0);
  let first = looks_of(it);
  var face: Face;
  for (var k = 0u; k < 3u; k++) {
    let v = corner_of(it, who & 127u, k);
    let spot = place_of(it, v);
    face.world[k] = put(rows, spot * mesh.step);
    face.clip[k] = vec4<f32>(spot, 1.0) * front;
    let look = first + v * looks;
    face.normal[k] = normalize(across * unfolded(words[look]));
    face.agree[k] = f32(select(words[look] >> 22u, words[look + 1u] >> 24u, looks == 2u) & 255u) / 255.0;
  }
  let step = 2.0 / vec2<f32>(view.size);
  let place = at.xy * vec2<f32>(step.x, -step.y) + vec2<f32>(-1.0, 1.0);
  let part = shares(face, place);
  let point = face.world[0] * part.x + face.world[1] * part.y + face.world[2] * part.z;
  let normal = normal_at(face, part);
  let agree = clamp(dot(face.agree, part), 0.0, 1.0);
  let eye = normalize(view.eye - point);
  let light = lit_by(normal, eye, view.sun.xyz, agree);
  if (view.show != 0u) {
    let told = select(chance(select(who, it.cluster * 31u + it.thing, view.show == 1u)) * (0.35 + 0.65 * light), normal * 0.5 + 0.5, view.show == 3u);
    return vec4<f32>(told, 1.0);
  }
  // By how much it turns from this pixel to those beside it, along the axes of the view.
  let axes = mat3x3<f32>(normalize(vec3<f32>(view.clip[0].x, view.clip[1].x, view.clip[2].x)),
    normalize(vec3<f32>(view.clip[0].y, view.clip[1].y, view.clip[2].y)), normalize(vec3<f32>(view.clip[0].w, view.clip[1].w, view.clip[2].w)));
  // Pixels go two by two, from the bottom left: that is how a graphics processor compares them, and the tracer with it.
  let pixel = vec2<u32>(u32(at.x), view.size.y - 1u - u32(at.y));
  let beside = select(-step, step, (pixel & vec2<u32>(1u)) == vec2<u32>(0u));
  let right = abs((normal_at(face, shares(face, place + vec2<f32>(beside.x, 0.0))) - normal) * axes);
  let up = abs((normal_at(face, shares(face, place + vec2<f32>(0.0, beside.y))) - normal) * axes);
  let turned = max(right, up);
  let matter = matters[things[it.thing].matter + (words[mesh.clusters + 16u * it.cluster + 14u] & 0xffffu)];
  let told = surface_of(matter, normal, eye, max(turned.x, max(turned.y, turned.z)), agree);
  let sky = mix(view.below.rgb, view.above.rgb, 0.5 * agree * normal.y + 0.5);
  let sum = reflected(told, view.sun.xyz, light) * view.sunlight.rgb * light + sky * told.ambient + matter.emission;
  return vec4<f32>(encoded(sum), 1.0);
}
