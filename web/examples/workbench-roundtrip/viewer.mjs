import {mountSceneV2} from '@this-rs/3d/scene-v2';
import {crossed, playCorridor, RESTORE_AT} from './trace.mjs';

const status = document.querySelector('#status');
const play = document.querySelector('#play');
const replay = document.querySelector('#replay');
const variant = new URL(location.href).searchParams.get('level') === 'control' ? 'control' : 'edited';

const response = await fetch('/level/' + variant + '.json');
if (!response.ok) throw new Error('level was not admitted by the host');
const level = await response.json();
const view = mountSceneV2(document.querySelector('canvas'), level.scene);
view.resize(320, 240, 1);
view.render();
addEventListener('pagehide', () => view.dispose(), {once: true});

let accepted;
function display(trace, phase) {
  const {pose, receipt} = trace.frames.at(-1), ball = view.objects.get('ball');
  ball.position.fromArray(pose.position);
  ball.quaternion.fromArray(pose.rotation);
  view.render();
  window.recipeResult = trace;
  status.dataset.phase = phase;
  status.dataset.outcome = crossed(trace) ? 'crossed' : 'blocked';
  status.value = 'Tick ' + receipt.tick + ' · ' + status.dataset.outcome;
}
play.addEventListener('click', async () => {
  play.disabled = true;
  const trace = await playCorridor(level);
  accepted = trace.frames.map(frame => frame.receipt);
  display(trace, 'played');
  replay.disabled = false;
});
replay.addEventListener('click', async () => {
  replay.disabled = true;
  display(await playCorridor(level, {accepted, restoreAt: RESTORE_AT}), 'replayed');
  replay.disabled = false;
});
status.dataset.phase = 'ready';
status.value = 'Ready';
play.disabled = false;
