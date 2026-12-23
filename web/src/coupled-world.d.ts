import type {CheckpointMigrationMode} from './index.js';
import type {Vec3Array} from './index.js';
import type {SceneAssetOptions} from './scene-schema.js';
import type {createWorld, WorldDocument, WorldSnapshot} from './world.js';
import type {SchoolConfig} from './school.js';
import type {NetworkReport} from './coupling-network.js';

export const COUPLED_FORMAT: 'this.coupled/1';
type Pair = [number, number];
export type FieldDocument = {
  /** Lower corner in metres. Counts are XYZ, at most 32,768 cells in total. */
  origin: Vec3Array; size: Vec3Array; spacing: number;
  /** A and B in m²/s. */
  diffusion: Pair;
  /** A to B and B to A in s⁻¹. */
  rates: Pair;
  seeds?: {position: Vec3Array; amount: Pair}[];
  sources?: {id: string; perSecond: Pair}[];
};
export type CoupledDocument = {
  format: typeof COUPLED_FORMAT;
  world: WorldDocument;
  field: FieldDocument;
  school?: {bodies: string[]; config?: SchoolConfig};
};
export type CoupledSnapshot = {
  format: 'this.coupled.snapshot/1';
  tick: number; source: string; kernel: string; values: number[]; world: WorldSnapshot;
};
export type CoupledWorld = Omit<Awaited<ReturnType<typeof createWorld>>, 'checkpoint'> & {
  /** Both concentrations and the gradient of A at a world position, if inside. */
  sample(point: readonly [number,number,number]): {concentration: Pair; gradient: Vec3Array} | undefined;
  /** Total amount of each species. */
  totals(): Pair;
  /** Detached concentrations, A followed by B, X fastest. */
  values(): Float64Array;
  /** What has passed between the field and the World, two sides of a network, and what the account of the field missed. */
  exchange(): NetworkReport;
  checkpoint(): CoupledSnapshot;
};
export function createCoupledWorld(source: CoupledDocument, options: SceneAssetOptions & {
  /** Trusted field.wasm bytes from wasm/build.sh --field. */
  wasm: Uint8Array;
  snapshot?: CoupledSnapshot;
  checkpointMigration?: CheckpointMigrationMode;
  journalLimit?: number;
}): Promise<CoupledWorld>;
