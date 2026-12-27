/**
 * The pictures that lie on surfaces, as far as somebody looks at them. A frame says which of their pages it looks at; those are read
 * beside it, opened and hung by the graphics processor where the next frames find them, and taken down again for others when nobody has
 * looked at them for a while.
 * The native twin of this is `crates/clusters-gpu/src/pictures.rs`, and what cuts them into pages `crates/clusters/src/pictures.rs`.
 */
const MAGIC = 0x53434950, EDITION = 1, HEAD = 8, PICTURE = 5, OWN = 7, SMALL = 6, LARGEST = 1 << 15;
/** What there is beyond the sides of a picture, by the number that a file has for it. */
const BEYOND = ['again', 'mirrored', 'last'];
/**
 * How many are on their way at once: as many as come within so many frames, from the fewest to the most of them, and so many at first. More
 * than that would only stand in the way of those that are asked for next.
 */
const COMING = {least: 512, first: 1024, most: 3072, within: 30};
/** For how many frames one that came is of use though nobody looks at it; and for how many it hangs at the least: from then on that is taken down first which nobody has looked at for the longest. */
const KEPT = 24, HANGS = 4;
/** What share of all that a frame looks at is not there where one sees another place altogether, and until when it is another one; and what part of those that may hang in a frame do where it is not: each takes some of the time that others need. */
const NEW = 0.3, SAME = 0.02, CALM = 3 / 8;
/** How much finer than a pixel is wide they are looked at, as a share of it, while there is room for all pages of it, and how much coarser at the most where there is not. */
const FINEST = Math.fround(0.4), COARSEST = 8;
/** How many of the squares may be looked at in one frame; how many should be, whenever it is told how fine all is; and when there is room for more. The others are for what comes and what goes. */
const FULL = 0.9, GOOD = 0.75, ROOMY = 0.6;
/** For how many frames it stays as fine as it is: what a frame looks at is known some frames later. */
const TRIED = 30;
/** And for how many at the most, where it was too much each time that it was told more finely. */
const PATIENCE = 1 << 12;
const NOBODY = 0xffffffff;
/** How many squares there are in a row of a layer. `gpu/pictures.wgsl` has the same. */
const ACROSS = 7;
/** What a page begins with, in halves of a word; how many rows of blocks each of its planes has; and how many planes there are. `crates/clusters/src/waves.rs` writes them. */
const PAGE_HEAD = 12, BLOCKS = 18, PLANES = 9;
const bits = x => 31 - Math.clz32(x);

/** Where the pages of a picture are among its own: level after level from the finest, each row after row; and last the one that all small levels share. */
export function shelfOf(size) {
  const good = side => Number.isInteger(side) && side > 0 && side <= LARGEST && (side & side - 1) === 0;
  if (size.length !== 2 || !size.every(good)) throw new TypeError(`Pictures: one is as wide and as high as powers of two up to ${LARGEST}, and not ${size.join(' by ')}`);
  const sides = size.map(bits), large = Math.max(0, Math.max(...sides) - SMALL), pages = [];
  for (let level = 0; level < large; level++) {
    const [wide, high] = sides.map(side => 1 << Math.max(side - level - OWN, 0));
    for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) pages.push({level, at: [x, y]});
  }
  pages.push({level: large, at: [0, 0]});
  return {size: [...size], sides, large, levels: Math.max(...sides) + 1, pages};
}

/** What a file says of its pictures, before any page of it is read: `long` is how many bytes of it that takes, by the first 32. */
export function indexOf(bytes) {
  const fail = why => { throw new TypeError('Pictures: ' + why); };
  const view = new DataView(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength), word = k => view.getUint32(4 * k, true);
  if (view.byteLength < 4 * HEAD || word(0) !== MAGIC) fail('this is no file of pictures');
  if (word(1) !== EDITION) fail(`it is of edition ${word(1)}, and edition ${EDITION} is read here`);
  const [many, pages, table] = [2, 3, 4].map(word), long = 4 * (table + 2 * pages);
  if (table !== HEAD + PICTURE * many) fail('its pages are not told where they should be');
  if (view.byteLength < long) return {long};
  let first = 0;
  const pictures = Array.from({length: many}, (_, k) => {
    const [wide, high, from, told, mean] = [0, 1, 2, 3, 4].map(i => word(HEAD + PICTURE * k + i)), beyond = [told & 3, told >> 2 & 3].map(kind => BEYOND[kind] ?? fail('what is beyond a picture is not known'));
    if (from !== first) fail('the pages of a picture do not follow those of the one before');
    const own = {...shelfOf([wide, high]), beyond, first, mean: [0, 8, 16, 24].map(by => mean >>> by & 255)};
    first += own.pages.length;
    return own;
  });
  if (first !== pages) fail('it has not as many pages as its pictures do');
  return {long, pictures, pages: Array.from({length: pages}, (_, k) => [4 * word(table + 2 * k), word(table + 2 * k + 1)])};
}

/** A part of a file at an address, and no more of it, if whoever has it gives parts; and what a thread can read it from by itself, once that is known. */
function partsOf(url) {
  let whole = null, own = null;
  return {
    own: () => own,
    async part(from, to) {
      if (whole) return (await whole).slice(from, to).arrayBuffer();
      const answer = await fetch(url, {headers: {Range: `bytes=${from}-${to - 1}`}});
      if (answer.status === 206) { own = new URL(url, globalThis.document?.baseURI ?? globalThis.location?.href).href; return answer.arrayBuffer(); }
      if (!answer.ok) throw new Error(`Pictures: ${url} is not to be had (${answer.status})`);
      whole ??= answer.blob();
      own = await whole;
      return own.slice(from, to).arrayBuffer();
    },
  };
}

/** Whether so many bytes can be a page: where the rows of its planes begin is asked for, and nothing that they say. */
export function isWhole(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length % 4 || bytes.length < 2 * PAGE_HEAD) return false;
  const half = k => bytes[2 * k] | bytes[2 * k + 1] << 8, told = half(0), long = bytes.length / 2;
  if (told >> PLANES || half(1) === 0) return false;
  let rows = 0;
  for (let plane = 0; plane < PLANES; plane++) if (told >> plane & 1) rows += plane < PLANES - 1 ? BLOCKS : BLOCKS / 2;
  let last = PAGE_HEAD + rows;
  if (long < last) return false;
  for (let k = 0; k < rows; k++) {
    const begins = half(PAGE_HEAD + k);
    if (begins < last || begins >= long) return false;
    last = begins;
  }
  return true;
}

/**
 * Pages that lie no further apart in a file than so many bytes are read at once, some at a time; and so many reads are on their way at once. A
 * browser has six from one server, and what waits for these with it can not be called back.
 */
const APART = 1 << 17, AT_ONCE = 64, READS = 32;
/** What is to be read of all files, those parts first that have what was asked for first; what is on its way; and how often a page was asked for. */
const queue = {runs: [], going: new Set(), asks: 0};
function read() {
  while (queue.going.size < READS && queue.runs.length) {
    const run = queue.runs.shift();
    queue.going.add(run);
    run.read().finally(() => { queue.going.delete(run); read(); });
  }
}
/**
 * A thread that reads files, so that nothing of it is on the one that draws: a part of a file at an address, or of a `Blob`. It asks past what a
 * browser keeps: there parts of one file wait for each other, and are asked for again all the same.
 */
const HAND = `const going = new Map();
onmessage = async ({data: {id, from, begins, ends, stop}}) => {
  if (stop) return going.get(id)?.abort();
  const breaker = new AbortController();
  going.set(id, breaker);
  try {
    let bytes;
    if (typeof from === 'string') {
      const answer = await fetch(from, {cache: 'no-store', signal: breaker.signal, headers: {Range: 'bytes=' + begins + '-' + (ends - 1)}});
      if (answer.status !== 206) throw new Error(from + ' is not to be had (' + answer.status + ')');
      bytes = await answer.arrayBuffer();
    } else bytes = await from.slice(begins, ends).arrayBuffer();
    postMessage({id, bytes}, [bytes]);
  } catch (error) { postMessage({id, failed: String(error && error.message || error)}); }
  going.delete(id);
};`;
let hand = null;
/** It, or null where there can be none. All files share it. */
function handOf() {
  if (hand) return hand.thread && hand;
  hand = {thread: null, waits: new Map(), asked: 0};
  if (typeof Worker === 'undefined' || typeof document === 'undefined') return null;
  const {waits} = hand;
  try {
    hand.thread = new Worker(URL.createObjectURL(new Blob([HAND], {type: 'text/javascript'})));
    hand.thread.onmessage = ({data: {id, bytes, failed}}) => {
      const wait = waits.get(id);
      // Nobody waits for one that was broken off.
      if (!wait) return;
      const {good, bad} = wait;
      waits.delete(id);
      if (failed === undefined) good(bytes);
      else bad(new Error(failed));
    };
    // A page may be told to have no thread of this kind: then it reads its files itself.
    hand.thread.onerror = event => {
      event.preventDefault?.();
      hand.thread = null;
      for (const {otherwise} of waits.values()) otherwise();
      waits.clear();
    };
  } catch { hand.thread = null; }
  return hand.thread && hand;
}

/**
 * Pictures out of a file that the command `clusters` wrote: at an address, of which only the parts are read that are looked at; as a
 * `Blob`, or as its bytes; or by whoever gives a part of it, `(from, to) => Promise<ArrayBuffer>`. Of a list of them the pictures of the
 * second come after those of the first, and so on.
 */
export async function openPictures(from) {
  if (Array.isArray(from)) {
    const all = await Promise.all(from.map(one => openPictures(one))), begins = [0];
    for (const {pictures} of all) begins.push(begins.at(-1) + pictures.reduce((sum, {pages}) => sum + pages.length, 0));
    return {pictures: all.flatMap(({pictures}, k) => pictures.map(own => ({...own, first: own.first + begins[k]}))),
      page(which) { const k = begins.findIndex((_, i) => which < begins[i + 1]); return all[k].page(which - begins[k]); },
      forget: (stays, anew) => all.flatMap((own, k) => own.forget(which => stays(which + begins[k]), anew).map(which => which + begins[k]))};
  }
  const {part, own = () => null} = typeof from === 'function' ? {part: from} : from instanceof Blob ? {part: (a, b) => from.slice(a, b).arrayBuffer(), own: () => from}
    : from instanceof ArrayBuffer || ArrayBuffer.isView(from) ? {part: async (a, b) => new Uint8Array(from.buffer ?? from, from.byteOffset ?? 0, from.byteLength).slice(a, b).buffer} : partsOf(from);
  const {long} = indexOf(new Uint8Array(await part(0, 4 * HEAD))), index = indexOf(new Uint8Array(await part(0, long)));
  if (!index.pictures) throw new TypeError('Pictures: the file ends before it should');
  /** So many bytes, by the thread that reads, if there is one for them. */
  const bytesOf = (begins, ends, run) => {
    const there = own() && handOf(), here = () => part(begins, ends);
    if (!there) return here();
    return new Promise((good, bad) => {
      const id = ++there.asked;
      there.waits.set(id, {good, bad, otherwise: () => here().then(good, bad)});
      there.thread.postMessage({id, from: own(), begins, ends});
      // Only what the thread reads can be broken off.
      run.stop = () => { if (!there.waits.delete(id)) return false; there.thread.postMessage({id, stop: true}); bad(); return true; };
    });
  };
  let wanted = [];
  const file = {};
  /** All that was asked for at once: what lies side by side in the file is read together. */
  function send() {
    const all = wanted.sort((a, b) => a.at - b.at);
    wanted = [];
    for (let k = 0; k < all.length;) {
      const first = k;
      let ends = all[k].at + all[k].many;
      while (++k < all.length && k - first < AT_ONCE && all[k].at - ends <= APART) ends = Math.max(ends, all[k].at + all[k].many);
      const run = {file, some: all.slice(first, k), turn: 0, stop: null, read: () => give(run)};
      run.turn = run.some.reduce((least, {turn}) => Math.min(least, turn), Infinity);
      queue.runs.push(run);
    }
    queue.runs.sort((a, b) => a.turn - b.turn);
    // Once all files have told what they are asked for.
    queueMicrotask(read);
  }
  async function give(run) {
    const {some} = run;
    try {
      const begins = some[0].at, bytes = await bytesOf(begins, some.reduce((last, {at, many}) => Math.max(last, at + many), 0), run);
      for (const {which, at, many, good, bad} of some) {
        const page = at - begins + many <= bytes.byteLength ? new Uint8Array(bytes, at - begins, many) : null;
        if (page && isWhole(page)) good(page);
        else bad(new Error(`Pictures: page ${which} is ${page ? 'not whole' : 'cut short'}`));
      }
    } catch (error) { if (!run.broken) for (const {bad} of some) bad(error); }
  }
  return {
    pictures: index.pictures,
    page: which => new Promise((good, bad) => {
      if (!wanted.length) queueMicrotask(send);
      const [at, many] = index.pages[which];
      wanted.push({which, at, many, turn: queue.asks++, good, bad});
    }),
    /**
     * Calls back those pages that nobody has begun to read, but for those of which `stays` says that they are still of use; and says which.
     * `anew`: one has just turned to another place, and a read on its way of which nothing is of use there is broken off.
     */
    forget(stays, anew) {
      const gone = [], kept = own => stays(own.which) || (gone.push(own.which), false);
      for (const run of queue.runs) if (run.file === file) run.some = run.some.filter(kept);
      queue.runs = queue.runs.filter(({some}) => some.length);
      if (anew) for (const run of queue.going) if (run.file === file && !run.broken && !run.some.some(({which}) => stays(which)) && run.stop?.()) {
        run.broken = true;
        for (const {which} of run.some) gone.push(which);
      }
      return gone;
    },
  };
}

/** What a matter says of its picture: which page is its first one; the sides as powers of two, what is beyond them, and that there is one; and its mean. */
export const toldOf = ({first, sides: [wide, high], beyond, mean}) => [first, wide | high << 4 | BEYOND.indexOf(beyond[0]) << 8 | BEYOND.indexOf(beyond[1]) << 10 | 1 << 16,
  mean.reduce((all, x, k) => all + x * 2 ** (8 * k), 0)];

/** Which square a page hangs on, as a word of `leaves` has it: its layer, its row there, and how many come before it in that, and one more. */
const told = square => { const own = square % ACROSS ** 2; return Math.floor(square / ACROSS ** 2) << 8 | Math.floor(own / ACROSS) << 4 | own % ACROSS + 1; };

/**
 * Hangs the pages of `source` (`{pictures, page(which)}`) on as many squares as there is room for. `wall` has what they are hung with: the
 * programs that open them and that lay them out, and what these are given; the buffer that they are copied from; the sheets; and the
 * buffers that say where each page hangs and which are asked for. `how` says how they are laid out there.
 */
export function createGallery(device, {hang, how, wall, squares: many, source}) {
  const usage = GPUBufferUsage, {pictures} = source, level = [], above = [];
  // Which page has the same places half as fine: where one is not to be had, that one is of use in its stead.
  for (const {pages, large, first} of pictures) {
    const begins = pages.flatMap(({at: [x, y]}, which) => x || y ? [] : [first + which]), wide = own => pages.findLast(page => page.level === own).at[0] + 1;
    const across = Array.from({length: large + 1}, (_, own) => wide(own));
    for (const {level: own, at: [x, y]} of pages) {
      level.push(own);
      above.push(own + 1 < large ? begins[own + 1] + (y >> 1) * across[own + 1] + (x >> 1) : first + pages.length - 1);
    }
  }
  const hangs = new Uint32Array(level.length).fill(NOBODY), seen = new Uint32Array(level.length), coming = new Uint8Array(level.length), torn = new Uint8Array(level.length);
  const squares = new Uint32Array(Math.ceil(many / ACROSS ** 2) * ACROSS ** 2).fill(NOBODY), idle = new Float64Array(squares.length), lost = [], waits = [];
  // What the last frame lacked of which that is known, by how fine it is.
  const lacked = Array.from({length: Math.max(0, ...pictures.map(({large}) => large)) + 1}, () => []);
  const buffer = (label, size, own) => device.createBuffer({label, size, usage: own | usage.COPY_DST});
  const arrived = buffer('arrived', 4 * hang.words, usage.STORAGE), planes = buffer('planes', 4 * hang.planes * hang.together, usage.STORAGE);
  const group = (layout, held) => device.createBindGroup({label: 'hang', layout, entries: held.map((buffer, binding) => ({binding, resource: {buffer}}))});
  const firsts = Array.from({length: Math.ceil(hang.most / hang.together)}, (_, k) => {
    const own = buffer('which come first', 16, usage.UNIFORM);
    device.queue.writeBuffer(own, 0, new Uint32Array([k * hang.together, 0, 0, 0]));
    return own;
  });
  const turns = firsts.map(own => group(wall.open.group, [arrived, planes, wall.leaves, own])), lay = group(wall.lay.group, [planes, wall.laid]);
  // All that comes in a frame is put together here, and written at once: a hundred times a little takes this thread ten times as long.
  const load = new Uint32Array(hang.words), loaded = new Uint8Array(load.buffer), table = load.subarray(0, hang.table * (hang.most + 1));
  const looks = Array.from({length: 3}, () => ({buffer: device.createBuffer({label: 'what is looked at', size: wall.asked.size, usage: usage.MAP_READ | usage.COPY_DST}), state: 'free', count: 0}));
  // How many pages the last frame looked at of which that is known, and which one that was.
  let away = 0, lacking = 0, looked = 0, heard = 0, crowded = false, finer = FINEST, since = 0, gone = false;
  // Which frame it is; how many may be on their way, by how long those took that came; and whether one sees another place than before.
  let frame = 0, coming_ = COMING.first, elsewhere = false;
  // As fine as all may be told, and for how many frames that stays so; as fine as it was when there last was room for a while; and how many pages
  // were looked at then.
  let least = FINEST, patience = TRIED, good = 0, calm = null, moved = 0, rests = 0;

  const isIdle = (which, long) => seen[which] + long < heard;
  function ask(which) {
    const asked = frame;
    coming[which] = 1;
    away++;
    Promise.resolve().then(() => source.page(which)).then(page => {
      if (gone) return;
      if (!isWhole(page)) throw new Error('it is not whole');
      coming_ = Math.min(Math.max(coming_ + (frame - asked <= COMING.within ? 2 : -1), COMING.least), COMING.most);
      waits.push([which, page]);
    }).catch(error => {
      // It is not asked for again: what is coarser stays in its place.
      torn[which] = 1;
      lost.push([which, String(error?.message ?? error)]);
    }).finally(() => { away--; });
  }
  // The last page of each, that has all its small levels, is asked for before any frame looks at one, and stays.
  for (const {first, pages} of pictures) {
    const last = first + pages.length - 1;
    seen[last] = NOBODY;
    ask(last);
  }

  /** What a frame said that it looked at: the coarser first, for there are few of them, and they are of use to many. */
  function hear({buffer, count}) {
    const told = new Uint32Array(buffer.getMappedRange());
    let all = 0;
    lacking = 0;
    for (const own of lacked) own.length = 0;
    for (let word = 0; word < told.length; word++) {
      let left = told[word];
      while (left) {
        const own = 32 * word + bits(left & -left);
        left &= left - 1;
        if (own >= hangs.length) continue;
        let which = own;
        while (torn[which] && above[which] !== which) which = above[which];
        all++;
        if (seen[which] < count) seen[which] = count;
        if (hangs[which] !== NOBODY || torn[which]) continue;
        const some = lacked[level[which]];
        // Several that are torn may have the same one in their stead.
        if (which !== own && some.includes(which)) continue;
        some.push(which);
        lacking++;
      }
    }
    // Another place, and not the same one that is looked at as finely as it was not before.
    const turned = lacking > NEW * all && !elsewhere;
    if (turned && (heard > since || !heard)) moved = 2;
    elsewhere = lacking > (elsewhere ? SAME : NEW) * all;
    // Another place: what was asked for before and is not looked at there would only stand in the way.
    if (elsewhere) for (const which of source.forget?.(which => seen[which] >= count, turned) ?? []) { coming[which] = 0; away--; }
    // They may come back in another order than they went.
    if (count >= heard) [looked, heard] = [all, count];
    for (let own = lacked.length - 1; own >= 0; own--) for (const which of lacked[own]) {
      if (away + waits.length >= coming_) return;
      if (!coming[which]) ask(which);
    }
  }

  /**
   * Where there is no room for all that is looked at, all of it is looked at as much more coarsely as that takes; and where there is, as much
   * more finely again. Half as fine, a picture has a quarter of the pages; but not all by the same step, and so as fine as it was too much
   * it is not told again for a while, twice as long each time, as long as about as many are looked at.
   */
  function makeRoom(count) {
    // The last page of each picture has its square for good.
    const share = looked / Math.max(squares.length - pictures.length, 1), full = heard > since && share > FULL;
    // At another place it stays so until all of it has been there for a while.
    if (elsewhere) rests = count + TRIED;
    const tried = count - Math.max(since, rests) > TRIED;
    if (full && finer < COARSEST) crowded = true;
    if (tried && calm === null) [calm, good] = [looked, crowded ? good : finer];
    if (calm !== null && Math.abs(looked - calm) > calm / 4 + 16) [least, calm, patience, good] = [FINEST, looked, TRIED, 0];
    if (count - since > patience) least = FINEST;
    let next = finer;
    if (moved && heard > since) {
      // Another place: how many pages it has is known by the first frame that looks at it, and about how many there are if it is told more
      // coarsely or more finely; and by the next one whether that is so.
      const [much, few] = --moved ? [(FULL + GOOD) / 2, ROOMY] : [FULL, ROOMY / 2];
      [least, patience, good] = [share > FULL ? 1.1 * finer : FINEST, 4 * TRIED, 0];
      if (share > much || share < few) next = finer * Math.sqrt(share / GOOD);
    } else if (crowded && (full || tried)) {
      patience = Math.min(2 * patience, PATIENCE);
      if (good > finer) least = next = good;
      else [least, next] = [1.1 * finer, finer * Math.sqrt(Math.max(share, 1.2 * GOOD) / GOOD)];
    } else if (tried && finer > FINEST) {
      // As finely as can be where there seems to be room for that, so that a place is seen the same whichever way one came.
      const there = share * (finer / FINEST) ** 2 < FULL ? FINEST : share < ROOMY ? finer * Math.sqrt(share / GOOD) : finer;
      next = Math.min(Math.max(there, least), finer);
    }
    next = Math.fround(Math.min(Math.max(next, FINEST), COARSEST));
    if (next <= finer && next > 0.95 * finer && (next > FINEST || next === finer)) return;
    [finer, since, calm] = [next, count, null];
  }

  /** The squares that are free, or that nobody has looked at for a while, those first that are of the least use: each as a number that is less the longer that is. */
  function freeOf() {
    let many = 0;
    for (let square = 0; square < squares.length; square++) {
      const own = squares[square];
      if (own === NOBODY || isIdle(own, HANGS)) idle[many++] = (own === NOBODY ? 0 : seen[own] + 1) * squares.length + square;
    }
    return idle.subarray(0, many).sort();
  }

  return {
    pictures, lost,
    get finer() { return finer; },
    get crowded() { return crowded; },
    told: () => ({hanging: squares.reduce((sum, own) => sum + (own !== NOBODY), 0), waiting: away + waits.length, lacking, coarser: finer / FINEST}),
    /** Hangs what has come: some pages at once are opened by a program, laid out by another one, and copied from there to their squares. */
    hang(encoder, common, count) {
      frame = count;
      for (const look of looks) if (look.state === 'written') {
        // The frame that wrote it is on its way by now.
        look.state = 'mapped';
        look.buffer.mapAsync(GPUMapMode.READ).then(() => { hear(look); look.buffer.unmap(); look.state = 'free'; }, () => {});
      }
      const to = [];
      let at = table.length, free = null, taken = 0;
      crowded = false;
      const most = elsewhere || !heard ? hang.most : hang.most * CALM;
      while (waits.length && to.length < most) {
        const [which, page] = waits[0], ends = at + page.length / 4;
        // Nobody has looked at it since it was asked for, or since all is told more coarsely: another one is of more use.
        if (isIdle(which, KEPT) || heard > since && seen[which] <= since) {
          coming[which] = 0;
          waits.shift();
          continue;
        }
        if (ends > hang.words) break;
        free ??= freeOf();
        if (taken === free.length) { crowded = true; break; }
        const square = free[taken++] % squares.length;
        waits.shift();
        const old = squares[square];
        if (old !== NOBODY) hangs[old] = NOBODY;
        squares[square] = which;
        hangs[which] = square;
        coming[which] = 0;
        seen[which] = Math.max(seen[which], count);
        loaded.set(page, 4 * at);
        table.set([at, ends, which, told(square), old], hang.table * to.length);
        at = ends;
        to.push(square);
      }
      makeRoom(count);
      if (!to.length) return;
      // One that begins nowhere comes last.
      table.fill(0, hang.table * to.length, hang.table * (to.length + 1));
      device.queue.writeBuffer(arrived, 0, load, 0, at);
      for (let first = 0; first < to.length; first += hang.together) {
        const some = to.slice(first, first + hang.together), pass = encoder.beginComputePass({label: 'pictures, hang'});
        pass.setBindGroup(0, common);
        pass.setPipeline(wall.open.pipeline);
        pass.setBindGroup(1, turns[first / hang.together]);
        pass.dispatchWorkgroups(Math.ceil(some.length * hang.rows / hang.by));
        pass.setPipeline(wall.lay.pipeline);
        pass.setBindGroup(1, lay);
        pass.dispatchWorkgroups(...hang.groups, some.length);
        pass.end();
        some.forEach((square, k) => {
          const own = square % ACROSS ** 2, x = own % ACROSS, y = Math.floor(own / ACROSS), layer = Math.floor(square / ACROSS ** 2);
          for (const {sheet, at, row, wide} of how.parts) encoder.copyBufferToTexture({buffer: wall.laid, offset: k * how.bytes + at, bytesPerRow: row},
            {texture: wall.sheets[sheet], origin: [x * wide, y * wide, layer]}, [wide, wide]);
        });
      }
    },
    /** What this frame looks at is sent back, if one of those that carry it is here. */
    look(encoder, count) {
      const own = looks.find(({state}) => state === 'free');
      if (own) {
        encoder.copyBufferToBuffer(wall.asked, 0, own.buffer, 0, wall.asked.size);
        own.count = count;
        own.state = 'written';
      }
      // Until one is, it says what all frames looked at meanwhile, but none that looked more finely or less.
      if (own || since === count) encoder.clearBuffer(wall.asked);
    },
    dispose() {
      gone = true;
      waits.length = 0;
      for (const own of [arrived, planes, ...firsts]) own.destroy();
      for (const {buffer} of looks) buffer.destroy();
    },
  };
}
