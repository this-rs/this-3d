// A short opening: a travelling shot over a closed gate, a cut to a shot that
// follows the walker, the gate sinking, a lamp coming on, and five events.
// Plain data on both sides: this file has no import and runs no code.

export const scene = {
  version: '2',
  title: 'The gate',
  camera: {position: [7, 5, 11], target: [0, 1, 0], fov: 45},
  lights: [
    {kind: 'ambient', intensity: 0.9},
    {kind: 'directional', direction: [-2, -5, -3], intensity: 1.6, castsShadow: true, shadowExtent: 12},
    {kind: 'point', position: [0, 3.4, 0.8], color: [1, 0.72, 0.4], intensity: 0, distance: 14},
  ],
  textures: [{id: 'tiles', kind: 'procedural', procedural: {type: 'checker', colorA: '#2b3548', colorB: '#3a4660', scale: 12}}],
  materials: [
    {id: 'ground', baseColorTexture: 'tiles', roughness: 0.9},
    {id: 'stone', baseColor: '#9aa3b5', roughness: 0.8},
    {id: 'gate', baseColor: '#c8793a', roughness: 0.5, metallic: 0.2},
    {id: 'walker', baseColor: '#5fd0c5', roughness: 0.4},
  ],
  nodes: [
    {id: 'ground', primitive: {kind: 'plane', width: 24, depth: 24}, material: 'ground', receivesShadow: true},
    {id: 'post.left', primitive: {kind: 'box', width: 0.6, height: 3, depth: 0.6}, position: [-1.6, 1.5, 0], material: 'stone', castsShadow: true},
    {id: 'post.right', primitive: {kind: 'box', width: 0.6, height: 3, depth: 0.6}, position: [1.6, 1.5, 0], material: 'stone', castsShadow: true},
    {id: 'lintel', primitive: {kind: 'box', width: 3.8, height: 0.5, depth: 0.7}, position: [0, 3.25, 0], material: 'stone', castsShadow: true},
    {id: 'gate', primitive: {kind: 'box', width: 2.6, height: 3, depth: 0.2}, position: [0, 1.5, 0], material: 'gate', castsShadow: true},
    {id: 'walker', primitive: {kind: 'capsule', radius: 0.35, halfHeight: 0.55}, position: [0, 0.9, 7], material: 'walker', castsShadow: true},
  ],
};

export const cinematic = {
  format: 'this.cinematic/1',
  title: 'Opening',
  duration: 9,
  skippable: true,
  tracks: [
    {type: 'camera', path: 'catmullRom', keys: [
      // Shot 0: a travelling shot that curves down toward the gate.
      {at: 0, position: [9, 6, 12], target: [0, 1.5, 0], fov: 50},
      {at: 2, position: [3, 4, 10], target: [0, 1.5, 0], fov: 46, ease: 'easeInOut'},
      {at: 4, position: [-3, 2, 6], target: [0, 1.6, 0], fov: 40, ease: 'easeOut'},
      // Shot 1: same instant, cut: true. The camera now rides behind the walker.
      {at: 4, cut: true, follow: {node: 'walker', offset: [1.4, 1.5, 3.8]}, lookAt: {node: 'lintel', offset: [0, -2, 0]}, fov: 55},
      {at: 9, follow: {node: 'walker', offset: [0.6, 1.1, 3]}, lookAt: {node: 'lintel', offset: [0, -2, 0]}, fov: 55, ease: 'easeInOut'},
    ]},
    // The walker waits, then crosses the threshold.
    {type: 'node', node: 'walker', keys: [
      {at: 4, position: [0, 0.9, 7]},
      {at: 9, position: [0, 0.9, 1.2], ease: 'easeInOut'},
    ]},
    // The gate sinks into the ground and disappears.
    {type: 'node', node: 'gate', keys: [
      {at: 5, position: [0, 1.5, 0], visible: true},
      {at: 7, position: [0, -1.6, 0], ease: 'easeInOut'},
      {at: 7.2, visible: false},
    ]},
    // Light 2 is the point lamp of the scene (third entry of its lights).
    {type: 'light', light: 2, keys: [{at: 4.5, intensity: 0}, {at: 6, intensity: 5, ease: 'easeOut'}]},
    {type: 'events', events: [
      {at: 0, name: 'music.start', data: {track: 'opening'}},
      {at: 0.5, name: 'subtitle.show', data: {text: 'The gate has been closed for a hundred years.'}},
      {at: 3.6, name: 'subtitle.hide'},
      {at: 5, name: 'sfx.gate-open'},
      {at: 9, name: 'gameplay.resume'},
    ]},
    {type: 'fade', keys: [{at: 0, value: 1}, {at: 1.2, value: 0, ease: 'easeOut'}]},
    {type: 'letterbox', keys: [{at: 0, value: 0.12}, {at: 8, value: 0.12}, {at: 9, value: 0, ease: 'easeIn'}]},
  ],
};
