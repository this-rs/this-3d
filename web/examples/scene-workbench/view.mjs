import {createSceneEditor} from '@this-rs/3d/scene-editor';
import {mountSceneV2} from '@this-rs/3d/scene-v2';
import {pickSceneObject} from '@this-rs/3d/three';

// Repository demo UI, not a package API. The caller supplies its authored scene.
export function mountWorkbench(scene) {
  const canvas = document.querySelector('canvas'), form = document.querySelector('form');
  const menu = document.querySelector('#node'), status = document.querySelector('#status');
  const undo = document.querySelector('#undo'), redo = document.querySelector('#redo');
  const apply = document.querySelector('#apply'), exportButton = document.querySelector('#export');
  const output = document.querySelector('#snapshot');
  const add = document.querySelector('#add'), remove = document.querySelector('#remove');
  const primitive = document.querySelector('#primitive'), attach = document.querySelector('#attach');
  const axes = ['x', 'y', 'z'].map(name => form.elements.namedItem(name));
  const editor = createSceneEditor(scene);
  let shown = editor.snapshot();
  let view = mountSceneV2(canvas, shown);
  let selected = '', serial = 1;

  function updateMenu() {
    menu.querySelectorAll('option:not([value=""])').forEach(option => option.remove());
    for (const {id} of shown.nodes) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = id;
      menu.append(option);
    }
    menu.value = selected;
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
    const node = shown.nodes.find(item => item.id === selected);
    const position = node?.position ?? [0, 0, 0];
    for (const [i, field] of axes.entries()) {
      field.value = node ? String(position[i]) : '';
      field.disabled = !node;
    }
    apply.disabled = !node;
    remove.disabled = !['box', 'sphere'].includes(node?.primitive?.kind);
    attach.disabled = !node;
    if (!node) attach.checked = false;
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
      const next = editor.snapshot();
      const topologyChanged = next.nodes.length !== shown.nodes.length ||
        next.nodes.some((node, i) => node.id !== shown.nodes[i].id);
      shown = next;
      if (!shown.nodes.some(node => node.id === selected)) selected = '';
      if (topologyChanged) {
        view.dispose();
        view = mountSceneV2(canvas, shown);
        resize();
        updateMenu();
      } else {
        for (const node of shown.nodes) {
          view.objects.get(node.id).position.fromArray(node.position ?? [0, 0, 0]);
        }
        view.render();
      }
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

  add.addEventListener('click', () => {
    const before = editor.revision;
    try {
      const current = new Set(shown.nodes.map(node => node.id));
      let id;
      do {id = 'primitive-' + serial++;} while (current.has(id));
      const parent = attach.checked && selected ? selected : undefined;
      const shape = primitive.value === 'sphere'
        ? {kind: 'sphere', radius: .3} : {kind: 'box', width: .55, height: .55, depth: .55};
      editor.applyTopology(before, [{kind: 'addPrimitive', id, primitive: shape,
        position: parent ? [.7, 0, 0] : [0, .8, 0], ...(parent && {parent})}]);
      selected = id;
      attach.checked = false;
      publish(before, 'Added ' + id);
    } catch (error) {
      report('Edit rejected: ' + error.message, 'error');
    }
  });
  remove.addEventListener('click', () => {
    const before = editor.revision;
    try {
      editor.applyTopology(before, [{kind: 'remove', id: selected}]);
      publish(before, 'Removed ' + selected);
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
  updateMenu();
  menu.disabled = add.disabled = primitive.disabled = false;
  exportButton.disabled = false;
  report('Ready. Select a node.');
}
