// The page side of the trial: real events only, a frame at a time, and a
// report to copy. What decides is in trial.mjs, which knows of no page.
import {CONTROLS, PLACES, createTrial, inject} from './trial.mjs';

const WORDS = {
  en: {title: 'Real devices', lead: 'The same steps as a recorded trace, played by you. The page checks that the engine understands the same thing.',
    touch: 'Touch screen', gamepad: 'Gamepad', keyboard: 'Keyboard', start: 'Start', again: 'Start again', copy: 'Copy the report', copied: 'Copied',
    left: 'left', right: 'right', up: 'up', down: 'down', activate: 'the centre', step: (at, of) => `Step ${at} of ${of}`,
    press: name => `Press ${name}, then let go`, hold: (first, second) => `Hold ${first}, press ${second} once, then let go of ${first}`, stick: 'Push the left stick fully to the right, then let go',
    connect: 'Connect a gamepad, then press one of its buttons', connected: id => `Connected: ${id}`, unmapped: 'The browser does not know the layout of this gamepad', mouse: 'That was a mouse. This trial is for a finger.',
    good: 'The same actions as the trace.', bad: (got, wanted) => `“${got}” came where “${wanted}” was expected.`, report: 'Report', buttons: 'The cross for the directions, the lower button for the centre'},
  fr: {title: 'Vrais périphériques', lead: 'Les mêmes gestes qu’une trace enregistrée, faits par toi. La page vérifie que le moteur comprend la même chose.',
    touch: 'Écran tactile', gamepad: 'Manette', keyboard: 'Clavier', start: 'Commencer', again: 'Recommencer', copy: 'Copier le rapport', copied: 'Copié',
    left: 'gauche', right: 'droite', up: 'haut', down: 'bas', activate: 'le centre', step: (at, of) => `Étape ${at} sur ${of}`,
    press: name => `Appuie sur ${name}, puis relâche`, hold: (first, second) => `Garde ${first} appuyé, appuie une fois sur ${second}, puis relâche ${first}`, stick: 'Pousse le stick gauche à fond vers la droite, puis relâche',
    connect: 'Connecte une manette, puis appuie sur un de ses boutons', connected: id => `Connectée : ${id}`, unmapped: 'Le navigateur ne connaît pas la disposition de cette manette', mouse: 'C’était une souris. Cette épreuve est pour un doigt.',
    good: 'Les mêmes actions que la trace.', bad: (got, wanted) => `« ${got} » est arrivé là où « ${wanted} » était attendu.`, report: 'Rapport', buttons: 'La croix pour les directions, le bouton du bas pour le centre'},
};
const say = WORDS[(new URLSearchParams(location.search).get('lang') ?? navigator.language ?? 'en').slice(0, 2)] ?? WORDS.en;
const at = id => document.getElementById(id), zones = Object.fromEntries(Object.keys(CONTROLS.touch).map(command => [command, at('zone-' + command)]));
document.documentElement.lang = say === WORDS.fr ? 'fr' : 'en';
document.title = say.title;
for (const [id, words] of Object.entries({title: say.title, lead: say.lead, 'kind-touch': say.touch, 'kind-gamepad': say.gamepad, 'kind-keyboard': say.keyboard, 'report-title': say.report, copy: say.copy})) at(id).textContent = words;
for (const [command, zone] of Object.entries(zones)) zone.setAttribute('aria-label', say[command]);
const board = PLACES.map(({id, label}) => { const cell = document.createElement('span'); cell.id = id; cell.title = label; at('board').append(cell); return cell; });

let trial, seen, pads = new Map(), shown = '';
const name = edge => say[edge.slice(1)] + (edge[0] === '+' ? ' ↓' : ' ↑');
function begin(kind) {
  trial = createTrial(kind);
  seen = {kind, agent: navigator.userAgent, touchPoints: navigator.maxTouchPoints, events: 0, trusted: 0, frames: 0, shortest: null, started: performance.now(), down: new Map(), pad: null};
  for (const each of ['touch', 'gamepad', 'keyboard']) at('kind-' + each).setAttribute('aria-pressed', String(each === kind));
  at('pads').hidden = kind !== 'touch'; at('note').textContent = kind === 'gamepad' ? say.connect : ''; at('result').hidden = true;
  shown = '';
}
/** One control changed for real. A mouse is not a finger, and an event made by a script is not one either. */
function change(kind, control, value, event, device) {
  if (!trial || trial.kind !== kind) return;
  seen.events++; if (event === undefined || event.isTrusted) seen.trusted++;
  if (value === true) seen.down.set(control, performance.now());
  if (value === false && seen.down.has(control)) seen.shortest = Math.min(seen.shortest ?? Infinity, performance.now() - seen.down.get(control));
  trial.change(control, value, device);
}
for (const [command, zone] of Object.entries(zones)) {
  const held = new Set();
  zone.addEventListener('pointerdown', event => {
    event.preventDefault();
    if (event.pointerType !== 'touch') { at('note').textContent = say.mouse; return; }
    zone.setPointerCapture(event.pointerId); held.add(event.pointerId); zone.dataset.down = '';
    if (held.size === 1) change('touch', CONTROLS.touch[command], true, event, 'screen');
  });
  const leave = event => { if (!held.delete(event.pointerId) || held.size) return; delete zone.dataset.down; change('touch', CONTROLS.touch[command], false, event, 'screen'); };
  zone.addEventListener('pointerup', leave); zone.addEventListener('pointercancel', leave);
  zone.addEventListener('contextmenu', event => event.preventDefault());
}
for (const [type, down] of [['keydown', true], ['keyup', false]]) addEventListener(type, event => {
  if (trial?.kind !== 'keyboard' || !Object.values(CONTROLS.keyboard).includes(event.code) || (event.target.closest?.('button') && event.code === 'Enter' && !down && !seen.down.size)) return;
  event.preventDefault();
  if (!event.repeat) change('keyboard', event.code, down, event, 'main');
});
// Buttons of the standard layout: the four of the cross, and the lower one of the right hand.
const BUTTONS = [[12, 'DpadUp'], [13, 'DpadDown'], [14, 'DpadLeft'], [15, 'DpadRight'], [0, 'South']], AXES = [[0, 'LeftX'], [1, 'LeftY']];
function poll() {
  if (trial?.kind !== 'gamepad') return;
  for (const pad of navigator.getGamepads?.() ?? []) {
    if (!pad?.connected) continue;
    if (!pads.has(pad.index)) pads.set(pad.index, {buttons: new Map(), axes: new Map()});
    if (pad.mapping !== 'standard') { at('note').textContent = `${say.unmapped} (${pad.id})`; continue; }
    const known = pads.get(pad.index);
    if (!seen.pad) { seen.pad = {id: pad.id, mapping: pad.mapping, buttons: pad.buttons.length, axes: pad.axes.length}; at('note').textContent = `${say.connected(pad.id)}. ${say.buttons}`; for (const [index] of BUTTONS) known.buttons.set(index, pad.buttons[index]?.pressed === true); }
    for (const [index, control] of BUTTONS) { const down = pad.buttons[index]?.pressed === true; if (down !== (known.buttons.get(index) ?? false)) { known.buttons.set(index, down); change('gamepad', control, down, undefined, 'pad' + pad.index); } }
    for (const [index, control] of AXES) { const value = Math.max(-1, Math.min(1, Math.round((pad.axes[index] ?? 0) * 1000) / 1000)); if (value !== (known.axes.get(index) ?? 0)) { known.axes.set(index, value); change('gamepad', control, value, undefined, 'pad' + pad.index); } }
  }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function report(state) {
  const trace = inject(state.kind);
  return {page: 'this-3d devices/1', kind: state.kind, same: state.done && same(state.history, trace.history) && same(state.focus, trace.focus), history: state.history.join(' '), focus: state.focus.join(' '),
    ...(state.farthest === undefined ? {} : {stick: state.farthest}), trusted: `${seen.trusted}/${seen.events}`, shortestPressMs: seen.shortest === null ? null : Math.round(seen.shortest), frames: seen.frames, seconds: Math.round((performance.now() - seen.started) / 100) / 10,
    ...(seen.pad ? {pad: seen.pad} : {}), touchPoints: seen.touchPoints, agent: seen.agent, screen: `${screen.width}×${screen.height}@${devicePixelRatio}`};
}
function draw() {
  if (trial) {
    poll(); trial.frame(); seen.frames++;
    const state = trial.state(), key = JSON.stringify([state.history.length, state.done, state.right, state.wantsStick, trial.focused]);
    if (key !== shown) {
      shown = key;
      for (const cell of board) cell.toggleAttribute('data-focused', cell.id === trial.focused);
      const total = 8 + (state.kind === 'gamepad' ? 1 : 0), over = state.done || !state.right;
      at('progress').textContent = over ? '' : say.step(state.wantsStick ? total : state.step + 1, total);
      const next = state.next, wrong = state.history.findIndex((edge, k) => edge !== inject(state.kind).history[k]);
      at('prompt').textContent = state.done ? say.good : !state.right ? say.bad(name(state.history[wrong]), name(inject(state.kind).history[wrong] ?? '+activate')) : state.wantsStick ? say.stick : next.length === 2 ? say.hold(say[next[0]], say[next[1]]) : say.press(say[next[0]]);
      at('prompt').dataset.state = state.done ? 'good' : state.right ? '' : 'bad';
      for (const [command, zone] of Object.entries(zones)) zone.toggleAttribute('data-wanted', !over && next?.includes(command) === true);
      if (over) { at('report').textContent = JSON.stringify(report(state)); at('result').hidden = false; at('kind-' + state.kind).focus({preventScroll: true}); }
    }
  }
  requestAnimationFrame(draw);
}
for (const kind of ['touch', 'gamepad', 'keyboard']) at('kind-' + kind).addEventListener('click', () => begin(kind));
at('copy').addEventListener('click', async () => {
  const text = at('report').textContent;
  try { await navigator.clipboard.writeText(text); } catch { const range = document.createRange(); range.selectNodeContents(at('report')); getSelection().removeAllRanges(); getSelection().addRange(range); document.execCommand?.('copy'); }
  at('copy').textContent = say.copied;
  setTimeout(() => { at('copy').textContent = say.copy; }, 1500);
});
begin(navigator.maxTouchPoints > 0 ? 'touch' : 'keyboard');
window.devices = {state: () => trial.state(), report: () => report(trial.state()), begin};
requestAnimationFrame(draw);
