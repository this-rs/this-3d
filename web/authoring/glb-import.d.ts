export const GLB_IMPORT_FORMAT: 'this.glb-import/1';
export type GlbImportUnit = 'm' | 'cm' | 'mm' | 'in' | 'ft';
/** Metres per source unit. */
export const GLB_IMPORT_UNITS: Readonly<Record<GlbImportUnit, number>>;
export type GlbImportReport = {
  format: 'this.glb-import/1'; unit: GlbImportUnit; up: 'y' | 'z';
  /** Metres per source unit applied. */
  scale: number;
  /** False for `{unit: 'm', up: 'y'}`: the bytes returned are the bytes given. */
  changed: boolean;
  /** Scene roots placed under the conversion node. */
  roots: number;
  /** Column-major conversion carried by that node, when changed. */
  matrix?: number[];
};
/**
 * Declare the unit and up axis a GLB was authored in; get it in metres, +Y up.
 * Offline, bytes to bytes, deterministic. At most 64 MiB, one scene. A file
 * already converted, malformed or oversized is refused before it is decoded.
 */
export function importGlb(bytes: Uint8Array, source?: {unit?: GlbImportUnit; up?: 'y' | 'z'}): {bytes: Uint8Array; report: GlbImportReport};
