// Optional host adapter. Use a bundler or import map for both bare modules.
import {mountSceneV2} from '@this-rs/3d/scene-v2';

/** A mount for `SceneView`, by Three. `options` are those of `mountSceneV2`: with `{transmission: 'followed'}` clear bodies are drawn as the tracer draws them. */
export function createThreeMount(options) {
  return (canvas, json, width, height, samples = 1) => {
    if (samples !== 1) throw new RangeError('Use the optical adapter for 4× sampling');
    const view = mountSceneV2(canvas, JSON.parse(json), options);
    try {
      view.resize(width, height, 1);
      view.render();
      return () => view.dispose();
    } catch (error) {
      view.dispose();
      throw error;
    }
  };
}

export const mountThree = createThreeMount();
