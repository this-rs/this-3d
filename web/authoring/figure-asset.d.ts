import type {PoseClip, Rig} from '../presentation/pose-graph.js';
import type {MeshEditDocument, StaticMeshAsset} from './mesh-asset.js';

/** What a vertex may be told of a skeleton by a GLB of the catalogue. */
export const MOST_BONES: 4;
/** A surface as the editor has it: the weights of its bones are `groups` of their names, its morph targets are `shapes`. */
export interface FigureSurface extends StaticMeshAsset {
  /** By the name of a bone, how much each point goes with it. */
  readonly groups?: Readonly<Record<string, readonly number[]>>;
  /** By the name of a shape, how far each point goes when it weighs one. */
  readonly shapes?: Readonly<Record<string, readonly (readonly [number, number, number])[]>>;
}
/** One surface of a figure: all that one skeleton moves together, or a mesh that goes with a node alone. */
export interface FigureBody {
  /** That of the first node which shows it. */
  readonly name: string;
  readonly mesh: FigureSurface;
  /** The edges that are sharp in the file. */
  readonly creases: readonly (readonly [number, number])[];
  /** The bones that its points may go with, none for one that no skeleton moves. */
  readonly bones: readonly string[];
  readonly shapes: readonly string[];
  /** The material of the file, by its index, that each number of a face's `material` stands for. */
  readonly parts: readonly (number | null)[];
  /** How many triangles without a surface were left out. */
  readonly flat: number;
}
export interface FigureReport {
  /** Of the bodies that were given. */
  readonly triangles: number;
  readonly vertices: number;
  /** The most that a point lost by going with no more than four bones, as a share of all that moved it. */
  readonly weightLeftOut: number;
}
/** The document of a body: as the editor gives it back, or a mesh with the edges that stay sharp. */
export type FigureDocument = MeshEditDocument | {readonly mesh: FigureSurface; readonly creases?: readonly (readonly [number, number])[]};
export interface Figure {
  readonly bodies: readonly FigureBody[];
  readonly joints: readonly string[];
  readonly clips: readonly string[];
  /**
   * The same figure with other surfaces, by the names of their bodies. Its nodes, its bones at rest, its clips, its materials and
   * its pictures are as they were, byte for byte; a body that is not given is, too.
   */
  with(documents: Readonly<Record<string, FigureDocument>>): {bytes: Uint8Array; report: FigureReport};
}
/**
 * Takes a figure of the asset catalogue's profile apart, so that its surface is edited. What does not follow an edit is refused by
 * name, or left out if `leave` has it: tangents, a second set of texture coordinates, colours that change across an edge.
 */
export function openFigure(bytes: Uint8Array, options?: {readonly leave?: readonly string[]}): Figure;

/** A material as glTF writes it. */
export type FigureMaterial = {readonly name?: string; readonly pbrMetallicRoughness?: Readonly<Record<string, unknown>>; readonly [field: string]: unknown};
/**
 * A figure from a surface, a rig and clips, in the words of the pose graph. The points go with the bones that the `groups` of the
 * mesh name, and stand where they are when these rest; its `shapes` are the morph targets.
 */
export function cookFigureGlb(body: {readonly mesh: FigureSurface; readonly creases?: readonly (readonly [number, number])[]}, options: {
  readonly rig: Rig;
  readonly clips?: Readonly<Record<string, PoseClip>>;
  /** How long a tick of a clip is. Default 60. */
  readonly ticksPerSecond?: number;
  /** One for each number that a face may have; plain ones otherwise. */
  readonly materials?: readonly FigureMaterial[];
  /** That of the node which shows it, and of its body. Default `figure`. */
  readonly name?: string;
}): {bytes: Uint8Array; report: FigureReport};
