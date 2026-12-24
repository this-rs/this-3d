// Things all around an eye, one sector of thirty degrees after another: a sheet that a bone draws out from one metre to seven
// in a second, one that takes another shape meanwhile, a block, a ball overhead; a slab and four pins, turned by half a right
// angle on a bar that is drawn out to three times its length; and a ring of posts that is one batch. Whoever looks one way has most
// of it behind or beside him, and some of it comes into sight from there.
/** How many ways there are to look, the ticks at which one does, and how far apart the sectors are. */
export const SECTORS = 12, TICKS = [0, 24, 60];
const turn = k => 2 * Math.PI * k / SECTORS, at = (angle, far, y) => [Math.sin(angle) * far, y, -Math.cos(angle) * far], facing = angle => [0, -angle * 180 / Math.PI, 0];

/** The heading of a sector, in radians, from -Z to +X. */
export const heading = turn;
/** The scene, whose sheets show the assets `out` and `bow`. */
export const around = ({shadows = true} = {}) => ({version: '2', camera: {position: [0, 1.4, 0], target: [0, 1.4, -1], fov: 34, near: .1, far: 60},
  lights: [{kind: 'ambient', intensity: .5}, {kind: 'directional', direction: [-.4, -1, -.3], intensity: 2, ...(shadows ? {castsShadow: true, shadowExtent: 16} : {})}],
  materials: [{id: 'stone', baseColor: [.6, .58, .52], roughness: .9}, {id: 'brass', baseColor: [.8, .6, .2], roughness: .5, metallic: .4}, {id: 'moss', baseColor: [.2, .5, .25], roughness: .9}],
  nodes: [
    {id: 'floor', material: 'stone', position: [0, -.05, 0], primitive: {kind: 'box', width: 40, height: .1, depth: 40}, receivesShadow: true},
    {id: 'ring', material: 'moss', primitive: {kind: 'cylinder', radius: .06, height: 1.2}, castsShadow: true, instances: Array.from({length: 96}, (_, k) => ({position: at(2 * Math.PI * (k + .5) / 96, 13, .6)}))},
    ...Array.from({length: SECTORS}, (_, k) => k).flatMap(k => [
      // Both start at the left of their sector and end in the next one, or in the one after.
      {id: 'out' + k, asset: 'out', position: at(turn(k - .4), 7, .5), rotation: facing(turn(k)), castsShadow: true},
      {id: 'bow' + k, asset: 'bow', position: at(turn(k - .2), 9, 2), rotation: facing(turn(k)), castsShadow: true},
      {id: 'block' + k, material: 'stone', position: at(turn(k + .3), 5, .3), rotation: facing(turn(k)), primitive: {kind: 'box', width: .5, height: .6, depth: .5}, castsShadow: true, receivesShadow: true},
      {id: 'ball' + k, material: 'brass', position: at(turn(k + .1), 11, 3.4), primitive: {kind: 'sphere', radius: .4}, castsShadow: true},
      // One corner of each is in sight for who looks at the sector before, and the ball that Three has round it is not.
      {id: 'long' + k, material: 'stone', position: at(turn(k + .243), 6, 1.4), rotation: facing(turn(k + .243)), scale: [3, 1, 1], primitive: {kind: 'box', width: .2, height: .02, depth: .02}},
      {id: 'slab' + k, parent: 'long' + k, material: 'brass', position: [0, -.5, 0], rotation: [0, 0, 45], primitive: {kind: 'box', width: .5, height: .5, depth: .1}, castsShadow: true},
      {id: 'pins' + k, parent: 'long' + k, material: 'moss', position: [0, .5, 0], rotation: [0, 0, 45], primitive: {kind: 'box', width: .06, height: .06, depth: .06}, castsShadow: true, instances: [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, y]) => ({position: [.22 * x, .22 * y, 0]}))},
    ])]});
