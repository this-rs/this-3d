// Optional host adapter. Use a bundler or import map for both bare modules.
import {mountSceneV2} from '@this-rs/3d/scene-v2';

export function mountThree(canvas, json, width, height, samples = 1) {
  if (samples !== 1) throw new RangeError('Use the optical adapter for 4× sampling');
  const view = mountSceneV2(canvas, JSON.parse(json));
  try {
    view.resize(width, height, 1);
    view.render();
    return () => view.dispose();
  } catch (error) {
    view.dispose();
    throw error;
  }
}
