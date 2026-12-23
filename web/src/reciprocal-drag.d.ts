import type {CheckpointMigrationMode} from './index.js';
import type {NetworkReport} from './coupling-network.js';
import type {TickReceipt, WorldSnapshot} from './world.js';

export interface ReciprocalDragCheckpoint {
  readonly format: 'this-3d.reciprocal-drag/2';
  readonly config: string;
  readonly tick: number;
  /** Streamwise fluid momentum, in kg·m/s. */
  readonly fluidMomentum: number;
  readonly world: WorldSnapshot;
}

export interface ReciprocalDragOptions {
  /** Requested mass in kg for the isolated unit cube. */
  bodyMass: number;
  /** Represented fluid mass in kg. */
  fluidMass: number;
  /** Nonnegative linear coupling strength in kg/s. */
  dragCoefficient: number;
  /** Initial world +X velocity in m/s. Defaults to zero. */
  initialBodyVelocity?: number;
  /** Initial streamwise fluid velocity in m/s. Defaults to zero. */
  initialFluidVelocity?: number;
  /** Trusted same-build paired checkpoint, with matching options. */
  snapshot?: ReciprocalDragCheckpoint;
  checkpointMigration?: CheckpointMigrationMode;
}

export interface ReciprocalDragState {
  tick: number;
  /** Actual World body mass in kg. */
  bodyMass: number;
  /** World body +X velocity in m/s and centre position in m. */
  bodyVelocity: number;
  bodyPosition: number;
  fluidMass: number;
  fluidVelocity: number;
  fluidMomentum: number;
}

export interface ReciprocalDragReceipt {
  tick: number;
  /** Accepted streamwise impulse and opposite reaction, both in kg·m/s. */
  bodyImpulse: number;
  fluidImpulse: number;
  world: TickReceipt;
}

export interface ReciprocalDrag1D {
  state(): ReciprocalDragState;
  checkpoint(): ReciprocalDragCheckpoint;
  /** Advance the paired system one 60 Hz tick. Reject mismatched ticks. */
  step(atTick: number): ReciprocalDragReceipt;
  /** What has passed between its sides, which are those of a network, and what their accounts missed. */
  exchange(): NetworkReport;
  dispose(): void;
}

export function createReciprocalDrag1D(options: ReciprocalDragOptions): Promise<ReciprocalDrag1D>;
