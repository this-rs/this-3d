// What has to come out of the scene, worked out on paper: nothing of the engine is asked, and every number is written again.
/** How far a body fell after so many ticks: the solver goes by quarters of a tick, speed first and place after. */
const fallen = ticks => 9.81 / 240 ** 2 * (4 * ticks * (4 * ticks + 1)) / 2;

/** Where the three arrows of the post end, in metres: 3/5 and -4/5 are the cosine and the sine of its turn about Y, and it goes 80 cm to the right in two seconds. */
export function tips(tick) {
  const x = -1.7 + .8 * Math.min(tick, 120) / 120;
  return {x: [x + 1.1 * .6, 1.5, -.5 + 1.1 * .8], y: [x, 2.1, -.5], z: [x - 1.1 * .8, 1.5, -.5 + 1.1 * .6]};
}
/** The pixel, from the top left, where the camera at (0.1, 2.9, 6.4) that looks at (0.1, 0.75, 0) with 38 degrees from bottom to top sees a point. */
export function pixel([x, y, z], [width, height]) {
  const long = Math.hypot(2.15, 6.4), [down, away] = [2.15 / long, 6.4 / long], [right, up, near] = [x - .1, y - 2.9, z - 6.4], depth = -up * down - near * away, f = height / 2 / Math.tan(19 * Math.PI / 180);
  return [Math.floor(width / 2 + f * right / depth), Math.floor(height / 2 - f * (up * away - near * down) / depth)];
}
/** Each arrow ends in the colour of its axis, red along X, green along Y, blue along Z, and under a lamp: what is behind is a dark blue. */
export function axes(tick, pixels, size) {
  return Object.entries(tips(tick)).map(([axis, tip], own) => {
    const [column, row] = pixel(tip, size), seen = [0, 1, 2].map(c => pixels[3 * (row * size[0] + column) + c]);
    return {axis, at: [column, row], seen, held: seen[own] > 120 && [0, 1, 2].every(c => c === own || seen[own] > 1.5 * seen[c])};
  });
}

/** Everything that a run must say, and where it does not. */
export function wrong({frames, rays}) {
  const out = [], at = (id, tick) => frames[tick - 1].poses.find(pose => pose?.id === id), say = (what, seen, wanted, within) => { if (!(seen.length === wanted.length && seen.every((v, k) => Math.abs(v - wanted[k]) <= within))) out.push(`${what}: ${JSON.stringify(seen)} for ${JSON.stringify(wanted)}`); };
  const place = (id, tick, wanted, within = 2e-6) => say(`${id} at ${tick}`, at(id, tick)?.position ?? [], wanted, within), high = (id, tick, wanted, within = 2e-3) => say(`how high ${id} is at ${tick}`, [at(id, tick)?.position[1]], [wanted], within);
  // The post goes where its path says, turned as it was.
  for (const tick of [1, 60, 119, 120, 240]) { place('d-mast', tick, [-1.7 + .8 * Math.min(tick, 120) / 120, 1, -.5]); say('its turn', at('d-mast', tick).rotation, [0, -1 / Math.sqrt(5), 0, 2 / Math.sqrt(5)], 1e-6); }
  // Twelve metres a second and nothing in the way: 20 cm a tick, and it falls. Then the wall, 2.05 m from the middle, less its radius.
  for (let k = 1; k <= 13; k++) place('e-ball', k, [-.9 + .2 * k, 1.25 - fallen(k), .9]);
  for (let k = 14; k <= 240; k++) if (at('e-ball', k).position[0] > 2.05 - .22 + 2e-3) out.push('the ball is in the wall at ' + k);
  say('the ball against the wall', [at('e-ball', 14).position[0]], [1.83], 2e-3);
  // One and a half metres a second up to the wall, a centimetre short of it; two under the feet.
  for (const tick of [1, 100, 160]) place('l-walker', tick, [-2.2 + 1.5 * tick / 60, .2 + .02 + .25 + .2, 1.75]);
  place('l-walker', 240, [2.05 - .2 - .01, .67, 1.75], 1e-4);
  // Two are born and one leaves in the same tick, where the document says; a tick later they fall.
  if (at('i-crate', 40) || at('j-bead', 40) || !at('f-pill', 40) || at('f-pill', 41)) out.push('the batch of tick 40 is not taken at once');
  place('i-crate', 41, [-1, 1.1, 1.15]); place('j-bead', 41, [1.62, 1.3, -.5]); place('i-crate', 42, [-1, 1.1 - fallen(1), 1.15]);
  if (JSON.stringify(frames[40].despawned.map(({id, reason, tick}) => [id, reason, tick])) !== '[["f-pill","host-request",41]]') out.push('what is told of the departure: ' + JSON.stringify(frames[40].despawned));
  // One of the batch of tick 100 was there already: none of it is done, and only that tick says so.
  if (frames.some(({refused}, k) => !!refused !== (k === 100)) || frames.some((_, k) => at('k-late', k + 1))) out.push('the batch of tick 100 is not refused whole');
  // On the floor, whose top is at 20 cm: a crate of half a metre, balls on their radius, the head on its, the drum on its base and then, pushed over, on its side.
  for (const [id, tall] of [['i-crate', .25], ['j-bead', .18], ['e-ball', .22], ['h-head', .46], ['g-drum', .24]]) high(id, 240, .2 + tall);
  high('g-drum', 119, .2 + .25);
  // A board of 34 cm by 4 let go at 40 degrees from a hinge: as a pendulum it takes 0.9867 s to be back, 59 ticks, and is on the other side after 30. Its edge never leaves the hook.
  const leans = tick => { const [x, y, z, w] = at('m-sign', tick).rotation; if (Math.hypot(x, y) > 1e-4) out.push('the hinge is bent at ' + tick); return 2 * Math.atan2(z, w) * 180 / Math.PI; };
  for (let k = 1; k <= 240; k++) { const [x, y, z] = at('m-sign', k).position, turn = leans(k) * Math.PI / 180; say('the hook at ' + k, [x - .17 * Math.sin(turn), y + .17 * Math.cos(turn), z], [1.75, 1.3, .2], 5e-4); }
  say('how far the board swings', [leans(30), leans(59), leans(118)], [40, -40, -40], 2);
  // A corner of the post, a slope of four in five and the wall, met by rays.
  const ray = id => rays.find(row => row.id === id)?.hit, slope = Math.hypot(1, .8);
  for (const [id, who, distance, normal] of [['mast', 'd-mast', 3.4, [.6, 0, .8]], ['rock', 'c-rock', 2.4, [0, 1 / slope, .8 / slope]], ['wall', 'b-wall', 5.05, [-1, 0, 0]]]) {
    if (ray(id)?.id !== who) { out.push(`the ray ${id} meets ${ray(id)?.id}`); continue; }
    say('how far the ray ' + id + ' goes', [ray(id).distance], [distance], 2e-6); say('what faces the ray ' + id, ray(id).normal, normal, 1e-6);
  }
  return out;
}
