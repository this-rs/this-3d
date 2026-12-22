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

/** What `describeInstances`, `spawnInstances` and `despawnInstances` read of a composition instance record. */
export type InstanceRecord = {name: string; composition: {id: string; revision: number}; bodies: readonly string[]; actors?: readonly string[]};
export type InstanceState = {
  name: string; composition: {id: string; revision: number}; tick: number;
  /** `whole`: the world holds every entity; `absent`: none; `partial`: some, as before the birth of a reserved body. */
  state: 'whole' | 'absent' | 'partial';
  entities: {id: string; kind: 'body' | 'sensor' | 'actor'; lifetime: 'authored' | 'host' | 'streamed'; present: boolean;
    /** Dynamic bodies only. */ generation?: number}[];
};
/** Every composition instance, entity by entity, at the world's committed tick. */
export function describeInstances(document: WorldDocument, instances: readonly InstanceRecord[],
  world: {readonly tick: number; pose(id: string): Pose | undefined; rigidBodyReference(id: string): {generation: number} | undefined}): InstanceState[];
/** Spawn commands giving birth, in one tick, to every reserved entity of the named instances. `offsets` moves whole instances. */
export function spawnInstances(document: WorldDocument, instances: readonly InstanceRecord[], names: readonly string[], atTick: number,
  offsets?: {readonly [name: string]: Vec3Array}): HostSpawn[];
/** Despawn commands retiring, in one tick, every dynamic body of the named instances, bound to their generations. */
export function despawnInstances(world: {rigidBodyReference(id: string): {body: string; generation: number} | undefined},
  document: WorldDocument, instances: readonly InstanceRecord[], names: readonly string[], atTick: number): HostDespawn[];
