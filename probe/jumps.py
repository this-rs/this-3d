# Probe only, on perf/reads: leaps as the bench measures them, with 8 or 32 reads and 128, 256 or 512 pages that may hang in a frame.
def patch(file, find, put):
    text = open(file).read()
    assert text.count(find) == 1, (file, find)
    open(file, 'w').write(text.replace(find, put))

G = 'web/scripts/virtual-geometry-frame.mjs'
patch(G, "const hang = {most: 128, words: 1 << 20,", "const hang = {most: 512, words: 1 << 22,")
P = 'web/src/virtual-geometry-pictures.js'
patch(P, "const APART = 1 << 17, AT_ONCE = 64, READS = 32;", "const APART = 1 << 17, AT_ONCE = 64;\nlet READS = 32;\nglobalThis.VARY = c => { READS = c; };")
patch(P, "const most = elsewhere || !heard ? hang.most : hang.most * CALM;", "const full = globalThis.MOST ?? 128, most = elsewhere || !heard ? full : full * CALM;")
patch(P, "if (ends > hang.words) break;", "if (ends > full * 8192) break;")
J = 'experiments/engines/plots.js'
patch(J, "  if (engine === 'this-3d' && side) for (let k = 0; k < (shown ? 8 : 1); k++) jump = Math.max(jump, await settle(look((0.37 + 0.618 * (k + 1)) % 1)) - own.calm());\n",
"""  const jumps = [];
  // [reads on their way, pages that may hang in a frame]
  const WAYS = [[8, 128], [32, 128], [32, 256], [32, 512]];
  if (engine === 'this-3d' && side) for (let k = 0; k < 32; k++) {
    const way = (k + Math.floor(k / 4)) % 4;
    globalThis.VARY(WAYS[way][0]);
    globalThis.MOST = WAYS[way][1];
    const draw = own.draw, done = own.done, gaps = [], spent = [];
    let frames = 0, last = null;
    own.draw = view => { frames++; const at = performance.now(); if (last !== null) gaps.push(at - last); last = at; draw(view); spent.push(performance.now() - at); };
    const ms = Math.round(await settle(look((0.37 + 0.618 * (k + 1)) % 1)) - own.calm());
    own.draw = draw;
    const mid = xs => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
    jumps.push({k, way, ms, frames, gap: +mid(gaps.slice(0, 16)).toFixed(1), gapTop: Math.round(Math.max(0, ...gaps)), spent: +Math.max(0, ...spent).toFixed(1)});
  }
  [globalThis.MOST] = [128];
""")
patch(J, "  return {name: own.name, bytes: bytes(), whole: Math.round(whole),", "  return {...jumps.length && {jumps}, name: own.name, bytes: bytes(), whole: Math.round(whole),")
