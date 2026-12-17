import type {BuiltSceneV2, SceneV2} from './scene-v2.js';

/**
 * Capture the current analytic primitive graph, camera, lights and materials as
 * a detached optical SceneV2. Pass the original document used for assembly.
 * Changes to a node's transform are supported. Replace its geometry to resize a
 * primitive. Custom buffers, shaders and hierarchical transforms are outside
 * the optical subset. The output viewport determines the perspective aspect;
 * an orthographic frustum is captured as it stands and keeps both extents visible.
 */
export function captureOpticsScene(built: BuiltSceneV2, source: SceneV2): SceneV2;
