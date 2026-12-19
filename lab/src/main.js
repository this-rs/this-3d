import {MOTION_STEP} from '@this-rs/3d/motion';
import {SCENES} from './scenes.js';
import {createSimulation} from './simulation.js';
import {createViewport} from './viewport.js';
import './style.css';

const $ = id => document.getElementById(id);
const selectScene = $('scene');
const controller = $('controller');
const camera = $('camera');
const snapshots = new Map();
const controls = document.querySelectorAll('[data-control]');
const retainedJournals = new Map();
const held = new Set();
const axisKeys = new Set(['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'z', 'q', 's', 'd', 'w', 'a']);
const durationFormat = new Intl.NumberFormat('fr-FR', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const integerFormat = new Intl.NumberFormat('fr-FR');
let view;
let data;
let sim;
let observation;
let playing = false;
let busy = false;
let replay = null;
let previousTime = null;
let carry = 0;

function report(text = '', error = false) {
  $('notice').textContent = text;
  $('notice').dataset.error = String(error);
}

function updateControls() {
  const unavailable = busy || !sim;
  for (const element of controls) element.disabled = unavailable;
  if (unavailable) return;
  const status = observation.status;
  const canStep = status === 'running';
  const tick = observation.tick;
  const saved = snapshots.get(data.id);
  const retained = retainedJournals.get(data.id);
  $('play').disabled = !canStep;
  $('play').textContent = playing ? 'Pause' : tick ? 'Reprendre' : 'Démarrer';
  $('step').disabled = playing || !canStep;
  controller.disabled = Boolean(replay);
  $('freeze').disabled = Boolean(replay);
  $('restore').disabled = !saved;
  $('replay').disabled = Boolean(replay) || !(retained?.frames.length || tick);
  $('journal-status').textContent = replay
    ? `Relecture · pas ${tick} sur ${replay.frames.length}.`
    : `${saved ? `État figé au pas ${saved.tick}.` : 'Aucun état figé.'} Journal : ${retained?.frames.length ?? tick} pas.`;
  $('duration').value = `${durationFormat.format(observation.seconds)} s`;
  $('ticks').value = `${integerFormat.format(tick)} / ${integerFormat.format(observation.maxSteps)}`;
  const result = $('result');
  const label = status === 'success' ? 'Réussite' : status === 'failure' ? 'Échec'
    : playing ? 'En cours' : tick ? 'En pause' : 'Prêt';
  if (result.value !== label) result.value = label;
  result.dataset.state = status;
}

function populateActorSelectors() {
  controller.replaceChildren(new Option('Tous les acteurs scriptés', ''));
  camera.replaceChildren(new Option('Orbite libre', ''));
  const legend = $('scene-legend');
  legend.replaceChildren();
  for (const actor of data.actors) {
    controller.add(new Option(`${actor.label} au clavier`, actor.id));
    camera.add(new Option(`Suivre ${actor.label}`, actor.id));
    const item = document.createElement('span');
    const dot = document.createElement('i');
    dot.className = 'legend-dot';
    dot.style.backgroundColor = actor.color;
    item.append(dot, actor.label);
    legend.append(item);
  }
  controller.value = data.actors[0].id;
  $('camera-mode').textContent = 'Orbite libre';
}

async function swap(next, {checkpoint, journal, play = false} = {}) {
  if (busy) return;
  busy = true;
  playing = false;
  carry = 0;
  held.clear();
  updateControls();
  try {
    const prepared = await createSimulation(next, checkpoint, {journal});
    if (data?.id !== next.id) {
      view.setScene(next);
      data = next;
      populateActorSelectors();
      const ordinal = `${SCENES.indexOf(data) + 1}`.padStart(2, '0');
      $('scene-number').textContent = `BANC D’ESSAI / ${ordinal}`;
      $('scene-title').textContent = data.title;
      $('scene-description').textContent = data.description;
    } else {
      view.resetTrails();
    }
    sim?.dispose();
    sim = prepared;
    observation = sim.observe();
    report();
    replay = journal ?? null;
    selectScene.value = data.id;
    playing = play && observation.status === 'running';
    document.documentElement.dataset.labReady = 'true';
  } catch (error) {
    if (data) selectScene.value = data.id;
    report(`Impossible de charger la simulation : ${error.message}`, true);
  } finally {
    busy = false;
    updateControls();
  }
}

function keepCurrentJournal() {
  if (sim && !retainedJournals.has(data.id) && sim.tick > 0) retainedJournals.set(data.id, sim.journal());
}

function movement() {
  const down = (...keys) => Number(keys.some(key => held.has(key)));
  const x = down('arrowright', 'd') - down('arrowleft', 'q', 'a');
  const z = down('arrowdown', 's') - down('arrowup', 'z', 'w');
  const magnitude = Math.max(1, Math.hypot(x, z));
  return [x / magnitude, z / magnitude];
}

function advance() {
  if (replay) {
    sim.replayStep(replay.frames[sim.tick]);
    if (sim.tick >= replay.frames.length) {
      replay = null;
      playing = false;
      report(`Relecture terminée : ${sim.tick} pas de commandes appliqués (trajectoire non attestée).`);
    }
  } else {
    retainedJournals.delete(data.id);
    const actorId = controller.value;
    sim.act(actorId ? {tick: sim.tick, actorId, move: movement()} : {tick: sim.tick});
  }
  if (sim.status !== 'running') playing = false;
}

function stepSimulation() {
  if (!sim || busy || sim.status !== 'running') return false;
  try {
    advance();
    return true;
  } catch (error) {
    playing = false;
    replay = null;
    report(`Simulation arrêtée : ${error.message}`, true);
    return false;
  }
}

function refreshObservation() {
  observation = sim.observe();
  updateControls();
}

function frame(now) {
  // Tick rate and catch-up are independent of render refresh. A hidden or
  // stalled window does not consume an unbounded amount of simulated time.
  const elapsed = previousTime === null ? 0 : Math.min((now - previousTime) / 1000, 0.1);
  previousTime = now;
  if (sim && !busy) {
    if (playing) {
      carry += elapsed * Number($('speed').value);
      let steps = 0;
      while (playing && carry >= MOTION_STEP && steps < 24) {
        carry -= MOTION_STEP;
        if (!stepSimulation()) break;
        steps++;
      }
      if (steps || !playing) refreshObservation();
    }
    const alpha = playing ? Math.min(1, carry / MOTION_STEP) : 1;
    try {
      view.render(data, sim, alpha, $('trails').checked);
    } catch (error) {
      playing = false;
      updateControls();
      report(`Rendu 3D interrompu : ${error.message}`, true);
      return;
    }
  }
  requestAnimationFrame(frame);
}

function bindControls() {
  for (const scene of SCENES) selectScene.add(new Option(scene.title, scene.id));
  selectScene.addEventListener('change', () => {
    const next = SCENES.find(scene => scene.id === selectScene.value);
    if (!next) return;
    keepCurrentJournal();
    void swap(next);
  });
  camera.addEventListener('change', () => {
    view.setFollow(camera.value);
    $('camera-mode').textContent = camera.selectedOptions[0].textContent;
  });
  controller.addEventListener('change', () => held.clear());
  $('play').addEventListener('click', () => {
    playing = !playing;
    carry = 0;
    updateControls();
  });
  $('step').addEventListener('click', () => {
    stepSimulation();
    refreshObservation();
  });
  $('reset').addEventListener('click', () => {
    keepCurrentJournal();
    void swap(data);
  });
  $('freeze').addEventListener('click', () => {
    try {
      snapshots.set(data.id, {tick: sim.tick, checkpoint: sim.checkpoint()});
      updateControls();
      report(`État figé au pas ${sim.tick}.`);
    } catch (error) {
      report(`État non figé : ${error.message}`, true);
    }
  });
  $('restore').addEventListener('click', () => {
    keepCurrentJournal();
    void swap(data, {checkpoint: snapshots.get(data.id).checkpoint});
  });
  $('replay').addEventListener('click', () => {
    keepCurrentJournal();
    const journal = retainedJournals.get(data.id);
    if (journal?.frames.length) void swap(data, {journal, play: true});
  });
  $('zoom-in').addEventListener('click', () => view.zoom(0.82));
  $('zoom-out').addEventListener('click', () => view.zoom(1 / 0.82));
  $('reframe').addEventListener('click', () => view.reframe());

  window.addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    if (!controller.value || replay || busy || !axisKeys.has(key) || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('select, input, textarea'))) return;
    event.preventDefault();
    held.add(key);
  });
  window.addEventListener('keyup', event => held.delete(event.key.toLowerCase()));
  window.addEventListener('blur', () => held.clear());
  document.addEventListener('visibilitychange', () => {
    held.clear();
    previousTime = null;
  });
}

try {
  view = createViewport($('view'), $('canvas-wrap'));
  bindControls();
  await swap(SCENES[0]);
  requestAnimationFrame(frame);
} catch (error) {
  report(`Impossible de démarrer le laboratoire 3D : ${error.message}`, true);
}
