/**
 * The pictures that lie on surfaces, as far as somebody looks at them. A frame says which of their pages it looks at; those are read and
 * opened beside it, hung where the next frames find them, and taken down again for others when nobody has looked at them for a while.
 * The native twin of this is `crates/clusters-gpu/src/pictures.rs`, and what cuts them into pages `crates/clusters/src/pictures.rs`.
 */
const MAGIC = 0x53434950, EDITION = 1, HEAD = 8, PICTURE = 5, OWN = 7, SMALL = 6, LARGEST = 1 << 15;
/** What there is beyond the sides of a picture, by the number that a file has for it. */
const BEYOND = ['again', 'mirrored', 'last'];
/** How many are on their way at once at the most, and for how many frames one is of use that nobody looks at. */
const COMING = 128, KEPT = 24;
/** How much finer than a pixel is wide they are looked at, as a share of it, while there is room for all pages of it, and how much coarser at the most where there is not. */
const FINEST = 0.4, COARSEST = 8;
/** How many of the squares may be looked at in one frame; how many should be, whenever it is told how fine all is; and when there is room for more. The others are for what comes and what goes. */
const FULL = 0.9, GOOD = 0.75, ROOMY = 0.6;
/** For how many frames it stays as fine as it is: what a frame looks at is known some frames later. */
const TRIED = 30;
const NOBODY = 0xffffffff;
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

/** A page of the file, as texels. */
const PAGE = [432, 144];
/** How many threads read and open pages beside the one that draws, at the most. Pages that lie no further apart in a file than so many bytes are read at once, a few at a time. */
const HANDS = 4, APART = 1 << 14, AT_ONCE = 8;
/**
 * What such a thread does: it gives back the texels themselves. What a browser has opened for a picture gets into a texture by way of the
 * thread that draws, and takes it a third of a millisecond each time; bytes are only copied.
 */
const HAND = `let paper = null;
onmessage = async ({data: {from, bytes, begins, ends, pages}}) => {
  const fail = (id, error) => postMessage({id, failed: String(error?.message ?? error)});
  try {
    if (typeof from === 'string') {
      const answer = await fetch(from, {headers: {Range: 'bytes=' + begins + '-' + (ends - 1)}});
      if (answer.status !== 206) throw new Error(from + ' is not to be had (' + answer.status + ')');
      bytes = await answer.arrayBuffer();
    } else if (from) bytes = await from.slice(begins, ends).arrayBuffer();
  } catch (error) { for (const [id] of pages) fail(id, error); return; }
  for (const [id, at, many] of pages) try {
    if (at + many > begins + bytes.byteLength) throw new Error('it is cut short');
    const page = await createImageBitmap(new Blob([new Uint8Array(bytes, at - begins, many)]), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'}), {width, height} = page;
    if (paper?.canvas.width !== width || paper.canvas.height !== height) paper = new OffscreenCanvas(width, height).getContext('2d', {alpha: false, willReadFrequently: true});
    paper.drawImage(page, 0, 0);
    page.close();
    const {buffer} = paper.getImageData(0, 0, width, height).data;
    postMessage({id, size: [width, height], page: buffer}, [buffer]);
  } catch (error) { fail(id, error); }
};`;
let hands = null, asked = 0;
/** The threads, or none where there can be none. All files share them. */
function handsOf() {
  if (hands) return hands;
  hands = [];
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof document === 'undefined') return hands;
  try {
    const address = URL.createObjectURL(new Blob([HAND], {type: 'text/javascript'})), many = Math.max(1, Math.min(HANDS, (navigator.hardwareConcurrency ?? 2) - 1));
    hands = Array.from({length: many}, () => {
      const own = {thread: new Worker(address), waits: new Map()};
      own.thread.onmessage = ({data: {id, size, page, failed}}) => {
        const {good, bad} = own.waits.get(id);
        own.waits.delete(id);
        if (failed !== undefined) bad(new Error(failed));
        else if (size[0] !== PAGE[0] || size[1] !== PAGE[1]) bad(new Error(`it is ${size.join(' by ')} texels, and not ${PAGE.join(' by ')}`));
        else good(page);
      };
      // A page may be told to have no threads of this kind: then it opens its pictures itself.
      own.thread.onerror = event => {
        event.preventDefault?.();
        hands = [];
        for (const {otherwise} of own.waits.values()) otherwise();
        own.waits.clear();
      };
      return own;
    });
  } catch { hands = []; }
  return hands;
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
      page(which) { const k = begins.findIndex((_, i) => which < begins[i + 1]); return all[k].page(which - begins[k]); }};
  }
  const {part, own = () => null} = typeof from === 'function' ? {part: from} : from instanceof Blob ? {part: (a, b) => from.slice(a, b).arrayBuffer(), own: () => from}
    : from instanceof ArrayBuffer || ArrayBuffer.isView(from) ? {part: async (a, b) => new Uint8Array(from.buffer ?? from, from.byteOffset ?? 0, from.byteLength).slice(a, b).buffer} : partsOf(from);
  const {long} = indexOf(new Uint8Array(await part(0, 4 * HEAD))), index = indexOf(new Uint8Array(await part(0, long)));
  if (!index.pictures) throw new TypeError('Pictures: the file ends before it should');
  /** Here, where there is no thread for it. */
  async function open(which) {
    const [at, many] = index.pages[which], bytes = await part(at, at + many);
    if (bytes.byteLength !== many) throw new Error(`Pictures: page ${which} is cut short`);
    return createImageBitmap(new Blob([bytes]), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
  }
  let wanted = [];
  /** All that was asked for at once: what lies side by side in the file goes together to the thread that has the least to do. */
  function send() {
    const all = wanted.sort((a, b) => a.at - b.at);
    wanted = [];
    for (let k = 0; k < all.length;) {
      const first = k, begins = all[k].at;
      let ends = begins + all[k].many;
      while (++k < all.length && k - first < AT_ONCE && all[k].at - ends <= APART) ends = Math.max(ends, all[k].at + all[k].many);
      const some = all.slice(first, k), there = handsOf();
      if (!there.length) { for (const {otherwise} of some) otherwise(); continue; }
      const hand = there.reduce((a, b) => b.waits.size < a.waits.size ? b : a), pages = some.map(({at, many, ...own}) => { hand.waits.set(++asked, own); return [asked, at, many]; });
      if (own()) hand.thread.postMessage({from: own(), begins, ends, pages});
      else part(begins, ends).then(bytes => hand.thread.postMessage({bytes, begins, ends, pages}), error => { for (const [id] of pages) { hand.waits.get(id)?.bad(error); hand.waits.delete(id); } });
    }
  }
  return {
    pictures: index.pictures,
    page: which => handsOf().length ? new Promise((good, bad) => {
      if (!wanted.length) queueMicrotask(send);
      const [at, many] = index.pages[which];
      wanted.push({at, many, good, bad, otherwise: () => open(which).then(good, bad)});
    }) : open(which),
  };
}

/** What a matter says of its picture: which page is its first one; the sides as powers of two, what is beyond them, and that there is one; and its mean. */
export const toldOf = ({first, sides: [wide, high], beyond, mean}) => [first, wide | high << 4 | BEYOND.indexOf(beyond[0]) << 8 | BEYOND.indexOf(beyond[1]) << 10 | 1 << 16,
  mean.reduce((all, x, k) => all + x * 2 ** (8 * k), 0)];

/**
 * Hangs the pages of `source` (`{pictures, page(which)}`) on `squares` squares. `wall` has what they are hung with: the program that lays
 * them out and what it is given, the buffer that it writes, the sheets, and the buffers that say where each page hangs and which are asked
 * for.
 */
export function createGallery(device, {hang, wall, squares: many, source}) {
  const usage = GPUTextureUsage, {pictures} = source, level = [], corner = [], above = [];
  // On which of the four squares of a layer a page may hang: they are next to one another as the pages are in the picture. So it is looked up
  // by the same numbers wherever that is, and is the same to the last bit.
  // And which page has the same places half as fine: where one is not to be had, that one is of use in its stead.
  pictures.forEach(({pages, large, first}, k) => {
    const begins = pages.flatMap(({level: own, at: [x, y]}, which) => x || y ? [] : [first + which]), wide = own => pages.findLast(page => page.level === own).at[0] + 1;
    const across = Array.from({length: large + 1}, (_, own) => wide(own));
    for (const {level: own, at: [x, y]} of pages) {
      level.push(own);
      corner.push(own === large ? k & 3 : x & 1 | (y & 1) << 1);
      above.push(own + 1 < large ? begins[own + 1] + (y >> 1) * across[own + 1] + (x >> 1) : first + pages.length - 1);
    }
  });
  const hangs = new Uint32Array(level.length).fill(NOBODY), seen = new Uint32Array(level.length), coming = new Uint8Array(level.length), torn = new Uint8Array(level.length);
  const squares = new Uint32Array(Math.ceil(many / 4) * 4).fill(NOBODY), lost = [], waits = [];
  const arrived = device.createTexture({label: 'arrived', size: [hang.wide, hang.high * hang.most], format: 'rgba8unorm', usage: usage.TEXTURE_BINDING | usage.COPY_DST | usage.RENDER_ATTACHMENT});
  const group = device.createBindGroup({label: 'hang', layout: wall.layout, entries: [{binding: 0, resource: arrived.createView()}, {binding: 1, resource: {buffer: wall.laid}}]});
  const looks = Array.from({length: 3}, () => ({buffer: device.createBuffer({label: 'what is looked at', size: wall.asked.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST}), state: 'free', count: 0}));
  // How many pages the last frame looked at of which that is known, and which one that was.
  let away = 0, lacking = 0, looked = 0, heard = 0, crowded = false, finer = FINEST, since = 0, gone = false;

  const isIdle = (which, count) => seen[which] + KEPT < count;
  function ask(which) {
    coming[which] = 1;
    away++;
    Promise.resolve().then(() => source.page(which)).then(page => {
      if (gone) return page.close?.();
      const size = page.close ? [page.width, page.height] : page.byteLength === 4 * hang.wide * hang.high ? [hang.wide, hang.high] : [];
      if (size[0] !== hang.wide || size[1] !== hang.high) throw new Error(`it is ${size.join(' by ')} texels, and not ${hang.wide} by ${hang.high}`);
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
    const told = new Uint32Array(buffer.getMappedRange()), lacked = new Set();
    let all = 0;
    told.forEach((left, word) => {
      while (left) {
        let which = 32 * word + bits(left & -left);
        left &= left - 1;
        if (which >= hangs.length) continue;
        while (torn[which] && above[which] !== which) which = above[which];
        all++;
        seen[which] = Math.max(seen[which], count);
        if (hangs[which] === NOBODY && !torn[which]) lacked.add(which);
      }
    });
    lacking = lacked.size;
    // They may come back in another order than they went.
    if (count >= heard) [looked, heard] = [all, count];
    const wanted = [...lacked].sort((a, b) => level[b] - level[a] || a - b);
    for (const which of wanted) {
      if (away + waits.length >= COMING) break;
      if (!coming[which]) ask(which);
    }
  }

  /**
   * Where there is no room for all that is looked at, all of it is looked at as much more coarsely as that takes; and where there is, as much
   * more finely again. Half as fine, a picture has a quarter of the pages.
   */
  function makeRoom(count) {
    const share = looked / squares.length;
    if (heard > since && share > FULL && finer < COARSEST) crowded = true;
    else if (!(count - since > TRIED && (crowded || share < ROOMY && finer > FINEST))) return;
    finer = Math.fround(Math.min(Math.max(finer * Math.sqrt(Math.max(share, crowded ? 1.2 * GOOD : 0) / GOOD), FINEST), COARSEST));
    since = count;
  }

  return {
    pictures, lost,
    get finer() { return finer; },
    get crowded() { return crowded; },
    told: () => ({hanging: squares.reduce((sum, own) => sum + (own !== NOBODY), 0), waiting: away + waits.length, lacking, coarser: finer / FINEST}),
    /** Hangs what has come: into a texture, laid out by a program, and from there to squares that are free or that nobody has looked at for a while. */
    hang(encoder, common, count) {
      for (const look of looks) if (look.state === 'written') {
        // The frame that wrote it is on its way by now.
        look.state = 'mapped';
        look.buffer.mapAsync(GPUMapMode.READ).then(() => { hear(look); look.buffer.unmap(); look.state = 'free'; }, () => {});
      }
      const to = [];
      crowded = false;
      for (let left = waits.length; left > 0 && to.length < hang.most; left--) {
        const [which, page] = waits.shift();
        // Nobody has looked at it since it was asked for, or since all is told more coarsely: another one is of more use.
        if (isIdle(which, count) || heard > since && seen[which] <= since) {
          coming[which] = 0;
          page.close?.();
          continue;
        }
        let square = corner[which], least = Infinity;
        for (let k = corner[which]; k < squares.length; k += 4) {
          const last = squares[k] === NOBODY ? 0 : seen[squares[k]];
          if (last < least) [square, least] = [k, last];
        }
        const old = squares[square];
        if (old !== NOBODY && !isIdle(old, count)) {
          waits.push([which, page]);
          crowded = true;
          continue;
        }
        if (old !== NOBODY) {
          hangs[old] = NOBODY;
          device.queue.writeBuffer(wall.leaves, 4 * old, new Uint32Array(1));
        }
        squares[square] = which;
        hangs[which] = square;
        coming[which] = 0;
        seen[which] = Math.max(seen[which], count);
        device.queue.writeBuffer(wall.leaves, 4 * which, new Uint32Array([square + 1]));
        const origin = [0, to.length * hang.high], size = [hang.wide, hang.high];
        if (page.close) {
          device.queue.copyExternalImageToTexture({source: page}, {texture: arrived, origin}, size);
          page.close();
        } else device.queue.writeTexture({texture: arrived, origin}, page, {bytesPerRow: 4 * hang.wide}, size);
        to.push(square);
      }
      makeRoom(count);
      if (!to.length) return;
      const pass = encoder.beginComputePass({label: 'pictures, hang'});
      pass.setPipeline(wall.pipeline);
      pass.setBindGroup(0, common);
      pass.setBindGroup(1, group);
      pass.dispatchWorkgroups(...hang.groups, to.length);
      pass.end();
      to.forEach((square, k) => {
        for (const {sheet, level: mipLevel, at, row, wide} of hang.parts) encoder.copyBufferToTexture({buffer: wall.laid, offset: k * hang.bytes + at, bytesPerRow: row},
          {texture: wall.sheets[sheet], mipLevel, origin: [square % 2 * wide, (square >> 1) % 2 * wide, square >> 2]}, [wide, wide]);
      });
    },
    /** What this frame looks at is sent back, if one of those that carry it is here. */
    look(encoder, count) {
      const own = looks.find(({state}) => state === 'free');
      if (!own) return;
      encoder.copyBufferToBuffer(wall.asked, 0, own.buffer, 0, wall.asked.size);
      encoder.clearBuffer(wall.asked);
      own.count = count;
      own.state = 'written';
    },
    dispose() {
      gone = true;
      for (const [, page] of waits.splice(0)) page.close?.();
      arrived.destroy();
      for (const {buffer} of looks) buffer.destroy();
    },
  };
}
