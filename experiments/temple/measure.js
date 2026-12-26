// What a frame of the temple takes on this machine, for `temple.mjs`: no part of the page itself.

/**
 * As fast as it goes, with two frames on the way: standing at a place and walking on from there. With `without`, passes of a frame that are left out once all that they bring is there:
 * what is gone of the time is what they take.
 */
export async function measured({device, format, drawing, matters}, {lightOf, lampsOf, fovOf, onTheWay, heightAt, legs, PACE, virtualView}, {looks, frames = 120, calm = 90}, heard) {
  device.addEventListener('uncapturederror', ({error}) => heard({error: error.message.slice(0, 900)}));
  const done = () => device.queue.onSubmittedWorkDone(), nothing = new Proxy({}, {get: () => () => {}});
  for (const {size: [width, height], share = 1, hour, place, without = [[]]} of looks) {
    const target = device.createTexture({size: [width, height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT});
    const draw = (t, cut, left = []) => {
      const [x, z] = onTheWay(place, t, [0, 2]), encoder = device.createCommandEncoder();
      const seen = left.length ? new Proxy(encoder, {get: (of, key) => key === 'beginRenderPass' || key === 'beginComputePass' ? how => left.includes(how.label) ? nothing : of[key](how) : of[key].bind(of)}) : encoder;
      drawing.draw(seen, {...lightOf(hour), ...virtualView({eye: [x, heightAt(x, z) + 1.68, z], at: onTheWay(place, t, [2, 5]), fov: fovOf(width, height), near: 0.05}, width, height), show: 0, cut}, target.createView());
      device.queue.submit([encoder.finish()]);
    };
    const time = async (many, one) => {
      const way = [], began = performance.now();
      for (let n = 0; n < many; n++) { one(n); way.push(done()); if (way.length > 2) await way.shift(); }
      await Promise.all(way);
      return +((performance.now() - began) / many).toFixed(2);
    };
    drawing.resize(width, height, share);
    drawing.make(matters(hour));
    drawing.shine(lampsOf(hour));
    for (let n = 0; n < calm; n++) { draw(0, n === 0); await done(); }
    const stands = without.map(() => []);
    // Each of them in turn, so that whatever else the machine has to do falls on all alike.
    for (let round = 0; round < (without.length > 1 ? 3 : 2); round++) for (const [k, left] of without.entries()) {
      stands[k].push(await time(without.length > 1 ? 40 : frames, () => draw(0, false, left)));
      if (left.length) for (let n = 0; n < 6; n++) { draw(0, false); await done(); }
    }
    const goes = await time(frames, n => draw(n * PACE / 60 / legs[place], false)), {triangles, short} = await drawing.tell();
    heard({size: `${width} × ${height}`, share, hour, place, stands: without.length > 1 ? without.map((left, k) => [left.join(' + ') || 'all', stands[k]]) : stands[0], goes, triangles: triangles[0] + triangles[1], short});
    target.destroy();
  }
}
