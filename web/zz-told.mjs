// scratch: what writing the effects costs a processor
import {measured} from './examples/same-picture/scenes.mjs';
import {buildSceneV2} from './src/scene-v2.js';
import {createRays} from './src/rays-scene.js';
const {smoky} = measured(), built = buildSceneV2(smoky); built.scene.updateMatrixWorld(true);
const rays = createRays(smoky, built.objects, built.scene, {effects: built.effects});
const time = (name, n, work) => { const a = performance.now(); for (let k = 0; k < n; k++) work(k); console.log(name.padEnd(12), ((performance.now() - a) / n).toFixed(2), 'ms'); };
let t = 2.6;
built.effects.update(t, built.camera); rays.update();
for (let r = 0; r < 3; r++) { time('update', 60, () => built.effects.update(t += .016, built.camera)); time('rays', 60, () => { built.effects.moment; rays.update(); }); }
console.log(rays.set.raOver.value, rays.set.raPlaces.value);
