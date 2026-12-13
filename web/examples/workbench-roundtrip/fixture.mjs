// The same authored identifiers bind the editor nodes and World colliders.
export const gateY = 1.8;
export const scene = {version: '2', title: 'Gate corridor', camera: {
  kind: 'orthographic', position: [0, 1, 5], target: [0, 1, 0],
  left: -3, right: 3, top: 1.4, bottom: -1.4,
}, lights: [{kind: 'ambient', intensity: 1}], materials: [
  {id: 'berry', baseColor: '#f00070', emissive: '#ff0070', emissiveIntensity: 1},
  {id: 'ice', baseColor: '#1aaaf0', emissive: '#0099ee', emissiveIntensity: 1},
], nodes: [
  {id: 'ball', position: [-1.55, 1, 0], material: 'berry', primitive: {kind: 'sphere', radius: .23}},
  {id: 'gate', position: [0, 1, 0], material: 'ice', primitive: {kind: 'box', width: .4, height: .8, depth: 1.2}},
  {id: 'finish', position: [1.1, 1, 0], visible: false, primitive: {kind: 'sphere', radius: .32}},
]};

export const worldOptions = {
  format: 'this.world/1',
  simulation: {gravity: [0, 0, 0], bodies: [
    {id: 'ball', mode: 'dynamic', density: 1000, velocity: [4, 0, 0],
      friction: 0, restitution: 0, shape: {kind: 'sphere', radius: .23}},
    {id: 'gate', mode: 'fixed', friction: 0, restitution: 0,
      shape: {kind: 'box', halfExtents: [.2, .4, .6]}},
    {id: 'finish', mode: 'fixed', sensor: true, shape: {kind: 'sphere', radius: .32}},
  ]},
};
