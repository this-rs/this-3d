# Probe only: the leaps of plots.js, measured in turn as the bench does it and with a page that draws at the refresh.
file = 'experiments/engines/plots.js'
text = open(file).read()
find = "  if (engine === 'this-3d' && side) for (let k = 0; k < (shown ? 8 : 1); k++) jump = Math.max(jump, await settle(look((0.37 + 0.618 * (k + 1)) % 1)) - own.calm());\n"
assert find in text
put = """  const jumps = [];
  if (engine === 'this-3d' && side) for (let k = 0; k < 16; k++) {
    const place = look((0.37 + 0.618 * (k + 1)) % 1);
    if (k % 2) {
      const from = performance.now();
      let frames = 0, at = null, calm = 0, pending = false;
      const log = [];
      await new Promise(done => {
        const turn = () => {
          own.draw(place);
          const n = ++frames;
          if (!pending) {
            pending = true;
            own.told().then(t => {
              pending = false;
              const ms = Math.round(performance.now() - from);
              log.push([ms, n, t.waiting, t.lacking]);
              if (t.waiting || t.lacking) { calm = 0; at = null; } else { at ??= ms; calm++; }
            });
          }
          if (calm > 24 || performance.now() - from > 20000) done(); else requestAnimationFrame(turn);
        };
        requestAnimationFrame(turn);
      });
      jumps.push({k, way: 'free', ms: at, frames, log: log.filter((_, i) => i < 8 || i % 3 === 0).slice(0, 30)});
    } else {
      let frames = 0;
      const draw = own.draw;
      own.draw = view => { frames++; draw(view); };
      const took = await settle(place);
      own.draw = draw;
      const ms = Math.round(took - own.calm());
      jump = Math.max(jump, ms);
      jumps.push({k, way: 'as the bench', ms, frames, all: Math.round(took)});
    }
  }
"""
text = text.replace(find, put)
find = "  return {name: own.name, bytes: bytes(), whole: Math.round(whole),"
assert find in text
text = text.replace(find, "  return {...jumps.length && {jumps}, name: own.name, bytes: bytes(), whole: Math.round(whole),")
open(file, 'w').write(text)
