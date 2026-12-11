import type {Camera, Group, InstancedMesh, Material, Mesh, Object3D} from 'three';
export function instanceScenery(scene: Object3D, objects: Iterable<Mesh>, cellSize?: number): InstancedMesh[];
export function terrainMesh(grid: {vertices: Float32Array; uv: Float32Array; triangles: Uint32Array; cells: number},
  material: Material, span?: number): Group;
export type ScenePick = {id: string; distance: number; point: [number, number, number]; instanceId?: number};
export function pickSceneObject(camera: Camera,
  objects: ReadonlyMap<string, Object3D>, pointer: {clientX: number; clientY: number;
    rect: {left: number; top: number; width: number; height: number}}): ScenePick | null;
