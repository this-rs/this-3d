import type {Material, Mesh, Object3D} from 'three';
import type {CellAnswer} from '../support/cell-loader.js';
import type {CellIndex} from '../support/cell-residency.js';
import type {Vec3Array} from '../src/index.js';

/**
 * The view of `createCellStreams` in a Three scene. Every tile of the same cells draws with one list of triangles, and
 * is drawn once when it is shown, wherever the camera looks, so that it takes its memory then.
 */
export function createTileStage(options: {
  parent: Object3D;
  /** One for all, or chosen for each tile. It is yours to dispose. */
  material: Material | ((cell: CellIndex, version: {level: number}) => Material);
  castShadow?: boolean;
  receiveShadow?: boolean;
}): {
  /** What `prepare` returns, from what `loader.load(cell, {mesh: true, level})` answered. */
  visual(cell: CellIndex, answer: Pick<CellAnswer, 'tile' | 'mesh'>, version?: {level?: number}): {visual: Mesh; bytes: {gpu: number; ram: number}; dispose(): void};
  show(cell: CellIndex, visual: Mesh, at: Vec3Array): void;
  swap(cell: CellIndex, visual: Mesh, previous: Mesh, at: Vec3Array): void;
  hide(cell: CellIndex, visual: Mesh): void;
  move(cell: CellIndex, visual: Mesh, at: Vec3Array): void;
  /** Bytes of the shared lists of triangles that are on the graphics processor. */
  shared(): number;
};
