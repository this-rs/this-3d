type Vector = readonly [number, number, number];
type MutableVector = [number, number, number];

/** Prescribed horizontal Y-up surface; density in kg/m³, gravity magnitude in m/s². */
export interface PrescribedFluid {
  surfaceY: number;
  density: number;
  gravity?: number;
  /** Uniform water velocity in world metres/second. */
  current?: Vector;
  /** Linear drag in N·s/m at full immersion; default 0. */
  linearDrag?: number;
  /** Cap on drag force magnitude in newtons; default 100_000. */
  maxDragForce?: number;
}

export interface ImmersionSample {
  /** Explicit spherical proxy in world-space metres, independent of render and contact shape. */
  sphere: {center: Vector; radius: number};
  /** World-space centre of mass in metres. Must be set even if equal to sphere centre. */
  centerOfMass: Vector;
  /** Centre-of-mass velocity in world m/s. */
  linearVelocity?: Vector;
  /** Right-handed world angular velocity in radians/second. */
  angularVelocity?: Vector;
}

export interface FluidWrench {
  displacedVolume: number;
  submergedFraction: number;
  centerOfBuoyancy: MutableVector | null;
  buoyancy: MutableVector;
  drag: MutableVector;
  /** Net fluid force in newtons, not including body gravity. */
  force: MutableVector;
  /** Moment of net fluid force about centreOfMass, in N·m. */
  torque: MutableVector;
}

/** Pure sample for one sphere. Applies no forces and does not advance the world. */
export function samplePrescribedFluid(medium: PrescribedFluid, body: ImmersionSample): FluidWrench;

/** Current world kinematics of the body carrying the spherical proxy. */
export interface StableImmersionSample extends ImmersionSample {
  linearVelocity: Vector;
  angularVelocity: Vector;
  /** Kilograms. */
  mass: number;
  /** Symmetric row-major world inverse inertia about COM, in 1/(kg·m²). */
  worldInverseInertia: readonly [Vector, Vector, Vector];
}

/**
 * Pure 60 Hz one-step sample. Bounds drag using the body's effective mass
 * at the submerged centroid. Does not advance or mutate a world.
 */
export function sampleStablePrescribedFluid(medium: PrescribedFluid, body: StableImmersionSample): FluidWrench;
