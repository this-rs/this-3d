import {deepEqual, equal, ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {Raycaster} from 'three';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {createWorld} from '@this-rs/3d/world';

const path = process.env.QUAD_FIXTURE
  ?? new URL('../../crates/optics/tests/fixtures/rotated-quad.json', import.meta.url);
const document = JSON.parse(readFileSync(path, 'utf8'));
const round = value => (Math.round(value * 1e6) / 1e6) + 0;

function agrees(source, quality) {
  const built = buildSceneV2(source, {quality});
  try {
    built.scene.updateMatrixWorld(true);
    built.camera.updateMatrixWorld(true);
    const panel = built.objects.get('panel');
    const ray = new Raycaster();
    let hits = 0;
    for (let row = 0; row < 100; row++) for (let col = 0; col < 100; col++) {
      // The viewpoint is 5 metres from a 2x3m world-XY rectangle.
      const x = -1 + (col + .5 - 50) * .1;
      const y = (50 - row - .5) * .1;
      ray.setFromCamera({x: (col + .5 - 50) / 50, y: (50 - row - .5) / 50}, built.camera);
      const [hit] = ray.intersectObject(panel);
      const expected = col >= 40 && col < 60 && row >= 35 && row < 65;
      if (Boolean(hit) !== expected) return false;
      if (hit) {
        hits++;
        if (round(hit.point.z) !== 2) return false;
        // World y increases along local +X; world x decreases along local +Y.
        if (round(hit.uv.x) !== round(.5 + y / 3)
          || round(hit.uv.y) !== round(.5 - (x + 1) / 2)) return false;
        deepEqual(hit.face.normal.toArray().map(round), [0, 0, 1]);
      }
    }
    return hits === 600;
  } finally { built.dispose(); }
}

test('rotated, offset quad agrees with an independent pivot/extent/UV oracle', () => {
  for (const quality of ['standard', 'high']) {
    ok(agrees(document, quality), quality);
    const wrongPivot = structuredClone(document);
    wrongPivot.nodes[1].position[0] += .5;
    equal(agrees(wrongPivot, quality), false);
    const wrongAxis = structuredClone(document);
    wrongAxis.nodes[1].primitive = {kind: 'plane', width: 2, depth: 4};
    equal(agrees(wrongAxis, quality), false);
  }
});

test('the visually hit panel does not create physical support', async () => {
  const world = await createWorld({format: 'this.world/1', scene: document, simulation: {}});
  try {
    equal(world.raycast({origin: [-1, 0, 7], direction: [0,0,-1], maxDistance: 6}), undefined);
  } finally { world.dispose(); }
});
