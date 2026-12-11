import type {BuiltSceneV2} from './scene-v2.js';
import type {Checkpoint, Frame, MotionEngine, RigidBodySpec} from './index.js';
export type SceneBody = Omit<RigidBodySpec,'position'|'rotation'> & {id: string};
export function createSceneSimulation(view: BuiltSceneV2, bodies: SceneBody[],
  options?: {checkpoint?: Checkpoint; engine?: MotionEngine}): Promise<{
    readonly tick: number;
    step(): number;
    sample(alpha: number): void;
    advance(elapsed: number): Frame;
    checkpoint(): Checkpoint;
    dispose(): void;
  }>;
