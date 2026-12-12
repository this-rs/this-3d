// Optional host adapter. Use a bundler or import map for both bare modules.
import {mountSceneV2} from '@this-rs/3d/scene-v2';

export function mountThree(canvas, json, width, height) {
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
