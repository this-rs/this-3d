import {createAssetCatalog} from '@this-rs/3d/assets';
import {mountSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {runRecipe, RESTORE_AT} from './trace.mjs';

const status = document.querySelector('#status');
const play = document.querySelector('#play');
const replay = document.querySelector('#replay');
const variant = new URL(location.href).searchParams.get('level') === 'control' ? 'control' : 'edited';

const response = await fetch('/level/' + variant + '.json');
if (!response.ok) throw new Error('level was not admitted by the host');
const {document: worldDocument, assets} = await response.json();
const assetCatalog = await createAssetCatalog(assets.map(({base64, ...record}) => ({
  ...record, bytes: Uint8Array.from(atob(base64), char => char.charCodeAt(0)),
})));
const level = {document: worldDocument, assetCatalog};
const view = await mountSceneV2WithAssets(document.querySelector('canvas'), worldDocument.scene, {assetCatalog});
view.resize(320, 240, 1);
view.render();
addEventListener('pagehide', () => view.dispose(), {once: true});

let accepted;
function display(record, phase) {
  const pose = record.frames.at(-1).pose;
  const ball = view.objects.get('ball');
  ball.position.fromArray(pose.position);
  ball.quaternion.fromArray(pose.rotation);
  view.render();
  // Detached data for this witness runner, not a general browser control API.
  window.recipeResult = record;
  status.dataset.phase = phase;
  status.value = 'Tick ' + record.frames.at(-1).receipt.tick + ' · ' + phase;
}
play.addEventListener('click', async () => {
  play.disabled = true;
  const trace = await runRecipe(level);
  accepted = trace.frames.map(frame => frame.receipt);
  display(trace, 'played');
  replay.disabled = false;
});
replay.addEventListener('click', async () => {
  replay.disabled = true;
  display(await runRecipe(level, {accepted, restoreAt: RESTORE_AT}), 'replayed');
  replay.disabled = false;
});
status.dataset.phase = 'ready';
status.value = 'Ready';
play.disabled = false;
