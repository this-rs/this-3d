// Optional host adapter. Use a bundler or import map for both bare modules.
import {mountSceneV2} from '@this-rs/3d/scene-v2';

/**
 * A mount for `SceneView`, by Three. Light is followed through clear bodies as the Rust view follows it. `options` are those of
 * `mountSceneV2`: `{light: 'screen'}` for Three's own way. A mount cannot wait: `assets` is what `prepareSceneAssets` has decoded
 * of a catalogue, or a function that returns it, for a page that goes from one revision to the next. Where the `assets` of the
 * view have another revision of what is shown than that one, this throws.
 */
export function createThreeMount({assets, ...options} = {}) {
  // A canvas looks at four places of each pixel, whatever it is asked, unless the options say otherwise.
  return (canvas, json, width, height, samples = 1, time = 0, digests = {}) => {
    const source = JSON.parse(json), prepared = typeof assets === 'function' ? assets() : assets;
    for (const {asset} of source.nodes ?? []) {
      if (digests[asset] !== undefined && prepared?.assetCatalog.metadata(asset)?.sha256 !== digests[asset]) throw new Error(`The page has not decoded this revision of asset ${asset} for Three`);
    }
    const view = mountSceneV2(canvas, source, {light: 'followed', ...options, assets: prepared});
    try {
      view.resize(width, height, 1);
      view.render(time);
      return () => view.dispose();
    } catch (error) {
      view.dispose();
      throw error;
    }
  };
}

export const mountThree = createThreeMount();
