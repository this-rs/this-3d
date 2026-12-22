// The studio as someone uses it, in real browsers: an object is pressed, a
// field is changed, a batch is refused, and each time what the page says is
// put against a studio that Node runs on the same document.
//
//   node scripts/world-studio-browser.mjs [blink] [gecko] [webkit]
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {extname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStudio, LAST_TICK} from '../examples/world-studio/studio.mjs';
import {words} from '../examples/world-studio/words.mjs';
import {pace, yard} from '../examples/world-studio/yard.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), page = '/examples/world-studio/index.html';
const types = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript'};
const allowed = path => /^\/(?:examples\/world-studio\/[\w.-]+\.(?:mjs|css|html)|(?:src|authoring|presentation)\/[\w.-]+\.js|node_modules\/(?:three\/(?:build|examples\/jsm)|@dimforge\/rapier3d-compat\/dist)\/[\w./-]+\.m?js)$/.test(path) && !path.includes('..');

// Where a point of the world is on a canvas, from the camera of the document alone.
function projected([x, y, z], {width, height}, {position, target, fov}) {
  const minus = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0), unit = a => a.map(v => v / Math.hypot(...a)), cross = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d];
  const ahead = unit(minus(target, position)), right = unit(cross(ahead, [0, 1, 0])), up = cross(right, ahead), to = minus([x, y, z], position), far = dot(to, ahead), scale = 1 / Math.tan(fov * Math.PI / 360);
  return [width / 2 * (1 + dot(to, right) / far * scale * height / width), height / 2 * (1 - dot(to, up) / far * scale)];
}
const close = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, expected ${b}`);

async function witness(engine) {
  const requests = [], display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null;
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    requests.push(pathname);
    try {
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': types[extname(pathname)]}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const twin = await createStudio(yard, {commands: pace});
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink', width: 1200, height: 860});
    await browser.goto(`http://127.0.0.1:${server.address().port}${page}`);
    const until = async (what, work, ...args) => { for (let k = 0; ; k++) { const value = await browser.evaluate(work, ...args); if (value) return value; if (k > 200) throw new Error(`${what}: ${await browser.evaluate(() => document.body.innerText.slice(0, 400))}, refused ${requests.filter(path => !allowed(path))}`); await new Promise(done => setTimeout(done, 100)); } };
    await until('The studio did not open', () => !!globalThis.worldStudio);
    await browser.evaluate(() => { const wrong = window.wrong = []; window.addEventListener('error', event => wrong.push(String(event.message))); window.addEventListener('unhandledrejection', event => wrong.push(String(event.reason))); });
    const t = words(await browser.evaluate(() => navigator.language));
    const told = () => browser.evaluate(() => ({tick: worldStudio.studio.tick, revision: worldStudio.studio.revision, chosen: worldStudio.chosen, said: document.getElementById('said').textContent, kind: document.getElementById('said').dataset.kind,
      who: document.getElementById('who').value, place: [0, 1, 2].map(i => Number(document.getElementById('p' + i)?.value)), echo: [...document.querySelectorAll('#echo li')].map(item => item.className)}));
    const press = id => browser.evaluate(id => document.getElementById(id).click(), id);
    const go = async tick => { await browser.evaluate(tick => { const bar = document.getElementById('at'); bar.value = tick; bar.dispatchEvent(new Event('input', {bubbles: true})); }, tick); await until('No tick ' + tick, tick => worldStudio.studio.tick === tick, tick); };

    // 1. It opens on the yard, at rest, and every control says what it is.
    const opened = await told();
    assert.deepEqual([opened.tick, opened.revision, opened.chosen, opened.who], [75, 0, 'ball', 'ball']);
    await twin.seek(75);
    assert.deepEqual(await browser.evaluate(() => [...document.querySelectorAll('button, input, select, textarea, canvas')].filter(item => !(item.getAttribute('aria-label') || item.closest('label')?.textContent.trim() || item.textContent.trim())).map(item => item.outerHTML)), []);

    // 2. A press chooses what is under it, where the camera of the document says it is; a drag turns the view and chooses nothing.
    const rect = await browser.evaluate(() => { const {left, top, width, height} = document.getElementById('view').getBoundingClientRect(); return {left, top, width, height}; });
    const point = async (id, by = 0) => {
      const [x, y] = projected(twin.pose(id)?.position ?? yard.scene.nodes.find(node => node.id === id).position, rect, yard.scene.camera);
      await browser.press([rect.left + x, rect.top + y], [rect.left + x + by, rect.top + y]);
    };
    for (const id of ['door', 'crate-3', 'drop', 'ramp']) { await point(id); assert.equal((await told()).chosen, id); }
    await point('door', 40);
    assert.equal((await told()).chosen, 'ramp');
    // The view turned: the rest of what is pressed is chosen by name.
    const choose = id => browser.evaluate(id => { const list = document.getElementById('who'); list.value = id; list.dispatchEvent(new Event('change', {bubbles: true})); }, id);
    await choose('drop');
    assert.deepEqual((await told()).place, [3.4, 2.6, 1.5]);

    // 3. A field changed is a command: the same as Node's, at the same tick, with the same outcome.
    const lowered = [{kind: 'setTransform', id: 'drop', position: [3.4, 2, 1.5]}];
    await browser.evaluate(() => { document.getElementById('p1').value = '2'; document.getElementById('form').requestSubmit(); });
    await until('No first revision', () => worldStudio.studio.revision === 1);
    const {parted} = await twin.commit(lowered), first = await told();
    assert.deepEqual([first.kind, first.tick, first.place, first.said.includes(t.parts(parted.tick, 'drop', t.quantities.position, 'y', '', '').split(',')[0])], ['ready', 75, [3.4, 2, 1.5], true], JSON.stringify(first));
    const far = await browser.evaluate(ids => ids.map(id => worldStudio.studio.pose(id).position), ['ball', 'drop', 'door', 'walker']);
    ['ball', 'drop', 'door', 'walker'].forEach((id, i) => twin.pose(id).position.forEach((value, axis) => close(far[i][axis], value, 1e-9, id)));
    await press('tab-compare');
    const chart = await browser.evaluate(() => ({lines: [...document.querySelectorAll('#chart path[stroke-width]')].map(line => line.getAttribute('d').length), big: document.querySelector('#parted .big').textContent}));
    assert.deepEqual([chart.lines.length, chart.lines.every(length => length > 1000), chart.big], [2, true, '1']);

    // 4. A batch the world refuses: said as a refusal, its author marked, nothing changed.
    await press('tab-edit'); await press('example');
    await until('No refusal', () => document.getElementById('said').dataset.kind === 'refused');
    const refused = await told();
    assert.deepEqual([refused.revision, refused.tick, refused.echo], [1, 75, ['', '', 'guilty', '']]);
    assert.ok(refused.said.includes(t.culprit(2, undefined, 'simulation.joints[0]')), refused.said);

    // 5. Contacts: at rest the pad holds the weight of the drop, and the arrow says so in the picture, from the point of contact up.
    await press('tab-contacts'); await go(70); await twin.seek(70);
    const rows = await browser.evaluate(() => [...document.querySelectorAll('#contacts tbody tr')].map(row => [...row.cells].map(cell => cell.textContent)));
    const solver = twin.inspect({solver: true}).solver.contacts, name = ({kind, id, part}) => kind === 'terrain' ? t.ground : id + (part ? '.' + part : '');
    assert.deepEqual(rows.map(([between]) => between), solver.map(({a, b}) => `${name(a)} → ${name(b)}`));
    const force = Number(rows.find(([between]) => between === 'drop → pad')[1].replace(',', '.')), weight = 4 / 3 * Math.PI * .2 ** 3 * 9.81;
    close(force, weight, .02 * weight + .005, 'force under the drop, N');
    const red = () => browser.evaluate(() => {
      worldStudio.draw();
      const canvas = document.getElementById('view'), gl = canvas.getContext('webgl2'), {drawingBufferWidth: w, drawingBufferHeight: h} = gl, all = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, all);
      let count = 0; for (let i = 0; i < all.length; i += 4) if (all[i] > 180 && all[i + 1] < 60 && all[i + 2] < 90) count++;
      return {count, error: gl.getError()};
    });
    const pressed = await red(); await go(0); await until('Not at the start', () => document.getElementById('tick').textContent === '0');
    const falling = await red();
    // At the first tick nothing is pressed yet: what is left of red is the frame around the chosen object.
    assert.ok(pressed.count > falling.count + 40 && falling.count > 40 && !pressed.error && !falling.error, JSON.stringify({pressed, falling}));

    // 6. Time: it plays, it stops, and the parts of a tick are the whole of it.
    await press('tab-cost'); await press('play');
    await until('It does not play', () => worldStudio.studio.tick >= 40);
    await press('play');
    const stopped = (await told()).tick;
    await new Promise(done => setTimeout(done, 400));
    assert.equal((await told()).tick, stopped);
    const cost = await browser.evaluate(() => ({parts: worldStudio.studio.report().parts, bars: document.querySelectorAll('#cost .bar').length, gpu: worldStudio.gpu.report(), memory: document.getElementById('memory').innerText.split('\n').length}));
    assert.deepEqual([cost.bars, cost.memory, cost.parts.steps], [10, 3, stopped]);
    close(['admit', 'actors', 'solve', 'settle', 'sense', 'report'].reduce((sum, part) => sum + cost.parts[part], 0), cost.parts.total, 1e-6, 'parts of a step, ms');

    // 7. Ten edits, undone and done again: one revision each, the GPU still timed after the view was built anew each time, and no fault.
    await go(20);
    await press('add'); await until('No cube', () => worldStudio.chosen === 'cube-1' && worldStudio.studio.revision === 2);
    for (let i = 0; i < 5; i++) { await press('undo'); await until('Not undone', revision => worldStudio.studio.revision === revision, 3 + 2 * i); await press('redo'); await until('Not redone', revision => worldStudio.studio.revision === revision, 4 + 2 * i); }
    assert.deepEqual(await browser.evaluate(() => [worldStudio.studio.document.scene.nodes.some(({id}) => id === 'cube-1'), worldStudio.studio.canUndo, worldStudio.studio.canRedo, document.getElementById('undo').disabled, document.getElementById('redo').disabled]), [true, true, false, false, true]);
    if (cost.gpu.status === 'ok') await until('The GPU is no longer timed', () => worldStudio.gpu.report().passes.scene?.samples > 0);

    // 8. What was made can be taken away and brought back: the document as text, opened again; one the world refuses is not.
    await press('copy'); await until('Nothing was copied', said => said.includes(document.getElementById('said').textContent), [t.copied, t.byHand]);
    const text = JSON.stringify(await browser.evaluate(() => worldStudio.studio.document));
    const paste = value => browser.evaluate(value => { document.getElementById('commands').value = value; document.getElementById('send').click(); }, value);
    await paste(text.replace('"mode":"dynamic"', '"mode":"liquid"'));
    await until('No refusal of the document', () => document.getElementById('said').dataset.kind === 'refused');
    assert.ok((await told()).said.includes(t.seen('ball')), (await told()).said);
    await paste(text); await until('The document was not opened', () => worldStudio.studio.revision === 0 && document.getElementById('said').dataset.kind === 'ready');
    assert.equal(JSON.stringify(await browser.evaluate(() => worldStudio.studio.document)).length, text.length);
    // From the view: the space bar plays, the arrows go tick by tick.
    const key = key => browser.evaluate(key => { const view = document.getElementById('view'); view.focus(); view.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true})); }, key);
    await go(30); await key('ArrowRight'); await until('Not one on', () => worldStudio.studio.tick === 31); await key('ArrowLeft'); await until('Not one back', () => worldStudio.studio.tick === 30);
    await key(' '); await until('The space bar does not play', () => worldStudio.studio.tick > 31); await key(' '); assert.equal(await browser.evaluate(() => worldStudio.playing), false);

    // 9. The keyboard goes along the tabs, and the page holds in the width of a phone.
    const keyed = await browser.evaluate(() => { document.getElementById('tab-cost').focus(); document.getElementById('tab-cost').dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true})); return [document.activeElement.id, document.getElementById('panel-edit').hidden, document.getElementById('panel-cost').hidden]; });
    assert.deepEqual(keyed, ['tab-edit', false, true]);
    await browser.evaluate(source => { const frame = document.createElement('iframe'); Object.assign(frame, {id: 'phone', src: source}); frame.style.cssText = 'position:fixed;left:0;top:0;width:390px;height:780px'; document.body.append(frame); }, page);
    await until('No phone', () => !!document.getElementById('phone').contentWindow.worldStudio);
    const phone = await browser.evaluate(() => { const {contentDocument: inner} = document.getElementById('phone'), edge = inner.documentElement.clientWidth; return {edge, view: inner.getElementById('view').clientWidth, wide: inner.documentElement.scrollWidth, out: [...inner.querySelectorAll('button, input, select, textarea, canvas, p, h1, h2')].filter(item => item.offsetParent && (item.getBoundingClientRect().right > edge + 1 || item.getBoundingClientRect().left < -1)).map(item => item.id || item.textContent), low: [...inner.querySelectorAll('button')].filter(item => item.offsetParent && item.getBoundingClientRect().height < 44).length}; });
    assert.deepEqual([phone.wide <= phone.edge, phone.view > .95 * phone.edge, phone.out, phone.low], [true, true, [], 0], JSON.stringify(phone));
    assert.deepEqual(await browser.evaluate(() => window.wrong), []);
    console.log(`World studio browser check: OK (${browser.version}) ${JSON.stringify({parted: {tick: parted.tick, id: parted.id}, force, weight: Math.round(weight * 1000) / 1000, red: [pressed.count, falling.count], gpu: cost.gpu.status, last: LAST_TICK})}`);
  } finally {
    twin.dispose(); await browser?.close(); display?.close();
    await new Promise(done => server.close(done));
  }
}
const engines = process.argv.slice(2);
for (const engine of engines.length ? engines : ['blink']) await witness(engine);
process.exit(0);
