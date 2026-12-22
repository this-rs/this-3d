// The page of the studio: a viewport, a clock, and four ways to look at a
// world. It holds no state of its own beyond what is selected and shown:
// everything told here comes from studio.mjs and from the tools it uses.
import {ConeGeometry, CylinderGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3, Box3Helper, Box3} from 'three';
import {mountSceneV2} from '@this-rs/3d/scene-v2';
import {pickSceneObject} from '@this-rs/3d/three';
import {createGpuTimer, readHeap, watchWasmMemory} from '@this-rs/3d/world-profile';
import {words} from './words.mjs';
import {pace, yard} from './yard.mjs';

// Before the first world: the memory of the physics is followed from its start.
const memory = watchWasmMemory();
const {createStudio, COMPARED, LAST_TICK} = await import('./studio.mjs');
const t = words(navigator.language), $ = id => document.getElementById(id), escape = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const put = (id, html) => { $(id).innerHTML = html; }, number = (value, digits = 3) => Number.isFinite(value) ? (Math.round(value * 10 ** digits) / 10 ** digits || 0).toFixed(digits) : '–';
// A field wants a point; a reader wants what they write themselves.
const shown = (value, digits) => number(value, digits).replace('.', t.comma);
const TABS = ['edit', 'contacts', 'compare', 'cost'];

$('studio').innerHTML = `<header><h1>${t.title}</h1><p>${t.subtitle}</p></header>
<div class="stage"><canvas id="view" tabindex="0" aria-label="${t.view}"></canvas><div class="clock"><span id="tick">0</span><small id="seconds"></small></div></div>
<aside><div role="tablist">${TABS.map(name => `<button role="tab" id="tab-${name}" aria-controls="panel-${name}" aria-selected="${name === 'edit'}">${t[name]}</button>`).join('')}</div>
<section role="tabpanel" id="panel-edit"><form id="form"><label>${t.selected}<select id="who"></select></label><div id="fields"></div></form>
<div class="row wide"><button id="undo">${t.undo}</button><button id="redo">${t.redo}</button><button id="add">${t.add}</button><button id="copy">${t.copy}</button></div>
<h2>${t.batch}</h2><p class="note">${t.batchNote}</p><textarea id="commands" spellcheck="false" aria-label="${t.batch}"></textarea>
<div class="row wide"><button id="send" class="main">${t.send}</button><button id="example">${t.example}</button></div><ol class="batch" id="echo"></ol></section>
<section role="tabpanel" id="panel-contacts" hidden><h2 id="contacts-title"></h2><div class="scroll"><table id="contacts"></table></div><p class="note">${t.contactsNote}</p></section>
<section role="tabpanel" id="panel-compare" hidden><h2>${t.compareTitle}</h2><div id="parted"></div><svg id="chart" role="img" aria-label="${t.chart}"></svg><p class="note">${t.compareNote}</p></section>
<section role="tabpanel" id="panel-cost" hidden><h2>${t.costTitle}</h2><div id="cost"></div><p class="note" id="memory"></p></section></aside>
<div class="time"><button id="restart" aria-label="${t.restart}">|◀</button><button id="back" aria-label="${t.back}">◀</button><button id="play" class="main">${t.play}</button><button id="next" aria-label="${t.next}">▶|</button><input id="at" type="range" min="0" max="${LAST_TICK}" value="0" aria-label="${t.at}"></div>
<p id="said" role="status" data-kind="ready"></p>`;

// Whoever holds the page may say what it opens on: `worldStudioOpen = {document, tick, chosen, tab}`.
const wanted = globalThis.worldStudioOpen ?? {}, canvas = $('view'), gl = canvas.getContext('webgl2', {antialias: true});
let studio = await createStudio(wanted.document ?? yard, {commands: pace}).catch(() => createStudio(yard, {commands: pace}));
let gpu, view, chosen = wanted.chosen ?? 'ball', playing = false, parted = null, previous = null, tab = 'edit', arrows, frame;

// --- The viewport.
const UP = new Vector3(0, 1, 0), m = new Matrix4(), q = new Quaternion(), from = new Vector3(), way = new Vector3(), size = new Vector3(), box = new Box3();
function mount() {
  // The scene takes down all that was made on its context, the queries of the timer among them.
  gpu?.dispose(); view?.dispose(); gpu = gl && createGpuTimer(gl);
  view = mountSceneV2(canvas, studio.document.scene, {orbit: true, quality: 'high'});
  const ink = colour => new MeshBasicMaterial({color: colour, depthTest: false, transparent: true});
  arrows = [new InstancedMesh(new CylinderGeometry(.012, .012, 1, 8).translate(0, .5, 0), ink('#e4002b'), 256), new InstancedMesh(new ConeGeometry(.045, .12, 12).translate(0, .06, 0), ink('#e4002b'), 256)];
  frame = new Box3Helper(box, '#e4002b');
  for (const extra of [...arrows, frame]) { extra.renderOrder = 9; extra.frustumCulled = false; extra.raycast = () => {}; view.scene.add(extra); }
  resize();
}
function resize() {
  const {clientWidth: w, clientHeight: h} = canvas, {fov} = studio.document.scene.camera ?? {};
  if (!w || !h) return;
  // On a phone held upright the view opens up instead of cutting the sides off.
  if (fov) view.camera.fov = 360 / Math.PI * Math.atan(Math.tan(fov * Math.PI / 360) * Math.max(1, 1.05 * h / w));
  view.resize(w, h, Math.min(2, devicePixelRatio));
}
function draw() {
  for (const node of studio.document.scene.nodes) {
    const pose = node.parent === undefined && studio.pose(node.id), object = view.objects.get(node.id);
    if (node.parent !== undefined) continue;
    object.visible = !!pose || !studio.document.simulation?.bodies?.some(body => body.id === node.id);
    if (pose) { object.position.fromArray(pose.position); object.quaternion.fromArray(pose.rotation); }
  }
  // An arrow a contact: where it is, which way it pushes, and as long as it is strong.
  let count = 0;
  for (const {impulse, points} of solver()?.contacts ?? []) {
    const weight = impulse ? Math.hypot(...impulse) / points.length : 0;
    for (const point of points) {
      const strength = point.impulse ?? weight;
      if (count === 256 || !(strength > 1e-5)) continue;
      // The push received by whichever of the two is above: the normal goes from a to b.
      const turn = point.normal[1] < 0 ? -1 : 1, length = Math.min(1.6, .12 + strength * 60 / 40);
      way.fromArray(point.normal).multiplyScalar(turn); q.setFromUnitVectors(UP, way); from.fromArray(point.position);
      arrows[0].setMatrixAt(count, m.compose(from, q, size.set(1, length, 1)));
      arrows[1].setMatrixAt(count++, m.compose(from.addScaledVector(way, length), q, size.set(1, 1, 1)));
    }
  }
  for (const mesh of arrows) { mesh.count = count; mesh.instanceMatrix.needsUpdate = true; mesh.visible = tab === 'contacts' || count < 60; }
  const object = view.objects.get(chosen);
  frame.visible = !!object?.visible;
  if (object) { object.updateWorldMatrix(true, true); box.setFromObject(object).expandByScalar(.03); }
  if (gpu) gpu.time('scene', () => view.render()); else view.render();
  gpu?.poll();
}
let told = {tick: -1};
function solver() {
  if (told.tick !== studio.tick || told.revision !== studio.revision) { const capture = studio.inspect({solver: true}); told = {tick: studio.tick, revision: studio.revision, solver: capture.solver ?? null}; }
  return told.solver;
}

// --- What is said, and the four panels.
const say = (html, kind = 'ready') => { $('said').dataset.kind = kind; put('said', html); };
const partOf = p => p === null ? t.same : t.parts(p.tick, escape(p.id ?? '–'), p.quantity === null ? t.presence : t.quantities[p.quantity] ?? p.quantity, p.axis, shown(p.a, 4), shown(p.b, 4));
function outcome(done, what) {
  if (done.ok) say(`<b>${t.revision} ${done.revision}</b> · ${escape((what ?? done.changes.map(({kind, id, change}) => `${t.changes[change]} ${id}`).join(', ')) || t.nothing)}. ${done.changes.length || what ? partOf(done.parted) : ''}`);
  else say(done.findings.map(({command, with: others, message, place, path}) => `<b>${t.refused}</b> ${escape(message)}. ${path === 'document' ? t.culprit(command, others, place?.id ?? place?.path) : t.at + ' ' + escape(path)}`).join('<br>'), 'refused');
}
const BODY_FIELDS = [['density', .01, 25000], ['friction', 0, 1], ['restitution', 0, 1]];
function fields() {
  const {scene, simulation = {}} = studio.document, node = scene.nodes.find(({id}) => id === chosen), body = simulation.bodies?.find(({id}) => id === chosen);
  put('who', scene.nodes.map(({id, parent}) => `<option value="${escape(id)}" ${id === chosen ? 'selected' : ''}>${parent ? '– ' : ''}${escape(id)}</option>`).join(''));
  if (!node) return put('fields', '');
  const roots = scene.nodes.filter(({id}) => id !== chosen);
  put('fields', `<div class="row" style="margin-top:12px">${['x', 'y', 'z'].map((axis, i) => `<label>${axis} (m)<input id="p${i}" type="number" step="0.05" value="${number(node.position?.[i] ?? 0)}"></label>`).join('')}</div>
<div class="row wide" style="margin-top:12px"><label>${t.name}<input id="name" value="${escape(chosen)}" autocomplete="off"></label><label>${t.parent}<select id="parent"><option value="">${t.none}</option>${roots.map(({id}) => `<option ${id === node.parent ? 'selected' : ''}>${escape(id)}</option>`).join('')}</select></label></div>
${body && !body.sensor ? `<div class="row wide" style="margin-top:12px"><label>${t.mode}<select id="mode">${['fixed', 'dynamic', 'kinematic'].map(mode => `<option value="${mode}" ${mode === body.mode ? 'selected' : ''}>${t.modes[mode]}</option>`).join('')}</select></label>${BODY_FIELDS.map(([field, low, high]) => `<label>${t.fields[field]}<input id="b-${field}" type="number" step="any" min="${low}" max="${high}" value="${body[field] ?? {density: 1, friction: .6, restitution: 0}[field]}"></label>`).join('')}</div>` : ''}
<div class="row wide" style="margin-top:12px"><button type="submit" class="main">${t.apply}</button><button type="button" id="remove">${t.remove}</button></div>`);
  $('remove').onclick = () => commit([{kind: node.parent === undefined ? 'removeEntity' : 'removeNode', id: chosen}]);
}
/** The commands that the fields stand for: only what differs from the document. */
function asked() {
  const {scene, simulation = {}} = studio.document, node = scene.nodes.find(({id}) => id === chosen), body = simulation.bodies?.find(({id}) => id === chosen), batch = [];
  const place = [0, 1, 2].map(i => Number($('p' + i).value)), parent = $('parent').value || null, name = $('name').value.trim();
  if (place.some((value, i) => number(value) !== number(node.position?.[i] ?? 0))) batch.push({kind: 'setTransform', id: chosen, position: place});
  if (body && $('mode')) {
    const {id, ...rest} = body, next = {...rest, mode: $('mode').value};
    for (const [field] of BODY_FIELDS) { const value = Number($('b-' + field).value); if (value !== (body[field] ?? {density: 1, friction: .6, restitution: 0}[field])) next[field] = value; }
    if (JSON.stringify(next) !== JSON.stringify(rest)) batch.push({kind: 'setBody', id: chosen, body: next});
  }
  if (parent !== (node.parent ?? null)) batch.push({kind: 'reparent', id: chosen, parent});
  if (name !== chosen) batch.push({kind: 'rename', id: chosen, to: name});
  return batch;
}
function echo(batch, findings = []) {
  const guilty = new Set(findings.map(({command}) => command)), others = new Set(findings.flatMap(finding => finding.with ?? []));
  put('echo', batch.map((command, i) => `<li class="${guilty.has(i) ? 'guilty' : others.has(i) ? 'with' : ''}">${escape(JSON.stringify(command))}</li>`).join(''));
}
const keepChoice = () => { if (!studio.document.scene.nodes.some(({id}) => id === chosen)) chosen = studio.document.scene.nodes[0].id; };
async function commit(batch, typed = false) {
  if (!batch.length) return say(t.nothing);
  playing = false;
  const before = studio.trace, done = await studio.commit(batch);
  echo(batch, done.findings);
  if (done.ok && done.changes.length) {
    previous = before; parted = done.parted;
    const renamed = batch.find(({kind, id, of = 'node'}) => kind === 'rename' && of === 'node' && id === chosen);
    if (renamed) chosen = renamed.to;
    keepChoice(); mount();
    if (!typed) $('commands').value = JSON.stringify(batch, null, 1);
  }
  outcome(done); refresh();
}
function contacts() {
  const {solved, contacts = []} = solver() ?? {}, name = ({kind, id, part}) => kind === 'terrain' ? t.ground : escape(id) + (part ? '.' + part : '');
  put('contacts-title', solved ? t.contactsAt(contacts.length, studio.tick) : t.unsolved);
  put('contacts', !contacts.length ? '' : `<thead><tr><th>${t.between}</th><th>${t.force}</th><th>${t.points}</th><th>${t.gap}</th></tr></thead><tbody>${contacts.map(({a, b, impulse, exact, asleep, points}) => `<tr class="${[a.id, b.id].includes(chosen) ? 'chosen' : ''}"><td>${name(a)} → ${name(b)}</td><td>${asleep ? t.asleep : impulse === null ? '?' : (exact ? '' : '≤ ') + shown(Math.hypot(...impulse) * 60, 2)}</td><td>${points.length}</td><td>${shown(Math.min(...points.map(({distance}) => distance)) * 1000, 2)}</td></tr>`).join('')}</tbody>`);
}
function compare() {
  put('parted', previous ? `<p style="margin:0"><span class="big">${parted ? parted.tick : '='}</span></p><p style="margin:6px 0 0">${partOf(parted)}</p>${parted ? `<div class="row wide" style="margin-top:12px"><button id="go">${t.go(parted.tick)}</button></div>` : ''}` : `<p style="margin:0">${t.noEdit}</p>`);
  if ($('go')) $('go').onclick = () => { if (parted.id && studio.document.scene.nodes.some(({id}) => id === parted.id)) chosen = parted.id; visit(parted.tick); };
  const svg = $('chart'), w = svg.clientWidth || 320, h = 170, height = trace => (trace ?? []).map(({states}) => states[chosen]?.position[1]), lines = [height(previous), height(studio.trace)];
  const all = lines.flat().filter(Number.isFinite), low = Math.min(0, ...all), high = Math.max(.5, ...all), X = i => 34 + i / COMPARED * (w - 40), Y = v => h - 22 - (v - low) / (high - low) * (h - 40);
  const path = list => list.map((v, i) => Number.isFinite(v) ? `${i && Number.isFinite(list[i - 1]) ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}` : '').join('');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.innerHTML = `<text x="34" y="12">${t.height(escape(chosen))}</text><text x="0" y="${Y(high) + 4}">${shown(high, 1)}</text><text x="0" y="${Y(low) + 4}">${shown(low, 1)}</text><path d="M34 ${Y(low)}H${w - 6}" stroke="var(--line)" fill="none"/><text x="34" y="${h - 4}">0</text><text x="${w - 6}" y="${h - 4}" text-anchor="end">${COMPARED}</text>
<path d="${path(lines[0])}" fill="none" stroke="var(--soft)" stroke-width="2" stroke-dasharray="4 4"/><path d="${path(lines[1])}" fill="none" stroke="var(--red)" stroke-width="2.5"/>${studio.tick <= COMPARED ? `<path d="M${X(studio.tick)} 18V${h - 22}" stroke="var(--ink)"/>` : ''}`;
}
let heap = null;
function cost() {
  const {parts} = studio.report();
  if (!parts) return put('cost', `<p style="margin:0">${t.noStep}</p>`);
  const each = value => value / parts.steps, rows = ['admit', 'actors', 'solve', 'settle', 'sense', 'report'], most = Math.max(...rows.map(name => parts[name]), 1e-9), graphics = gpu?.report();
  const bar = (name, value, inner = '') => `<div class="bar ${inner}"><span>${name}</span><i style="width:${Math.max(0, value / most * 100)}%"></i><span>${number(each(value) * 1000, 0)} µs</span></div>`;
  put('cost', `<p style="margin:0"><span class="big">${shown(each(parts.total), 2)}</span> ms</p><p class="note">${t.perStep(parts.steps)}</p>${rows.map(name => bar(t.stages[name], parts[name]) + (name === 'solve' ? ['broad', 'narrow', 'solver', 'sweep'].map(inner => bar(t.stages[inner], parts.backend[inner], 'in')).join('') : '')).join('')}`);
  const pass = graphics?.passes.scene;
  put('memory', [pass ? t.gpu(shown(pass.median, 2)) : t.noGpu, t.wasm(shown(memory.bytes() / 2 ** 20, 1)), heap ? t.heap(number(heap.bytes / 2 ** 20, 0)) : t.noHeap].join('<br>'));
}
const PANELS = {edit() {}, contacts, compare, cost};
function clock() { $('tick').textContent = studio.tick; $('seconds').textContent = shown(studio.tick / 60, 2) + ' s'; $('at').value = studio.tick; $('play').textContent = playing ? t.pause : t.play; $('undo').disabled = !studio.canUndo; $('redo').disabled = !studio.canRedo; }
function refresh() { clock(); fields(); draw(); PANELS[tab](); }

// --- Time.
async function visit(tick) { playing = false; await studio.seek(tick); clock(); draw(); PANELS[tab](); }
let late = 0, was = 0, looked = 0;
function loop(now) {
  if (playing) {
    late = Math.min(late + (now - was) * .06, 4);
    let moved = false;
    while (late >= 1 && playing) { late--; moved = true; if (!studio.step()) playing = false; }
    if (moved) { clock(); draw(); if (now - looked > 200) { looked = now; PANELS[tab](); } }
  } else draw();
  was = now;
  requestAnimationFrame(loop);
}

// --- What the person does.
$('form').onsubmit = event => { event.preventDefault(); commit(asked()); };
$('who').onchange = event => { chosen = event.target.value; refresh(); };
$('undo').onclick = async () => { const before = studio.trace, done = await studio.undo(); previous = before; parted = done.parted; keepChoice(); mount(); outcome(done, t.undone); refresh(); };
$('redo').onclick = async () => { const before = studio.trace, done = await studio.redo(); previous = before; parted = done.parted; keepChoice(); mount(); outcome(done, t.redone); refresh(); };
let serial = 0;
$('add').onclick = async () => {
  let id; do id = 'cube-' + ++serial; while (studio.document.scene.nodes.some(node => node.id === id));
  await commit([{kind: 'addEntity', node: {id, position: [.9, 3.2 + .1 * serial, 0], primitive: {kind: 'box', width: .4, height: .4, depth: .4}, material: 'steel'}, body: {mode: 'dynamic', shape: {kind: 'box', halfExtents: [.2, .2, .2]}}}]);
  chosen = id; refresh();
};
const EXAMPLE = [{kind: 'setScene', title: 'Yard'}, {kind: 'setNodeMaterial', id: 'drop', material: 'signal'}, {kind: 'setTransform', id: 'post', position: [2.4, 1.2, -.9]}, {kind: 'setTransform', id: 'crate-4', position: [.9, 2, .1]}];
$('example').onclick = () => { $('commands').value = JSON.stringify(EXAMPLE, null, 1); $('send').click(); };
$('send').onclick = () => {
  let batch;
  try { batch = JSON.parse($('commands').value); } catch (error) { return say(`<b>${t.refused}</b> ${escape(error.message)}`, 'refused'); }
  if (batch?.format) return open(batch);
  commit(Array.isArray(batch) ? batch : [batch], true);
};
// A whole document instead of a batch: the studio starts again on it.
async function open(document) {
  let next;
  try { next = await createStudio(document, {commands: pace}); }
  catch (error) { return say(`<b>${t.refused}</b> ${escape(error.message)}${error.place ? ` (${t.seen(escape(error.place.id ?? error.place.path))})` : ''}`, 'refused'); }
  playing = false; studio.dispose(); studio = next; previous = parted = null;
  keepChoice(); mount(); echo([]); say(t.opened(escape(document.scene.title ?? '')))
  refresh();
}
$('copy').onclick = async () => {
  const text = JSON.stringify(studio.document, null, 1);
  try { await navigator.clipboard.writeText(text); say(t.copied); }
  // Not allowed here: it is put where it can be copied by hand.
  catch { $('commands').value = text; $('commands').select(); say(t.byHand); }
};
canvas.addEventListener('keydown', event => {
  const key = {' ': 'play', ArrowLeft: 'back', ArrowRight: 'next', Home: 'restart'}[event.key];
  if (key) { event.preventDefault(); $(key).click(); }
});
$('play').onclick = async () => { if (!playing && studio.tick >= LAST_TICK) await studio.seek(0); playing = !playing; was = performance.now(); late = 0; clock(); PANELS[tab](); };
$('restart').onclick = () => visit(0); $('back').onclick = () => visit(studio.tick - 1); $('next').onclick = () => visit(studio.tick + 1);
$('at').oninput = event => visit(Number(event.target.value));
for (const name of TABS) $('tab-' + name).onclick = () => { tab = name; for (const other of TABS) { $('tab-' + other).setAttribute('aria-selected', other === name); $('panel-' + other).hidden = other !== name; } draw(); PANELS[name](); };
$('studio').addEventListener('keydown', event => {
  if (event.target.role !== 'tab' || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  const next = TABS[(TABS.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
  $('tab-' + next).focus(); $('tab-' + next).click();
});
// A press that does not turn the view chooses what is under it.
let down = null;
canvas.addEventListener('pointerdown', event => { down = [event.clientX, event.clientY]; });
canvas.addEventListener('pointerup', event => {
  if (!down || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 6) return;
  const found = pickSceneObject(view.camera, view.objects, {clientX: event.clientX, clientY: event.clientY, rect: canvas.getBoundingClientRect()});
  if (found) { chosen = found.id; refresh(); }
});
const seen = new ResizeObserver(() => { resize(); draw(); if (tab === 'compare') compare(); });

keepChoice(); mount(); seen.observe(canvas);
await studio.seek(wanted.tick ?? 75); say(t.ready); refresh();
if (TABS.includes(wanted.tab)) $('tab-' + wanted.tab).click();
const weigh = async () => { heap = await readHeap(); if (tab === 'cost') cost(); };
weigh(); setInterval(weigh, 3000);
requestAnimationFrame(loop);
// For whoever drives the page: the same studio the page shows.
globalThis.worldStudio = {get studio() { return studio; }, draw, get tab() { return tab; }, get chosen() { return chosen; }, get playing() { return playing; }, get gpu() { return gpu; }, memory};
