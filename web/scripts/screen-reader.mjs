// The anchors mirrored into a page, gone through with a real screen reader,
// Orca, in each browser engine there is here: real keys on a real display,
// and what is checked is what the reader says, word for word.
//
// Needs Xvfb, xdotool, dbus, at-spi2-core, orca, a voice for it (espeak-ng) and
// pulseaudio to speak into. The history of the ring
// must be the one a ring gives with no page and no reader: no key is kept by
// the reader, none is taken twice.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createFocusRing, projectAnchors} from '@this-rs/3d/ui-anchors';
import {Matrix4, PerspectiveCamera} from 'three';
import {engines, openDisplay, openEngine} from './support/engines.mjs';
import {openSound, soundReady} from './support/sound.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), fixture = '/test/fixtures/ui-anchors.html';
const PYTHON = process.env.ORCA_PYTHON ?? '/usr/bin/python3';
// Orca as it is, but for its journal, which is written line by line and not eight kilobytes later.
const PROMPT = `
import builtins, runpy, sys
log, orca, opened = sys.argv[1], sys.argv[2], builtins.open
builtins.open = lambda file, *a, **k: opened(file, *a, **{**k, 'buffering': 1}) if file == log else opened(file, *a, **k)
sys.argv = sys.argv[2:]
runpy.run_path(orca, run_name='__main__')
`;
const wait = ms => new Promise(done => setTimeout(done, ms));
const anchors = [
  ...[0, 1, 2].flatMap(row => [0, 1, 2].map(column => ({id: `g${row}${column}`, position: [column - 1, 1 - row, 0], label: `Cell ${row + 1}, ${column + 1}`, role: 'button'}))),
  {id: 'help', position: [2, 1, 0], label: 'How to play', role: 'link', order: 1, target: [120, 32]},
  {id: 'mute', position: [2, 0, 0], label: 'Mute sound', role: 'checkbox', order: 1},
  {id: 'score', position: [-2, 1, 0], label: 'Score: 40', role: 'status'},
  {id: 'off', position: [-2, 0, 0], label: 'Unavailable', role: 'button', disabled: true},
];
const changed = changes => anchors.map(anchor => ({...anchor, ...changes[anchor.id]}));
const camera = new PerspectiveCamera(50, 800 / 600, .1, 100);
camera.position.set(0, 0, 6); camera.lookAt(0, 0, 0); camera.updateMatrixWorld(true);
const viewProjection = Array.from(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements);

/** A session of its own for the reader and the browser: bus, accessibility bus, speech written down. */
async function openReader(display) {
  const home = mkdtempSync(join(tmpdir(), 'this-3d-reader-')), log = join(home, 'orca.log'), children = [];
  const bus = spawn('dbus-daemon', ['--session', '--print-address=1', '--nofork', '--nopidfile'], {stdio: ['ignore', 'pipe', 'ignore']});
  children.push(bus);
  const address = await new Promise((ok, fail) => { bus.once('error', fail); bus.stdout.once('data', chunk => ok(String(chunk).trim())); });
  const env = {...display.env, HOME: home, XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data'), XDG_CACHE_HOME: join(home, 'cache'), XDG_RUNTIME_DIR: home,
    DBUS_SESSION_BUS_ADDRESS: address, GNOME_ACCESSIBILITY: '1', GTK_MODULES: 'gail:atk-bridge', ACCESSIBILITY_ENABLED: '1', NO_AT_BRIDGE: '0', LC_ALL: undefined, LANG: 'en_US.UTF-8', LANGUAGE: 'en'};
  // A sound card that nobody hears: the voice takes its time, as it does for whoever listens.
  children.push(openSound(env)); await soundReady(env);
  children.push(spawn('/usr/libexec/at-spi-bus-launcher', ['--launch-immediately'], {env, stdio: 'ignore'}));
  for (const [schema, key] of [['org.gnome.desktop.interface', 'toolkit-accessibility'], ['org.gnome.desktop.a11y.applications', 'screen-reader-enabled']])
    try { execFileSync('gsettings', ['set', schema, key, 'true'], {env, stdio: 'ignore'}); } catch { /* read from the environment then */ }
  await wait(500);
  const orca = [execFileSync('which', ['orca'], {encoding: 'utf8'}).trim()], version = execFileSync(PYTHON, [...orca, '--version'], {env, encoding: 'utf8'}).trim();
  writeFileSync(log, '');
  children.push(spawn(PYTHON, ['-c', PROMPT, log, ...orca, '--replace', '--debug-file', log], {env, stdio: 'ignore'}));
  const said = () => readFileSync(log, 'utf8').split('\n').flatMap(line => { const found = line.match(/SPEECH OUTPUT: '(.*)' (?:\{.*)?$/); return found ? [found[1].trim()] : []; });
  for (let k = 0; !said().includes('Screen reader on.'); k++) { if (k > 150) throw new Error('Orca does not speak'); await wait(200); }
  return {version, env, said, busy: () => statSync(log).size, close() { for (const child of children.reverse()) child.kill('SIGKILL'); if (process.env.KEEP_LOG) writeFileSync(process.env.KEEP_LOG, readFileSync(log)); rmSync(home, {recursive: true, force: true}); }};
}

async function goThrough(engine) {
  const display = await openDisplay(), reader = await openReader(display);
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (pathname !== fixture && !/^\/presentation\/(?:ui-anchors|ui-mirror|input-actions)\.js$/.test(pathname)) throw new Error('not served');
      const bytes = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript'}).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await openEngine(engine, {env: reader.env, args: ['--force-renderer-accessibility'], prefs: {'accessibility.force_disabled': -1}, width: 1200, height: 860});
    const quiet = reader.said().length;
    await browser.goto(`http://127.0.0.1:${server.address().port}${fixture}`);
    for (let k = 0; (await browser.evaluate(() => document.getElementById('result')?.textContent)) !== 'ready'; k++) { if (k > 100) throw new Error(engine + ': the page did not start'); await wait(100); }
    const xdotool = (...args) => execFileSync('xdotool', args, {env: display.env, encoding: 'utf8'}).trim();
    let window;
    for (let k = 0; !window; k++) {
      for (const id of xdotool('search', '--name', '.*').split('\n')) try { if (/UI anchors/.test(xdotool('getwindowname', id))) window = id; } catch { /* it went away */ }
      if (!window) { if (k > 40) throw new Error('No window'); await wait(250); }
    }
    const rect = await browser.evaluate((list, matrix) => { window.uiAnchors.show(list, matrix); const {left, top, width, height} = document.getElementById('stage').getBoundingClientRect(); return {left, top, width, height}; }, anchors, viewProjection);
    const headless = createFocusRing({wrap: false}), expected = [];
    headless.update(projectAnchors(anchors, {viewProjection, rect}));
    xdotool('windowfocus', '--sync', window);
    // The reader is done when it has had nothing to do for a while: it writes down every event it looks at.
    const ECHO = new Set(['tab', 'return', 'q', 'right', 'down', 'left', 'up', 'left shift', 'left tab', 'left control']);
    const settled = async (least = 700) => { for (let size = reader.busy(), quiet = Date.now(), started = quiet; Date.now() - quiet < least && Date.now() - started < 20_000;) { await wait(60); const now = reader.busy(); if (now !== size) { size = now; quiet = Date.now(); } } };
    const hear = async (act, least) => {
      await settled();
      const before = reader.said().length;
      await act();
      await settled(least);
      return reader.said().slice(before).filter(phrase => !ECHO.has(phrase.toLowerCase()));
    };
    const press = key => hear(async () => { xdotool('key', key); await wait(120); await browser.evaluate(() => window.uiAnchors.step()); });
    const state = () => browser.evaluate(() => window.uiAnchors.state());
    // It reads the page out as soon as it is there. One listens, or presses Control to have it stop.
    await hear(async () => {}, 1500);
    const opening = reader.said().slice(quiet);
    await hear(async () => { xdotool('key', 'Control_L'); }, 1500);
    await hear(async () => { xdotool('key', 'ctrl+Home'); }, 1000);
    const heard = {'the page, read out by itself': opening}, act = (command, name) => expected.push(...headless.apply({pressed: ['ui.' + command]}));

    // The browser's own Tab comes in by the first target; from there on the keys are the ring's.
    heard['Tab, into the board'] = await press('Tab'); expected.push(...headless.choose('g00', {activate: false}));
    heard['Right'] = await press('Right'); act('right');
    heard['Down'] = await press('Down'); act('down');
    heard['Return, on a button'] = await press('Return'); act('activate');
    heard['q, a letter the game uses'] = await press('q');
    if (GAPS[engine]?.letters) assert.deepEqual((await state()).log, expected, `${engine}: the reader no longer keeps letters for itself: say so in GAPS`);
    else act('previous');
    while (headless.focused !== 'mute') { heard['Tab, on to the box'] = await press('Tab'); act('next'); }
    heard['Return, on the box: the host ticks it'] = await hear(async () => {
      xdotool('key', 'Return'); await wait(120);
      await browser.evaluate((list, matrix) => { window.uiAnchors.step(); window.uiAnchors.show(list, matrix); }, changed({mute: {checked: true}}), viewProjection);
    });
    act('activate');
    heard['the score changes'] = await hear(() => browser.evaluate((list, matrix) => { window.uiAnchors.show(list, matrix); }, changed({mute: {checked: true}, score: {label: 'Score: 41'}}), viewProjection), 1500);
    let page = await state();
    assert.deepEqual(page.log, expected, `${engine}: the history with a reader running is the one without`);
    assert.equal(page.active, headless.focused);
    heard['Tab, out of the board'] = await press('Tab');
    assert.equal((await state()).active, 'after', 'the last Tab leaves the board');
    // Back in, and the target in focus goes away.
    heard['Shift+Tab, back in'] = await press('shift+Tab');
    heard['the box is taken away'] = await hear(() => browser.evaluate((list, matrix) => { window.uiAnchors.show(list, matrix); }, changed({mute: {disabled: true, checked: true}, score: {label: 'Score: 41'}}), viewProjection), 1500);
    page = await state();
    assert.deepEqual([page.active, page.log.at(-1)], ['stage', {type: 'focus', from: 'mute', to: null, cause: 'unavailable'}]);
    // Assistive technology acts on a target by itself: no key, no pointer.
    // Diagnostic only, on the synthetic fixture: observe the browser events
    // generated by the real AT action, without changing their defaults or the ring.
    const observeAction = () => browser.evaluate(() => {
      const trace = [], names = ['pointerdown', 'pointerup', 'pointercancel', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'touchcancel', 'focusin', 'click'];
      const read = phase => event => trace.push({
        phase, type: event.type, constructor: event.constructor.name, target: event.target?.id ?? null,
        timeStamp: event.timeStamp, detail: event.detail ?? null, button: event.button ?? null, buttons: event.buttons ?? null,
        pointerType: event.pointerType ?? null, pointerId: event.pointerId ?? null, isPrimary: event.isPrimary ?? null,
        mozInputSource: event.mozInputSource ?? null, isTrusted: event.isTrusted, defaultPrevented: event.defaultPrevented,
        clientX: event.clientX ?? null, clientY: event.clientY ?? null,
        firesTouchEvents: event.sourceCapabilities?.firesTouchEvents ?? null,
        changedTouches: event.changedTouches ? Array.from(event.changedTouches, touch => ({identifier: touch.identifier, clientX: touch.clientX, clientY: touch.clientY})) : null,
        active: document.activeElement?.id ?? null,
      });
      const capture = read('capture'), bubble = read('bubble');
      for (const name of names) { document.addEventListener(name, capture, {capture: true, passive: true}); document.addEventListener(name, bubble, {passive: true}); }
      window.uiAnchorActionTrace = () => {
        for (const name of names) { document.removeEventListener(name, capture, true); document.removeEventListener(name, bubble); }
        delete window.uiAnchorActionTrace;
        return trace;
      };
    });
    await observeAction();
    const acted = execFileSync(PYTHON, ['-c', ACT, 'Cell 3, 3'], {env: reader.env, encoding: 'utf8', timeout: 60_000}).trim();
    await wait(600);
    page = await state();
    console.log(JSON.stringify({engine: browser.version, action: 'Atspi.do_action', events: await browser.evaluate(() => window.uiAnchorActionTrace())}));
    assert.equal(acted, 'done', 'the target is an object one can act on: ' + acted);
    assert.deepEqual(page.log.slice(-2), [{type: 'focus', from: null, to: 'g22', cause: 'direct'}, {type: 'activate', id: 'g22'}]);
    // The browser driver's actual mouse action on another target must retain
    // geometric selection even with the screen reader running.
    const mouse = headless.describe().focusOrder.find(item => item.id === 'g00'), beforeMouse = page.log.length;
    await observeAction();
    await browser.press([mouse.x, mouse.y]);
    page = await state();
    console.log(JSON.stringify({engine: browser.version, action: 'mouse', events: await browser.evaluate(() => window.uiAnchorActionTrace())}));
    assert.deepEqual(page.log.slice(beforeMouse), [{type: 'focus', from: 'g22', to: 'g00', cause: 'pointer'}, {type: 'activate', id: 'g00'}]);
    assert.equal(page.active, 'g00');
    return {engine: browser.version, reader: 'Orca ' + reader.version, heard};
  } finally { await browser?.close(); await new Promise(done => server.close(done)); reader.close(); display.close(); }
}
// What a switch or a reader's own "activate" does: the default action of an accessible object, found by its name.
const ACT = `
import sys, gi
gi.require_version('Atspi', '2.0')
from gi.repository import Atspi
def find(node, name, depth=0):
    if node is None or depth > 40: return None
    try:
        if node.get_name() == name and node.get_role() == Atspi.Role.PUSH_BUTTON: return node
        for k in range(min(node.get_child_count(), 400)):
            found = find(node.get_child_at_index(k), name, depth + 1)
            if found: return found
    except Exception: pass
    return None
found = find(Atspi.get_desktop(0), sys.argv[1])
if not found: print('not found')
else:
    action = found.get_action_iface()
    print('done' if action and action.do_action(0) else 'refused')
`;

// What a reader does otherwise in one engine, checked like the rest: the day it is no longer so, this fails.
const GAPS = {
  // Orca 46 has no focus mode in WebKitGTK: letters are its commands (q goes to the next quotation) until Orca+Z turns
  // them off. Nor does it say a description there, which is where the place in the order is, nor a status that changes.
  webkit: {letters: true, place: true, status: true},
};
// What must be said.
const says = (phrases, ...words) => words.every(word => phrases.some(phrase => word.test(phrase)));
const RULES = {
  'Tab, into the board': [/Cell 1, 1.*button/], Right: [/Cell 1, 2.*button/], Down: [/Cell 2, 2.*button/],
  'q, a letter the game uses': [/Cell 2, 1.*button/],
  'Return, on the box: the host ticks it': [/^checked|check box checked/],
  'Tab, on to the box': [/Mute sound.*check box.*not checked/],
  'the score changes': [/Score: 41/],
  'Tab, out of the board': [/After the board.*button/],
  'Shift+Tab, back in': [/Mute sound.*check box.*checked/],
  'the box is taken away': [/The board/],
};
const wanted = process.argv.slice(2).filter(name => !name.startsWith('--')), here = engines(), reports = [];
for (const engine of wanted.length ? wanted : Object.keys(here).filter(name => here[name])) {
  const report = await goThrough(engine);
  console.log(JSON.stringify(report, null, 1));
  const gaps = GAPS[engine] ?? {}, place = report.heard.Right.some(phrase => /2 of 11/.test(phrase));
  const silent = Object.entries(RULES).filter(([step, words]) => !(gaps.letters && step.startsWith('q,')) && !(gaps.status && step.startsWith('the score')) && !says(report.heard[step], ...words));
  // Nothing is said twice in a row, and nothing about a target that did not change.
  const twice = Object.entries(report.heard).filter(([, phrases]) => phrases.some((phrase, k) => k > 0 && phrase === phrases[k - 1]));
  assert.deepEqual(silent.map(([step]) => step), [], `${engine}: what was not said`);
  assert.deepEqual(twice, [], `${engine}: said twice`);
  assert.equal(place, !gaps.place, `${engine}: the place in the order is ${place ? 'now' : 'not'} said`);
  if (gaps.status) assert.deepEqual(report.heard['the score changes'], [], `${engine}: a status that changes is now said: say so in GAPS`);
  reports.push({engine: report.engine, reader: report.reader, lettersKept: gaps.letters === true, placeSaid: place, statusSaid: !gaps.status});
}
console.log('Screen reader: OK ' + JSON.stringify(reports));
process.exit(0);
