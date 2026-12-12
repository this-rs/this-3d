// Optional SceneView adapter. Call the Rust tracer linked into the Leptos app.
// Neither a second WASM module nor a previously painted canvas is required.
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {captureOpticsScene, mountOpticsDisplay} from '@this-rs/3d/optics/three';

export function createThreeOpticsMount(trace) {
  if (typeof trace !== 'function') throw new TypeError('Expected a synchronous Rust tracing function');
  return (canvas, json, width, height) => {
    const source = JSON.parse(json);
    const built = buildSceneV2(source);
    let snapshot;
    try {
      snapshot = captureOpticsScene(built, source);
    } finally {
      built.dispose();
    }
    const pixels = trace(JSON.stringify(snapshot), width, height);
    const display = mountOpticsDisplay(canvas);
    try {
      display.present(pixels, width, height);
      return () => display.dispose();
    } catch (error) {
      display.dispose();
      throw error;
    }
  };
}
