import type {RigidBodyKinematics} from './world.js';
import type {Vec3Array} from './index.js';

export type SchoolConfig = {
  /** Neighbour radius in metres. Defaults to 2. */
  radius?: number;
  /** Repulsion radius in metres. Defaults to min(0.5, radius). */
  separationRadius?: number;
  /** Maximum repulsion per neighbour, m/s². Defaults to 5. */
  separation?: number;
  /** Gain on average neighbour displacement, s⁻². Defaults to 0.8. */
  cohesion?: number;
  /** Gain on relative velocity, s⁻¹. Defaults to 1.5. */
  alignment?: number;
  /** Acceleration limit from the field gradient, m/s². Defaults to 3. */
  attraction?: number;
  /** Linear damping rate, s⁻¹. Defaults to 0.8. */
  damping?: number;
  /** Free-step speed target cap in m/s. Defaults to 3. */
  maxSpeed?: number;
  /** Force cap per member in N. Defaults to 100. */
  maxForce?: number;
  /** Optional soft walls in world metres. */
  bounds?: {min: Vec3Array; max: Vec3Array};
};
export type SchoolMember = {
  state: Pick<RigidBodyKinematics,'id'|'tick'|'mass'|'centerOfMass'|'linearVelocity'>;
  /** Gradient of the attraction signal at the centre of mass, in world axes. */
  gradient: readonly [number,number,number];
};
/** Sample one force per member at a common tick, in lexical ID order. */
export function createSchool(config?: SchoolConfig): (members: readonly SchoolMember[]) =>
  {body:string; atTick:number; force:Vec3Array}[];
