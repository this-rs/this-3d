import {createSceneEditor} from '@this-rs/3d/scene-editor';

const editor = createSceneEditor({
  version: '2',
  nodes: [
    {id: 'base', primitive: {kind: 'box'}},
    {id: 'marker', parent: 'base', primitive: {kind: 'sphere'}},
  ],
});

editor.apply(editor.revision, [
  {id: 'base', position: [1, 0, 0]},
  {id: 'marker', position: [0, 2, 0], scale: 0.5},
]);
const placed = editor.snapshot();
editor.undo(editor.revision);
editor.redo(editor.revision);
console.log(JSON.stringify({revision: editor.revision, placed}, null, 2));
