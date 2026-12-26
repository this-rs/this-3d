// Going down the trees of surfaces. Whoever does it says by `look_into` what is looked at of a child, and by `lacking` what to do where
// there was no room for something.

// How many there are of something, where they are in the lists, and how many there is room for. It begins as a dispatch does.
struct Count {
  groups: vec3<u32>,
  many: u32,
  first: u32,
  room: u32,
  late: u32,
  // Whether nobody comes after those that look at these.
  last: u32,
}
struct Tally {
  x: atomic<u32>,
  y: atomic<u32>,
  z: u32,
  many: atomic<u32>,
  first: u32,
  room: u32,
  late: u32,
  spare: u32,
}
// Pairs of who goes down and a node of a surface, or a cluster of it. Of the first the lower bits are the thing.
@group(1) @binding(0) var<storage, read_write> lists: array<vec2<u32>>;
@group(1) @binding(1) var<storage, read> now: Count;
@group(1) @binding(2) var<storage, read_write> next: Tally;
@group(1) @binding(3) var<storage, read_write> found: Tally;

// How many nodes, and how many clusters, a group looks at.
const NODES = 16u;
const CLUSTERS = 64u;

fn go_on(item: vec2<u32>) {
  let at = atomicAdd(&next.many, 1u);
  if (at < next.room) {
    lists[next.first + at] = item;
    if (at % NODES == 0u) {
      atomicAdd(&next.x, 1u);
    }
  } else {
    lacking();
  }
}

// What a group has still to look at. It goes down by itself, sixteen nodes at a time and those that it found last first: each of
// twelve steps leaves no more than seven children of each behind.
var<workgroup> left: array<vec2<u32>, 1360>;
var<workgroup> top: atomic<u32>;
var<workgroup> turn: vec2<u32>;
// What it finds when it has more than this already is for others, as long as somebody comes after it.
const ENOUGH = 64u;

// A child that is to be gone down into, by itself or by others; and the clusters of one that is a leaf, of which each is judged alone.
fn go_down(item: vec2<u32>, alone: bool) {
  if (alone) {
    left[atomicAdd(&top, 1u)] = item;
  } else {
    go_on(item);
  }
}
fn take_all(who: u32, what: u32) {
  let first = what & 0x7ffffffu;
  let many = ((what >> 27u) & 15u) + 1u;
  let to = atomicAdd(&found.many, many);
  for (var k = 0u; k < many; k++) {
    if (to + k < found.room) {
      lists[found.first + to + k] = vec2<u32>(who, first + k);
      if ((to + k) % CLUSTERS == 0u) {
        atomicAdd(&found.x, 1u);
      }
    } else {
      lacking();
    }
  }
}

// Each node has eight children: more nodes, or clusters.
@compute @workgroup_size(128)
fn descend(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  let index = group.x * NODES + local;
  if (local < NODES && index < min(now.many, now.room)) {
    left[local] = lists[now.first + index];
    atomicAdd(&top, 1u);
  }
  // More turns than any tree takes, so that it ends whatever a file says.
  for (var k = 0u; k < 65536u; k++) {
    workgroupBarrier();
    if (local == 0u) {
      let held = atomicLoad(&top);
      let many = min(held, NODES);
      turn = vec2<u32>(held - many, many);
      atomicStore(&top, held - many);
    }
    let own = workgroupUniformLoad(&turn);
    if (own.y == 0u) {
      break;
    }
    let there = local / 8u < own.y;
    var item = vec2<u32>(0u);
    if (there) {
      item = left[own.x + local / 8u];
    }
    // Everybody has read theirs before anybody writes over them.
    workgroupBarrier();
    if (there) {
      look_into(item, local % 8u, now.last == 1u || own.x < ENOUGH);
    }
  }
}
