// Optional SceneView adapter. Call the Rust tracer linked into the Leptos app.
// Neither a second WASM module nor a previously painted canvas is required.
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {captureOpticsScene, mountOpticsDisplay} from '@this-rs/3d/optics/three';

function capture(json) {
  const source = JSON.parse(json);
  const built = buildSceneV2(source);
  try {
    return JSON.stringify(captureOpticsScene(built, source));
  } finally {
    built.dispose();
  }
}

export function createThreeOpticsMount(trace) {
  if (typeof trace !== 'function') throw new TypeError('Expected a synchronous Rust tracing function');
  const displays = new WeakMap();
  return (canvas, json, width, height, samples = 1) => {
    let entry = displays.get(canvas);
    if (entry?.active) throw new Error('Optics display is already mounted');
    const snapshot = entry?.json === json ? entry.snapshot : capture(json);
    const pixels = trace(snapshot, width, height, samples);
    if (!entry) {
      entry = {display: mountOpticsDisplay(canvas)};
      displays.set(canvas, entry);
    }
    try {
      entry.display.present(pixels, width, height);
      entry.json = json;
      entry.snapshot = snapshot;
    } catch (error) {
      displays.delete(canvas);
      entry.display.dispose();
      throw error;
    }
    // A changed signal disposes and remounts synchronously. Keep the display
    // through that handoff, then release it if the canvas stayed unmounted.
    function release() {
      if (entry.active !== release) return;
      entry.active = null;
      queueMicrotask(() => {
        if (!entry.active && displays.get(canvas) === entry) {
          displays.delete(canvas);
          entry.display.dispose();
        }
      });
    }
    entry.active = release;
    return release;
  };
}
