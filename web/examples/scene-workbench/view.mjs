import {createSceneEditor} from '@this-rs/3d/scene-editor';
import {mountSceneV2} from '@this-rs/3d/scene-v2';
import {pickSceneObject} from '@this-rs/3d/three';

const scene = {version: '2', title: 'Workbench', camera: {
  kind: 'orthographic', position: [0, 0, 5], target: [0, 0, 0],
}, lights: [{kind: 'ambient', intensity: 1}], materials: [
  {id: 'berry', baseColor: '#f00070', emissive: '#ff0070', emissiveIntensity: 1},
  {id: 'ice', baseColor: '#1aaaf0', emissive: '#0099ee', emissiveIntensity: 1},
], nodes: [
  {id: 'magenta-ball', position: [-1.4, 0, 0], material: 'berry', primitive: {kind: 'sphere', radius: .42}},
  {id: 'cyan-box', position: [1.4, 0, 0], material: 'ice', primitive: {kind: 'box', width: .65, height: .65}},
]};
const canvas = document.querySelector('canvas'), form = document.querySelector('form');
const menu = document.querySelector('#node'), status = document.querySelector('#status');
const undo = document.querySelector('#undo'), redo = document.querySelector('#redo');
const apply = document.querySelector('#apply'), exportButton = document.querySelector('#export');
const output = document.querySelector('#snapshot');
const axes = ['x', 'y', 'z'].map(name => form.elements.namedItem(name));
const editor = createSceneEditor(scene);
const view = mountSceneV2(canvas, editor.snapshot());
let selected = '';

for (const {id} of scene.nodes) {
  const option = document.createElement('option');
  option.value = id;
  option.textContent = id;
  menu.append(option);
}
function report(text, kind = 'ready') {
  status.textContent = text;
  status.dataset.kind = kind;
}
function updateButtons() {
  undo.disabled = !editor.canUndo;
  redo.disabled = !editor.canRedo;
}
function updateFields() {
  const node = editor.snapshot().nodes.find(item => item.id === selected);
  const position = node?.position ?? [0, 0, 0];
  for (const [i, field] of axes.entries()) {
    field.value = node ? String(position[i]) : '';
    field.disabled = !node;
  }
  apply.disabled = !node;
}
function choose(id) {
  selected = id;
  menu.value = id;
  updateFields();
  report(id ? 'Selected ' + id : 'No node selected');
}
function publish(previous, action) {
  const changed = editor.revision !== previous;
  if (changed) {
    for (const node of editor.snapshot().nodes) {
      view.objects.get(node.id).position.fromArray(node.position ?? [0, 0, 0]);
    }
    view.render();
    output.value = '';
  }
  updateFields();
  updateButtons();
  report(action + ' · revision ' + editor.revision);
}
function history(direction) {
  const before = editor.revision;
  editor[direction](before);
  publish(before, direction === 'undo' ? 'Undone' : 'Redone');
}
function resize() {
  const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
  view.resize(width, height, 1);
  view.camera.left = -3; view.camera.right = 3;
  view.camera.top = 3 * height / width; view.camera.bottom = -view.camera.top;
  view.camera.updateProjectionMatrix();
  view.render();
}
const observer = new ResizeObserver(resize);
observer.observe(canvas);
addEventListener('pagehide', () => {observer.disconnect(); view.dispose();}, {once: true});

canvas.addEventListener('click', event => {
  const hit = pickSceneObject(view.camera, view.objects, {
    clientX: event.clientX, clientY: event.clientY, rect: canvas.getBoundingClientRect(),
  });
  choose(hit?.id ?? '');
});
menu.addEventListener('change', () => choose(menu.value));
form.addEventListener('submit', event => {
  event.preventDefault();
  if (!selected) return;
  const before = editor.revision;
  try {
    const position = axes.map(field => field.valueAsNumber);
    if (!position.every(Number.isFinite)) throw new TypeError('enter three finite coordinates');
    editor.apply(before, [{id: selected, position}]);
    publish(before, 'Position applied');
  } catch (error) {
    report('Edit rejected: ' + error.message, 'error');
  }
});
undo.addEventListener('click', () => history('undo'));
redo.addEventListener('click', () => history('redo'));
document.querySelector('#workbench').addEventListener('keydown', event => {
  if (event.repeat || event.defaultPrevented || (!event.ctrlKey && !event.metaKey) ||
      event.altKey || event.key.toLowerCase() !== 'z' || event.target.matches('input, textarea, select')) return;
  const direction = event.shiftKey ? 'redo' : 'undo';
  if (!(direction === 'redo' ? editor.canRedo : editor.canUndo)) return;
  event.preventDefault();
  history(direction);
});
exportButton.addEventListener('click', () => {
  output.value = JSON.stringify(editor.snapshot(), null, 2);
  report('Exported revision ' + editor.revision);
});

resize();
menu.disabled = false;
exportButton.disabled = false;
report('Ready. Select a node.');
