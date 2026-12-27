# Probe only, on perf/reads: 32 leaps as the bench measures them, in turn four ways.
def patch(file, find, put):
    text = open(file).read()
    assert text.count(find) == 1, (file, find)
    open(file, 'w').write(text.replace(find, put))

P = 'web/src/virtual-geometry-pictures.js'
patch(P, "const APART = 1 << 17, AT_ONCE = 64, READS = 32;", "const APART = 1 << 17, AT_ONCE = 64;\nlet READS = 32;\nglobalThis.VARY = c => { READS = c; };")
patch(P, "const most = elsewhere || !heard ? hang.most : hang.most * CALM;", "const most = elsewhere || !heard || globalThis.EAGER ? hang.most : hang.most * CALM;")
patch(P, "      makeRoom(count);\n      if (!to.length) return;\n", "      makeRoom(count);\n      globalThis.HANG?.push([Math.round(performance.now() - globalThis.FROM), to.length, waits.length, away, lacking]);\n      if (!to.length) return;\n")
T = 'experiments/engines/plots-this-3d.js'
patch(T, "drawing.draw(encoder, {...light, ...virtualView({eye, at, fov: FOV, near: NEAR}, canvas.width, canvas.height)}, context.getCurrentTexture().createView());",
      "drawing.draw(encoder, {...light, ...virtualView({eye, at, fov: FOV, near: NEAR}, canvas.width, canvas.height), whole: globalThis.ALL === true}, context.getCurrentTexture().createView());")
J = 'experiments/engines/plots.js'
patch(J, "  if (engine === 'this-3d' && side) for (let k = 0; k < (shown ? 8 : 1); k++) jump = Math.max(jump, await settle(look((0.37 + 0.618 * (k + 1)) % 1)) - own.calm());\n",
"""  const jumps = [];
  // [reads on their way, every pixel asks, all pages that may hang in a frame do]
  const WAYS = [[8, false, false], [32, false, false], [32, true, false], [32, true, true]];
  if (engine === 'this-3d' && side) for (let k = 0; k < 32; k++) {
    const way = (k + Math.floor(k / 4)) % 4;
    [globalThis.ALL, globalThis.EAGER] = [WAYS[way][1], WAYS[way][2]];
    globalThis.VARY(WAYS[way][0]);
    globalThis.HANG = k < 8 ? [] : null;
    globalThis.FROM = performance.now();
    const draw = own.draw;
    let frames = 0;
    own.draw = view => { frames++; draw(view); };
    const ms = Math.round(await settle(look((0.37 + 0.618 * (k + 1)) % 1)) - own.calm());
    own.draw = draw;
    jumps.push({k, way, ms, frames, ...globalThis.HANG && {log: globalThis.HANG.filter(h => h[1] || h[2] || h[3] || h[4]).slice(0, 48)}});
  }
  [globalThis.ALL, globalThis.EAGER, globalThis.HANG] = [false, false, null];
""")
patch(J, "  return {name: own.name, bytes: bytes(), whole: Math.round(whole),", "  return {...jumps.length && {jumps}, name: own.name, bytes: bytes(), whole: Math.round(whole),")
