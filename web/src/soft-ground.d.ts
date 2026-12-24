import type {CheckpointMigrationMode, Vec3Array} from './index.js';
import type {NetworkCheckpoint, NetworkLaw, NetworkManifest, NetworkReport, NetworkSide} from './coupling-network.js';
import type {GranularExchange, GranularLayerCheckpoint, GranularLayerOptions, GranularStep} from './granular.js';
import type {createWorld, Intent, TickReceipt, WorldSolidAround} from './world.js';

type World = Awaited<ReturnType<typeof createWorld>>;

/** A layer of grains in a World. Its weight is that of the World, and one friction holds for all of it. */
export interface SoftGroundConfig extends Omit<GranularLayerOptions, 'friction' | 'gravity' | 'pull' | 'snapshot' | 'checkpointMigration'> {
  friction: number;
  /** Where the corner of its first cell stands, at the height that beds are told from, in the place of the document. */
  origin?: Vec3Array;
  /** kg/m³ in bulk; 1600 by default. */
  density?: number;
  /**
   * How strong the grains are: what they bear at a place, straight down, over the weight of the grains above it. 40 by default,
   * for dry sand; `docs/granular.md` has what was measured of others.
   */
  bearing?: number;
  /** Friction of the grains on what is in them; 0.5 by default. */
  grip?: number;
  /** Of what is pressed out of the way, the share that packs closer instead of coming up beside it: 0, the default, to 1. */
  packing?: number;
  /** In how many parts a step of the World is told to the ground, 1 to 64; 8 by default. */
  steps?: number;
  /** Who presses into it; bodies and actors by default. Actors are borne by the World alone. */
  targets?: readonly ('bodies' | 'actors')[];
  excludeBodyIds?: readonly string[];
}
/** What the ground did to a body in one step. */
export interface SoftGroundBody {
  /** N and N·m about its middle, over the step. */
  force: Vec3Array;
  torque: Vec3Array;
  /** m below the ground around it, at its lowest. */
  depth: number;
  /** What it took to find that, and with how many pieces of its skin. */
  turns: number;
  pieces: number;
}
export interface SoftGround {
  readonly manifest: NetworkManifest;
  readonly tick: number;
  /**
   * One step of the World on its ground. `commands` and `options` are those of `World.step`; `exchange` pours grains, or digs.
   * Whoever refuses, nobody has moved.
   */
  step(commands?: Intent[], options?: Parameters<World['step']>[1], given?: {exchange?: readonly GranularExchange[]}): {
    tick: number; receipt: TickReceipt; ground: GranularStep; bodies: Record<string, SoftGroundBody>;
  };
  /** m, cell by cell: the depth of the grains, and how far each cell was pressed below the ground around it. m/s on the faces. */
  state(): {time: number; depth: Float64Array; pressed: Float64Array; speedX: Float64Array; speedZ: Float64Array};
  bedElevation(): Float64Array;
  /** m³ that are there, and m³ less for having been packed. */
  volume(): number;
  packed(): number;
  moving(): boolean;
  report(): NetworkReport;
  /** With a checkpoint of the World at the same tick, all there is. */
  checkpoint(): NetworkCheckpoint;
  dispose(): void;
}
export function createSoftGround(world: World, config: SoftGroundConfig, options?: {checkpoint?: NetworkCheckpoint; checkpointMigration?: CheckpointMigrationMode}): SoftGround;

export interface GroundSideState { pressed: ArrayLike<number>; stopped: ArrayLike<number> | null; packed: number }
/** The ground as a side of a coupling network, for a host that builds its own. `given.solids` are those of `World.around`. */
export function groundSide(ground: Omit<SoftGroundConfig, 'bearing' | 'grip' | 'steps' | 'targets' | 'excludeBodyIds' | 'friction'> & Pick<GranularLayerOptions, 'friction' | 'gravity' | 'pull'>, options?: {id?: string; period?: number}):
  NetworkSide<GroundSideState, unknown, {solids?: readonly WorldSolidAround[]; frame?: Vec3Array; exchange?: readonly GranularExchange[]}, {grains: GranularLayerCheckpoint; pressed: number[]; stopped: number[] | null; packed: number}>;
/** What the ground does to the bodies that are in it: a law between `groundSide` and `worldSide`. */
export function bodiesOnGround(options?: Pick<SoftGroundConfig, 'bearing' | 'grip'> & {friction?: number}): NetworkLaw;
