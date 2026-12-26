// What each piece of a frame takes, for a script that looks on: no part of the page itself.
/** As fast as it goes, with two frames on the way, along the way round: what a frame takes at each hour, for a script that looks on (`#mesure`). */
export async function measured({device, format, drawing, matters}, {HOURS, lightOf, lampsOf, fovOf, onTheWay, heightAt, legs, PACE, virtualView}) {
  device.addEventListener('uncapturederror', ({error}) => { globalThis.templeSays?.({error: error.message.slice(0, 900)}); });
  const out = {sizes: [], pictures: []}, target = (width, height) => device.createTexture({size: [width, height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC});
  const from = (k, t) => { const [x, z] = onTheWay(k, t, [0, 2]), to = onTheWay(k, t, [2, 5]); return {eye: [x, heightAt(x, z) + 1.68, z], at: to}; };
  const draw = (own, view, width, height, more) => { const encoder = device.createCommandEncoder(); drawing.draw(encoder, {...lightOf(more.hour), ...more.hard && {sun: [...HOURS[more.hour].sun, 0]}, ...virtualView({...view, fov: fovOf(width, height), near: 0.05}, width, height), show: more.show ?? 0, cut: !!more.cut}, own.createView()); device.queue.submit([encoder.finish()]); };
  const done = () => device.queue.onSubmittedWorkDone();
  const {sizes, places, frames, hours, parts = [], trials = [], timed = [], dropped = []} = globalThis.templeAsks;
  for (const {size: [width, height], share, hour: name, place, hard, calm = 90, many = 40} of trials) {
    drawing.resize(width, height, share);
    const own = target(width, height), all = [];
    drawing.make(matters(HOURS[name].lamps)); drawing.shine(lampsOf(name));
    for (let n = 0; n < calm; n++) { draw(own, from(place, 0), width, height, {hour: name, hard, cut: n === 0}); await done(); }
    for (let round = 0; round < 4; round++) all.push((await time(() => draw(own, from(place, 0), width, height, {hour: name, hard}), many)).ms);
    await globalThis.templeSays?.({tried: location.search, all, size: `${width}x${height}`, hour: name, place, hard});
    own.destroy();
  }
  // Where the graphics processor says when it began and ended: each pass of a frame, in a frame as it is.
  // Without some of the passes, once all that they bring is there: what is gone of the time is what they take.
  const nothing = new Proxy({}, {get: () => () => {}});
  // And without some of the programs of a pass, by their names.
  const spared = (pass, names) => {
    if (!names.some(name => name.startsWith('program '))) return pass;
    let label = '';
    return new Proxy(pass, {get: (own, key) => key === 'setPipeline' ? pipeline => { ({label} = pipeline); own.setPipeline(pipeline); }
      : /^dispatch|^draw/.test(String(key)) && names.includes('program ' + label) ? () => {} : typeof own[key] === 'function' ? own[key].bind(own) : own[key]});
  };
  for (const {size: [width, height], share, hour: name, place, calm = 90, many = 40, without} of dropped) {
    drawing.resize(width, height, share);
    const own = target(width, height), out = without.map(() => []);
    drawing.make(matters(HOURS[name].lamps)); drawing.shine(lampsOf(name));
    for (let n = 0; n < calm; n++) { draw(own, from(place, 0), width, height, {hour: name, cut: n === 0}); await done(); }
    for (let round = 0; round < 3; round++) for (const [k, names] of without.entries()) {
      out[k].push((await time(() => {
        const encoder = device.createCommandEncoder(), wrapped = new Proxy(encoder, {get: (of, key) => key === 'beginRenderPass' || key === 'beginComputePass' ? how => names.includes(how.label) ? nothing : spared(of[key](how), names) : typeof of[key] === 'function' ? of[key].bind(of) : of[key]});
        drawing.draw(wrapped, {...lightOf(name), ...virtualView({...from(place, 0), fov: fovOf(width, height), near: 0.05}, width, height), show: 0, cut: false}, own.createView());
        device.queue.submit([encoder.finish()]);
      }, many)).ms);
      for (let n = 0; n < 6; n++) { draw(own, from(place, 0), width, height, {hour: name}); await done(); }
    }
    await globalThis.templeSays?.({dropped: without.map((names, k) => [names.join(' + '), out[k]]), size: `${width}x${height}`, share, hour: name, place});
    own.destroy();
  }
  if (timed.length) await globalThis.templeSays?.({features: [...device.features]});
  if (timed.length && device.features.has('timestamp-query')) for (const {size: [width, height], share, hour: name, place, calm = 90, many = 60} of timed) {
    drawing.resize(width, height, share);
    const own = target(width, height), most = 256, clock = device.createQuerySet({type: 'timestamp', count: most}), told = device.createBuffer({size: 8 * most, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC}), sums = new Map();
    drawing.make(matters(HOURS[name].lamps)); drawing.shine(lampsOf(name));
    for (let n = 0; n < calm; n++) { draw(own, from(place, 0), width, height, {hour: name, cut: n === 0}); await done(); }
    const wholes = [];
    for (let n = 0; n < many; n++) {
      const encoder = device.createCommandEncoder(), names = [], stamp = how => { const k = names.push(how.label ?? '?') - 1; return {...how, timestampWrites: {querySet: clock, beginningOfPassWriteIndex: 2 * k, endOfPassWriteIndex: 2 * k + 1}}; };
      const wrapped = new Proxy(encoder, {get: (of, key) => key === 'beginRenderPass' || key === 'beginComputePass' ? how => of[key](stamp(how)) : typeof of[key] === 'function' ? of[key].bind(of) : of[key]});
      drawing.draw(wrapped, {...lightOf(name), ...virtualView({...from(place, 0), fov: fovOf(width, height), near: 0.05}, width, height), show: 0, cut: false}, own.createView());
      const copy = device.createBuffer({size: 16 * names.length, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ});
      encoder.resolveQuerySet(clock, 0, 2 * names.length, told, 0);
      encoder.copyBufferToBuffer(told, 0, copy, 0, 16 * names.length);
      device.queue.submit([encoder.finish()]);
      await copy.mapAsync(GPUMapMode.READ);
      const at = new BigUint64Array(copy.getMappedRange());
      names.forEach((label, k) => { const list = sums.get(label) ?? sums.set(label, []).get(label); list.push(Number(at[2 * k + 1] - at[2 * k]) / 1e6); });
      wholes.push(Number(at.reduce((a, b) => a > b ? a : b) - at.reduce((a, b) => a < b ? a : b)) / 1e6);
      copy.destroy();
    }
    const middle = list => +[...list].sort((a, b) => a - b)[list.length >> 1].toFixed(3);
    await globalThis.templeSays?.({clocked: [...sums].map(([label, list]) => [label, middle(list), list.length / many]), whole: middle(wholes), size: `${width}x${height}`, share, hour: name, place});
    own.destroy(); told.destroy(); clock.destroy();
  }
  if (trials.length || timed.length || dropped.length) return out;
  // One pass more each time: what it takes is what is between.
  for (const {size: [width, height], share, hour: name, place} of parts) {
    drawing.resize(width, height, share);
    const own = target(width, height), all = [];
    drawing.make(matters(HOURS[name].lamps)); drawing.shine(lampsOf(name));
    for (let n = 0; n < 90; n++) { draw(own, from(place, 0), width, height, {hour: name, cut: n === 0}); await done(); }
    for (let round = 0; round < 3; round++) for (let k = 1; k <= drawing.passes.length; k++) {
      drawing.only(k);
      (all[k - 1] ??= []).push((await time(() => draw(own, from(place, 0), width, height, {hour: name}), 50)).ms);
    }
    drawing.only();
    const ms = all.map(own => own.sort((a, b) => a - b)[1]);
    await globalThis.templeSays?.({parts: drawing.passes.map((pass, k) => [pass, +(ms[k] - (ms[k - 1] ?? 0)).toFixed(2)]), all: ms.at(-1), size: `${width}x${height}`, share, hour: name, place});
    own.destroy();
  }
  for (const [width, height, share] of sizes) {
    drawing.resize(width, height, share);
    const own = target(width, height);
    for (const name of hours) {
      drawing.make(matters(HOURS[name].lamps)); drawing.shine(lampsOf(name));
      for (const k of places) {
        for (let n = 0; n < 60; n++) { draw(own, from(k, 0), width, height, {hour: name, cut: n === 0}); await done(); }
        const still = await time(n => draw(own, from(k, 0), width, height, {hour: name}), frames);
        const goes = await time(n => draw(own, from(k, n * PACE / 60 / legs[k]), width, height, {hour: name}), frames), tell = await drawing.tell();
        const line = {size: `${width}x${height}`, share, hour: name, place: k, still, goes, triangles: tell.triangles, shadow: tell.shadow, short: tell.short, pictures: tell.pictures};
        out.sizes.push(line); await globalThis.templeSays?.(line);
      }
    }
    own.destroy();
  }
  async function time(draw, many) {
    const way = [], main = [];
    await done();
    const began = performance.now();
    for (let n = 0; n < many; n++) { const at = performance.now(); draw(n); main.push(performance.now() - at); way.push(done()); if (way.length > 2) await way.shift(); }
    await Promise.all(way);
    return {ms: +((performance.now() - began) / many).toFixed(2), main: +main.sort((a, b) => a - b)[Math.floor(0.95 * many)].toFixed(2)};
  }
  const {picture: [width, height], looks} = globalThis.templeAsks, own = target(width, height);
  drawing.resize(width, height, 1);
  for (const {hour: name, place, show} of looks) {
    drawing.make(matters(HOURS[name].lamps)); drawing.shine(lampsOf(name));
    for (let n = 0; n < 90; n++) { draw(own, from(place, 0), width, height, {hour: name, cut: n === 0, show}); await done(); }
    const row = Math.ceil(width / 64) * 256, copy = device.createBuffer({size: row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ}), encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({texture: own}, {buffer: copy, bytesPerRow: row}, [width, height]);
    device.queue.submit([encoder.finish()]);
    await copy.mapAsync(GPUMapMode.READ);
    const bytes = new Uint8Array(copy.getMappedRange()), sheet = new OffscreenCanvas(width, height), data = new ImageData(width, height);
    for (let y = 0; y < height; y++) data.data.set(bytes.subarray(y * row, y * row + 4 * width), 4 * width * y);
    for (let i = 0; i < data.data.length; i += 4) { if (format.startsWith('bgra')) [data.data[i], data.data[i + 2]] = [data.data[i + 2], data.data[i]]; data.data[i + 3] = 255; }
    copy.destroy();
    sheet.getContext('2d').putImageData(data, 0, 0);
    await globalThis.templeShows?.(`${name}-${place}-${show ?? 0}`, await sheet.convertToBlob({type: 'image/jpeg', quality: 0.92}));
  }
  return out;
}
