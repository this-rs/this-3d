import type {Group, InstancedMesh, Material, Mesh, Object3D} from 'three';
export function instanceScenery(scene: Object3D, objects: Iterable<Mesh>, cellSize?: number): InstancedMesh[];
export function terrainMesh(grid: {vertices: Float32Array; uv: Float32Array; triangles: Uint32Array; cells: number},
  material: Material, span?: number): Group;
