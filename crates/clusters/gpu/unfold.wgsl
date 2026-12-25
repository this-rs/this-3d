// The clusters that were chosen for light that goes on, told as triangles where they stand, and noted in the cells that they are in.

struct Count {
  groups: vec3<u32>,
  many: u32,
  first: u32,
  room: u32,
  late: u32,
  spare: u32,
}
struct Matter {
  color: vec3<f32>,
  roughness: f32,
  emission: vec3<f32>,
  metal: f32,
  ior: f32,
  spare0: f32,
  spare1: f32,
  spare2: f32,
}
@group(1) @binding(0) var<storage, read_write> near: array<atomic<u32>>;
@group(1) @binding(1) var<storage, read> now: Count;
@group(1) @binding(2) var<storage, read> matters: array<Matter>;
fn near_word(at: u32) -> u32 {
  return atomicLoad(&near[at]);
}
fn note(at: u32, x: f32) {
  atomicStore(&near[at], bitcast<u32>(x));
}

// The places of a cluster in steps of a grid of its own, of 16,383 to each side of its box; and the box of each of its parts.
var<workgroup> spots: array<vec3<f32>, 128>;
var<workgroup> low: array<vec3<f32>, 16>;
var<workgroup> high: array<vec3<f32>, 16>;

@compute @workgroup_size(128)
fn unfold(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  let there = group.x < min(now.many, now.room);
  let own = lump_at(select(0u, group.x, there));
  let thing = select(0u, near_word(own + LUMP_THING), there);
  let cluster = select(0u, near_word(own + LUMP_CLUSTER), there);
  let rows = things[thing].now;
  let mesh = mesh_of(things[thing].mesh);
  let source = mesh.clusters + 16u * cluster;
  let it = opened(mesh, thing, cluster);
  let half = triple(source + 4u);
  let wide = abs(turned(rows, vec3<f32>(half.x, 0.0, 0.0))) + abs(turned(rows, vec3<f32>(0.0, half.y, 0.0))) + abs(turned(rows, vec3<f32>(0.0, 0.0, half.z)));
  let size = max(2.001 * wide, vec3<f32>(1e-4));
  let corner = put(rows, triple(source)) - 0.5 * size;
  if (there) {
    for (var v = local; v < vertices_of(it.how); v += 128u) {
      spots[v] = round(clamp((put(rows, place_of(it, v) * mesh.step) - corner) / size, vec3<f32>(0.0), vec3<f32>(1.0)) * FINE_STEPS);
    }
  }
  workgroupBarrier();
  let many = triangles_of(it.how);
  if (there && local < RUNS) {
    var a = vec3<f32>(65536.0);
    var b = vec3<f32>(-1.0);
    for (var t = 8u * local; t < min(8u * local + 8u, many); t++) {
      for (var c = 0u; c < 3u; c++) {
        let p = spots[corner_of(it, t, c)];
        a = min(a, p);
        b = max(b, p);
      }
    }
    low[local] = a;
    high[local] = b;
  }
  if (there) {
    let faces = faces_at(group.x);
    for (var t = local; t < many; t += 128u) {
      let told = face_told(vec3<u32>(spots[corner_of(it, t, 0u)]), vec3<u32>(spots[corner_of(it, t, 1u)]), vec3<u32>(spots[corner_of(it, t, 2u)]));
      for (var i = 0u; i < 4u; i++) {
        atomicStore(&near[faces + 4u * t + i], told[i]);
      }
    }
    if (local == 0u) {
      let matter = matters[things[thing].matter + (words[source + 14u] & 0xffffu)];
      for (var i = 0u; i < 3u; i++) {
        note(own + i, corner[i]);
        note(own + 4u + i, size[i]);
        // What it sends back all around of what falls on it.
        note(own + 8u + i, matter.color[i] * (1.0 - matter.metal));
        note(own + 12u + i, matter.emission[i]);
      }
      atomicStore(&near[own + 3u], many);
    }
  }
  workgroupBarrier();
  if (!there) {
    return;
  }
  if (local < 4u) {
    // Four of the boxes, axis by axis: a little larger than they are, as eight bits have it.
    for (var i = 0u; i < 3u; i++) {
      var a = 0u;
      var b = 0u;
      for (var k = 0u; k < 4u; k++) {
        a |= u32(clamp(floor(low[4u * local + k][i] * 255.0 / FINE_STEPS - 0.02), 0.0, 255.0)) << (8u * k);
        b |= u32(clamp(ceil(high[4u * local + k][i] * 255.0 / FINE_STEPS + 0.02), 0.0, 255.0)) << (8u * k);
      }
      atomicStore(&near[own + LUMP_BOXES + 8u * local + i], a);
      atomicStore(&near[own + LUMP_BOXES + 8u * local + 3u + i], b);
    }
  }
  var lowest = low[0];
  var highest = high[0];
  for (var r = 1u; r < RUNS; r++) {
    lowest = min(lowest, low[r]);
    highest = max(highest, high[r]);
  }
  let from_ = corner + lowest / FINE_STEPS * size;
  let to = corner + highest / FINE_STEPS * size;
  if (local < 3u) {
    atomicMin(&near[NEAR_LOW + local], u32(floor((from_[local] + FAR_UNDER) * 64.0)));
    atomicMax(&near[NEAR_HIGH + local], u32(ceil((to[local] + FAR_UNDER) * 64.0)));
  }
  let eye = near_triple(NEAR_EYE);
  let room = near_word(NEAR_ROOM) * NOTES / 2u;
  for (var level = 0u; level < NEAR_LEVELS; level++) {
    let cell = cell_size(level);
    let first = first_cell(level, eye);
    let a = vec3<i32>(floor(from_ / cell - 1e-3)) - first;
    let b = vec3<i32>(floor(to / cell + 1e-3)) - first;
    if (any(b < vec3<i32>(0)) || any(a >= vec3<i32>(CELLS))) {
      continue;
    }
    // Where the level before this is, nobody asks here.
    var inner = vec3<i32>(-CELLS);
    if (level > 0u) {
      inner = first_cell(level - 1u, eye) / 2 - first;
      if (all(a >= inner) && all(b < inner + CELLS / 2)) {
        continue;
      }
    }
    let start = max(a, vec3<i32>(0));
    let span = vec3<u32>(min(b, vec3<i32>(CELLS - 1)) - start + 1);
    for (var i = local; i < span.x * span.y * span.z; i += 128u) {
      let c = start + vec3<i32>(vec3<u32>(i % span.x, i / span.x % span.y, i / (span.x * span.y)));
      if (level > 0u && all(c >= inner) && all(c < inner + CELLS / 2)) {
        continue;
      }
      // The cell in the steps of the cluster, and which of its parts are in it.
      let lower = ((vec3<f32>(first + c) - 1e-3) * cell - corner) / size * FINE_STEPS;
      let upper = lower + 1.002 * cell / size * FINE_STEPS;
      var parts = 0u;
      for (var r = 0u; r < RUNS; r++) {
        if (all(low[r] <= upper) && all(high[r] >= lower)) {
          parts |= 1u << r;
        }
      }
      if (parts == 0u) {
        continue;
      }
      let k = atomicAdd(&near[NEAR_NOTES], 1u);
      if (k >= room) {
        continue;
      }
      let at = note_at(k);
      atomicStore(&near[at], atomicExchange(&near[cell_at(level, c)], k + 1u));
      atomicStore(&near[at + 1u], group.x | (parts << 16u));
      let bit = bit_in_block(c);
      atomicOr(&near[block_at(level, c) + (bit >> 5u)], 1u << (bit & 31u));
    }
  }
}
