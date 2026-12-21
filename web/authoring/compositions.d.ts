import type {RigidShape, Vec3Array, QuaternionArray} from '../src/index.js';
import type {WorldDocument} from '../src/world.js';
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
  nodes?: {
    id: string; parent?: string; material?: string; position?: Vec3Array; quaternion?: QuaternionArray;
    primitive: {kind: string; [dimension: string]: number | string | ParameterReference};
  }[];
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
  /** Nested compositions, namespaced under `name`. */
  uses?: {name: string; composition: CompositionDependency; placement?: Vec3Array; parameters?: {[name: string]: number | string | ParameterReference}}[];
  /** Logic by reference only, for the host's module port. */
  modules?: {ref: string; version: number; config?: {[key: string]: unknown}}[];
};
export type CompositionPlacement = {
  name: string; composition: CompositionDependency; placement?: Vec3Array; parameters?: {[name: string]: number | string};
};
export type CompositionInstance = {
  name: string; composition: CompositionDependency;
  /** Resolved parameter values of this instance. */
  parameters: {[name: string]: number | string};
  /** Path inside the instance (`deck`, `front.tyre`) to qualified world ID (`south.deck`, `south.front.tyre`). */
  ids: {[local: string]: string};
  /** Qualified IDs of the bodies this instance declared. */
  bodies: string[];
  modules: {instance: string; ref: string; version: number; config: {[key: string]: unknown}}[];
};
/** Validate a closed set of manifests. Throws a TypeError naming the manifest and the fault. */
export function createCompositionLibrary(manifests: readonly CompositionManifest[]): {
  has(id: string, revision: number): boolean;
  list(): string[];
  /** Add instances to a copy of `document`; plain data in, plain data out. */
  instantiate(document: WorldDocument, placements: readonly CompositionPlacement[]): {
    document: WorldDocument; instances: CompositionInstance[]; roles: NodeRole[];
  };
};
