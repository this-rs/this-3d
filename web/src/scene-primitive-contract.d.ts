import type {RigidShape, Vec3Array} from './index.js';
import type {WorldDocument} from './world.js';

export type PrimitiveKind = 'box' | 'sphere' | 'cylinder' | 'capsule' | 'plane' | 'quad' | 'arrow';
export type ScenePrimitive = {kind: PrimitiveKind; [dimension: string]: number | string | undefined};
/** Fields, defaults (null: derived), local axes, pivot and matching collider kind of every primitive. Frozen. */
export const PRIMITIVE_CONTRACT: {
  readonly unit: 'metre';
  readonly pivot: 'centre';
  readonly min: number;
  readonly max: number;
  readonly kinds: {readonly [K in PrimitiveKind]: {
    readonly defaults: {readonly [field: string]: number | null};
    readonly axes: {readonly [field: string]: string};
    /** Unit normal of a zero-thickness surface. */
    readonly normal?: readonly [number, number, number];
    readonly solid: boolean;
    readonly collider: 'box' | 'sphere' | 'cylinder' | 'capsule' | null;
  }};
};
/** Every default written out. Throws a TypeError on an unknown kind or field, or an out-of-range size. */
export function resolvePrimitive(primitive: ScenePrimitive): {kind: PrimitiveKind; [dimension: string]: number | string};
/** Half extents of the local bounds, which are symmetric about the node origin. */
export function primitiveHalfExtents(primitive: ScenePrimitive): [number, number, number];
/** The rigid shape that is exactly this primitive under `scale`, or null when there is none. */
export function primitiveCollider(primitive: ScenePrimitive, scale?: number | Vec3Array): Exclude<RigidShape, {kind: 'compound'}> | null;

export type NodeRole = {
  id: string;
  source: 'primitive' | 'mesh' | 'asset';
} & (
  {role: 'visual' | 'actor'} |
  {
    role: 'physical' | 'proxy' | 'sensor';
    /** The declared body shape. */
    collider: RigidShape;
    /** The collider that would be exactly the drawn primitive, if one exists. */
    exact: RigidShape | null;
    /** Present when the declared collider is not the drawn solid. */
    differences?: {field: string; visual: number | string | null; collider: number | string | null}[];
  }
);
/** State what each scene node of a world document is to the simulation. Read-only. */
export function describeNodeRoles(document: WorldDocument): NodeRole[];
