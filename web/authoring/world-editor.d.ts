import type {SceneAssetOptions, SceneMaterial, SceneTexture} from '../src/scene-schema.js';
import type {WorldDocument} from '../src/world.js';

export const MAX_COMMANDS: number;
export const MAX_HISTORY: number;

type Vec3 = readonly [number, number, number];
type Quat = readonly [number, number, number, number];

/** One step of a batch. A batch is a transaction: references are judged on its result, not command by command. */
export type WorldEditCommand =
  /** Any node. `null` removes a field; setting `rotation` drops `quaternion` and the reverse. */
  | {kind: 'setTransform'; id: string; position?: Vec3 | null; rotation?: Vec3 | null; quaternion?: Quat | null; scale?: number | Vec3 | null}
  | {kind: 'setNodeMaterial'; id: string; material: string | null}
  /** The body of an entity (a root node), as in `simulation.bodies` without its `id`; `null` removes it. It keeps its place in the list. */
  | {kind: 'setBody'; id: string; body: {[field: string]: unknown} | null}
  /** The actor of an entity, as in `simulation.actors` without its `id`; `null` removes it. */
  | {kind: 'setActor'; id: string; actor: {[field: string]: unknown} | null}
  /** A new root node with its optional body and actor. */
  | {kind: 'addEntity'; node: {id: string; [field: string]: unknown}; body?: {[field: string]: unknown}; actor?: {[field: string]: unknown}}
  /** A root node, every part below it, and its body and actor. */
  | {kind: 'removeEntity'; id: string}
  /** Add a resource, or replace the one of the same `id` in place. */
  | {kind: 'setMaterial'; material: SceneMaterial}
  | {kind: 'removeMaterial'; id: string}
  | {kind: 'setTexture'; texture: SceneTexture}
  | {kind: 'removeTexture'; id: string};

export type WorldEditFinding = {
  /** Index of the command at fault, or null when the batch or the resulting document is. */
  command: number | null;
  /** `commands[i].field`, `commands`, or `document` for a refusal by the world's own admission. */
  path: string;
  message: string;
};
export type WorldEditChange = {kind: 'node' | 'body' | 'actor' | 'material' | 'texture'; id: string; change: 'added' | 'changed' | 'removed'};

export interface WorldEditor {
  readonly revision: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** A detached copy of the document. */
  snapshot(): WorldDocument;
  /** Would this batch be accepted? Changes nothing and does not throw for a refused batch. */
  validate(commands: readonly WorldEditCommand[]): {ok: boolean; findings: WorldEditFinding[]};
  /** The document this batch would produce, and what it changes. Changes nothing. `document` is null when refused. */
  preview(commands: readonly WorldEditCommand[]): {ok: boolean; findings: WorldEditFinding[]; document: WorldDocument | null; changes: WorldEditChange[]; revision: number};
  /**
   * Apply the whole batch or none of it. Throws RangeError for a stale revision, or for a refused batch
   * with its `findings`. A batch that changes nothing returns the same revision and leaves no history.
   */
  commit(expectedRevision: number, commands: readonly WorldEditCommand[]): {revision: number; changes: WorldEditChange[]};
  undo(expectedRevision: number): number;
  redo(expectedRevision: number): number;
}

/**
 * Edit a world document outside any running engine. The candidate of every batch passes
 * `validateWorldDocument`, the admission `createWorld` applies; no physics is created.
 */
export function createWorldEditor(source: WorldDocument, options?: SceneAssetOptions & {
  /** Undo depth, 1..64 (default 32). */
  historyLimit?: number;
}): WorldEditor;
