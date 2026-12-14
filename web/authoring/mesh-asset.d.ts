export interface MeshAssetFace {
  readonly vertices: readonly [number, number, number];
  readonly uv?: readonly [MeshAssetUv, MeshAssetUv, MeshAssetUv];
  readonly material?: number;
}
export type MeshAssetUv = readonly [number, number];
export interface StaticMeshAsset {
  readonly positions: readonly (readonly [number, number, number])[];
  readonly faces: readonly MeshAssetFace[];
}
/** Cook a static indexed CCW mesh into the local GLB catalog profile. */
export function cookStaticMeshGlb(mesh: StaticMeshAsset): Uint8Array;
/** Cook bounded face-order partitions with normals shared across boundaries. */
export function cookStaticMeshGlbParts(mesh: StaticMeshAsset, options?: {readonly facesPerPart?: number}): Uint8Array[];
