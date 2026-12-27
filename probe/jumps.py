# Probe only: 24 leaps drawn at the refresh, in turn as the page is and with the full number of pages hung in every frame; what limits each.
def patch(file, find, put):
    text = open(file).read()
    assert find in text, (file, find)
    open(file, 'w').write(text.replace(find, put, 1))

P = 'web/src/virtual-geometry-pictures.js'
patch(P, "const most = elsewhere || !heard ? hang.most : hang.most * CALM;", "const most = elsewhere || !heard || globalThis.EAGER ? hang.most : hang.most * CALM;")
patch(P, "      makeRoom(count);\n      if (!to.length) return;\n", "      makeRoom(count);\n      (globalThis.HANG ??= []).push([to.length, waits.length, away, elsewhere ? 1 : 0, lacking, looked, most]);\n      if (!to.length) return;\n")
patch(P, "      const begins = some[0].at, bytes = await bytesOf(begins, some.reduce((last, {at, many}) => Math.max(last, at + many), 0));\n",
      "      const t0 = performance.now(), begins = some[0].at, bytes = await bytesOf(begins, some.reduce((last, {at, many}) => Math.max(last, at + many), 0));\n      (globalThis.READ ??= []).push([performance.now() - t0, bytes.byteLength, some.length]);\n")
J = 'experiments/engines/plots.js'
patch(J, "  if (engine === 'this-3d' && side) for (let k = 0; k < (shown ? 8 : 1); k++) jump = Math.max(jump, await settle(look((0.37 + 0.618 * (k + 1)) % 1)) - own.calm());\n",
"""  const jumps = [];
  if (engine === 'this-3d' && side) for (let k = 0; k < 24; k++) {
    const place = look((0.37 + 0.618 * (k + 1)) % 1);
    globalThis.EAGER = k % 4 === 1 || k % 4 === 2;
    globalThis.HANG = []; globalThis.READ = [];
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
    const hung = globalThis.HANG, busy = hung.filter(h => h[0] || h[1] || h[2]);
    const sum = xs => xs.reduce((a, b) => a + b, 0), mid = xs => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0, top = xs => Math.max(0, ...xs);
    const sorted = spent.slice().sort((a, b) => a - b);
    jumps.push({k, eager: globalThis.EAGER ? 1 : 0, ms: at, pages: sum(hung.map(h => h[0])), busy: busy.length, atMost: busy.filter(h => h[0] === h[6]).length,
      starved: busy.filter(h => h[0] < h[6] && !h[1] && h[2]).length, elsewhere: busy.filter(h => h[3]).length, share: busy.length ? +(busy[0][4] / Math.max(busy[0][5], 1)).toFixed(2) : 0,
      reads: globalThis.READ.length, readMid: Math.round(mid(globalThis.READ.map(r => r[0]))), readTop: Math.round(top(globalThis.READ.map(r => r[0]))), mb: Math.round(sum(globalThis.READ.map(r => r[1])) / 1e6),
      gapMid: +mid(gaps).toFixed(1), gapTop: Math.round(top(gaps)), thread95: +(sorted[Math.floor(sorted.length * 0.95)] ?? 0).toFixed(2), threadTop: +top(spent).toFixed(1)});
    globalThis.EAGER = false;
  }
""")
patch(J, "  return {name: own.name, bytes: bytes(), whole: Math.round(whole),", "  return {...jumps.length && {jumps}, name: own.name, bytes: bytes(), whole: Math.round(whole),")
