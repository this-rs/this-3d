import type {Camera, Group, InstancedMesh, Material, Mesh, Object3D} from 'three';
export type ScenePickRegistry = {
  /** Register an attached root. The returned function releases this exact registration. */
  register(id: string, root: Object3D): () => boolean;
};
/** Only currently attached descendants of this host-owned anchor are pickable. */
export function createScenePickRegistry(anchor: Object3D): ScenePickRegistry;
export function instanceScenery(scene: Object3D, objects: Iterable<Mesh>, cellSize?: number,
  options?: {pickRegistry?: ScenePickRegistry}): InstancedMesh[];
/**
 * Has every mesh under `root` be drawn, shaded and found where it is at each frame. Three goes on looking for one that bones carry
 * or that takes other shapes where it was when it was first drawn, and leaves out a corner of what is turned inside something
 * that is longer one way than the other. The nodes of a scene and the assets of a catalogue have it already: this is for what a
 * host makes or loads by itself, once. Returns `root`.
 */
export function boundMeshes<T extends Object3D>(root: T): T;
export function terrainMesh(grid: {vertices: Float32Array; uv: Float32Array; triangles: Uint32Array; cells: number},
  material: Material, span?: number): Group;
/** Full axis-aligned viewport in client CSS pixels, typically canvas.getBoundingClientRect(). */
export type SceneViewport = {left: number; top: number; width: number; height: number};
export type ScenePointer = {clientX: number; clientY: number; rect: SceneViewport};
export type SceneProjection = {clientX: number; clientY: number; ndcDepth: number};
export type SceneClientRay = {origin: [number, number, number]; direction: [number, number, number]};
/** Standard WebGL perspective/orthographic camera; null outside clip space. Does not test occlusion. */
export function projectScenePoint(camera: Camera, point: readonly [number, number, number], rect: SceneViewport): SceneProjection | null;
/** Same CSS pointer mapping as picking. Unit world-space ray, not clipped to the camera near/far planes. */
export function rayFromClientPoint(camera: Camera, pointer: ScenePointer): SceneClientRay | null;
export type ScenePick = {id: string; distance: number; point: [number, number, number]; instanceId?: number};
export function pickSceneObject(camera: Camera,
  objects: ReadonlyMap<string, Object3D> | ScenePickRegistry, pointer: ScenePointer): ScenePick | null;
