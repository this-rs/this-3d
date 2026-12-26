// The clusters that were chosen for light that goes on, told as triangles where they stand, and noted in the cells that they are in.

struct Count {
  groups: vec3<u32>,
  many: u32,
  first: u32,
  room: u32,
  late: u32,
  spare: u32,
}
@group(1) @binding(0) var<storage, read_write> near: array<atomic<u32>>;
@group(1) @binding(1) var<storage, read> now: Count;
@group(1) @binding(2) var<storage, read> matters: array<Matter>;
@group(1) @binding(3) var<storage, read> leaves: array<u32>;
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
// And the box of each triangle.
var<workgroup> lower_of: array<vec3<f32>, 128>;
var<workgroup> upper_of: array<vec3<f32>, 128>;

// The bits of a box of pieces, from one corner to the other: rows of four, four rows to a slice, two slices to a word.
fn pieces_of(a: vec3<u32>, b: vec3<u32>) -> vec2<u32> {
  let row = (2u << b.x) - (1u << a.x);
  let slice = row * (((1u << (4u * b.y + 4u)) - (1u << (4u * a.y))) & 0x1111u);
  let slices = (2u << b.z) - (1u << a.z);
  return slice * vec2<u32>((slices & 1u) | ((slices & 2u) << 15u), ((slices >> 2u) & 1u) | ((slices & 8u) << 13u));
}

@compute @workgroup_size(128)
fn unfold(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  // A frame does one of so many parts of them, or all.
  let which = group.x * u32(view.limits.z) + u32(view.limits.w) + group.z;
  let there = which < min(now.many, now.room);
  let own = lump_at(select(0u, which, there));
  let thing = select(0u, near_word(own + LUMP_THING), there);
  let cluster = select(0u, near_word(own + LUMP_CLUSTER), there);
  let rows = things[thing].now;
  let mesh = mesh_of(things[thing].mesh);
  let source = mesh.clusters + 16u * cluster;
  let it = opened(mesh, thing, cluster);
  let box_ = box_of_cluster(it, mesh, source, false);
  let half = box_.half;
  let wide = abs(turned(rows, vec3<f32>(half.x, 0.0, 0.0))) + abs(turned(rows, vec3<f32>(0.0, half.y, 0.0))) + abs(turned(rows, vec3<f32>(0.0, 0.0, half.z)));
  let size = max(2.001 * wide, vec3<f32>(1e-4));
  let corner = put(rows, box_.center) - 0.5 * size;
  if (there) {
    for (var v = local; v < vertices_of(it.how); v += 128u) {
      spots[v] = round(clamp((put(rows, carried(it, v) * mesh.step) - corner) / size, vec3<f32>(0.0), vec3<f32>(1.0)) * FINE_STEPS);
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
    let faces = faces_at(which);
    for (var t = local; t < many; t += 128u) {
      let a = spots[corner_of(it, t, 0u)];
      let b = spots[corner_of(it, t, 1u)];
      let c = spots[corner_of(it, t, 2u)];
      lower_of[t] = min(a, min(b, c));
      upper_of[t] = max(a, max(b, c));
      let told = face_told(vec3<u32>(a), vec3<u32>(b), vec3<u32>(c));
      for (var i = 0u; i < 4u; i++) {
        atomicStore(&near[faces + 4u * t + i], told[i]);
      }
    }
    // A part that has less than eight is looked at as a whole: what stood there before is of another cluster.
    if (local >= many && local < ((many + 7u) & ~7u)) {
      for (var i = 0u; i < 4u; i++) {
        atomicStore(&near[faces + 4u * local + i], 0u);
      }
    }
    if (local == 0u) {
      let matter = matters[things[thing].matter + (words[source + 14u] & 0xffffu)];
      // What it sends back of what falls on it, a metal like all else: all around. Of a picture that lies on it the page is told that has all
      // its small levels; and until that hangs, its mean.
      var color = matter.color;
      var laid = 0u;
      if (is_dressed(matter.sides) && mesh.uv_step > 0.0) {
        let sides = sides_of(matter.sides);
        let held = leaves[matter.leaf + leaf_of(sides, large_levels(sides), vec2<u32>(0u))];
        color *= select(vec3<f32>(1.0), decoded(unpack4x8unorm(matter.mean).rgb), held == 0u);
        laid = select(matter.sides | (held << 17u), 0u, held == 0u);
      }
      for (var i = 0u; i < 3u; i++) {
        note(own + i, corner[i]);
        note(own + 4u + i, size[i]);
        note(own + 12u + i, matter.emission[i]);
      }
      atomicStore(&near[own + LUMP_COLOR], pack2x16float(color.xy));
      atomicStore(&near[own + LUMP_COLOR + 1u], pack2x16float(vec2<f32>(color.z, 0.0)));
      atomicStore(&near[own + LUMP_COLOR + 2u], laid);
      atomicStore(&near[own + 3u], many);
      note(own + LUMP_OFF, off_by(mesh.step, mesh.rough) * things[thing].scale + max(size.x, max(size.y, size.z)) / FINE_STEPS);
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
  let room = near_word(NEAR_ROOM) * NOTES / NOTE;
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
      // Which pieces of the cell the triangles of these parts may be in.
      let fine = 4.0 * size / (cell * FINE_STEPS);
      let zero = lower + 1e-3 * cell / size * FINE_STEPS;
      var pieces = vec2<u32>(0u);
      for (var left = parts; left != 0u; left &= left - 1u) {
        let r = 8u * countTrailingZeros(left);
        for (var t = r; t < min(r + 8u, many); t++) {
          let first_ = floor((lower_of[t] - zero) * fine - 2e-3);
          let last_ = floor((upper_of[t] - zero) * fine + 2e-3);
          if (all(last_ >= vec3<f32>(0.0)) && all(first_ < vec3<f32>(4.0))) {
            pieces |= pieces_of(vec3<u32>(max(first_, vec3<f32>(0.0))), vec3<u32>(min(last_, vec3<f32>(3.0))));
          }
        }
      }
      if (all(pieces == vec2<u32>(0u))) {
        continue;
      }
      let k = atomicAdd(&near[NEAR_NOTES], 1u);
      if (k >= room) {
        continue;
      }
      let at = note_at(k);
      atomicStore(&near[at], atomicExchange(&near[cell_at(level, c)], k + 1u));
      atomicStore(&near[at + 1u], which | (parts << 16u));
      atomicStore(&near[at + 2u], pieces.x);
      atomicStore(&near[at + 3u], pieces.y);
      let bit = bit_in_block(c);
      atomicOr(&near[block_at(level, c) + (bit >> 5u)], 1u << (bit & 31u));
    }
  }
}
