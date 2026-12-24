import type {BufferGeometry, Camera, Mesh, MeshPhysicalMaterial, Scene, Vector3, WebGLRenderer} from 'three';

export type ClearMesh = Mesh<BufferGeometry, MeshPhysicalMaterial>;
export type ClearBodies = {
  /** Takes the pictures that the next frame looks at, from where the camera now is. Before each `render`. */
  update(): void;
  /** Gives the meshes their materials back, and the pictures to the graphics processor. */
  dispose(): void;
};
/**
 * Draws the clear meshes of a scene by following the light through them: bent at each face (Snell), split there (Fresnel),
 * faded by what it goes through (Beer-Lambert), with the scene in its faces and behind it. Each mesh is closed and has one
 * physical material with some `transmission`; its `thickness` is not used, and above a roughness of 0.045 it is looked
 * through facet by facet. The sides of a box, a sphere, a cylinder or a capsule that Three made are where they are to the
 * last digit; those of any other body are found in pictures of it.
 */
export function createClearBodies(renderer: WebGLRenderer, scene: Scene, camera: Camera, meshes: readonly ClearMesh[], options?: {
  /** Texels along the side of the picture of what is around a body that is not a flat sheet: 16 to 1024. Default 128. */
  around?: number;
  /** Facets of a rough body that a pixel looks through: a power of two up to 256. Default 16, as the tracer. */
  facets?: number;
  /** What draws the sky, where the scene has one of ours: `environment.skyMesh` of `buildSceneV2`. It is then worked out for the way of each ray. */
  sky?: Mesh | null;
}): ClearBodies;

export type FlatFace = {normal: Vector3; centre: Vector3; /** m² in the frame of the mesh. */ area: number; /** How far its points are from its plane, over its size. */ strays: number};
/** The flat faces of a geometry along its own axes; `whole` is the area of all its triangles. */
export function flatFaces(geometry: BufferGeometry): FlatFace[] & {whole: number};
