// Writes `crates/clusters/gpu/frame.json`: what happens in a frame, as data that whoever has a graphics processor carries out.
// It says which buffers there are and what they begin with, which programs, and what each is given, in order. And writes the
// same, with the programs, as the module that a page has of it: `web/src/virtual-geometry-program.js`.
//
//   node scripts/virtual-geometry-frame.mjs [--check]
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

/** How many steps down a tree there is a place for, and how often what a group left to others is taken up. */
const DEEPEST = 12, TIMES = 2;
/** Where a binding may begin. */
const APART = 256;
/**
 * In how many tiles the screen is cut for the light that goes on, as near as whole pixels allow: each is seven pixels wide where 1920 × 1080
 * are drawn, and four where 1280 × 720 are.
 */
const WAYS = 46000;
/** For how many frames after it last moved a thing has its shadow apart from that of what stands. `pages.wgsl` has the same. */
const REST = 30;
/** In how many blocks at the most, whose pixels find out together how much of each lamp gets there, and how many pixels wide they are at the least. */
const BLOCKS = {most: 8192, least: 8};
/**
 * What only some surfaces have, a picture or bones, and what takes its time in a program at each pixel, whether there is any of it there or not. Where a drawing may have
 * some of it the pixels are sorted by it, in tiles of so many pixels on each side: those of each sort are lit by a program that was made with what they
 * have, and with nothing else. `sorts.wgsl` has the same.
 */
const SORTS = {wide: 64, of: ['PICTURES']};

const lists = [['nodes, even steps', 'nodes'], ['nodes, odd steps', 'nodes'], ['nodes, later', 'nodes'],
  ['clusters', 'clusters'], ['clusters, later', 'clusters']];
/** Those that are drawn are told in full, in a list of their own. */
const drawn = [['drawn', 'visible'], ['drawn, later', 'visible']];
const tallies = {};
const tally = (buffer, words) => {
  const held = tallies[buffer] ??= [];
  held.push(words);
  return {buffer, offset: (held.length - 1) * APART, size: 32};
};
const room = name => ({room: name});
/**
 * `x`, `y` and `z` of a dispatch, how many there are, where they are and how many there is room for, whether it is late, and whether
 * nobody comes after it.
 */
const count = (buffer, name, {groups = [0, 1, 1], late = 0, last = 0} = {}) =>
  tally(buffer, [...groups, 0, name ? {first: name} : 0, name ? room(name) : 0, late, last]);

const passes = [];
const steps = late => {
  // Those of even steps are in one buffer and those of odd ones in another, for none may be read and written at once.
  const name = k => k % 2 ? 'nodes, odd steps' : 'nodes, even steps', where = k => k % 2 ? 'odd' : 'even';
  const from = late ? 1 : 0;
  return Array.from({length: TIMES + 1}, (_, k) => count(where(k + from), name(k + from), {last: Number(k + from === TIMES - 1)}));
};
const clusters = count('clusters', 'clusters');
const off = {nodes: count('later nodes', 'nodes, later'), clusters: count('later clusters', 'clusters, later'),
  never: count('never', null, {groups: [0, 0, 0], late: 1})};
const chosen = ['drawn', 'drawn, later'].map(name => count('chosen', name, {groups: [64, 0, 1]}));
const drawing = [0, 1].map(() => tally('drawing', [0, 1, 0, 0, 0, 0, room('triangles'), 0]));
const early = steps(false), again = [off.nodes, ...steps(true).slice(0, -1)];
// The shadow goes down the same trees, with counts of its own, in the lists that the eye has done with.
const castSteps = Array.from({length: TIMES + 1}, (_, k) => count(k % 2 ? 'cast, odd' : 'cast, even', k % 2 ? 'nodes, odd steps' : 'nodes, even steps', {last: Number(k === TIMES - 1)}));
const castClusters = count('cast, clusters', 'clusters'), casting = tally('casting', [64, 0, 1, 0, 0, room('casts'), 0, 0]);
// So does the light that goes on from one surface to another.
const nearSteps = Array.from({length: TIMES + 1}, (_, k) => count(k % 2 ? 'near, odd' : 'near, even', k % 2 ? 'nodes, odd steps' : 'nodes, even steps', {last: Number(k === TIMES - 1)}));
const nearClusters = count('near, clusters', 'clusters'), lumps = tally('lumps', [0, 1, 1, 0, 0, room('near'), 0, 0]), met = tally('met', [0, 1, 1, 0, 0, 65536, 0, 0]), near = {buffer: 'near'}, nearNext = {buffer: 'near', next: true}, glow = {buffer: 'glow'}, cells = {buffer: 'cells'}, matters = {buffer: 'matters'};
const freshPages = tally('fresh pages', [64, 0, 1, 0, 0, room('pages'), 0, 0]), parts = tally('parted pages', [64, 0, 1, 0, 0, room('moving'), 0, 0]), aside = {buffer: 'aside'}, book = {buffer: 'book'}, pages = {buffer: 'pages'}, casts = {buffer: 'casts'}, atlas = {buffer: 'atlas'}, lamps = {buffer: 'lamps'};
// How many tiles have pixels of each sort, as a draw is told: two triangles for each.
for (let k = 0; k < 2 ** SORTS.of.length; k++) tally('sorts', [6, 0, 0, 0, 0, 0, 0, 0]);
const sorted = {counts: 'sorts', tiles: 'sorted'};
const lists_ = {buffer: 'lists'}, pyramid = {buffer: 'pyramid'}, corners = {buffer: 'corners'};
const fronts = {buffer: 'fronts'}, drawn_ = {buffer: 'drawn'};
const earlyCorners = {buffer:'corners, early'};
const canonicalRank = count('canonical rank', null), canonicalDispatch = count('canonical dispatch', null), canonicalReport = count('canonical report', null);
const rank = {buffer:'canonical rows'}, offsets = {buffer:'canonical offsets'}, bases = {buffer:'canonical bases'}, admission = {buffer:'canonical admission'};
const rankBinds = {0:drawn_,1:earlyCorners,2:rank,3:offsets,4:bases,5:drawing[0],6:admission};
const winner = {buffer:'canonical winners'}, depth = {texture:'depth'}, visibility = {texture:'seen'};
const rankStep = (program,extra) => ({program,...extra,binds:rankBinds});
const tieDraw = (name,k,only) => ({name,...only&&{if:only},render:{program:'canonical_tie',indirect:drawing[k],indices:k?corners:earlyCorners,binds:{0:drawn_,1:fronts,2:depth,3:winner,4:canonicalReport},color:[],depth:'depth',readOnly:true,load:true}});

// The pictures that lie on surfaces: where each of their pages hangs, and the sheets that they hang on.
const hung = {11: {buffer: 'leaves'}, 12: {sheet: 'colors'}, 13: {sheet: 'leans'}, 14: {sheet: 'grains'}, 15: {sheet: 'hollows'}, 16: {sampler: 'levels'}};

// The bindings of a program are those of its second group: `now`, `next`, `found`, `later` are what `cull.wgsl` calls them.
const descend = (held, found, later) => held.slice(0, -1).map((now, step) => ({
  program: 'descend', indirect: now, binds: {0: lists_, 1: now, 2: held[step + 1], 3: found, 4: later, 5: pyramid}}));
const choose = (now, next, later) => ({program: 'choose', indirect: now, binds: {0: lists_, 1: now, 2: next, 4: later, 5: pyramid, 7: drawn_}});
// How many vertices that bones carry are drawn, at once and later.
const load = tally('borne', [0, 0, 0, 0, 0, room('borne'), 0, 0]);
const sift = k => ({program: 'sift', indirect: chosen[k], binds: {0: drawn_, 1: chosen[k], 2: drawing[k], 3: k ? corners : earlyCorners, 4: fronts, 5: load}});
const draw = (name, k) => ({name, render: {program: 'draw', indirect: drawing[k], indices: k ? corners : earlyCorners, binds: {0: drawn_, 1: fronts},
  color: ['seen'], depth: 'depth', load: k > 0}});
const levels = name => ({name, compute: [
  {program: 'fine', times: 'pixels', by: 32, binds: {0: {texture: 'depth'}, 1: pyramid}},
  {program: 'coarse', times: 'pixels', by: 1024, binds: {1: pyramid}}]});

/** What is looked at of the frame before, and how a shadow was then. */
const seen = {3: {texture: 'steady', before: true}, 4: {sampler: 'smooth'}, 5: {texture: 'lit'}, 6: {texture: 'lit', before: true}, 9: {buffer: 'eye'}};
passes.push(
  {name: 'choose', compute: [
    {program: 'stand', times: 'things', by: 64, binds: {0: lists_, 2: early[0], 4: off.nodes, 5: pyramid, 6: fronts}},
    ...descend(early, clusters, off.nodes), choose(clusters, chosen[0], off.clusters), sift(0)]},
  {name:'visibility, prepare ranks',if:'dense',compute:[{program:'rank_args',groups:[1],binds:{0:drawing[0],1:canonicalRank}}]},
  {name:'visibility, clear ranks',if:'dense',compute:[rankStep('reset_ranks',{times:'ranks',by:128})]},
  {name:'visibility, gather ranks',if:'dense',compute:[rankStep('gather',{indirect:canonicalRank})]},
  {name:'visibility, prefix tiles',if:'dense',compute:[rankStep('prefix_tiles',{times:'ranks',by:256})]},
  {name:'visibility, prefix blocks',if:'dense',compute:[rankStep('prefix_blocks',{groups:[1]})]},
  {name:'visibility, emit ranks',if:'dense',compute:[rankStep('emit',{times:'ranks',by:128})]},
  draw('draw', 0),
  levels('pyramid'),
  {name: 'choose, later', compute: [
    ...descend(again, off.clusters, off.never), choose(off.clusters, chosen[1], off.never), sift(1)]},
  draw('draw, later', 1),
  {name:'visibility, dispatch',compute:[
    {program:'tie_args',if:'dense',groups:[1],binds:{0:drawing[1],1:canonicalDispatch}},
    {program:'tie_args_all',if:'replay',groups:[1],binds:{0:drawing[1],1:canonicalDispatch}}]},
  {name:'visibility, seed',compute:[{program:'seed_visibility',indirect:canonicalDispatch,binds:{0:visibility,1:winner}}]},
  tieDraw('visibility, first ties',0,'replay'),
  tieDraw('visibility, late ties',1),
  {name:'visibility, finish',compute:[{program:'finish_visibility',indirect:canonicalDispatch,binds:{1:winner,2:visibility}}]},

  levels('pyramid, later'),
  {name: 'pictures, ask', if: 'dressed', compute: [{program: 'ask', times: 'pixels', by: 32, binds: {0: drawn_, 1: {texture: 'seen'}, 2: matters, 3: {buffer: 'asked'}, 4: fronts}}]},
  {name: 'shadow, pages', compute: [
    {program: 'share_lamps', groups: [54], if: 'lamps', binds: {0: lamps}},
    {program: 'wipe', groups: [192], binds: {0: book, 3: freshPages}},
    {program: 'wipe_lamps', times: 'lamps', each: 2496, by: 256, binds: {0: book, 4: lamps}},
    {program: 'rouse', times: 'things', by: 64, if: 'restless', binds: {0: book}},
    {program: 'stir', times: 'things', by: 64, high: 12, if: 'restless', binds: {0: book}},
    {program: 'stir_lamps', times: 'things', by: 64, high: 'lamps', if: 'restless', binds: {0: book, 4: lamps}},
    {program: 'want', times: 'pixels', by: 8, if: 'every', binds: {0: book, 2: {texture: 'depth'}}},
    {program: 'want', times: 'pixels', by: 32, if: 'some', binds: {0: book, 2: {texture: 'depth'}}},
    {program: 'want_lamps', times: 'pixels', by: 8, if: 'each', binds: {0: book, 2: {texture: 'depth'}, 4: lamps}},
    {program: 'want_lamps', times: 'pixels', by: 32, if: 'one', binds: {0: book, 2: {texture: 'depth'}, 4: lamps}},
    {program: 'keep', groups: [64], binds: {0: book, 1: pages, 3: freshPages, 4: lamps}},
    {program: 'take', groups: [24], binds: {0: book, 1: pages, 3: freshPages, 4: lamps}},
    {program: 'take_lamps', times: 'lamps', each: 396, by: 64, binds: {0: book, 1: pages, 3: freshPages, 4: lamps}},
    {program: 'part', groups: [64], if: 'restless', binds: {0: book, 1: pages, 3: freshPages, 4: lamps, 5: aside, 6: parts}}]},
  {name: 'shadow, choose', compute: [
    {program: 'stand_cast', times: 'things', by: 64, high: 12, binds: {0: lists_, 2: castSteps[0], 4: book, 6: lamps}},
    {program: 'stand_lamps', times: 'things', by: 64, high: 'lamps', binds: {0: lists_, 2: castSteps[0], 4: book, 6: lamps}},
    ...castSteps.slice(0, -1).map((now, step) => ({program: 'descend_cast', indirect: now, binds: {0: lists_, 1: now, 2: castSteps[step + 1], 3: castClusters, 4: book, 6: lamps}})),
    {program: 'choose_cast', indirect: castClusters, binds: {0: lists_, 1: castClusters, 2: casting, 4: book, 5: casts, 6: lamps}}]},
  {name: 'shadow, draw', compute: [
    {program: 'scrub', indirect: freshPages, binds: {2: pages, 3: atlas}},
    {program: 'burn', indirect: casting, binds: {0: casts, 1: casting, 3: atlas, 5: aside}},
    {program: 'lay', indirect: freshPages, binds: {2: pages, 3: atlas, 4: {sheet: 'shadows'}}},
    {program: 'lay_over', indirect: parts, if: 'restless', binds: {2: pages, 3: atlas, 4: {sheet: 'shadows'}, 5: aside}}]},
  {name: 'near, choose', if: 'near', compute: [
    {program: 'begin_near', groups: [925], binds: {4: nearNext}},
    {program: 'stand_near', times: 'things', by: 64, binds: {0: lists_, 2: nearSteps[0], 4: nearNext}},
    ...nearSteps.slice(0, -1).map((now, step) => ({program: 'descend_near', indirect: now, binds: {0: lists_, 1: now, 2: nearSteps[step + 1], 3: nearClusters, 4: nearNext}})),
    {program: 'choose_near', indirect: nearClusters, binds: {0: lists_, 1: nearClusters, 2: lumps, 4: nearNext}}]},
  // A part of them in a frame: the world that light meets meanwhile is the one before.
  {name: 'near, unfold', if: 'unfold', compute: [{program: 'unfold', times: 'lumps', binds: {0: nearNext, 1: lumps, 2: matters, 3: hung[11]}}]},
  {name: 'light, follow', if: 'bounced', compute: [
    {program: 'leave', times: 'tiles', by: 8, binds: {0: drawn_, 1: {texture: 'seen'}, 2: {texture: 'depth'}, 3: glow, 4: cells, 5: fronts}},
    {program: 'set_walks', times: 'tiles', by: [8, 4], binds: {0: near, 4: glow, 5: cells}},
    {program: 'follow', groups: [64], binds: {0: near, 4: glow, 5: cells, 6: met}},
    {program: 'back', indirect: met, binds: {0: near, 1: book, 2: {sheet: 'shadows'}, 3: lamps, 4: glow, 5: cells, 6: hung[12], 7: hung[16]}},
    {program: 'settle_cells', groups: [2048], binds: {4: glow, 5: cells}},
    {program: 'settle_guides', groups: [16384], binds: {4: glow, 5: cells}}]},
  {name: 'light, settle', if: 'bounced', compute: ['go_on_from', 'smooth_one', 'smooth_two', 'smooth_four'].map(program => ({program, times: 'tiles', by: 8,
    binds: {0: glow, ...program === 'smooth_four' && {1: {texture: 'known'}}}}))},
  {name: 'reflect', if: 'mirrored', compute: [
    {program: 'glance', times: 'pixels', by: [32, 16], binds: {0: drawn_, 1: {texture: 'seen'}, 3: matters, 4: fronts, 5: near, 8: {texture: 'glint'}, 9: {texture: 'glint_way'}, 10: {texture: 'glossy'}, 11: {texture: 'glossy', before: true}, 12: {texture: 'glint_way', before: true}}},
    {program: 'shine', times: 'pixels', by: 16, binds: {0: near, 1: book, 2: {sheet: 'shadows'}, 3: lamps, 5: cells, 6: hung[12], 7: hung[16], 8: {texture: 'glint'}, 9: {texture: 'glint_way'}, 10: {texture: 'glossy'}}}]},
  {name: 'sort', if: 'sorted', compute: [{program: 'sort', times: 'pixels', by: SORTS.wide, binds: {0: drawn_, 1: {texture: 'seen'}, 2: matters, 3: {buffer: sorted.counts}, 4: {buffer: sorted.tiles}}}]},
  {name: 'shade', render: {program: 'shade', corners: 3, sorted, binds: {...hung, 0: drawn_, 1: {texture: 'seen'}, 2: {buffer: 'table'},
    3: matters, 4: fronts, 5: book, 6: {sheet: 'shadows'}, 7: {texture: 'depth'}, 8: lamps, 9: {texture: 'known'}, 10: {sampler: 'nearest'}, 17: {texture: 'glossy'}, 18: {texture: 'glint_way'}}, color: ['light', 'moved', 'lit']}},
  {name: 'lamps, learn', if: 'tried', compute: [{program: 'learn', times: 'blocks', binds: {0: {texture: 'light'}, 1: lamps}}]},
  // How the picture is taken: by the light of this frame, before any of it is shown.
  {name: 'eye', if: 'photographed', compute: [{program: 'look', groups: [225], binds: {0: {texture: 'light'}, 1: {sampler: 'smooth'}, 2: {buffer: 'eye'}}},
    ...[['spill_down', 160], ['spill_across', 90], ['open_lens', 1]].map(([program, many]) => ({program, groups: [many], binds: {2: {buffer: 'eye'}}}))]},
  // As many pixels as the screen has, or fewer: only one of the two is done, as `if` says.
  {name: 'steady', if: 'all', render: {program: 'steady', corners: 3, binds: {0: {texture: 'light'}, 1: {texture: 'moved'}, 2: {texture: 'depth'}, ...seen}, color: ['steady', 'screen']}},
  {name: 'around', if: 'fewer', render: {program: 'around', corners: 3, binds: {0: {texture: 'light'}, 1: {texture: 'moved'}, 2: {texture: 'depth'}}, color: ['mean', 'spread']}},
  {name: 'steady, of fewer', if: 'fewer', render: {program: 'steady_of_fewer', corners: 3, binds: {0: {texture: 'light'}, 2: {texture: 'depth'}, ...seen, 7: {texture: 'mean'}, 8: {texture: 'spread'}}, color: ['steady', 'screen']}});

/**
 * `without`, if it is told: of what the program is also made without, for frames that have nothing of it. The first that will do is carried
 * out; the program as it stands does for all of them. `sorted`: where it begins to draw the tiles of one sort of pixels alone.
 */
const program = (files, entry, binds) => ({modules: ['common.wgsl', ...files.split(' ')], entry, binds});
/**
 * What a frame is drawn on: as large as what is drawn, or, `outer`, as the screen; `twice`, as it is and as it was in the frame before;
 * and of what is only used where fewer pixels are drawn than the screen has, one pixel otherwise.
 */
const textures = {seen: {format: 'r32uint', storage: true}, depth: {format: 'depth32float'}, light: {format: 'rgba16float'}, moved: {format: 'rg16float'},
  lit: {format: 'rg8unorm', twice: true}, steady: {format: 'rgba16float', outer: true, twice: true}, mean: {format: 'rgba16float', if: 'fewer'}, spread: {format: 'rgba16float', if: 'fewer'}, known: {format: 'rgba32uint', tiles: true},
  // One for each two by two pixels: where a reflection ends, which way it went, and what came back along it.
  glint: {format: 'rgba32uint', halves: true, if: 'near'}, glint_way: {format: 'rg32uint', halves: true, twice: true, if: 'near'}, glossy: {format: 'rgba16float', halves: true, twice: true, if: 'near'}};
/**
 * Textures that are the same whatever is drawn, of squares that are so many texels wide: `across` of them side by side, and as many rows as
 * `rooms` says; or so many in rows on each of as many layers as that takes, each `of` so many texels. The pages of the shadows; and those of
 * the pictures that lie on surfaces, as `crates/clusters/src/pictures.rs` cuts them: their colour and how much of a metal they are; which
 * way they lean; how rough they are, and how far the bumps spread that are too small for them; and, half as fine, how much of the light
 * from all around gets there. `pressed` is what they are where the graphics processor reads such textures.
 */
const sheets = {shadows: {format: 'r32uint', wide: 128, across: 32, each: 'pages'},
  colors: {format: 'rgba8unorm-srgb', pressed: 'bc7-rgba-unorm-srgb', wide: 144, across: 7, of: 1024, each: 'leaves'},
  leans: {format: 'rg8unorm', pressed: 'bc5-rg-unorm', wide: 144, across: 7, of: 1024, each: 'leaves'},
  grains: {format: 'rg8unorm', pressed: 'bc5-rg-unorm', wide: 144, across: 7, of: 1024, each: 'leaves'},
  hollows: {format: 'r8unorm', pressed: 'bc4-r-unorm', wide: 72, across: 7, of: 512, each: 'leaves'}};
/**
 * How pages of pictures that have come are hung there, no more than so many in a frame, nor than there is room for in so many `words`: as
 * they came, after `table` words for each that say which it is and where it goes. Some at once, `open` puts their texels together from
 * what they are told by, `rows` of its invocations for each, in so many words; `press`, or `spread_out`, writes them down as the textures
 * have them; and from there each of `parts` goes to its square: where it begins, of the `bytes` that a page takes, and how long a row is.
 */
const hang = {most: 128, words: 1 << 20, table: 5, together: 8, rows: 153, by: 32, planes: 85536, groups: [6, 6],
  plain: {program: 'spread_out', bytes: 276480, parts: [{sheet: 'colors', at: 0, row: 768, wide: 144}, {sheet: 'leans', at: 110592, row: 512, wide: 144},
    {sheet: 'grains', at: 184320, row: 512, wide: 144}, {sheet: 'hollows', at: 258048, row: 256, wide: 72}]},
  pressed: {program: 'press', bytes: 87552, parts: [{sheet: 'colors', at: 0, row: 768, wide: 144}, {sheet: 'leans', at: 27648, row: 768, wide: 144},
    {sheet: 'grains', at: 55296, row: 768, wide: 144}, {sheet: 'hollows', at: 82944, row: 256, wide: 72}]}};
/** Buffers that are the same whatever is drawn, or go by one of `rooms`: how many words, or how many for each and how many before them. */
const buffers = {eye: {words: 230408}, book: {words: 191016}, pages: {words: 36864}, atlas: {words: 16384, each: 'pages'}, aside: {words: 16384, each: 'moving', head: 16384, if: 'restless'}, casts: {words: 20, each: 'casts'},
  lamps: {words: 15688 + BLOCKS.most / 4, each: 'lamps', head: 16}, near: {words: 624, each: 'near', head: 236608, twice: true},
  glow: {words: 7211012, if: 'near'}, cells: {words: 3575812, if: 'near'}};

/**
 * Of the light that falls along the view on facets that reflect it all, by their roughness and by the slant of the view: the
 * part that one bounce does not send back out, and the part of the rest that the grazing term weighs. A sum over the facets,
 * each by how many there are of it, as `crates/optics/src/interface.rs` has it.
 */
function bounced(roughness, cos) {
  const a2 = roughness ** 4, slant = Math.sqrt(1 - cos * cos), across = 96, around = 32;
  const reach = (a, b) => a * Math.sqrt(a2 + (1 - a2) * b * b);
  let whole = 0, grazing = 0;
  for (let i = 0; i < across; i++) {
    const u = (i + 0.5) / across, c = Math.sqrt((1 - u) / (1 + (a2 - 1) * u)), s = Math.sqrt(1 - c * c);
    for (let j = 0; j < around; j++) {
      const vh = s * Math.cos(Math.PI * (j + 0.5) / around) * slant + c * cos, nl = 2 * vh * c - cos;
      if (nl <= 0 || vh <= 0) continue;
      const one = 2 * nl * vh / c / (reach(nl, cos) + reach(cos, nl));
      whole += one;
      grazing += one * (1 - vh) ** 5;
    }
  }
  return [1 - whole / (across * around), grazing / (across * around)];
}
const steps_ = Array.from({length: 16}, (_, k) => (k + 0.5) / 16);
const table = steps_.flatMap(roughness => steps_.flatMap(cos => bounced(Math.max(roughness, 0.045), cos).map(x => Number(x.toPrecision(8)))));

const culls = {0: 'write', 1: 'read', 2: 'write', 3: 'write', 4: 'write', 5: 'read', 6: 'write', 7: 'write'};
const some = keys => Object.fromEntries(keys.map(key => [key, culls[key]]));
export const frame = {
  edition: 1,
  dynamicBuffers: ['corners, early','canonical rows','canonical offsets','canonical bases','canonical admission','canonical winners'],
  apart: APART,
  ways: WAYS,
  // For so many frames after it last moved a thing counts as one that moves: what stands is drawn again when that begins and when it ends.
  rest: REST,
  blocks: BLOCKS,
  sorts: SORTS,
  deepest: DEEPEST,
  lists: Object.fromEntries(lists),
  drawn: Object.fromEntries(drawn),
  tallies,
  // What only some frames count: in the others it stays as it was.
  seldom: {near: ['near, even', 'near, odd', 'near, clusters', 'lumps'], sorted: ['sorts']},
  buffers,
  sheets,
  hang,
  textures,
  programs: {
    stand: program('down.wgsl cull.wgsl', 'stand', some([0, 2, 4, 5, 6])),
    descend: program('down.wgsl cull.wgsl', 'descend', some([0, 1, 2, 3, 4, 5])),
    choose: program('down.wgsl cull.wgsl', 'choose', some([0, 1, 2, 4, 5, 7])),
    sift: program('borne.wgsl triangles.wgsl', 'sift', {0: 'read', 1: 'read', 2: 'write', 3: 'write', 4: 'write', 5: 'write'}),
    fine: program('pyramid.wgsl', 'fine', {0: 'depth', 1: 'write'}),
    coarse: program('pyramid.wgsl', 'coarse', {1: 'write'}),
    draw: {...program('borne.wgsl draw.wgsl', ['corner', 'who'], {0: 'read', 1: 'read'}), color: ['seen'], depth: true},
    ...Object.fromEntries(['reset_ranks','gather','prefix_tiles','prefix_blocks','emit'].map(entry=>[entry,program('canonical-indices.wgsl',entry,{0:'read',1:'write',2:'write',3:'write',4:'read',5:'write',6:'uniform'})])),
    ...Object.fromEntries(['rank_args','tie_args','tie_args_all'].map(entry=>[entry,program('canonical-args.wgsl',entry,{0:'read',1:'write'})])),
    seed_visibility:program('canonical-copy.wgsl','seed_visibility',{0:'numbers',1:'write'}),
    finish_visibility:program('canonical-copy.wgsl','finish_visibility',{1:'write',2:'laid'}),
    canonical_tie:{...program('borne.wgsl draw.wgsl canonical-ties.wgsl',['corner','canonical_tie'],{0:'read',1:'read',2:'depth',3:'write',4:'write'}),color:[],depth:'equal'},

    share_lamps: program('sun.wgsl lamps.wgsl share.wgsl', 'share_lamps', {0: 'write'}),
    ...Object.fromEntries(Object.entries({wipe: [0, 3], wipe_lamps: [0, 4], rouse: [0], stir: [0], stir_lamps: [0, 4], want: [0, 2], want_lamps: [0, 2, 4],
      keep: [0, 1, 3, 4], take: [0, 1, 3, 4], take_lamps: [0, 1, 3, 4], part: [0, 1, 3, 4, 5, 6]}).map(([name, keys]) => [name,
      program('sun.wgsl lamps.wgsl pages.wgsl', name, Object.fromEntries(keys.map(key => [key, key === 2 ? 'depth' : 'write'])))])),
    ...Object.fromEntries(Object.entries({stand_cast: [0, 2, 4, 6], stand_lamps: [0, 2, 4, 6], descend_cast: [0, 1, 2, 3, 4, 6], choose_cast: [0, 1, 2, 4, 5, 6]}).map(([name, keys]) => [name,
      program('sun.wgsl lamps.wgsl down.wgsl cast.wgsl', name === 'descend_cast' ? 'descend' : name, Object.fromEntries(keys.map(key => [key, key === 1 || key === 6 ? 'read' : 'write'])))])),
    ...Object.fromEntries(Object.entries({begin_near: [4], stand_near: [0, 2, 4], descend_near: [0, 1, 2, 3, 4], choose_near: [0, 1, 2, 4]}).map(([name, keys]) => [name,
      {...program('near.wgsl down.wgsl gather.wgsl', name === 'descend_near' ? 'descend' : name, Object.fromEntries(keys.map(key => [key, key === 1 ? 'read' : 'write']))), room: 'near'}])),
    leave: {...program('glow.wgsl guide.wgsl borne.wgsl corner.wgsl leave.wgsl', 'leave', {0: 'read', 1: 'numbers', 2: 'depth', 3: 'write', 4: 'write', 5: 'read'}), room: 'near'},
    set_walks: {...program('near.wgsl glow.wgsl guide.wgsl cells.wgsl walk.wgsl', 'set_walks', {0: 'read', 4: 'write', 5: 'write'}), room: 'near'},
    follow: {...program('near.wgsl meet.wgsl glow.wgsl guide.wgsl cells.wgsl follow.wgsl', 'follow', {0: 'read', 4: 'write', 5: 'write', 6: 'write'}), room: 'near'},
    back: {...program('sun.wgsl lamps.wgsl near.wgsl meet.wgsl glow.wgsl guide.wgsl cells.wgsl pictures.wgsl hit.wgsl back.wgsl', 'back', {0: 'read', 1: 'write', 2: 'numbers', 3: 'write', 4: 'write', 5: 'write', 6: 'layers', 7: 'sampler'}), room: 'near', without: [['LAMPS']]},
    glance: {...program('near.wgsl meet.wgsl matter.wgsl pictures.wgsl borne.wgsl corner.wgsl glance.wgsl', 'glance', {0: 'read', 1: 'numbers', 3: 'read', 4: 'read', 5: 'read', 8: 'told', 9: 'pairs', 10: 'shines', 11: 'light', 12: 'numbers'}), room: 'near'},
    shine: {...program('sun.wgsl lamps.wgsl near.wgsl meet.wgsl glow.wgsl guide.wgsl cells.wgsl pictures.wgsl air.wgsl hit.wgsl shine.wgsl', 'shine', {0: 'read', 1: 'write', 2: 'numbers', 3: 'write', 5: 'write', 6: 'layers', 7: 'sampler', 8: 'numbers', 9: 'numbers', 10: 'shines'}), room: 'near', without: [['LAMPS']]},
    settle_cells: {...program('near.wgsl glow.wgsl guide.wgsl cells.wgsl forget.wgsl', 'settle_cells', {4: 'write', 5: 'write'}), room: 'near'},
    settle_guides: {...program('near.wgsl glow.wgsl guide.wgsl cells.wgsl forget.wgsl', 'settle_guides', {4: 'write', 5: 'write'}), room: 'near'},
    ...Object.fromEntries(['go_on_from', 'smooth_one', 'smooth_two', 'smooth_four'].map(name => [name, {...program('glow.wgsl settle.wgsl', name, {0: 'write', ...name === 'smooth_four' && {1: 'told'}}), room: 'near'}])),
    ask: {...program('matter.wgsl pictures.wgsl borne.wgsl ask.wgsl', 'ask', {0: 'read', 1: 'numbers', 2: 'read', 3: 'write', 4: 'read'}), room: 'leaves'},
    open: {...program('open.wgsl', 'open', {0: 'read', 1: 'write', 2: 'write', 3: 'uniform'}), room: 'leaves'},
    spread_out: {...program('plain.wgsl spread.wgsl', 'spread_out', {0: 'read', 1: 'write'}), room: 'leaves', if: 'plain'},
    press: {...program('plain.wgsl press.wgsl', 'press', {0: 'read', 1: 'write'}), room: 'leaves', if: 'pressed'},
    unfold: {...program('matter.wgsl near.wgsl pictures.wgsl unfold.wgsl', 'unfold', {0: 'write', 1: 'read', 2: 'read', 3: 'read'}), room: 'near'},
    scrub: program('sun.wgsl burn.wgsl', 'scrub', {2: 'read', 3: 'write'}),
    lay: program('sun.wgsl burn.wgsl', 'lay', {2: 'read', 3: 'write', 4: 'laid'}),
    lay_over: program('sun.wgsl burn.wgsl', 'lay_over', {2: 'read', 3: 'write', 4: 'laid', 5: 'write'}),
    burn: program('sun.wgsl burn.wgsl', 'burn', {0: 'read', 1: 'read', 3: 'write', 5: 'write'}),
    shade: {...program('matter.wgsl light.wgsl air.wgsl sun.wgsl lamps.wgsl glow.wgsl pictures.wgsl dressed.wgsl sorts.wgsl borne.wgsl shade.wgsl', ['whole', 'shade'], {11: 'read', 12: 'layers', 13: 'layers', 14: 'layers', 15: 'layers', 16: 'sampler', 0: 'read', 1: 'numbers', 2: 'uniform', 3: 'read', 4: 'read', 5: 'read', 6: 'numbers', 7: 'depth', 8: 'read', 9: 'numbers', 10: 'nearest', 17: 'light', 18: 'numbers'}), color: ['light', 'moved', 'lit'], without: [['LAMPS', 'SHOWS'], ['EACH', 'SHOWS'], ['SHOWS']], sorted: 'tile'},
    sort: {...program('matter.wgsl pictures.wgsl sorts.wgsl sort.wgsl', 'sort', {0: 'read', 1: 'numbers', 2: 'read', 3: 'write', 4: 'write'}), room: 'sorts'},
    learn: program('sun.wgsl lamps.wgsl guess.wgsl', 'learn', {0: 'light', 1: 'write'}),
    steady: {...program('nine.wgsl eye.wgsl show.wgsl steady.wgsl', ['whole', 'steady'], {0: 'light', 1: 'light', 2: 'depth', 3: 'light', 4: 'sampler', 5: 'light', 6: 'light', 9: 'read'}), color: ['steady', 'screen']},
    look: program('eye.wgsl look.wgsl', 'look', {0: 'light', 1: 'sampler', 2: 'write'}),
    ...Object.fromEntries(['spill_down', 'spill_across', 'open_lens'].map(name => [name, program('eye.wgsl look.wgsl', name, {2: 'write'})])),
    around: {...program('nine.wgsl around.wgsl', ['whole', 'around'], {0: 'light', 1: 'light', 2: 'depth'}), color: ['mean', 'spread']},
    steady_of_fewer: {...program('nine.wgsl eye.wgsl show.wgsl steady.wgsl', ['whole', 'steady_of_fewer'], {0: 'light', 2: 'depth', 3: 'light', 4: 'sampler', 5: 'light', 6: 'light', 7: 'light', 8: 'light', 9: 'read'}), color: ['steady', 'screen']},
  },
  table,
  passes,
};

/** One pass, one step a line: short enough to be read. */
export const text = `{\n${Object.entries(frame).map(([key, value]) => ` ${JSON.stringify(key)}: ${key === 'passes'
  ? `[\n${value.map(pass => pass.compute
    ? `  {"name": ${JSON.stringify(pass.name)}, ${pass.if ? `"if": ${JSON.stringify(pass.if)}, ` : ''}"compute": [\n${pass.compute.map(step => `   ${JSON.stringify(step)}`).join(',\n')}]}`
    : `  ${JSON.stringify(pass)}`).join(',\n')}]`
  : ['programs', 'tallies', 'buffers', 'textures'].includes(key)
    ? `{\n${Object.entries(value).map(([name, held]) => `  ${JSON.stringify(name)}: ${JSON.stringify(held)}`).join(',\n')}}`
    : JSON.stringify(value)}`).join(',\n')}\n}\n`;

const gpu = new URL('../../crates/clusters/gpu/', import.meta.url), files = [...new Set(Object.values(frame.programs).flatMap(({modules}) => modules))];
/** What a page has of it. */
export const page = '// Written by scripts/virtual-geometry-frame.mjs, from crates/clusters/gpu.\n'
  + `export const frame = ${JSON.stringify(frame)};\n`
  + `export const modules = ${JSON.stringify(Object.fromEntries(files.map(file => [file, readFileSync(new URL(file, gpu), 'utf8')])))};\n`;
/** Each file that is written, and what it is to be. */
export const written = [[new URL('frame.json', gpu), text], [new URL('../src/virtual-geometry-program.js', import.meta.url), page]].map(([url, own]) => [fileURLToPath(url), own]);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [file, own] of written) {
    if (!process.argv.includes('--check')) writeFileSync(file, own);
    else if (readFileSync(file, 'utf8') !== own) throw new Error(`${file} is not what virtual-geometry-frame.mjs writes`);
  }
}
