import type {QuaternionArray, RigidShape, Vec3Array} from './index.js';
import type {HostDespawn, HostSpawn, Pose, WorldDocument} from './world.js';

export const ENTITY_SCHEMA: 'this.entity/1';
/** An entity is a root node of the scene. Its children are parts: they have no life of their own. */
export type EntityRecord = {
  schema: typeof ENTITY_SCHEMA;
  id: string;
  /** `authored`: in the world from the first tick. `host`: born once, on a host command. `streamed`: born and retired by the host, any number of times. */
  lifetime: 'authored' | 'host' | 'streamed';
  components: {
    /** Authored transform of the root; a simulated root is then moved by the world. */
    transform: {position: Vec3Array; rotation: QuaternionArray; scale: Vec3Array};
    visual: {source: 'primitive' | 'mesh' | 'asset'};
    body?: {mode: 'fixed' | 'dynamic' | 'kinematic'; shape: RigidShape};
    sensor?: {shape: RigidShape};
    actor?: {id: string; radius?: number; speed?: number; sight?: number; spawnJitter?: number; jumpSpeed?: number};
  };
  /** Descendant node IDs, parents before children. */
  parts: string[];
};
export function describeEntities(document: WorldDocument): EntityRecord[];

export type NodePose = {
  id: string;
  /** The root this node belongs to. */
  entity: string;
  position: Vec3Array;
  /** Composition of the rotations from the root down. Exact unless an ancestor is scaled non-uniformly; `matrix` always is. */
  rotation: QuaternionArray;
  /** Column-major 4 × 4 world matrix, translation in elements 12 to 14. */
  matrix: number[];
};
/** Roots first, parents before children. `absent` lists the entities the world does not hold; their parts are not listed. */
export function resolveNodePoses(document: WorldDocument, world: {readonly tick: number; pose(id: string): Pose | undefined}):
  {tick: number; nodes: NodePose[]; absent: string[]};

/** Spawn commands for one tick; `placements` may give a birth pose per entity. */
export function spawnEntities(ids: readonly string[], atTick: number,
  placements?: {readonly [id: string]: {position?: Vec3Array; rotation?: QuaternionArray}}): HostSpawn[];
/** Despawn commands for one tick, each bound to the generation the world holds now. Dynamic bodies only. */
export function despawnEntities(world: {rigidBodyReference(id: string): {body: string; generation: number} | undefined},
  ids: readonly string[], atTick: number): HostDespawn[];
