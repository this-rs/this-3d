import type {SceneAssetOptions} from './scene-schema.js';
import type {WorldDocument} from './world.js';

export const WORLD_FORMAT: 'this.world/1';
/** Where in a document its admission stopped, on the error it throws. */
export type DocumentPlace = {
  /** `simulation.bodies[3]`, `scene.nodes[7]`, `simulation.terrain`… in the document that was refused. */
  path: string;
  /** The `id` of the entry, when it has one. */
  id?: string;
};
/**
 * The admission `createWorld` applies to its document, alone, without the physics package: throws what
 * `createWorld` would throw for this document, with the place of the fault as `error.place` when it is in one entry.
 * The source is not modified.
 */
export function validateWorldDocument(source: WorldDocument, options?: SceneAssetOptions): void;
