// Which pages of the shadow a frame looks at, which of those are there from before, and where the others go.

struct Book {
  // The sun that the pages were drawn for.
  sun: vec4<f32>,
  // 1: none of the sun's pages is of use. 2: nor is any of a lamp.
  anew: u32,
  // By how many levels all is coarser than it should be: that many pages there is room for.
  coarser: u32,
  // Pages that nobody has; those that nobody looks at; those that a pixel looks at and that are there; and those that are not.
  free: atomic<u32>,
  idle: atomic<u32>,
  used: atomic<u32>,
  taken: atomic<u32>,
  // Whether the frame before had no room for something that casts a shadow; and how many pages a frame draws at the most.
  doubt: atomic<u32>,
  most: u32,
  // How many pages of each level are to be drawn.
  many: array<atomic<u32>, 12>,
  // A bit for each page of each level: those that a pixel looks at; those that something moved in; those that are to be drawn.
  wanted: array<atomic<u32>, 1536>,
  stirred: array<atomic<u32>, 1536>,
  fresh: array<atomic<u32>, 1536>,
  // Which page of the atlas each is in, from one on.
  held: array<atomic<u32>, 49152>,
  // A bit for each page that light on its way asked for in the frame before.
  asked: array<atomic<u32>, 1536>,
  // For how many frames all is as much coarser as it is.
  since: u32,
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
  // Pages that are asked for and wait for another frame.
  wait: atomic<u32>,
}
@group(1) @binding(0) var<storage, read_write> book: Book;
@group(1) @binding(1) var<storage, read_write> pages: Pages;
@group(1) @binding(2) var depth: texture_depth_2d;
// What counts those that are to be drawn: its room is how many pages the atlas has.
@group(1) @binding(3) var<storage, read_write> next: Tally;
@group(1) @binding(4) var<storage, read_write> lamps: array<atomic<u32>>;
fn lamp_word(at: u32) -> u32 {
  return atomicLoad(&lamps[at]);
}
fn lamp_four(at: u32) -> vec4<u32> {
  return vec4<u32>(lamp_word(at), lamp_word(at + 1u), lamp_word(at + 2u), lamp_word(at + 3u));
}

// All that a frame begins with.
@compute @workgroup_size(256)
fn wipe(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x < 49152u) {
    atomicStore(&book.held[id.x], 0u);
  }
  if (id.x < 1536u) {
    atomicStore(&book.wanted[id.x], atomicExchange(&book.asked[id.x], 0u));
    atomicStore(&book.stirred[id.x], 0u);
    atomicStore(&book.fresh[id.x], 0u);
  }
  if (id.x < LEVELS) {
    atomicStore(&book.many[id.x], 0u);
  }
  if (id.x == 0u) {
    // Another sun or other things: nothing of what was drawn is of use. If something was lacking, what the frame before drew is not,
    // and half as much is drawn at once; as long as nothing is, a little more each time.
    let short = atomicLoad(&book.doubt) != 0u;
    atomicStore(&book.doubt, 0u);
    book.anew = select(3u, select(1u, 0u, all(book.sun == view.sun)), (view.flags & ANEW) == 0u) | select(0u, 4u, short);
    book.most = select(min(book.most + book.most / 4u + 1u, next.room), max(min(atomicLoad(&book.taken), book.most) / 2u, 1u), short);
    if (all(book.sun == vec4<f32>(0.0))) {
      // The first frame of all.
      book.most = next.room;
    }
    book.sun = view.sun;
    // By what the frame before asked for: a level more makes four pages of one. Where what the last frames looked at counts as asked for, that is
    // known once none of these is from before the last time that it changed.
    let asked = atomicLoad(&book.used) + atomicLoad(&book.taken);
    book.since += 1u;
    if (looks_for_all() || book.since > TURNS) {
      if (asked > next.room && book.coarser < 6u) {
        book.coarser += 1u;
        book.since = 0u;
      } else if (asked * 5u < next.room && book.coarser > 0u) {
        book.coarser -= 1u;
        book.since = 0u;
      }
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
fn stands(own: Thing) -> bool {
  return all(own.now[0] == own.before[0]) && all(own.now[1] == own.before[1]) && all(own.now[2] == own.before[2]);
}
@compute @workgroup_size(64)
fn stir(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= view.things || (book.anew & 1u) != 0u) {
    return;
  }
  let own = things[id.x];
  if (stands(own)) {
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

// What is there from before stays, if it is still in reach of the eye and nothing moved in it. What the last frame drew has no age yet.
const OLD = 90u;
const NEW = 0xffffffffu;
// Where one pixel of sixteen says what it looks at each of them has had its turn after so many frames: until then a page counts as looked at.
// One that is new says by how much less than that its number is for how many of them nobody did.
const TURNS = 16u;
@compute @workgroup_size(64)
fn keep(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= next.room) {
    return;
  }
  var own = pages.owners[id.x];
  if (own.age >= NEW - TURNS) {
    own.age = NEW - own.age;
    if ((book.anew & 4u) != 0u && own.level > 0u) {
      // It lacks something.
      drop(id.x, own);
      return;
    }
  }
  if (own.level > LEVELS) {
    keep_of_lamp(id.x, own);
    return;
  }
  if (own.level > 0u && (book.anew & 1u) == 0u) {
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
fn drop(spot: u32, own: Owner) {
  if (own.level > LEVELS) {
    forget(own);
  }
  pages.owners[spot].level = 0u;
  pages.free[atomicAdd(&book.free, 1u)] = spot;
}

// The same of a page that is a lamp's: where it is told goes with the lamp, and not with the eye.
fn keep_of_lamp(spot: u32, own: Owner) {
  let told = own.level - 1u - LEVELS;
  let k = told / VIEWS_OF_LAMP;
  let row = lamp_row(told / STEPS_OF_LAMP % 6u, told % STEPS_OF_LAMP, u32(own.y));
  let bit = 1u << u32(own.x);
  if (k >= lamp_count() || (book.anew & 2u) != 0u || (lamp_of(k).flags & CASTS) == 0u) {
    drop(spot, own);
    return;
  }
  let block = block_of(k);
  let asked = (atomicLoad(&lamps[block + WANTED + row]) & bit) != 0u;
  let in_use = asked || (!looks_for_all() && own.age < TURNS);
  if ((lamp_of(k).flags & MOVED) == 0u && (atomicLoad(&lamps[block + STIRRED + row]) & bit) == 0u) {
    if (in_use || own.age < OLD) {
      if (asked) {
        atomicAnd(&lamps[block + WANTED + row], ~bit);
      }
      if (in_use) {
        atomicAdd(&book.used, 1u);
      } else {
        pages.idle[atomicAdd(&book.idle, 1u)] = spot;
      }
      pages.owners[spot].age = select(own.age + 1u, 0u, asked);
      return;
    }
  }
  drop(spot, own);
  if (in_use) {
    // Something moved in it, or the lamp did: it is drawn again, asked for or not, and as long nobody looked at it.
    atomicOr(&lamps[block + WANTED + row], bit);
    atomicStore(&lamps[block + HELD + row * 32u + u32(own.x)], select(own.age + 1u, 0u, asked) << 16u);
  }
}
// Who had a page has it no longer.
fn forget(old: Owner) {
  if (old.level > LEVELS) {
    let told = old.level - 1u - LEVELS;
    let row = lamp_row(told / STEPS_OF_LAMP % 6u, told % STEPS_OF_LAMP, u32(old.y));
    atomicStore(&lamps[block_of(told / VIEWS_OF_LAMP) + HELD + row * 32u + u32(old.x)], 0u);
  } else {
    let there = vec2<u32>(vec2<i32>(old.x, old.y) - corner_page(the_sun(), old.level - 1u));
    atomicStore(&book.held[entry_of(old.level - 1u, there)], 0u);
  }
}

// Each that is asked for and not there takes a page: one that nobody has, or one that nobody looks at. None, where there is no room.
const NONE = 0xffffffffu;
fn taken(own: Owner) -> u32 {
  let free = atomicLoad(&book.free);
  let order = atomicAdd(&book.taken, 1u);
  if (order >= book.most) {
    atomicAdd(&next.wait, 1u);
    return NONE;
  }
  if (order >= free + atomicLoad(&book.idle)) {
    // More than there is room for in all, which is what is said of it.
    atomicAdd(&next.many, next.room);
    return NONE;
  }
  atomicAdd(&next.many, 1u);
  var spot = 0u;
  if (order < free) {
    spot = pages.free[order];
  } else {
    spot = pages.idle[order - free];
    forget(pages.owners[spot]);
  }
  pages.owners[spot] = own;
  pages.fresh[order] = spot;
  atomicAdd(&next.y, 1u);
  return spot;
}
@compute @workgroup_size(64)
fn take(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= 1536u) {
    return;
  }
  var bits = atomicLoad(&book.wanted[id.x]);
  let level = id.x / BITS;
  let row = id.x % BITS;
  let corner = corner_page(the_sun(), level);
  while (bits != 0u) {
    let bit = countTrailingZeros(bits);
    bits &= bits - 1u;
    let page = vec2<u32>((row & 1u) * 32u + bit, row >> 1u);
    let at = corner + vec2<i32>(page);
    let spot = taken(Owner(level + 1u, at.x, at.y, NEW));
    if (spot != NONE) {
      atomicStore(&book.held[entry_of(level, page)], spot + 1u);
      atomicOr(&book.fresh[id.x], 1u << bit);
      atomicAdd(&book.many[level], 1u);
    }
  }
}

// The lamps have the same of their own, each on a cube around it.
@compute @workgroup_size(256)
fn wipe_lamps(@builtin(global_invocation_id) id: vec3<u32>) {
  let k = id.x / HELD;
  if (k < lamp_count()) {
    let own = id.x % HELD;
    var asked = 0u;
    if (own < ROWS_OF_LAMP) {
      asked = atomicExchange(&lamps[block_of(k) + ASKED + own], 0u);
    }
    atomicStore(&lamps[block_of(k) + own], asked);
  }
}

fn stir_of_lamp(block: u32, face: u32, level: u32, span: vec4<i32>) {
  for (var y = span.y; y <= span.w; y++) {
    let bits = within(span, 0);
    if (bits != 0u) {
      atomicOr(&lamps[block + STIRRED + lamp_row(face, level, u32(y))], bits);
    }
  }
}
@compute @workgroup_size(64)
fn stir_lamps(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= view.things || id.y >= lamp_count() || (book.anew & 2u) != 0u) {
    return;
  }
  let own = things[id.x];
  let lamp = lamp_of(id.y);
  if (stands(own) || (lamp.flags & (CASTS | MOVED)) != CASTS) {
    return;
  }
  let mesh = mesh_of(own.mesh);
  for (var k = 0u; k < VIEWS_OF_LAMP; k++) {
    let face = k / STEPS_OF_LAMP;
    let level = k % STEPS_OF_LAMP;
    stir_of_lamp(block_of(id.y), face, level, reach_of_lamp(lamp, face, level, own.now, mesh.center, mesh.half));
    stir_of_lamp(block_of(id.y), face, level, reach_of_lamp(lamp, face, level, own.before, mesh.center, mesh.half));
  }
}

@compute @workgroup_size(8, 8)
fn want_lamps(@builtin(global_invocation_id) id: vec3<u32>) {
  // All pixels, or one of sixteen, and another one each time.
  let turn = view.count * 7u % TURNS;
  let own_ = select(4u * id.xy + vec2<u32>(turn % 4u, turn / 4u), id.xy, looks_for_all());
  if (any(own_ >= view.size)) {
    return;
  }
  let deep = textureLoad(depth, own_, 0);
  if (deep <= 0.0) {
    return;
  }
  let pixel = vec2<f32>(own_) + 0.5;
  let place = spot_at(pixel, deep);
  let part = part_at(part_of(pixel, deep));
  for (var w = 0u; w * 32u < lamp_count(); w++) {
    var bits = atomicLoad(&lamps[part + w]);
    while (bits != 0u) {
      let k = w * 32u + countTrailingZeros(bits);
      bits &= bits - 1u;
      let lamp = lamp_of(k);
      let way = place - lamp.at;
      if ((lamp.flags & CASTS) == 0u || sent(lamp, -way, length(way)) <= 0.0) {
        continue;
      }
      let face = face_of(way);
      let own = on_face(face, way);
      let first = level_of_lamp(own.z, pixel_at(deep), book.coarser);
      // What shines is no point: the edge of its shadow is soft, and is looked for in coarser levels too.
      var last = first;
      if (lamp.size > 0.0) {
        last = min(u32(search_of_lamp(lamp, own.z, first)) + 1u, STEPS_OF_LAMP - 1u);
      }
      for (var level = first; level <= last; level++) {
        let spot = (own.xy / own.z * 0.5 + 0.5) * texels_of_lamp(level) / f32(OWN);
        let page = min(vec2<u32>(spot), vec2<u32>(pages_of_lamp(level) - 1u));
        let word = block_of(k) + WANTED + lamp_row(face, level, page.y);
        if ((atomicLoad(&lamps[word]) & (1u << page.x)) == 0u) {
          atomicOr(&lamps[word], 1u << page.x);
        }
      }
    }
  }
}

@compute @workgroup_size(64)
fn take_lamps(@builtin(global_invocation_id) id: vec3<u32>) {
  let k = id.x / ROWS_OF_LAMP;
  let row = id.x % ROWS_OF_LAMP;
  if (k >= lamp_count()) {
    return;
  }
  let block = block_of(k);
  var bits = atomicLoad(&lamps[block + WANTED + row]);
  if (bits == 0u) {
    return;
  }
  let face = row / ROWS_OF_FACE;
  let own = row % ROWS_OF_FACE;
  let level = select(countLeadingZeros(63u - min(own, 63u)) - 26u, own - 57u, own > 62u);
  let y = row - lamp_row(face, level, 0u);
  while (bits != 0u) {
    let x = countTrailingZeros(bits);
    bits &= bits - 1u;
    let long = min(atomicLoad(&lamps[block + HELD + row * 32u + x]) >> 16u, TURNS);
    let spot = taken(Owner(1u + LEVELS + VIEWS_OF_LAMP * k + STEPS_OF_LAMP * face + level, i32(x), i32(y), NEW - long));
    if (spot != NONE) {
      atomicStore(&lamps[block + HELD + row * 32u + x], spot + 1u);
      atomicOr(&lamps[block + FRESH + row], 1u << x);
      atomicAdd(&lamps[block + MANY + STEPS_OF_LAMP * face + level], 1u);
      atomicAdd(&lamps[block + MANY + VIEWS_OF_LAMP], 1u);
    } else if (!looks_for_all()) {
      // Whoever looks at it may only say so again after a while.
      atomicOr(&lamps[block + ASKED + row], 1u << x);
    }
  }
}
