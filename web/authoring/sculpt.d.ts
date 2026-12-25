import type {MeshEditDocument, MeshEditOptions, StaticMeshAsset} from './mesh-asset.js';

/**
 * One brush, as the editor takes it: `{kind: 'operations', name: 'sculpt'}` tells its fields. It moves points and neither makes
 * nor removes any.
 */
export interface SculptStroke {
  readonly op: 'sculpt';
  readonly brush: 'smooth' | 'inflate' | 'pinch' | 'flatten' | 'grab' | 'crease' | 'clay';
  readonly center: readonly [number, number, number];
  readonly radius: number;
  readonly [field: string]: unknown;
}
export interface SculptJournal {
  readonly version: 1;
  /** SHA-256 of the source: the strokes are made on no other. */
  readonly source: string;
  readonly strokes: readonly SculptStroke[];
}
export interface SculptOptions {
  /** One request of the mesh editor, a string of JSON, to its answer: `editMesh` in a Worker, or the `mesh-edit` binary. */
  readonly edit: (request: string) => string | Uint8Array | Promise<string | Uint8Array>;
  /** How many times each level is cut in four, from the coarsest on. Default `[0, 1, 2]`. */
  readonly levels?: readonly number[];
  /** Strokes of another figure of the same source, made again on this one. */
  readonly journal?: SculptJournal;
  readonly limits?: MeshEditOptions['limits'];
  /** How many strokes are taken back from what is held; beyond, those that stay are made again. Default 8. */
  readonly keep?: number;
  /** What a level is a file of, where it is no still mesh: `document => figure.with({name: document}).bytes` of `openFigure`. */
  readonly cook?: (document: MeshEditDocument) => Uint8Array | readonly Uint8Array[] | Promise<Uint8Array | readonly Uint8Array[]>;
}
export interface Sculpt {
  readonly levels: {cuts: number; triangles: number}[];
  readonly strokes: SculptStroke[];
  /** How many strokes `redo` can make again. */
  readonly undone: number;
  /** What a stroke would make of a level, the coarsest unless another is asked for; nothing keeps it. */
  preview(stroke: SculptStroke, options?: {level?: number}): Promise<{document: MeshEditDocument; journal: unknown}>;
  /** Makes a stroke on every level. Refused on one of them, it is made on none. */
  stroke(stroke: SculptStroke): Promise<void>;
  /** The stroke that was taken back, or null when there was none. */
  undo(): Promise<SculptStroke | null>;
  redo(): Promise<SculptStroke | null>;
  journal(): SculptJournal;
  /** A level as the editor has it. */
  document(level?: number): MeshEditDocument;
  /** A level as GLBs of the asset catalogue: one, or parts in the order of its faces where one would be too large; or what `cook` made. */
  cook(level?: number): Promise<{bytes: Uint8Array; sha256: string}[]>;
}
/**
 * A figure that is edited by strokes at several levels of detail at once, with the way back and a journal that makes it again.
 * It asks the editor one thing at a time, shows nothing and publishes nothing.
 */
export function createSculpt(source: {readonly mesh: StaticMeshAsset; readonly creases?: readonly (readonly [number, number])[]}, options: SculptOptions): Promise<Sculpt>;
