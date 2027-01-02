// Run this same camera list against each checkout, even if the older
// revision predates this command. Each site gets a fresh WebGL context.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {sceneStart} from './scene-start.js';
import {pathToFileURL} from 'node:url';

const [out, checkout] = process.argv.slice(2).filter(s => s !== '--gpu');
if (!out) throw Error('Usage: node capture-landscapes.mjs OUT [ENGINE_CHECKOUT] [--gpu]');
const root = resolve(checkout ?? join(import.meta.dirname, '../../..'));
const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8'}).trim();
const revision = git('rev-parse', 'HEAD') + (git('status', '--porcelain', '--', 'web') ? ' + local' : '');
const web = join(root, 'web');
if (!existsSync(join(web, 'build/planet.wasm'))) throw Error('Run bash wasm/build.sh --planet in the selected checkout');
const {inBrowser} = await import(pathToFileURL(join(web, 'examples/descent/harness.mjs')));
// Use this script’s pose for both checkouts. Older versions do not know #plage.
const {x,z,yaw,pitch,heading,detail}=sceneStart('#plage');
function spruceCamera(name){
  const hash='#'+name;
  const {yaw,pitch,x,z}=sceneStart(hash);
  return [name,hash,[1,yaw,pitch,0,x,z].join(':')];
}
const series = [
  [4, 122, [
    ['racines', '#racines', '1:0:-.51:0:4.16:5.86'],
    ['feuillus', '#sol=4,122', '1:-.88:-.09'],
  ]],
  [-48, -140, [
    ['sapins', '#sol=-48,-140', '1:.4:-.03'],
    spruceCamera('epicea'),
    spruceCamera('ramure'),
  ]],
  [-63, -174, [['aiguilles', '#aiguilles', '1:-.677:.669:0:20.596:-40.108']]],
  [0, 0, [
    ['feuilles', '#feuilles', '1:.03:.673:0:24.052:-25.533'],
    ['nervures', '#nervures', '1:1.792:.402:0:-11.628:80.948'],
    ['sentier', '#amont', '1:2.91:.18:0:0:3.5'],
    ['cimes', '#cimes', '1:2.87:.56'],
    ['lisiere', '#lisiere', '1:1.9:.24'],
    ['prairie', '#foret', '1:-.81:-.015:0:-121:83'],
    ['versant', '#foret', '1:2.35:-.2:0:-121:83'],
    ['plage', '#plage', [1,yaw,pitch,2.1,x,z].join(':'), {thirdPerson:true,wetsuit:false,heading,detail}],
  ]],
  [39, -84, [
    ['front', '#vol=39,-84,0.31', '.31'],
    ['nuages', '#vol=39,-84,0.44', '.44'],
    ['trouee', '#vol=39,-84,0.465', '.465'],
    ['oblique', '#vol=39,-84,0.475', '.475:.7:1.04'],
    ['canopee', '#vol=39,-84,0.65', '.65:0:-2'],
  ]],
  [30, 20, [['cretes', '#vol=30,20,0.55', '.55:.4:1.04']]],
];
const manifest = {revision, profil: 'human', meteo: 0, vues: []};
mkdirSync(out);
for (const [lat, lon, views] of series) {
  await inBrowser(async (page, gpu) => {
    manifest.gpu ??= gpu;
    assert.deepEqual(gpu, manifest.gpu, 'Rendering configuration changed during capture');
    await page.evaluate(() => window.fixture.view.resize(1152, 648));
    for (const [name, vue, pose, look] of views) {
      const result = await page.evaluate(({pose, look, weatherTime}) => {
        const {view, gl, canvas} = window.fixture;
        const [p, yaw=0, pitch=0, time=0, x=0, z=0] = pose.split(':').map(Number);
        const {calls, triangles, eyeY} = view.draw(p, {time, yaw, pitch, x, z, weatherTime, ...look});
        const data = canvas.toDataURL('image/png');
        if (gl.getError() || gl.isContextLost() || !data.startsWith('data:image/png;base64,'))
          throw Error('WebGL capture failed');
        const groundY = p === 1 ? view.groundAt(x, z) : undefined;
        return {data, stats: {calls, triangles, eyeY, groundY}};
      }, {pose, look, weatherTime: manifest.meteo});
      const image = name + '.png';
      writeFileSync(join(out, image), Buffer.from(result.data.split(',')[1], 'base64'));
      manifest.vues.push({vue, pose, image, stats: result.stats});
      console.log(image, result.stats);
    }
  }, {lat, lon, orbitalStart: true});
}
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
