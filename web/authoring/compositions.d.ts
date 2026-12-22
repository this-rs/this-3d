import type {RigidShape, Vec3Array, QuaternionArray} from '../src/index.js';
import type {WorldDocument, WorldJoint} from '../src/world.js';
import type {AssetCatalog} from '../src/asset-catalog.js';
import type {NodeRole} from '../src/scene-primitive-contract.js';

export const COMPOSITION_FORMAT: 'this.composition/1';
/** A value taken from a declared parameter of the same manifest. */
export type ParameterReference = {param: string};
export type CompositionParameter =
  | {type: 'number'; default: number; min: number; max: number}
  | {type: 'choice'; default: string; values: string[]}
  | {type: 'color'; default: string};
export type CompositionDependency = {id: string; /** Exact revision: a newer one does not satisfy it. */ revision: number};
export type CompositionManifest = CompositionDependency & {
  format: typeof COMPOSITION_FORMAT;
  parameters?: {[name: string]: CompositionParameter};
  materials?: {id: string; baseColor: string | ParameterReference}[];
  /** A parent must be declared before its children. Root positions are relative to the instance placement. */
  nodes?: ({id: string; parent?: string; position?: Vec3Array; quaternion?: QuaternionArray} & (
    | {material?: string; primitive: {kind: string; [dimension: string]: number | string | ParameterReference}; asset?: never}
    /** A catalog asset by stable ID and the SHA-256 of its approved bytes: another revision in the catalog is refused. */
    | {asset: {id: string; revision: string}; primitive?: never; material?: never}))[];
  /** Named frames, hidden nodes of the scene: where another instance may be mounted, or what a module port points at. */
  sockets?: {id: string; parent?: string; position?: Vec3Array; quaternion?: QuaternionArray}[];
  bodies?: {
    /** A local root node. */
    node: string;
    mode: 'fixed' | 'dynamic' | 'kinematic';
    /** `exact`: the collider that is exactly the resolved primitive; refused when none exists. */
    collider: 'exact' | RigidShape;
    activation?: 'host' | 'streamed';
    sensor?: true;
    density?: number | ParameterReference; friction?: number | ParameterReference; restitution?: number | ParameterReference;
  }[];
  /** A walker on its own local root node, which is not a body. */
  actors?: {node: string; radius?: number | ParameterReference; speed?: number | ParameterReference;
    sight?: number | ParameterReference; jumpSpeed?: number | ParameterReference}[];
  /** A world joint between two bodies of this composition or of its uses (`leaf`, `front.tyre`). */
  joints?: (Omit<WorldJoint, 'a' | 'b'> & {a: string; b: string})[];
  /** Nested compositions, namespaced under `name`. */
  uses?: {name: string; composition: CompositionDependency; placement?: Vec3Array; parameters?: {[name: string]: number | string | ParameterReference}}[];
  /** Logic by reference only, for the host's module port. */
  modules?: {ref: string; version: number; config?: {[key: string]: unknown};
    /** Port name of the logic to a local node, socket or nested part. */
    ports?: {[port: string]: string}}[];
};
export type CompositionPlacement = {
  name: string; composition: CompositionDependency; placement?: Vec3Array; parameters?: {[name: string]: number | string};
  /** Hang this instance on a socket of another instance placed in the same call: its roots become parts, so it carries no body or actor. */
  mount?: {instance: string; socket: string};
};
export type CompositionInstance = {
  name: string; composition: CompositionDependency;
  /** Resolved parameter values of this instance. */
  parameters: {[name: string]: number | string};
  /** Path inside the instance (`deck`, `front.tyre`) to qualified world ID (`south.deck`, `south.front.tyre`). */
  ids: {[local: string]: string};
  /** Qualified IDs of the bodies this instance declared. */
  bodies: string[];
  /** Socket path to the qualified ID of its hidden node. */
  sockets: {[local: string]: string};
  /** Node path to the asset it shows and the revision it is pinned at. */
  assets: {[local: string]: {id: string; revision: string}};
  actors: string[];
  /** `index` is the joint's place in `simulation.joints`, as `world.jointState` wants it. */
  joints: {index: number; a: string; b: string; kind: 'spherical' | 'revolute' | 'prismatic'}[];
  /** `ports` is present when the manifest wired any, resolved to qualified IDs. */
  modules: {instance: string; ref: string; version: number; config: {[key: string]: unknown}; ports?: {[port: string]: string}}[];
  mount?: {instance: string; socket: string};
};
/** Validate a closed set of manifests. Throws a TypeError naming the manifest and the fault. */
export function createCompositionLibrary(manifests: readonly CompositionManifest[]): {
  has(id: string, revision: number): boolean;
  list(): string[];
  /** Add instances to a copy of `document`; plain data in, plain data out. */
  instantiate(document: WorldDocument, placements: readonly CompositionPlacement[], options?: {assetCatalog?: AssetCatalog}): {
    document: WorldDocument; instances: CompositionInstance[]; roles: NodeRole[];
  };
};
