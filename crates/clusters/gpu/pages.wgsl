// Which pages of the shadow a frame looks at, which of those are there from before, and where the others go.

struct Book {
  // The sun that the pages were drawn for.
  sun: vec4<f32>,
  // 1: none of the sun's pages is of use. 2: nor is any of a lamp. 4: nor what the last frame drew. 8: all gets coarser.
  anew: u32,
  // By how many levels the shadow of the sun is coarser than it should be, and those of the lamps are: that many pages there is room for.
  coarser: f32,
  lamps_coarser: f32,
  // How many pages of the sun something looks at, there or not.
  by_sun: atomic<u32>,
  // Pages that nobody has; those that nobody looks at; those that a pixel looks at and that are there; and those that are not.
  free: atomic<u32>,
  idle: atomic<u32>,
  used: atomic<u32>,
  taken: atomic<u32>,
  // Those that nobody looks at in this frame and somebody did a moment ago; and for how many frames all was as coarse as now.
  young: atomic<u32>,
  since: u32,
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
  // What moves has its shadow apart from that of all that stands. A bit for each page that something went over in this frame; that something of
  // it is over; and that has one page more for it in this frame, and how many of each level those are.
  busy: array<atomic<u32>, 1536>,
  over: array<atomic<u32>, 1536>,
  parted: array<atomic<u32>, 1536>,
  many_parted: array<atomic<u32>, 12>,
  // For how many frames more each thing counts as one that moves; and, with the highest bit, whether that began or ended in this one.
  rest: array<u32, 131072>,
}
// After who has each page of the atlas, a list of those that nobody has, and one of those that nobody looks at: from its end on those that
// somebody looked at a moment ago.
struct Pages {
  owners: array<Owner, 4096>,
  free: array<u32, 4096>,
  idle: array<u32, 4096>,
  fresh: array<u32, 4096>,
  // Those that what moves is laid over in this frame: which page, and above its sixteen bits which one it is drawn on apart, from one on. And
  // for each page what came of that: 1, it waits for one; 2, it had one in the frame before.
  parts: array<u32, 4096>,
  states: array<u32, 4096>,
}
struct Tally {
  x: atomic<u32>,
  y: atomic<u32>,
  z: u32,
  many: atomic<u32>,
  first: u32,
  room: u32,
  // By how much all is coarser, in steps of a 256th of a level: the sun, and above that the lamps.
  late: u32,
  // Pages that are asked for and wait for another frame.
  wait: atomic<u32>,
}
// How much of the room is filled where there is too little for all, how much of it the sun has then if it needs that, and how much is
// not used where all gets finer again: a step of so many levels at a time, which never asks for all that is left.
const FULL = 0.8;
const OF_SUN = 0.5;
const SPARE = 0.5;
const FINER = 0.05;
// Where a pixel does not ask for all that it looks at in each frame, it has in so many of them.
const MOMENT = 16u;
// By how many levels something is to be coarser that asks for so many pages: one makes a page of four.
fn over(asked: f32, room: f32) -> f32 {
  return clamp(0.5 * log2(max(asked, 1.0) / max(room, 1.0)), 0.0, 1.0);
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
    atomicStore(&book.busy[id.x], 0u);
    atomicStore(&book.over[id.x], 0u);
    atomicStore(&book.parted[id.x], 0u);
  }
  if (id.x < LEVELS) {
    atomicStore(&book.many[id.x], 0u);
    atomicStore(&book.many_parted[id.x], 0u);
  }
  if (id.x == 0u) {
    // Another sun or other things: nothing of what was drawn is of use. If something was lacking, what the frame before drew is not,
    // and half as much is drawn at once; as long as nothing is, a little more each time.
    let short = atomicLoad(&book.doubt) != 0u;
    atomicStore(&book.doubt, 0u);
    book.anew = select(3u, select(1u, 0u, all(book.sun == sun_shadow_key())), (view.flags & ANEW) == 0u) | select(0u, 4u, short);
    book.most = select(min(book.most + book.most / 4u + 1u, next.room), max(min(atomicLoad(&book.taken), book.most) / 2u, 1u), short);
    if (all(book.sun == vec4<f32>(0.0))) {
      // The first frame of all.
      book.most = next.room;
    }
    book.sun = sun_shadow_key();
    // By what the frame before asked for; and by what those of the last moment did, as long as nothing got coarser meanwhile, for each may
    // ask for something else. The sun is seen everywhere: what the lamps ask for never takes its half.
    let room = f32(next.room);
    var asked = f32(atomicLoad(&book.used) + atomicLoad(&book.taken));
    let sun = f32(atomicExchange(&book.by_sun, 0u));
    let young = f32(atomicExchange(&book.young, 0u));
    book.since += 1u;
    if (asked > room || (book.since >= MOMENT && asked + young > room)) {
      if (asked <= room) {
        asked += young;
      }
      book.since = 0u;
      book.coarser = min(book.coarser + over(sun, max(FULL * room - (asked - sun), OF_SUN * room)), f32(LEVELS) - 1.0);
      book.lamps_coarser = min(book.lamps_coarser + over(asked - sun, max(FULL * room - sun, (FULL - OF_SUN) * room)), f32(STEPS_OF_LAMP) - 1.0);
      book.anew |= 8u;
    } else if (asked + young < SPARE * room) {
      book.coarser = max(book.coarser - FINER, 0.0);
      book.lamps_coarser = max(book.lamps_coarser - FINER, 0.0);
    }
    next.late = u32(256.0 * book.coarser + 0.5) | (u32(256.0 * book.lamps_coarser + 0.5) << 16u);
    atomicStore(&book.used, 0u);
    atomicStore(&book.free, 0u);
    atomicStore(&book.idle, 0u);
    atomicStore(&book.taken, 0u);
  }
}

// Whatever moved of late has its shadow apart from that of all that stands. So the pages of that stay as they are, but for when something begins
// to move, which is told without it from then on, or has come to rest: as often as a frame of `frame.json` says after it did.
const REST = 30u;
const TURNED = 0x80000000u;
@compute @workgroup_size(64)
fn rouse(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= view.things) {
    return;
  }
  let left = select(book.rest[id.x] & ~TURNED, 0u, (view.flags & ANEW) != 0u);
  let more = select(max(left, 1u) - 1u, REST, !stands(things[id.x]));
  book.rest[id.x] = more | select(0u, TURNED, (left > 0u) != (more > 0u));
}
// Which of the marks are set where something is, or was: 1, what stands there is drawn again; 2, something went over it; 4, something that moves is
// over it.
const STAYS = 1u;
const GOES = 2u;
const IS_OVER = 4u;
fn marks_now(state: u32, own: Thing) -> u32 {
  return select(0u, STAYS, (state & TURNED) != 0u) | select(GOES, 0u, stands(own)) | select(0u, IS_OVER, (state & ~TURNED) != 0u);
}
fn stir_in(level: u32, span: vec4<i32>, marks: u32) {
  for (var y = span.y; y <= span.w; y++) {
    for (var k = 0; k < 2; k++) {
      let bits = within(span, k);
      let word = level * BITS + u32(2 * y + k);
      if (bits != 0u) {
        if ((marks & STAYS) != 0u) {
          atomicOr(&book.stirred[word], bits);
        }
        if ((marks & GOES) != 0u) {
          atomicOr(&book.busy[word], bits);
        }
        if ((marks & IS_OVER) != 0u) {
          atomicOr(&book.over[word], bits);
        }
      }
    }
  }
}
// Whether it is where it was; and of what bends, whether its bones are, which is told with the box around it.
fn stands(own: Thing) -> bool {
  return all(own.now[0] == own.before[0]) && all(own.now[1] == own.before[1]) && all(own.now[2] == own.before[2]) && (own.bones == 0u || things[own.bones].now[1].w == 0.0);
}
@compute @workgroup_size(64)
fn stir(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= view.things || book.rest[id.x] == 0u) {
    return;
  }
  let own = things[id.x];
  let marks = marks_now(book.rest[id.x], own);
  let mesh = mesh_of(own.mesh);
  let sun = the_sun();
  let now_ = box_of(id.x, mesh, false);
  let then_ = box_of(id.x, mesh, true);
  stir_in(id.y, reach(sun, id.y, own.now, now_.center, now_.half), marks);
  stir_in(id.y, reach(sun, id.y, own.before, then_.center, then_.half), marks & ~IS_OVER);
}

// All pixels say which pages they look at; or, where a picture is told from many frames, one of sixteen, and another one each time: a page that
// it has not come to yet is shown more coarsely until then.
fn who_asks(id: vec2<u32>) -> vec2<u32> {
  let turn = view.count * 7u % 16u;
  return select(4u * id + vec2<u32>(turn % 4u, turn / 4u), id, looks_for_all());
}
@compute @workgroup_size(8, 8)
fn want(@builtin(global_invocation_id) id: vec3<u32>) {
  let pixel = who_asks(id.xy);
  if (any(pixel >= view.size)) {
    return;
  }
  let deep = textureLoad(depth, pixel, 0);
  if (deep <= 0.0) {
    return;
  }
  let sun = the_sun();
  let at = from_sun(sun, spot_at(vec2<f32>(pixel) + 0.5, deep)).xy;
  // A sun that is no point has a shadow with a soft edge, which is looked for in coarser levels too.
  let nominal = level_at(deep, book.coarser);
  // One bounded extra level supplies smaller support for subtexel receivers.
  // Existing atlas budget/coarser feedback remains authoritative.
  let first = select(nominal, nominal - min(nominal, 1u), exact_sun());
  let last = min(nominal + select(0u, SOFTER, view.sun.w > 0.0), LEVELS - 1u);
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
@compute @workgroup_size(64)
fn keep(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= next.room) {
    return;
  }
  var own = pages.owners[id.x];
  if (own.age == NEW) {
    own.age = 0u;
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
          atomicAdd(&book.by_sun, 1u);
          pages.owners[id.x].age = 0u;
        } else {
          rest(id.x, own.age);
        }
        return;
      }
    }
  }
  pages.owners[id.x].level = 0u;
  pages.free[atomicAdd(&book.free, 1u)] = id.x;
}
// Nobody looks at it in this frame. Where all is asked for by all, nobody will in the next.
fn rest(spot: u32, age: u32) {
  let old = select(age + 1u, max(age + 1u, MOMENT), looks_for_all());
  pages.owners[spot].age = old;
  if (old < MOMENT) {
    pages.idle[4095u - atomicAdd(&book.young, 1u)] = spot;
  } else {
    pages.idle[atomicAdd(&book.idle, 1u)] = spot;
  }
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
  if (k < lamp_count() && (book.anew & 2u) == 0u && (lamp_of(k).flags & (CASTS | MOVED)) == CASTS) {
    let block = block_of(k);
    let asked = (atomicLoad(&lamps[block + WANTED + row]) & bit) != 0u;
    if ((atomicLoad(&lamps[block + STIRRED + row]) & bit) == 0u && (asked || own.age < OLD)) {
      if (asked) {
        atomicAnd(&lamps[block + WANTED + row], ~bit);
        atomicAdd(&book.used, 1u);
        pages.owners[spot].age = 0u;
      } else {
        rest(spot, own.age);
      }
      return;
    }
  }
  drop(spot, own);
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

// Each that is asked for and not there takes a page: one that nobody has, one that nobody looks at, or one that nobody does just now. None,
// where there is no room.
const NONE = 0xffffffffu;
fn taken(own: Owner) -> u32 {
  let free = atomicLoad(&book.free);
  let order = atomicAdd(&book.taken, 1u);
  if (order >= book.most) {
    atomicAdd(&next.wait, 1u);
    return NONE;
  }
  let idle = atomicLoad(&book.idle);
  if (order >= free + idle + atomicLoad(&book.young)) {
    // More than there is room for in all, which is what is said of it.
    atomicAdd(&next.many, next.room);
    return NONE;
  }
  atomicAdd(&next.many, 1u);
  var spot = 0u;
  if (order < free) {
    spot = pages.free[order];
  } else {
    spot = pages.idle[select(4095u - (order - free - idle), order - free, order < free + idle)];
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
    atomicAdd(&book.by_sun, 1u);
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
      if ((book.anew & 8u) != 0u) {
        // Those are finer than any that there is room for: whoever looks at one asks for a coarser one now.
        asked = 0u;
      }
    }
    atomicStore(&lamps[block_of(k) + own], asked);
  }
}

fn stir_of_lamp(block: u32, face: u32, level: u32, span: vec4<i32>, marks: u32) {
  for (var y = span.y; y <= span.w; y++) {
    let bits = within(span, 0);
    let row = block + lamp_row(face, level, u32(y));
    if (bits != 0u) {
      if ((marks & STAYS) != 0u) {
        atomicOr(&lamps[row + STIRRED], bits);
      }
      if ((marks & GOES) != 0u) {
        atomicOr(&lamps[row + BUSY], bits);
      }
      if ((marks & IS_OVER) != 0u) {
        atomicOr(&lamps[row + OVER], bits);
      }
    }
  }
}
@compute @workgroup_size(64)
fn stir_lamps(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= view.things || id.y >= lamp_count() || book.rest[id.x] == 0u) {
    return;
  }
  let own = things[id.x];
  let lamp = lamp_of(id.y);
  if ((lamp.flags & CASTS) == 0u) {
    return;
  }
  let marks = marks_now(book.rest[id.x], own);
  let mesh = mesh_of(own.mesh);
  let now_ = box_of(id.x, mesh, false);
  let then_ = box_of(id.x, mesh, true);
  for (var k = 0u; k < VIEWS_OF_LAMP; k++) {
    let face = k / STEPS_OF_LAMP;
    let level = k % STEPS_OF_LAMP;
    stir_of_lamp(block_of(id.y), face, level, reach_of_lamp(lamp, face, level, own.now, now_.center, now_.half), marks);
    stir_of_lamp(block_of(id.y), face, level, reach_of_lamp(lamp, face, level, own.before, then_.center, then_.half), marks & ~IS_OVER);
  }
}

@compute @workgroup_size(8, 8)
fn want_lamps(@builtin(global_invocation_id) id: vec3<u32>) {
  let own_ = who_asks(id.xy);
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
      let first = level_of_lamp(own.z, pixel_at(deep), book.lamps_coarser);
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
    let spot = taken(Owner(1u + LEVELS + VIEWS_OF_LAMP * k + STEPS_OF_LAMP * face + level, i32(x), i32(y), NEW));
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

// Of the pages that somebody looks at, those that something went over, that are new and have something over them, or that waited for it: all that moves is
// drawn there again, on a page of its own where any of it is over it, and laid over what stands there (`burn.wgsl`). One that nobody has looked at
// for a while is given up, for nobody would tell what is no longer true on it.
@group(1) @binding(5) var<storage, read_write> aside: array<atomic<u32>>;
@group(1) @binding(6) var<storage, read_write> parts: Tally;
const WAITS = 1u;
const HAD = 2u;
@compute @workgroup_size(64)
fn part(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= next.room) {
    return;
  }
  // Where there is not room for all, each has its turn.
  let spot = (id.x + 61u * (view.count % 4096u)) % next.room;
  let own = pages.owners[spot];
  let state = pages.states[spot];
  pages.states[spot] = 0u;
  if (own.level == 0u) {
    return;
  }
  let is_lamps = own.level > LEVELS;
  let told = own.level - 1u - select(0u, LEVELS, is_lamps);
  let block = block_of(told / VIEWS_OF_LAMP);
  let row = lamp_row(told / STEPS_OF_LAMP % 6u, told % STEPS_OF_LAMP, u32(own.y));
  let page = vec2<u32>(vec2<i32>(own.x, own.y) - corner_page(the_sun(), select(told, 0u, is_lamps)));
  var word = 0u;
  var bit = 0u;
  var busy = false;
  var over = false;
  if (is_lamps) {
    bit = 1u << u32(own.x);
    busy = (atomicLoad(&lamps[block + BUSY + row]) & bit) != 0u;
    over = (atomicLoad(&lamps[block + OVER + row]) & bit) != 0u;
  } else {
    word = word_of(told, page);
    bit = bit_of(page);
    busy = (atomicLoad(&book.busy[word]) & bit) != 0u;
    over = (atomicLoad(&book.over[word]) & bit) != 0u;
  }
  let is_new = own.age == NEW;
  let marks = 4u * spot;
  if (is_new) {
    // Nothing is laid over it yet.
    atomicStore(&aside[marks], 0u);
    atomicStore(&aside[marks + 1u], 0u);
  }
  // What the frame before drew there may have lacked something.
  let waits = (state & WAITS) != 0u || ((state & HAD) != 0u && (book.anew & 4u) != 0u);
  var held = spot + 1u;
  if (select(busy || waits, over, is_new)) {
    if (!is_new && own.age >= MOMENT) {
      forget(own);
      pages.owners[spot].level = 0u;
      return;
    }
    var apart = 0u;
    if (over) {
      apart = atomicAdd(&parts.many, 1u) + 1u;
      if (apart > parts.room) {
        pages.states[spot] = WAITS;
        apart = 0u;
        over = false;
      }
    }
    if (apart > 0u || pages.states[spot] == 0u) {
      // Where something was laid over it before, and where it is now, which nobody knows before it is drawn.
      atomicStore(&aside[marks + 2u], atomicExchange(&aside[marks], 0u));
      atomicStore(&aside[marks + 3u], atomicExchange(&aside[marks + 1u], 0u));
      pages.parts[atomicAdd(&parts.y, 1u)] = spot | (apart << 16u);
    }
    if (apart > 0u) {
      pages.states[spot] = HAD;
      held |= apart << 16u;
      if (is_lamps) {
        atomicOr(&lamps[block + PARTED + row], bit);
        atomicAdd(&lamps[block + MANY_PARTED + told % VIEWS_OF_LAMP], 1u);
        atomicAdd(&lamps[block + MANY_PARTED + VIEWS_OF_LAMP], 1u);
      } else {
        atomicOr(&book.parted[word], bit);
        atomicAdd(&book.many_parted[told], 1u);
      }
    }
  }
  if (is_lamps) {
    atomicStore(&lamps[block + HELD + row * 32u + u32(own.x)], held);
  } else {
    atomicStore(&book.held[entry_of(told, page)], held);
  }
}
