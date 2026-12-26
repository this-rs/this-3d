export interface MeshAssetFace {
  readonly vertices: readonly [number, number, number];
  readonly uv?: readonly [MeshAssetUv, MeshAssetUv, MeshAssetUv];
  readonly material?: number;
  /** Optional authored corner normals; if set these override computed normals. */
  readonly normals?: readonly [MeshAssetNormal, MeshAssetNormal, MeshAssetNormal];
}
export type MeshAssetNormal = readonly [number, number, number];
export type MeshAssetUv = readonly [number, number];
export interface StaticMeshAsset {
  readonly positions: readonly (readonly [number, number, number])[];
  readonly faces: readonly MeshAssetFace[];
  /** Linear RGBA, one tuple per vertex. Does not change material alpha mode. */
  readonly colors?: readonly (readonly [number, number, number, number])[];
}
export interface MeshAssetShading {
  /** Explicit edges in the supplied mesh numbering (e.g. refined Loop creases). */
  readonly creases?: readonly (readonly [number, number])[];
}
/** Cook a static indexed CCW mesh into the local GLB catalog profile. */
export function cookStaticMeshGlb(mesh: StaticMeshAsset, options?: MeshAssetShading): Uint8Array;
/** Cook bounded face-order partitions with normals shared across boundaries. */
export function cookStaticMeshGlbParts(mesh: StaticMeshAsset, options?: MeshAssetShading & {readonly facesPerPart?: number}): Uint8Array[];
/** Editor document: polygons, sharp edges and attributes as returned by the Rust editor. */
export interface MeshEditDocument {
  readonly positions: readonly (readonly [number, number, number])[];
  readonly faces: readonly { readonly vertices: readonly number[]; readonly uv?: readonly MeshAssetUv[]; readonly material?: number; readonly marks?: number }[];
  /** `[a, b, sharpness]`, 1..254 levels or 255 for always. */
  readonly sharp_edges?: readonly (readonly [number, number, number])[];
  readonly colors?: readonly (readonly [number, number, number, number])[];
  /** Named weights, one a point: those of a skeleton have the names of its bones. */
  readonly groups?: Readonly<Record<string, readonly number[]>>;
  /** Named shapes: how far each point goes when one weighs one. */
  readonly shapes?: Readonly<Record<string, readonly (readonly [number, number, number])[]>>;
  readonly normals?: readonly (readonly (readonly [number, number, number])[])[];
}
export interface MeshEditOptions { readonly mesh?: MeshEditDocument | StaticMeshAsset; readonly limits?: { readonly max_vertices: number; readonly max_faces: number } }
/** One operation request: `{kind:'operations'}` lists the catalogue; any stack operation name is a `kind`. */
export function meshEditRequest(operation: { readonly kind: string; readonly [field: string]: unknown }, options?: MeshEditOptions): string;
/** A stack of 1 to 64 `{op, select?, ...}` operations; `dryRun` validates and measures without the mesh. */
export function applyStackRequest(ops: readonly { readonly op: string; readonly [field: string]: unknown }[], options?: MeshEditOptions & { readonly dryRun?: boolean }): string;
/** Triangle mesh, authored attributes and creases for the cook; throws on polygons (triangulate first). */
export function toStaticMesh(document: MeshEditDocument): { readonly mesh: StaticMeshAsset; readonly creases: readonly (readonly [number, number])[] };
