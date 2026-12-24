// The light of each pixel, from who is seen there.

@group(1) @binding(0) var<storage, read> visible: array<vec2<u32>>;
@group(1) @binding(1) var seen: texture_2d<u32>;
@group(1) @binding(2) var<storage, read> table: array<vec2<f32>>;
@group(1) @binding(3) var<storage, read> matters: array<Matter>;

@vertex
fn whole(@builtin(vertex_index) k: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(f32(k & 1u) * 4.0 - 1.0, f32(k >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

fn chance(k: u32) -> vec3<f32> {
  let h = (k ^ (k >> 15u)) * 0x9e3779b1u;
  return vec3<f32>(vec3<u32>(h, h >> 8u, h >> 16u) & vec3<u32>(255u)) / 255.0;
}

// The corners of the triangle that is seen, in front of the eye and in the world.
struct Face {
  clip: array<vec4<f32>, 3>,
  world: array<vec3<f32>, 3>,
  normal: array<vec3<f32>, 3>,
}
// The share that each corner has in a place of the screen, from where they are around it.
fn shares(face: Face, at: vec2<f32>) -> vec3<f32> {
  let a = face.clip[0].xy - at * face.clip[0].w;
  let b = face.clip[1].xy - at * face.clip[1].w;
  let c = face.clip[2].xy - at * face.clip[2].w;
  let part = vec3<f32>(b.x * c.y - b.y * c.x, c.x * a.y - c.y * a.x, a.x * b.y - a.y * b.x);
  return part / (part.x + part.y + part.z);
}
fn normal_at(face: Face, part: vec3<f32>) -> vec3<f32> {
  return normalize(face.normal[0] * part.x + face.normal[1] * part.y + face.normal[2] * part.z);
}

@fragment
fn shade(@builtin(position) at: vec4<f32>) -> @location(0) vec4<f32> {
  let who = textureLoad(seen, vec2<u32>(at.xy), 0).x;
  if (who == 0xffffffffu) {
    return vec4<f32>(encoded(view.behind.rgb), 1.0);
  }
  let item = visible[who >> 7u];
  let mesh = mesh_of(things[item.x].mesh);
  let it = cluster_of(mesh, item.y);
  let rows = things[item.x].now;
  // A normal goes with the planes that it is across, not with the ways along them.
  let x = vec3<f32>(rows[0].x, rows[1].x, rows[2].x);
  let y = vec3<f32>(rows[0].y, rows[1].y, rows[2].y);
  let z = vec3<f32>(rows[0].z, rows[1].z, rows[2].z);
  let across = mat3x3<f32>(cross(y, z), cross(z, x), cross(x, y));
  let looks = select(1u, 2u, mesh.uv_step > 0.0);
  var face: Face;
  for (var k = 0u; k < 3u; k++) {
    let v = corner_of(it, who & 127u, k);
    face.world[k] = put(rows, place_of(it, v));
    face.clip[k] = view.clip * vec4<f32>(face.world[k], 1.0);
    face.normal[k] = normalize(across * unfolded(words[it.looks + v * looks]));
  }
  let step = 2.0 / vec2<f32>(view.size);
  let place = at.xy * vec2<f32>(step.x, -step.y) + vec2<f32>(-1.0, 1.0);
  let part = shares(face, place);
  let point = face.world[0] * part.x + face.world[1] * part.y + face.world[2] * part.z;
  let normal = normal_at(face, part);
  let light = max(dot(normal, view.sun.xyz), 0.0);
  if (view.show != 0u) {
    let told = select(chance(select(who, item.y * 31u + item.x, view.show == 1u)) * (0.35 + 0.65 * light), normal * 0.5 + 0.5, view.show == 3u);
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
  let matter = matters[things[item.x].matter + (words[mesh.clusters + 16u * item.y + 14u] & 0xffffu)];
  let told = surface_of(matter, normal, normalize(view.eye - point), max(turned.x, max(turned.y, turned.z)));
  let sky = mix(view.below.rgb, view.above.rgb, 0.5 * normal.y + 0.5);
  let sum = reflected(told, view.sun.xyz) * view.sunlight.rgb * light + sky * told.ambient + matter.emission;
  return vec4<f32>(encoded(sum), 1.0);
}
