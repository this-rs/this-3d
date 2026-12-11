export interface Vector2 { x: number; y: number }
export interface ProjectionOptions { tolerance?: number; maxIterations?: number }
export interface ProjectionResult { iterations: number; divergenceRms: number }
/** Periodic 2D MAC grid; velocities on faces and passive dye at cell centers. */
export class FluidGrid {
  constructor(width: number, height: number, spacing?: number);
  readonly width: number;
  readonly height: number;
  readonly spacing: number;
  readonly u: Float64Array;
  readonly v: Float64Array;
  readonly dye: Float64Array;
  index(x: number, y: number): number;
  sample(values: Float64Array, x: number, y: number): number;
  divergence(): Float64Array;
  project(options?: ProjectionOptions): ProjectionResult;
  advectVelocity(dt: number): void;
  advectDye(dt: number): void;
  step(dt: number, options?: ProjectionOptions): ProjectionResult;
}
export function aerodynamicForce(options: {
  airVelocity: Vector2; bodyVelocity?: Vector2; density: number; area: number;
  liftCoefficient?: number; dragCoefficient?: number;
}): Vector2;
