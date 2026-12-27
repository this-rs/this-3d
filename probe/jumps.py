# Probe only: 32 leaps drawn at the refresh, in turn with four ways of reading the file.
def patch(file, find, put):
    text = open(file).read()
    assert find in text, (file, find)
    open(file, 'w').write(text.replace(find, put, 1))

P = 'web/src/virtual-geometry-pictures.js'
patch(P, "const APART = 1 << 17, AT_ONCE = 64, READS = 8;", "let APART = 1 << 17, AT_ONCE = 64, READS = 8;\nglobalThis.VARY = (a, b, c) => { APART = a; AT_ONCE = b; READS = c; };")
patch(P, "      const begins = some[0].at, bytes = await bytesOf(begins, some.reduce((last, {at, many}) => Math.max(last, at + many), 0));\n",
      "      const t0 = performance.now(), begins = some[0].at, bytes = await bytesOf(begins, some.reduce((last, {at, many}) => Math.max(last, at + many), 0));\n      (globalThis.READ ??= []).push([performance.now() - t0, bytes.byteLength, some.length]);\n")
patch(P, "      wanted.push({which, at, many, turn: queue.asks++, good, bad});\n", "      wanted.push({which, at, many, turn: queue.asks++, good, bad});\n      globalThis.ASKED?.push(which);\n")
J = 'experiments/engines/plots.js'
patch(J, "  if (engine === 'this-3d' && side) for (let k = 0; k < (shown ? 8 : 1); k++) jump = Math.max(jump, await settle(look((0.37 + 0.618 * (k + 1)) % 1)) - own.calm());\n",
"""  const jumps = [];
  // [how far apart what is read together may lie, how many pages in one read, how many reads on their way]
  const WAYS = [[1 << 17, 64, 8], [1 << 17, 64, 32], [1 << 20, 256, 8], [1 << 20, 256, 32]];
  if (engine === 'this-3d' && side) for (let k = 0; k < 32; k++) {
    const place = look((0.37 + 0.618 * (k + 1)) % 1), way = (k + Math.floor(k / 4)) % 4;
    globalThis.VARY(...WAYS[way]);
    globalThis.READ = [];
    globalThis.ASKED = k < 8 ? [] : null;
    called();
    const from = performance.now();
    let frames = 0, at = null, calm = 0, pending = false;
    const spent = [], gaps = [];
    await new Promise(done => {
      let last = null;
      const turn = now => {
        if (last !== null) gaps.push(now - last);
        last = now;
        const began = performance.now();
        own.draw(place);
        spent.push(performance.now() - began + called());
        ++frames;
        if (!pending) {
          pending = true;
          own.told().then(t => {
            pending = false;
            const ms = Math.round(performance.now() - from);
            if (t.waiting || t.lacking) { calm = 0; at = null; } else { at ??= ms; calm++; }
          });
        }
        if (calm > 24 || performance.now() - from > 20000) done(); else requestAnimationFrame(turn);
      };
      requestAnimationFrame(turn);
    });
    const sum = xs => xs.reduce((a, b) => a + b, 0), mid = xs => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0, top = xs => Math.max(0, ...xs);
    const sorted = spent.slice().sort((a, b) => a - b);
    jumps.push({k, way, ms: at, reads: globalThis.READ.length, pages: sum(globalThis.READ.map(r => r[2])), readMid: Math.round(mid(globalThis.READ.map(r => r[0]))), mb: Math.round(sum(globalThis.READ.map(r => r[1])) / 1e6),
      gapTop: Math.round(top(gaps)), thread95: +(sorted[Math.floor(sorted.length * 0.95)] ?? 0).toFixed(2), ...globalThis.ASKED && {asked: globalThis.ASKED.join(' ')}});
  }
  globalThis.VARY?.(...WAYS[0]);
""")
patch(J, "  return {name: own.name, bytes: bytes(), whole: Math.round(whole),", "  return {...jumps.length && {jumps}, name: own.name, bytes: bytes(), whole: Math.round(whole),")
