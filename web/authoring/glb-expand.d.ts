export const GLB_EXPAND_FORMAT: 'this.glb-expand/1';
/** The extensions that are gone from the result. Any other is carried through, and refused at admission. */
export const GLB_EXPANDED: readonly ['EXT_meshopt_compression', 'KHR_meshopt_compression', 'KHR_mesh_quantization', 'KHR_texture_transform'];
export type GlbExpandReport = {
  format: 'this.glb-expand/1';
  /** False when the file uses none of `GLB_EXPANDED`: the bytes returned are the bytes given. */
  changed: boolean;
  /** Which of them the file used. */
  removed: string[];
  /** Compressed buffer views decoded. */
  streams: number;
  /** Accessors written again as plain floats. */
  rewritten: number;
};
/** What decodes a stream into exactly `count` elements of `stride` bytes, or throws. */
export type GlbStreamDecoder = {
  ready: Promise<unknown>;
  decodeGltfBuffer(target: Uint8Array, count: number, stride: number, source: Uint8Array, mode: string, filter?: string): void;
};
/**
 * Give back a GLB packed by `gltfpack`, or by any tool that writes the same
 * extensions, as a plain one. Offline, bytes to bytes, deterministic. Every
 * size the file declares is held to `decodedBytes` (48 MiB, and it can only be
 * lowered) before anything is decoded.
 */
export function expandGlb(bytes: Uint8Array, options?: {decodedBytes?: number; decoder?: GlbStreamDecoder}): Promise<{bytes: Uint8Array; report: GlbExpandReport}>;
