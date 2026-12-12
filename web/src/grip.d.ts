import type {AppliedBodyWrench,createWorld,PointSpringSpec} from './world.js';

type World = Awaited<ReturnType<typeof createWorld>>;
type GripWorld = Pick<World,'tick'|'actor'|'rigidBodyKinematics'|'removal'|'raycast'|'sweepSphere'|'pointSpring'>;
export type GripOptions = {
  actor: string;
  /** Dynamic body IDs the host permits this actor to hold. */
  bodies: readonly string[];
  /** Metres from capsule centre to both object origin and target. Default 2.5. */
  reach?: number;
} & Partial<Pick<PointSpringSpec,'stiffness'|'damping'|'maxForce'|'maxTorque'>>;
export type GripCommand = {observedAt: number} & (
  {body: string; /** World axes, metres relative to capsule centre. */ offset: readonly [number,number,number]} |
  {body: null; offset?: never}
);
export type GripSample =
  {status: 'holding'; wrenches: [AppliedBodyWrench]} |
  {status: 'released'|'unavailable'; wrenches: []};
/** Read-only, actor-bound helper. Apply the result through world.step at the same tick. */
export function createGrip(world: GripWorld,options: GripOptions): {
  sample(command: GripCommand): GripSample;
};
