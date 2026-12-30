import type {Camera, Group, InstancedMesh, Material, Mesh, Object3D} from 'three';
export type ObserverProfile = 'human'|'eagle'|'plane'|'cat';
export type ObserverLod = {
  readonly profile:ObserverProfile;
  readonly reach:number;
  detail(x:number,y:number,z:number,radius?:number):number;
};
/** Snapshot a perspective camera. Focus in NDC defaults to the centre. */
export function createObserverLod(camera:import('three').PerspectiveCamera,
  options?:{profile?:ObserverProfile;focusX?:number;focusY?:number}):ObserverLod;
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
  material?: Material, span?: number): Group;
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

export type DaylightOptions = {
  /** World XZ, Y up. Supply height for static horizon shadows and indirect light. */
  height?:(x:number,z:number)=>number;
  sun?: {x:number;y:number;z:number};
  size?: number; step?: number; centerX?: number; centerZ?: number;
  shadowMin?: number; shadowMax?: number;
  albedo?: import('three').ColorRepresentation; roughness?:number; exposure?:number;
};
export const daylightGLSL:string;
/** Share uniforms between custom outdoor shaders. Dispose when all users are done. */
export function createDaylight(options?:DaylightOptions): {
  material:import('three').ShaderMaterial;
  uniforms: {
    sun:{value:import('three').Vector3}; axis:{value:import('three').Vector2};
    moonDirection:{value:import('three').Vector3}; moonPositionKm:{value:import('three').Vector3};
    moonRadius:{value:number}; sunRadius:{value:number};
    moonlight:{value:number}; solarEclipse:{value:number}; lunarEclipse:{value:number};
    solarTint:{value:import('three').Vector3}; lunarTint:{value:import('three').Vector3}; skyTint:{value:import('three').Vector3};
    dayCenter:{value:import('three').Vector2}; lightMap:{value:import('three').DataTexture|null};
    dayExposure:{value:number}; albedo:{value:import('three').Color}; roughness:{value:number};
  };
  dispose():void;
};

/** Directional optical depth for static canopy lighting. Receiver IDs index the baked buffer. */
export function createFoliageLight(sun:{x:number;y:number;z:number}, options?:{texel?:number;maxSide?:number}):{
  cast(x:number,y:number,z:number,radius:number,depth:number):void;
  receiver(x:number,y:number,z:number,bias?:number):number;
  bake():Float32Array;
};
