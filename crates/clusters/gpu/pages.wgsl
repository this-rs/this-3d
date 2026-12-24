// Which pages of the shadow a frame looks at, which of those are there from before, and where the others go.

struct Book {
  // The sun that the pages were drawn for.
  sun: vec4<f32>,
  anew: u32,
  // By how many levels all is coarser than it should be: that many pages there is room for.
  coarser: u32,
  // Pages that nobody has; those that nobody looks at; those that a pixel looks at and that are there; and those that are not.
  free: atomic<u32>,
  idle: atomic<u32>,
  used: atomic<u32>,
  taken: atomic<u32>,
  spare: vec2<u32>,
  // How many pages of each level are to be drawn.
  many: array<atomic<u32>, 12>,
  // A bit for each page of each level: those that a pixel looks at; those that something moved in; those that are to be drawn.
  wanted: array<atomic<u32>, 1536>,
  stirred: array<atomic<u32>, 1536>,
  fresh: array<atomic<u32>, 1536>,
  // Which page of the atlas each is in, from one on.
  held: array<atomic<u32>, 49152>,
}
// After who has each page of the atlas, a list of those that nobody has, and one of those that nobody looks at.
struct Pages {
  owners: array<Owner, 4096>,
  free: array<u32, 4096>,
  idle: array<u32, 4096>,
  fresh: array<u32, 4096>,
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
@group(1) @binding(0) var<storage, read_write> book: Book;
@group(1) @binding(1) var<storage, read_write> pages: Pages;
@group(1) @binding(2) var depth: texture_depth_2d;
// Whether the frame before had no room for something that casts a shadow.
@group(1) @binding(4) var<storage, read_write> doubt: u32;
// What counts those that are to be drawn: its room is how many pages the atlas has.
@group(1) @binding(3) var<storage, read_write> next: Tally;

// All that a frame begins with.
@compute @workgroup_size(256)
fn wipe(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x < 49152u) {
    atomicStore(&book.held[id.x], 0u);
  }
  if (id.x < 1536u) {
    atomicStore(&book.wanted[id.x], 0u);
    atomicStore(&book.stirred[id.x], 0u);
    atomicStore(&book.fresh[id.x], 0u);
  }
  if (id.x < LEVELS) {
    atomicStore(&book.many[id.x], 0u);
  }
  if (id.x == 0u) {
    // Another sun, other things, or something that is lacking: nothing of what was drawn is of use.
    let same = all(book.sun == view.sun) && (view.flags & ANEW) == 0u && doubt == 0u;
    doubt = 0u;
    book.anew = select(1u, 0u, same);
    book.sun = view.sun;
    // By what the frame before asked for: a level more makes four pages of one.
    let asked = atomicLoad(&book.used) + atomicLoad(&book.taken);
    if (asked > next.room && book.coarser < 6u) {
      book.coarser += 1u;
    } else if (asked * 5u < next.room && book.coarser > 0u) {
      book.coarser -= 1u;
    }
    atomicStore(&book.used, 0u);
    atomicStore(&book.free, 0u);
    atomicStore(&book.idle, 0u);
    atomicStore(&book.taken, 0u);
  }
}

// Whatever moved is looked for where it was and where it is: the pages that it stood and stands in the light of are drawn again.
fn stir_in(level: u32, span: vec4<i32>) {
  for (var y = span.y; y <= span.w; y++) {
    for (var k = 0; k < 2; k++) {
      let bits = within(span, k);
      if (bits != 0u) {
        atomicOr(&book.stirred[level * BITS + u32(2 * y + k)], bits);
      }
    }
  }
}
@compute @workgroup_size(64)
fn stir(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= view.things || book.anew == 1u) {
    return;
  }
  let own = things[id.x];
  if (all(own.now[0] == own.before[0]) && all(own.now[1] == own.before[1]) && all(own.now[2] == own.before[2])) {
    return;
  }
  let mesh = mesh_of(own.mesh);
  let sun = the_sun();
  stir_in(id.y, reach(sun, id.y, own.now, mesh.center, mesh.half));
  stir_in(id.y, reach(sun, id.y, own.before, mesh.center, mesh.half));
}

@compute @workgroup_size(8, 8)
fn want(@builtin(global_invocation_id) id: vec3<u32>) {
  if (any(id.xy >= view.size)) {
    return;
  }
  let deep = textureLoad(depth, id.xy, 0);
  if (deep <= 0.0) {
    return;
  }
  let sun = the_sun();
  let at = from_sun(sun, spot_at(vec2<f32>(id.xy) + 0.5, deep)).xy;
  // A sun that is no point has a shadow with a soft edge, which is looked for in coarser levels too.
  let first = level_at(deep, book.coarser);
  let last = min(first + select(0u, SOFTER, view.sun.w > 0.0), LEVELS - 1u);
  for (var level = first; level <= last; level++) {
    let page = vec2<i32>(floor(at / (f32(OWN) * texel_of(level)))) - corner_page(sun, level);
    if (any(page < vec2<i32>(0)) || any(page >= vec2<i32>(i32(ACROSS)))) {
      continue;
    }
    let own = vec2<u32>(page);
    let word = word_of(level, own);
    // Others beside it have mostly asked already.
    if ((atomicLoad(&book.wanted[word]) & bit_of(own)) == 0u) {
      atomicOr(&book.wanted[word], bit_of(own));
    }
  }
}

// What is there from before stays, if it is still in reach of the eye and nothing moved in it.
const OLD = 90u;
@compute @workgroup_size(64)
fn keep(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= next.room) {
    return;
  }
  let own = pages.owners[id.x];
  if (own.level > 0u && book.anew == 0u) {
    let level = own.level - 1u;
    let at = vec2<i32>(own.x, own.y) - corner_page(the_sun(), level);
    if (all(at >= vec2<i32>(0)) && all(at < vec2<i32>(i32(ACROSS)))) {
      let page = vec2<u32>(at);
      let word = word_of(level, page);
      let bit = bit_of(page);
      let asked = (atomicLoad(&book.wanted[word]) & bit) != 0u;
      if ((atomicLoad(&book.stirred[word]) & bit) == 0u && (asked || own.age < OLD)) {
        atomicStore(&book.held[entry_of(level, page)], id.x + 1u);
        if (asked) {
          atomicAnd(&book.wanted[word], ~bit);
          atomicAdd(&book.used, 1u);
          pages.owners[id.x].age = 0u;
        } else {
          pages.owners[id.x].age = own.age + 1u;
          pages.idle[atomicAdd(&book.idle, 1u)] = id.x;
        }
        return;
      }
    }
  }
  pages.owners[id.x].level = 0u;
  pages.free[atomicAdd(&book.free, 1u)] = id.x;
}

// Each that is asked for and not there takes a page: one that nobody has, or one that nobody looks at.
@compute @workgroup_size(64)
fn take(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= 1536u) {
    return;
  }
  var bits = atomicLoad(&book.wanted[id.x]);
  let level = id.x / BITS;
  let row = id.x % BITS;
  let corner = corner_page(the_sun(), level);
  let free = atomicLoad(&book.free);
  let idle = atomicLoad(&book.idle);
  while (bits != 0u) {
    let bit = countTrailingZeros(bits);
    bits &= bits - 1u;
    let page = vec2<u32>((row & 1u) * 32u + bit, row >> 1u);
    let order = atomicAdd(&book.taken, 1u);
    if (order >= free + idle) {
      // More than there is room for in all, which is what is said of it.
      atomicAdd(&next.many, next.room);
      continue;
    }
    atomicAdd(&next.many, 1u);
    var spot = 0u;
    if (order < free) {
      spot = pages.free[order];
    } else {
      spot = pages.idle[order - free];
      let old = pages.owners[spot];
      let there = vec2<u32>(vec2<i32>(old.x, old.y) - corner_page(the_sun(), old.level - 1u));
      atomicStore(&book.held[entry_of(old.level - 1u, there)], 0u);
    }
    let at = corner + vec2<i32>(page);
    pages.owners[spot] = Owner(level + 1u, at.x, at.y, 0u);
    pages.fresh[order] = spot;
    atomicStore(&book.held[entry_of(level, page)], spot + 1u);
    atomicOr(&book.fresh[id.x], 1u << bit);
    atomicAdd(&book.many[level], 1u);
    atomicAdd(&next.y, 1u);
  }
}
