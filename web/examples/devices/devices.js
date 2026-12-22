// The page side of the trial: real events only, a frame at a time, and a
// report to copy. It writes down what the device did as the browser tells it,
// and what the engine made of it. What compares the two is in trial.mjs, which
// knows of no page.
import {COMMANDS, CONTROLS, PLACES, createTrial, judge} from './trial.mjs';

const WORDS = {
  en: {title: 'Real devices', lead: 'Play with a real device. The page checks that the engine understands what the device did, action by action, as it does from a recorded trace.',
    touch: 'Touch screen', gamepad: 'Gamepad', keyboard: 'Keyboard', copy: 'Copy the report', copied: 'Copied',
    left: 'left', right: 'right', up: 'up', down: 'down', activate: 'the centre', together: 'two at once', stick: 'the left stick, all the way to the right',
    play: {touch: 'Touch the five zones in any order, then two of them at once', gamepad: 'Press the cross in its four directions and the lower button, two of them at once, then push the left stick all the way to the right', keyboard: 'Press the four arrows and Enter in any order, then two of them at once'},
    rest: list => 'Left to try: ' + list + '.', letGo: 'Let go of everything.',
    connect: 'Connect a gamepad, then press one of its buttons.', connected: id => `Connected: ${id}`, unmapped: 'The browser does not know the layout of this gamepad', mouse: 'That was a mouse. This trial is for a finger.',
    good: 'The same actions as the trace.', bad: 'The engine understood something else than the device did.', ask: 'Did the red square follow what you did? It stops at the edge.', yes: 'Yes', no: 'No', thanks: 'Noted.', report: 'Report'},
  fr: {title: 'Vrais périphériques', lead: 'Joue avec un vrai périphérique. La page vérifie que le moteur comprend ce que le périphérique a fait, action par action, comme à partir d’une trace enregistrée.',
    touch: 'Écran tactile', gamepad: 'Manette', keyboard: 'Clavier', copy: 'Copier le rapport', copied: 'Copié',
    left: 'gauche', right: 'droite', up: 'haut', down: 'bas', activate: 'le centre', together: 'deux à la fois', stick: 'le stick gauche, à fond à droite',
    play: {touch: 'Touche les cinq zones dans l’ordre que tu veux, puis deux à la fois', gamepad: 'Appuie sur la croix dans ses quatre directions et sur le bouton du bas, sur deux à la fois, puis pousse le stick gauche à fond à droite', keyboard: 'Appuie sur les quatre flèches et sur Entrée dans l’ordre que tu veux, puis sur deux à la fois'},
    rest: list => 'Il reste : ' + list + '.', letGo: 'Relâche tout.',
    connect: 'Connecte une manette, puis appuie sur un de ses boutons.', connected: id => `Connectée : ${id}`, unmapped: 'Le navigateur ne connaît pas la disposition de cette manette', mouse: 'C’était une souris. Cette épreuve est pour un doigt.',
    good: 'Les mêmes actions que la trace.', bad: 'Le moteur a compris autre chose que ce que le périphérique a fait.', ask: 'Le carré rouge a-t-il suivi tes gestes ? Au bord, il s’arrête.', yes: 'Oui', no: 'Non', thanks: 'C’est noté.', report: 'Rapport'},
};
const say = WORDS[(new URLSearchParams(location.search).get('lang') ?? navigator.language ?? 'en').slice(0, 2)] ?? WORDS.en;
const at = id => document.getElementById(id), zones = Object.fromEntries(COMMANDS.map(command => [command, at('zone-' + command)]));
document.documentElement.lang = say === WORDS.fr ? 'fr' : 'en';
document.title = say.title;
for (const [id, words] of Object.entries({title: say.title, lead: say.lead, 'kind-touch': say.touch, 'kind-gamepad': say.gamepad, 'kind-keyboard': say.keyboard, 'report-title': say.report, copy: say.copy, question: say.ask, yes: say.yes, no: say.no})) at(id).textContent = words;
for (const [command, zone] of Object.entries(zones)) zone.setAttribute('aria-label', say[command]);
const board = PLACES.map(({id, label}) => { const cell = document.createElement('span'); cell.id = id; cell.title = label; at('board').append(cell); return cell; });

let trial, seen, pads = new Map(), shown = '';
function begin(kind) {
  trial = createTrial(kind);
  seen = {record: [], events: 0, trusted: 0, shortest: null, began: new Date().toISOString(), started: performance.now(), down: new Map(), pad: null, followed: null, given: false};
  for (const each of ['touch', 'gamepad', 'keyboard']) at('kind-' + each).setAttribute('aria-pressed', String(each === kind));
  at('pads').hidden = kind !== 'touch'; at('note').textContent = kind === 'gamepad' ? say.connect : ''; at('result').hidden = at('asked').hidden = true;
  shown = '';
}
/** What the device did, as it is: written down before anything is made of it. */
const note = (...entry) => { seen.record.push([trial.frames, ...entry]); };
/** One control changed for real. An event made by a script is not real. */
function change(kind, control, value, event, device) {
  if (!trial || trial.kind !== kind) return;
  seen.events++; if (event === undefined || event.isTrusted) seen.trusted++;
  if (value === true) seen.down.set(control, performance.now());
  if (value === false && seen.down.has(control)) seen.shortest = Math.min(seen.shortest ?? Infinity, performance.now() - seen.down.get(control));
  trial.change(control, value, device);
}
const cross = at('pads'), fingers = new Set(), tenth = value => Math.round(value * 10) / 10;
cross.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'touch' || trial.kind !== 'touch') return;
  const {left, top} = cross.getBoundingClientRect();
  fingers.add(event.pointerId); note(event.pointerId, tenth(event.clientX - left), tenth(event.clientY - top));
}, true);
for (const type of ['pointerup', 'pointercancel']) cross.addEventListener(type, event => { if (fingers.delete(event.pointerId) && trial.kind === 'touch') note(event.pointerId); }, true);
for (const [command, zone] of Object.entries(zones)) {
  const held = new Set();
  zone.addEventListener('pointerdown', event => {
    event.preventDefault();
    // A mouse is not a finger.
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
  if (!event.repeat) { note(event.code, down); change('keyboard', event.code, down, event, 'main'); }
});
// Buttons of the standard layout: the four of the cross, and the lower one of the right hand.
const BUTTONS = [[12, 'DpadUp'], [13, 'DpadDown'], [14, 'DpadLeft'], [15, 'DpadRight'], [0, 'South']], AXES = [[0, 'LeftX'], [1, 'LeftY']];
function poll() {
  if (trial?.kind !== 'gamepad') return;
  for (const pad of navigator.getGamepads?.() ?? []) {
    if (!pad?.connected) continue;
    if (pad.mapping !== 'standard') { at('note').textContent = `${say.unmapped} (${pad.id})`; continue; }
    // One pad at a time: the first that is there, and the button that woke it up is not played.
    if (!seen.pad) { seen.pad = {id: pad.id, mapping: pad.mapping, buttons: pad.buttons.length, axes: pad.axes.length}; pads = new Map([[pad.index, {asleep: pad.buttons.some(button => button.pressed), buttons: new Map(), axes: new Map(), told: '[[],0,0]'}]]); at('note').textContent = say.connected(pad.id); }
    const known = pads.get(pad.index);
    if (!known || (known.asleep &&= pad.buttons.some(button => button.pressed))) continue;
    const pressed = pad.buttons.flatMap((button, index) => button.pressed ? [index] : []), stick = AXES.map(([index]) => Math.max(-1, Math.min(1, Math.round((pad.axes[index] ?? 0) * 1000) / 1000)));
    const told = JSON.stringify([pressed, ...stick]);
    if (told !== known.told) { known.told = told; note(pressed, ...stick); }
    for (const [index, control] of BUTTONS) { const down = pad.buttons[index]?.pressed === true; if (down !== (known.buttons.get(index) ?? false)) { known.buttons.set(index, down); change('gamepad', control, down, undefined, 'pad' + pad.index); } }
    AXES.forEach(([index, control], k) => { if (stick[k] !== (known.axes.get(index) ?? 0)) { known.axes.set(index, stick[k]); change('gamepad', control, stick[k], undefined, 'pad' + pad.index); } });
  }
}
/** Where the zones are, for who reads the touches again. */
function layout() {
  const {width} = cross.getBoundingClientRect(), style = getComputedStyle(cross), gap = parseFloat(style.columnGap) || 0;
  return {cell: (width - 2 * gap) / 3, gap, radius: parseFloat(getComputedStyle(zones.up).borderTopLeftRadius) || 0};
}
function report(state) {
  const told = {page: 'this-3d devices/2', began: seen.began, kind: state.kind, ...(state.kind === 'touch' ? {cross: layout()} : {}), record: [...seen.record], history: state.history.join(' '), focus: state.focus.join(' ')};
  return {...told, same: judge(told).same, left: state.left, followed: seen.followed, ...(state.farthest === undefined ? {} : {stick: state.farthest}), trusted: `${seen.trusted}/${seen.events}`,
    shortestPressMs: seen.shortest === null ? null : Math.round(seen.shortest), frames: trial.frames, seconds: Math.round((performance.now() - seen.started) / 100) / 10,
    ...(seen.pad ? {pad: seen.pad} : {}), touchPoints: navigator.maxTouchPoints, agent: navigator.userAgent, screen: `${screen.width}×${screen.height}@${devicePixelRatio}`};
}
/** Whoever hosts the page may keep the report: it is given once all has been tried, and again with the person's answer. */
const give = told => { seen.given = true; dispatchEvent(new CustomEvent('trial', {detail: told})); };
function draw() {
  if (trial) {
    poll(); trial.frame();
    const state = trial.state(), key = JSON.stringify([state.history.length, state.left, state.done, trial.focused, seen.followed]);
    if (key !== shown) {
      shown = key;
      for (const cell of board) cell.toggleAttribute('data-focused', cell.id === trial.focused);
      for (const [command, zone] of Object.entries(zones)) zone.toggleAttribute('data-tried', !state.left.includes(command));
      const told = state.done ? report(state) : undefined;
      at('prompt').textContent = told ? (told.same ? say.good : say.bad) : state.left.length && state.history.length ? say.rest(state.left.map(task => say[task]).join(', ')) : state.left.length ? say.play[state.kind] + '.' : say.letGo;
      at('prompt').dataset.state = told ? (told.same ? 'good' : 'bad') : '';
      if (told) { at('report').textContent = JSON.stringify(told); at('asked').hidden = at('result').hidden = false; at('question').textContent = seen.followed === null ? say.ask : say.thanks; at('yes').hidden = at('no').hidden = seen.followed !== null; if (!seen.given) give(told); }
    }
  }
  requestAnimationFrame(draw);
}
for (const kind of ['touch', 'gamepad', 'keyboard']) at('kind-' + kind).addEventListener('click', () => begin(kind));
for (const [id, followed] of [['yes', true], ['no', false]]) at(id).addEventListener('click', () => {
  seen.followed = followed;
  give(report(trial.state()));
});
at('copy').addEventListener('click', async () => {
  const text = at('report').textContent;
  try { await navigator.clipboard.writeText(text); } catch { const range = document.createRange(); range.selectNodeContents(at('report')); getSelection().removeAllRanges(); getSelection().addRange(range); document.execCommand?.('copy'); }
  at('copy').textContent = say.copied;
  setTimeout(() => { at('copy').textContent = say.copy; }, 1500);
});
begin(navigator.maxTouchPoints > 0 ? 'touch' : 'keyboard');
window.devices = {state: () => trial.state(), report: () => report(trial.state()), begin};
requestAnimationFrame(draw);
