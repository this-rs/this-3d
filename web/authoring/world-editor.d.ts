import type {SceneAssetOptions, SceneMaterial, SceneTexture, SceneV2} from '../src/scene-schema.js';
import type {DocumentPlace} from '../src/world-document.js';
import type {WorldDocument, WorldJoint, WorldSurface} from '../src/world.js';

export const MAX_COMMANDS: number;
export const MAX_HISTORY: number;
/** Admissions spent at most to find which commands a refusal needs. */
export const MAX_DIAGNOSES: number;
export const COMMAND_KINDS: readonly WorldEditCommand['kind'][];

type Vec3 = readonly [number, number, number];
type Quat = readonly [number, number, number, number];
type Component = {[field: string]: unknown};
type Node = SceneV2['nodes'][number];
/** What a node says of itself besides its name, its parent and its transform. */
type NodeFields = {[field in Exclude<keyof Node, 'id' | 'parent' | 'position' | 'rotation' | 'quaternion' | 'scale'>]?: Node[field] | null};
type Light = NonNullable<SceneV2['lights']>[number];
type Effect = NonNullable<SceneV2['effects']>[number];
type Simulation = NonNullable<WorldDocument['simulation']>;

/** One step of a batch. A batch is a transaction: references are judged on its result, not command by command. */
export type WorldEditCommand =
  /** Any node. `null` removes a field; setting `rotation` drops `quaternion` and the reverse. */
  | {kind: 'setTransform'; id: string; position?: Vec3 | null; rotation?: Vec3 | null; quaternion?: Quat | null; scale?: number | Vec3 | null}
  | {kind: 'setNodeMaterial'; id: string; material: string | null}
  /** `null` removes a field. Setting one of `mesh`, `primitive`, `asset` drops the others. */
  | {kind: 'setNode'; id: string; fields: NodeFields}
  /** A part: a node with a `parent`. */
  | {kind: 'addNode'; node: {id: string; parent: string; [field: string]: unknown}}
  /** A part and every node below it. */
  | {kind: 'removeNode'; id: string}
  /**
   * Hang a node from another, or make it a root with `null`. It stays where it is in the world (`keep: 'world'`, the
   * default), or keeps its numbers and goes where the new parent puts it (`'local'`). Refused when a stretched parent
   * would skew it: no position, rotation and scale can tell that.
   */
  | {kind: 'reparent'; id: string; parent: string | null; keep?: 'world' | 'local'}
  /** Every reference to it follows: parents, components, joints, effects; the nodes of a material; the materials of a texture; the bodies of a surface. */
  | {kind: 'rename'; of?: 'node' | 'material' | 'texture' | 'effect' | 'surface'; id: string; to: string}
  /** The body of an entity (a root node), as in `simulation.bodies` without its `id`; `null` removes it. It keeps its place in the list. */
  | {kind: 'setBody'; id: string; body: Component | null}
  /** The actor of an entity, as in `simulation.actors` without its `id`; `null` removes it. */
  | {kind: 'setActor'; id: string; actor: Component | null}
  /** The path of a kinematic body, as in `simulation.paths` without its `id`; `null` removes it. */
  | {kind: 'setPath'; id: string; path: Component | null}
  /** A new root node with its optional components. */
  | {kind: 'addEntity'; node: {id: string; [field: string]: unknown}; body?: Component; actor?: Component; path?: Component}
  /** A root node, every part below it, and its components. */
  | {kind: 'removeEntity'; id: string}
  /** Joints and lights have no name: `at` is the place of one in the document the batch was written for, whatever the batch does before. */
  | {kind: 'addJoint'; joint: WorldJoint}
  | {kind: 'setJoint'; at: number; joint: WorldJoint}
  | {kind: 'removeJoint'; at: number}
  | {kind: 'addLight'; light: Light}
  | {kind: 'setLight'; at: number; light: Light}
  | {kind: 'removeLight'; at: number}
  /** Add a resource, or replace the one of the same `id` in place. */
  | {kind: 'setMaterial'; material: SceneMaterial}
  | {kind: 'removeMaterial'; id: string}
  | {kind: 'setTexture'; texture: SceneTexture}
  | {kind: 'removeTexture'; id: string}
  | {kind: 'setEffect'; effect: Effect}
  | {kind: 'removeEffect'; id: string}
  | {kind: 'setSurface'; surface: WorldSurface}
  | {kind: 'removeSurface'; id: string}
  /** `null` removes a field. */
  | {kind: 'setWorld'; solver?: Simulation['solver'] | null; seed?: number | null; gravity?: Simulation['gravity'] | null; terrain?: Simulation['terrain'] | null}
  | {kind: 'setScene'; title?: string | null; caption?: string | null; camera?: SceneV2['camera'] | null; environment?: SceneV2['environment'] | null;
    post?: SceneV2['post'] | null; effectLimits?: SceneV2['effectLimits'] | null};

export type WorldEditFinding = {
  /**
   * Index of the command at fault. For a refusal by the world's own admission, the last of the commands it needs; null
   * when they could not be told apart within MAX_DIAGNOSES admissions, or when the batch itself is not one.
   */
  command: number | null;
  /** The other commands that refusal needs: with any one of them less, the rest does not meet it. */
  with?: number[];
  /** `commands[i].field`, `commands`, or `document` for a refusal by the world's own admission. */
  path: string;
  message: string;
  /** For `document`: where the admission stopped, in the document this batch would have made. */
  place?: DocumentPlace;
};
/**
 * `id` names the thing changed. For a joint or a light it is its place, `simulation.joints[2]`, in the document before
 * for one removed and after for one added; one that is replaced is both. For `world` and `scene` it is the field.
 */
export type WorldEditChange = {kind: 'node' | 'body' | 'actor' | 'path' | 'joint' | 'surface' | 'material' | 'texture' | 'effect' | 'light' | 'world' | 'scene';
  id: string; change: 'added' | 'changed' | 'removed'};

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
