// One scene that is about nothing, for every backend at once: a solid of each shape, parts that hang from parts, a hinge, an
// asset that is named by its ID, someone who walks, and what a host asks for at its ticks. Plain data, but for `posed`.
/** What the document calls `bust`: who runs it approves these bytes and no others. */
export const ASSET = {id: 'bust', sha256: '4160cade95dafc6ef16fe4288df8eb63ed5d0bc8fc2aa1b092e074128cdbf088', license: 'CC0-1.0', provenance: 'this-3d'};

const box = (width, height, depth) => ({kind: 'box', width, height, depth}), rod = (radius, height) => ({kind: 'cylinder', radius, height}), ball = radius => ({kind: 'sphere', radius});
const floor = .2, S = 1 / Math.sqrt(5);

/** How long it lasts, and the ticks whose picture is drawn. */
export const TICKS = 240, MOMENTS = [12, 90, 240];
/** The tick at which two are born and one leaves, and the one at which nothing comes of it. */
export const BORN = 40, REFUSED = 100;
/** Where the face of the wall is, on which side of it everything stands. */
export const WALL = 2.05, FLOOR = floor;
/** The post that carries three arrows, one for each axis: turned about Y by the angle whose cosine is 3/5 and whose sine is -4/5. */
export const MAST = {from: [-1.7, 1, -.5], to: [-.9, 1, -.5], ticks: 120, arm: 1.1, high: .5, turn: [0, -S, 0, 2 * S]};
/** A corner cut off a block: X, Y and Z of a slope that leans towards the one who looks. */
export const ROCK = {at: [1.1, floor, -1.5], points: [[-.7, 0, -.5], [.7, 0, -.5], [.7, 0, .5], [-.7, 0, .5], [-.7, .8, -.5], [.7, .8, -.5]]};

/** A board that hangs by its upper edge from a hook on the wall, let go at 40 degrees. */
export const SIGN = {hook: [1.75, 1.3, .2], size: [.04, .34, .5], from: 40};
const lean = SIGN.from * Math.PI / 180, hangs = [SIGN.hook[0] - SIGN.size[1] / 2 * Math.sin(lean), SIGN.hook[1] - SIGN.size[1] / 2 * Math.cos(lean), SIGN.hook[2]];

/** What the asset shows is a ball with two ears; what touches the others is three balls. */
const HEAD = {kind: 'compound', parts: [{shape: {kind: 'sphere', radius: .46}}, {shape: {kind: 'sphere', radius: .12}, position: [.34, .53, .07]}, {shape: {kind: 'sphere', radius: .12}, position: [-.34, .53, .07]}]};
export const HEAD_PARTS = HEAD.parts;

const hung = (id, parent, material, position, primitive, more = {}) => ({id, parent, material, position, primitive, castsShadow: true, receivesShadow: true, ...more});
const put = (id, material, position, primitive, more = {}) => ({id, material, position, primitive, castsShadow: true, receivesShadow: true, ...more});
/** An arrow along X, Y or Z of the post, that starts where the post ends: a rod that is turned from Y, and at its end a ball that hangs from the rod. */
const arm = (axis, material, rotation, from) => [hung('d-mast.' + axis, 'd-mast', material, [0, 1, 2].map(k => ['x', 'y', 'z'][k] === axis ? (MAST.arm + from) / 2 : k === 1 ? MAST.high : 0), rod(.06, MAST.arm - from), {rotation}), hung(`d-mast.${axis}.tip`, 'd-mast.' + axis, material, [0, (MAST.arm - from) / 2, 0], ball(.2))];

/** The world, a `this.world/1` document. */
export const document = () => ({format: 'this.world/1', seed: 7, scene: {version: '2', title: 'One scene', camera: {position: [.1, 2.95, 6.6], target: [.1, .75, 0], fov: 38, near: .1, far: 40},
  lights: [{kind: 'ambient', intensity: .6}, {kind: 'directional', direction: [.5, -1, -.6], intensity: 2.2, color: [1, .95, .85], castsShadow: true, shadowExtent: 5, shadow: {mapSize: 2048}}, {kind: 'point', position: [-2.4, 2.6, 2.4], intensity: 5, color: [.8, .9, 1]}],
  textures: [{id: 'checks', kind: 'procedural', procedural: {type: 'checker', scale: 8, colorA: '#d8d4c8', colorB: '#8a929c'}}],
  materials: [{id: 'floor', roughness: .9, baseColorTexture: 'checks'}, ...Object.entries({grey: [.5, .52, .55], sand: [.75, .62, .4], red: [.8, .05, .04], green: [.05, .8, .08], blue: [.05, .12, .8], white: [.85, .85, .85], brass: [.85, .6, .2]}).map(([id, baseColor]) => ({id, baseColor, roughness: .6}))],
  nodes: [
    put('a-floor', 'floor', [0, floor / 2, 0], box(8, floor, 6)), put('b-wall', 'grey', [WALL + .15, .8, 0], box(.3, 1.2, 4)), hung('b-wall.hook', 'b-wall', 'grey', [SIGN.hook[0] - WALL, SIGN.hook[1] - .8, SIGN.hook[2]], rod(.03, .34), {rotation: [0, 0, 90]}),
    {id: 'c-rock', material: 'sand', position: ROCK.at, castsShadow: true, receivesShadow: true, mesh: {positions: ROCK.points.flat(), indices: [0, 1, 2, 0, 2, 3, 0, 4, 5, 0, 5, 1, 3, 2, 5, 3, 5, 4, 0, 3, 4, 1, 5, 2]}},
    put('d-mast', 'grey', MAST.from, box(.16, 1.6, .16), {quaternion: MAST.turn}), ...arm('x', 'red', [0, 0, -90], .07), ...arm('y', 'green', [0, 0, 0], .79), ...arm('z', 'blue', [90, 0, 0], .07),
    put('e-ball', 'brass', [-.9, 1.25, .9], ball(.22)), put('f-pill', 'white', [.15, 1.1, .25], {kind: 'capsule', radius: .16, halfHeight: .22}, {rotation: [0, 0, 25]}), put('g-drum', 'sand', [1.3, .9, .2], rod(.24, .5)),
    {id: 'h-head', asset: 'bust', position: [.4, 1.5, -.6], rotation: [0, -25, 0], castsShadow: true, receivesShadow: true},
    put('i-crate', 'brass', [-1, 1.1, 1.15], box(.5, .5, .5)), hung('i-crate.lid', 'i-crate', 'white', [0, .29, 0], box(.36, .08, .36)), put('j-bead', 'white', [1.62, 1.3, -.5], ball(.18)), put('k-late', 'blue', [0, 2.2, 1.6], box(.4, .4, .4)),
    // The document says where its feet are; once it walks, its place is that of its middle.
    put('l-walker', 'grey', [-2.2, floor, 1.75], {kind: 'capsule', radius: .3, halfHeight: .35}), hung('l-walker.nose', 'l-walker', 'red', [.3, .35, 0], ball(.1)), hung('l-walker.sole', 'l-walker', 'white', [0, -.64, 0], rod(.34, .04)),
    put('m-sign', 'red', hangs, box(...SIGN.size), {rotation: [0, 0, -SIGN.from]})]},
simulation: {actors: [{id: 'l-walker', radius: .3, halfHeight: .35, speed: 1.5}], bodies: [
  {id: 'a-floor', mode: 'fixed', shape: {kind: 'compound', parts: [-2, 2].map(x => ({shape: {kind: 'box', halfExtents: [2, floor / 2, 3]}, position: [x, 0, 0]}))}}, {id: 'b-wall', mode: 'fixed', shape: {kind: 'box', halfExtents: [.15, .6, 2]}},
  {id: 'c-rock', mode: 'fixed', shape: {kind: 'convexHull', points: ROCK.points}}, {id: 'd-mast', mode: 'kinematic', shape: {kind: 'box', halfExtents: [.08, .8, .08]}},
  {id: 'e-ball', mode: 'dynamic', shape: {kind: 'sphere', radius: .22}, velocity: [12, 0, 0], density: 700}, {id: 'f-pill', mode: 'dynamic', shape: {kind: 'capsule', radius: .16, halfHeight: .22}, density: 700}, {id: 'g-drum', mode: 'dynamic', shape: {kind: 'cylinder', radius: .24, halfHeight: .25}, density: 700},
  {id: 'h-head', mode: 'dynamic', shape: HEAD, density: 700}, {id: 'm-sign', mode: 'dynamic', shape: {kind: 'box', halfExtents: SIGN.size.map(side => side / 2)}, density: 700}, ...[['i-crate', {kind: 'box', halfExtents: [.25, .25, .25]}], ['j-bead', {kind: 'sphere', radius: .18}], ['k-late', {kind: 'box', halfExtents: [.2, .2, .2]}]].map(([id, shape]) => ({id, mode: 'dynamic', shape, activation: 'host'}))],
joints: [{kind: 'revolute', a: 'b-wall', b: 'm-sign', anchorA: [SIGN.hook[0] - WALL - .15, SIGN.hook[1] - .8, SIGN.hook[2]], anchorB: [0, SIGN.size[1] / 2, 0], axisA: [0, 0, 1], axisB: [0, 0, 1]}],
paths: [{id: 'd-mast', keys: [{tick: 0, position: MAST.from}, {tick: MAST.ticks, position: MAST.to}]}]}});

/** What is asked of it, tick by tick, in the envelope that the native runner reads: a walk, a push, a birth with a departure in one tick, and later a batch whose last member cannot be. */
export const fixture = () => ({format: 'this-3d.native-conformance/1', ticks: TICKS, refusals: 'told', world: document(),
  intents: [{actor: 'l-walker', tick: 0, ticks: TICKS, move: [1, 0]}],
  wrenches: Array.from({length: 20}, (_, k) => ({body: 'g-drum', atTick: 120 + k, torque: [300, 0, 0]})),
  spawns: [{body: 'i-crate', atTick: BORN}, {body: 'j-bead', atTick: BORN}, {body: 'k-late', atTick: REFUSED}, {body: 'i-crate', atTick: REFUSED}],
  despawns: [{body: 'f-pill', atTick: BORN}],
  rays: [{id: 'mast', origin: [MAST.to[0], 1.7, 3], direction: [0, 0, -1]}, {id: 'rock', origin: [ROCK.at[0], 3, ROCK.at[2]], direction: [0, -1, 0]}, {id: 'wall', origin: [-3, 1.2, -1.9], direction: [1, 0, 0]}].map(ray => ({...ray, tick: TICKS, maxDistance: 10}))});

/** The document as it stands at a tick, `poses` being those of a frame: who is not there is not drawn, nor what hangs from it. */
export function posed(source, poses) {
  const told = new Map(poses.filter(Boolean).map(({id, position, rotation}) => [id, {position, quaternion: rotation}])), simulated = new Set([...source.simulation.bodies, ...source.simulation.actors].map(({id}) => id)), kept = new Set(), nodes = [];
  for (const {position, rotation, quaternion, ...node} of source.scene.nodes) {
    if (node.parent !== undefined ? !kept.has(node.parent) : simulated.has(node.id) && !told.has(node.id)) continue;
    kept.add(node.id);
    nodes.push({...node, ...told.get(node.id) ?? {position, ...(rotation ? {rotation} : {}), ...(quaternion ? {quaternion} : {})}});
  }
  return {...source.scene, nodes};
}
