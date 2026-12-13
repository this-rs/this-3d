import type {SceneAssetOptions, SceneV2} from './scene-schema.js';

type Vec3 = readonly [number, number, number];
type Quat = readonly [number, number, number, number];

export type SceneTransformPatch = {
  id: string;
  /** Parent-local metres; null removes the property. */
  position?: Vec3 | null;
  /** Positive uniform or per-axis scale; null removes the property. */
  scale?: number | Vec3 | null;
} & (
  {rotation?: Vec3 | null; quaternion?: never} |
  {rotation?: never; quaternion?: Quat | null}
);

/** Primitive-only authored topology. No mesh/asset import or live collider edit. */
export type SceneTopologyOperation = {
  kind: 'addPrimitive';
  id: string;
  primitive: {kind: 'box'; width?: number; height?: number; depth?: number} | {kind: 'sphere'; radius?: number};
  position?: Vec3;
  parent?: string;
  material?: string;
} | {kind: 'remove'; id: string};

export interface SceneEditor {
  readonly revision: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** A detached document validated against the original host catalog. */
  snapshot(): SceneV2;
  /** Apply one undoable batch at the expected revision. Returns the resulting revision. */
  apply(expectedRevision: number, patches: readonly SceneTransformPatch[]): number;
  /** Atomically add box/sphere nodes or remove such nodes, with explicit parent checks. */
  applyTopology(expectedRevision: number, operations: readonly SceneTopologyOperation[]): number;
  undo(expectedRevision: number): number;
  redo(expectedRevision: number): number;
}

/** Edits a SceneV2 authoring document, never a live World or a physical checkpoint. */
export function createSceneEditor(source: unknown, options?: SceneAssetOptions & {
  /** Retain 1..64 state transitions, default 32. */
  historyLimit?: number;
}): SceneEditor;
