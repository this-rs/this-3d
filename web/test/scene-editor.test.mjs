import {deepEqual, equal, throws} from 'node:assert/strict';
import test from 'node:test';
import {createSceneEditor} from '@this-rs/3d/scene-editor';
import {validateSceneV2} from '@this-rs/3d/scene-schema';

const fixture = () => ({
  version: '2', title: 'A parented level',
  nodes: [
    {id: 'base', primitive: {kind: 'box'}, rotation: [0, 40, 0]},
    {id: 'marker', parent: 'base', position: [1, 0, 0],
      mesh: {positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2]}},
  ],
});

test('one multi-node gesture forms one revision with a reversible snapshot', () => {
  const editor = createSceneEditor(fixture());
  equal(editor.apply(0, [
    {id: 'base', quaternion: [0, 0, 0, 1]},
    {id: 'marker', position: [0, 0, 3], scale: [2, 1, 1]},
  ]), 1);
  const desired = fixture();
  delete desired.nodes[0].rotation;
  desired.nodes[0].quaternion = [0, 0, 0, 1];
  desired.nodes[1].position = [0, 0, 3];
  desired.nodes[1].scale = [2, 1, 1];
  const snapshot = editor.snapshot();
  deepEqual(snapshot, desired);
  deepEqual(validateSceneV2(JSON.parse(JSON.stringify(snapshot))), desired);
  equal(editor.undo(1), 2);
  deepEqual(editor.snapshot(), fixture());
  equal(editor.canUndo, false);
  equal(editor.redo(2), 3);
  deepEqual(editor.snapshot(), desired);
  equal(editor.canRedo, false);
});

test('failed or stale batches leave past and future unchanged; distinct edits branch history', () => {
  const editor = createSceneEditor(fixture());
  editor.apply(0, [{id: 'base', scale: 2}]);
  editor.apply(1, [{id: 'marker', position: [4, 0, 0]}]);
  editor.undo(2);
  const old = editor.snapshot();
  throws(() => editor.apply(3, [{id: 'base', scale: 3}, {id: 'marker', scale: -1}]), /node.scale/);
  throws(() => editor.apply(2, [{id: 'base', scale: 3}]), /stale revision/);
  throws(() => editor.undo(2), /stale revision/);
  throws(() => editor.redo(2), /stale revision/);
  equal(editor.revision, 3);
  equal(editor.canUndo, true);
  equal(editor.canRedo, true);
  deepEqual(editor.snapshot(), old);
  equal(editor.apply(3, [{id: 'base', scale: 2}]), 3);
  equal(editor.canRedo, true);
  equal(editor.apply(3, [{id: 'base', scale: null}]), 4);
  equal(editor.canRedo, false);
  equal(editor.redo(4), 4);
  equal(Object.hasOwn(editor.snapshot().nodes[0], 'scale'), false);
  equal(editor.undo(4), 5);
  deepEqual(editor.snapshot(), old);
});

test('documents, transform arrays and snapshots cannot mutate saved states', () => {
  const source = fixture();
  const editor = createSceneEditor(source);
  const position = [3, 0, 0];
  editor.apply(0, [{id: 'marker', position}]);
  source.nodes[1].mesh.positions[0] = 9;
  position[0] = 9;
  const snapshot = editor.snapshot();
  snapshot.nodes[1].position[0] = 9;
  snapshot.nodes[1].mesh.positions[0] = 9;
  deepEqual(editor.snapshot().nodes[1].position, [3, 0, 0]);
  equal(editor.snapshot().nodes[1].mesh.positions[0], 0);
  editor.undo(1);
  deepEqual(editor.snapshot(), fixture());
});

test('malformed batches cannot alter topology or bypass the scene schema', () => {
  const editor = createSceneEditor(fixture());
  let getterCalls = 0;
  const accessor = {id: 'base', get scale() {getterCalls++; return 2;}};
  for (const [patches, message] of [
    [[{id: 'base', position: [1, 2, NaN]}], /node.position/],
    [[{id: 'base', quaternion: [0, 0, 0, 0.1]}], /node.quaternion/],
    [[{id: 'base', rotation: [0, 0, 0], quaternion: [0, 0, 0, 1]}], /choose rotation/],
    [[{id: 'base', scale: undefined}], /invalid scale/],
    [[{id: 'base', scale: [1, , 1]}], /invalid scale/],
    [[{id: 'base', parent: 'marker'}], /unsupported transform/],
    [[accessor], /unsupported transform/],
    [[{id: 'base', scale: 2}, {id: 'base', scale: 3}], /duplicate node/],
    [[{id: 'missing', scale: 2}], /unknown node/],
    [new Array(1), /plain transform/],
    [[], /1 to 256/],
    [new Array(257), /1 to 256/],
  ]) throws(() => editor.apply(0, patches), message);
  equal(getterCalls, 0);
  equal(editor.revision, 0);
  equal(editor.canUndo, false);
  deepEqual(editor.snapshot(), fixture());
  throws(() => createSceneEditor({version: '2', nodes: []}), /at least one node/);
  throws(() => createSceneEditor({version: '2', nodes: [{id: 'asset', asset: 'marker'}]}), /approved host asset catalog/);
});

test('bounded history discards only the oldest transition', () => {
  throws(() => createSceneEditor(fixture(), {historyLimit: 65}), /historyLimit/);
  const editor = createSceneEditor(fixture(), {historyLimit: 2});
  for (let revision = 0; revision < 3; revision++) {
    editor.apply(revision, [{id: 'base', scale: revision + 2}]);
  }
  editor.undo(3);
  editor.undo(4);
  equal(editor.snapshot().nodes[0].scale, 2);
  equal(editor.canUndo, false);
  equal(editor.undo(5), 5);
  editor.redo(5);
  editor.redo(6);
  equal(editor.snapshot().nodes[0].scale, 4);
  equal(editor.canRedo, false);
});
