import {mountWorkbench} from './view.mjs';

const scene = {version: '2', title: 'Workbench', camera: {
  kind: 'orthographic', position: [0, 0, 5], target: [0, 0, 0],
}, lights: [{kind: 'ambient', intensity: 1}], materials: [
  {id: 'berry', baseColor: '#f00070', emissive: '#ff0070', emissiveIntensity: 1},
  {id: 'ice', baseColor: '#1aaaf0', emissive: '#0099ee', emissiveIntensity: 1},
], nodes: [
  {id: 'magenta-ball', position: [-1.4, 0, 0], material: 'berry', primitive: {kind: 'sphere', radius: .42}},
  {id: 'cyan-box', position: [1.4, 0, 0], material: 'ice', primitive: {kind: 'box', width: .65, height: .65}},
]};

mountWorkbench(scene);
