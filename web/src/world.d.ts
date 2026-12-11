import type {Checkpoint, RigidShape, Vec3Array, QuaternionArray} from './index.js';
import type {SceneAssetOptions,SceneV2} from './scene-schema.js';
export const WORLD_FORMAT: 'this.world/1';
export type WorldDocument = {
  format: typeof WORLD_FORMAT; seed?: number; scene: SceneV2;
  simulation?: {
    gravity?: Vec3Array;
    terrain?: {vertices: number[]; triangles: number[]};
    actors?: {id: string; radius?: number; speed?: number; sight?: number; spawnJitter?: number}[];
    bodies?: {id: string; mode: 'fixed'|'dynamic'|'kinematic'; shape: RigidShape;
      velocity?: Vec3Array; density?: number; friction?: number; restitution?: number}[];
    paths?: {id: string; keys: {tick: number; position: Vec3Array}[]}[];
    joints?: {a: string; b: string; anchorA: Vec3Array; anchorB: Vec3Array}[];
  };
};
export type Intent = {actor: string; observedAt: number; move: [number,number]};
export type Pose = {id: string; position: Vec3Array; rotation: QuaternionArray};
export type Observation = {tick: number; self: Pose; visible: Pose[]};
export type Despawn = {id: string; tick: number; reason: 'below-world'|'outside-world';position: Vec3Array};
export type TickReceipt = {tick: number; commands: Intent[]; events: {id: string; blocked: boolean; grounded: boolean; position: Vec3Array}[];despawned: Despawn[]};
export type WorldSnapshot = {format: 'this.world.snapshot/1'; source: string; physics: Checkpoint; actorVelocity: [string,number][];despawned: Despawn[]};
export function createWorld(source: WorldDocument, options?: SceneAssetOptions & {snapshot?: WorldSnapshot; journalLimit?: number}): Promise<{
  readonly tick: number;
  readonly journalStartTick: number;
  pose(id: string): Pose | undefined;
  step(commands?: Intent[]): TickReceipt;
  removal(id: string): Despawn | undefined;
  actor(id: string): {observe(): Observation; intent(move: [number,number], observedAt: number): Intent};
  checkpoint(): WorldSnapshot;
  journal(): TickReceipt[];
  dispose(): void;
}>;
