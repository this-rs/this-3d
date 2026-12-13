import {createAssetCatalog} from '@this-rs/3d/assets';
import {cookLevelPack, loadPackedLevel} from '@this-rs/3d/level-pack';
import {createSceneEditor} from '@this-rs/3d/scene-editor';
import {levelPackFixture} from '../../support/level-pack-fixture.mjs';

export const editX = -1.5;

export async function makeAdmittedLevels() {
  const {assets, levels} = levelPackFixture();
  const assetCatalog = await createAssetCatalog(assets);
  const original = levels.find(level => level.id === 'training-yard').document;
  original.scene.camera = {
    kind: 'orthographic', position: [0, 1, 6], target: [0, 1, 0],
    left: -3, right: 3, top: 2.25, bottom: -2.25,
  };
  original.scene.lights = [{kind: 'ambient', intensity: 1.0}];
  original.scene.materials = [{id: 'paint', baseColor: '#f00070', emissive: '#ff0070', emissiveIntensity: 1}];
  const ball = original.scene.nodes.find(node => node.id === 'ball');
  ball.material = 'paint';
  ball.primitive.radius = .25;
  const editor = createSceneEditor(original.scene, {assetCatalog});
  const control = editor.snapshot();
  editor.apply(editor.revision, [{id: 'ball', position: [editX, 2, 0]}]);
  const edited = editor.snapshot();
  // One stable authored level ID for both variants: a different digest cannot
  // be explained away by different IDs alone.
  const cooked = async scene => loadPackedLevel(
    await cookLevelPack([{id: 'yard', document: {...original, scene}}], {assetCatalog}), 'yard');
  return {control: await cooked(control), edited: await cooked(edited)};
}

// The browser needs only the already admitted current level and its exact
// GLB closure. No pack, input tree, filesystem path or Node authoring code.
export function selectedBrowserData({document, assetCatalog}) {
  return {document, assets: assetCatalog.list().map(({id}) => {
    const {sha256, license, provenance} = assetCatalog.metadata(id);
    return {id, sha256, license, provenance, base64: Buffer.from(assetCatalog.read(id)).toString('base64')};
  })};
}
