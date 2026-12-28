// Real files, with the pictures that somebody took of a thing or painted for a figure, and with its bones and its walk: through the command
// `clusters` and out of this engine, beside the same file out of Three. What Three sees with sixteen looks at each pixel is what both are held to:
// this engine has to be as near to that as Three is itself with one look, or nearer. One that bends is looked at in the midst of its first clip,
// at another moment from each place.
//
//   node scripts/glb-pictures-browser.mjs [--gpu] [--glb=file.glb | --real=avocado,man,fox] [--quality=90] [--error=1] [--keep=folder]
//
// Without `--glb` they are of Khronos, fetched from there and known by their hashes: an avocado (CC0), a man who walks (© 2017 Cesium, CC BY 4.0)
// and a fox (PixelMannen, CC0; its bones and clips © 2014 tomkranis, CC BY 4.0).
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openEngine} from './support/engines.mjs';
import {homemade} from './support/homemade.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), gpu = process.argv.includes('--gpu'), said = name => process.argv.find(own => own.startsWith(`--${name}=`))?.slice(name.length + 3);
const folder = mkdtempSync(join(tmpdir(), 'this-3d-')), SOFTWARE = /swiftshader|llvmpipe|software|basic render/i;
const REAL = {avocado: ['Avocado', 'ccc9c3ce56423720b09399c2351537207cd5a65f859f9e6e2f30922762f3abd4'], man: ['CesiumMan', 'b7001eaeea8254bd44773bcd247e78696d94169388fbb2a1800fc69434e777d9'],
  fox: ['Fox', 'd97044e701822bac5a62696459b27d7b375aada5de8574ed4362edbba94771f7']};
async function real(which) {
  const [name, known] = REAL[which], url = `https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/6927e3f720516e33929f0361d564a2c075f4b3d2/Models/${name}/glTF-Binary/${name}.glb`;
  const bytes = Buffer.from(await (await fetch(url)).arrayBuffer()), hash = createHash('sha256').update(bytes).digest('hex');
  if (hash !== known) throw new Error('the file at ' + url + ' is another one: ' + hash);
  return bytes;
}
const cut = quality => JSON.parse(execFileSync('cargo', ['run', '--release', '--locked', '--quiet', '--manifest-path', join(root, '../Cargo.toml'), '-p', 'this-3d-clusters', '--bin', 'clusters', '--',
  join(folder, 'real.glb'), join(folder, 'real.clus'), '--quality=' + quality], {stdio: ['ignore', 'pipe', 'inherit']}).toString());

const page = `<!doctype html><meta charset="utf-8"><title>A real file</title><script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>`;
const served = homemade((req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname.slice(1);
  if (name === '') return res.writeHead(200, {'Content-Type': 'text/html'}).end(page);
  const path = [[/^src\/[\w.-]+\.js$/, root], [/^three\/(build|examples\/jsm)\/[\w./-]+\.js$/, join(root, 'node_modules')], [/^real\.(glb|clus|pics)$/, folder]].find(([form]) => form.test(name))?.[1];
  if (!path || name.includes('..') || !existsSync(join(path, name))) return res.writeHead(404).end();
  const long = statSync(join(path, name)).size, head = {'Content-Type': name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'}, [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '')?.map(Number) ?? [];
  if (from === undefined) res.writeHead(200, {...head, 'Content-Length': long});
  else res.writeHead(206, {...head, 'Content-Length': Math.min(to + 1, long) - from, 'Content-Range': `bytes ${from}-${Math.min(to + 1, long) - 1}/${long}`});
  createReadStream(join(path, name), from === undefined ? {} : {start: from, end: to}).pipe(res);
});

/** From each of these places: this engine, Three with one look at a pixel, and Three with sixteen. */
async function draw({matters, center, radius, bones, size, FINE, error}) {
  const THREE = await import('three'), {GLTFLoader} = await import('three/addons/loaders/GLTFLoader.js'), {carriedBy, createVirtualGeometry, openPictures, virtualView} = await import('/src/virtual-geometry.js');
  const sun = [0.45, 0.6, 0.66].map((x, _, a) => x / Math.hypot(...a)), sunlight = [2.6, 2.4, 2.1], above = [0.7, 0.8, 1], below = [0.35, 0.3, 0.25], behind = [0.2, 0.25, 0.3], errors = [], fov = 40;
  const eyes = [[0.3, 0.25, 1], [-0.9, 0.4, 0.5], [0.2, 1, -0.7]].map(way => center.map((c, k) => c + way[k] / Math.hypot(...way) * radius * 3.1)), at = center, near = radius / 50;
  const adapter = await navigator.gpu?.requestAdapter({powerPreference: 'high-performance'});
  if (!adapter) return {errors: ['this browser has no graphics processor to give']};
  const {maxStorageBufferBindingSize, maxBufferSize} = adapter.limits, {vendor, architecture, description} = adapter.info, device = await adapter.requestDevice({requiredLimits: {maxStorageBufferBindingSize, maxBufferSize}, requiredFeatures: ['texture-compression-bc'].filter(name => adapter.features.has(name))});
  device.addEventListener('uncapturederror', event => errors.push(event.error.message));
  const drawing = createVirtualGeometry(device, {surfaces: [await (await fetch('/real.clus')).arrayBuffer()], format: 'rgba8unorm', pictures: await openPictures('/real.pics'), rooms: {leaves: 392}});
  await drawing.ready();
  const thing = {surface: 0, rows: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]}, file = await new GLTFLoader().loadAsync('/real.glb'), nodes = await Promise.all(bones.map(({node}) => file.parser.getDependency('node', node)));
  const mixer = new THREE.AnimationMixer(file.scene), [clip] = file.animations;
  if (clip) mixer.clipAction(clip).play();
  /** Both hold it as its clip has it at one of some moments. */
  const pose = k => {
    if (clip) mixer.setTime([0.17, 0.44, 0.81][k] * clip.duration);
    file.scene.updateMatrixWorld(true);
    return bones.length ? {...thing, bones: carriedBy(nodes.map(({matrixWorld}) => matrixWorld.elements), bones.map(({offset}) => offset))} : thing;
  };
  drawing.make(matters);
  drawing.resize(size, size);
  const screen = device.createTexture({size: [size, size], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC}), four = v => [...v, 0];
  const own = [];
  for (const [k, eye] of eyes.entries()) {
    drawing.stand([pose(k)]);
    const view = {...virtualView({eye, at, fov, near, error}, size, size), sun: four(sun), sunlight: four(sunlight), above: four(above), below: four(below), behind: four(behind), shadow: false, environment: {}};
    for (let calm = 0, frames = 0; calm < 24; frames++) {
      const encoder = device.createCommandEncoder();
      drawing.draw(encoder, view, screen.createView());
      device.queue.submit([encoder.finish()]);
      const {waiting, lacking} = (await drawing.tell()).pictures;
      calm = waiting || lacking ? 0 : calm + 1;
      if (frames > 600 || drawing.lost.length || errors.length) return {errors: [errors[0] ?? drawing.lost[0]?.join(': ') ?? 'pages are still missing']};
    }
    const row = Math.ceil(size / 64) * 64, copy = device.createBuffer({size: 4 * row * size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ}), encoder = device.createCommandEncoder(), out = new Uint8Array(4 * size * size);
    encoder.copyTextureToBuffer({texture: screen}, {buffer: copy, bytesPerRow: 4 * row}, [size, size]);
    device.queue.submit([encoder.finish()]);
    await copy.mapAsync(GPUMapMode.READ);
    const from = new Uint8Array(copy.getMappedRange());
    for (let y = 0; y < size; y++) out.set(from.subarray(4 * y * row, 4 * (y * row + size)), 4 * y * size);
    copy.destroy();
    own.push(out);
  }
  const told = (await drawing.tell()).pictures;

  const renderer = new THREE.WebGLRenderer({antialias: false, preserveDrawingBuffer: true}), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(fov, 1, near, radius * 50), color = c => new THREE.Color(...c);
  scene.background = color(behind);
  const light = new THREE.DirectionalLight(color(sunlight), 1);
  light.position.set(...sun);
  scene.add(light, new THREE.HemisphereLight(color(above), color(below), 1), file.scene);
  const theirs = [1, FINE].map(fine => eyes.map((eye, k) => {
    pose(k);
    renderer.setSize(size * fine, size * fine, false);
    camera.position.set(...eye);
    camera.lookAt(...at);
    renderer.render(scene, camera);
    const all = new Uint8Array(4 * (size * fine) ** 2), gl = renderer.getContext();
    gl.readPixels(0, 0, size * fine, size * fine, gl.RGBA, gl.UNSIGNED_BYTE, all);
    return all;
  }));
  const whole = data => { let text = ''; for (let k = 0; k < data.length; k += 32768) text += String.fromCharCode(...data.subarray(k, k + 32768)); return btoa(text); };
  return {name: [vendor, architecture, description].filter(Boolean).join(' '), errors, told, own: own.map(whole), theirs: theirs.map(list => list.map(whole))};
}

const size = 480, FINE = 4, linear = Float32Array.from({length: 256}, (_, k) => k / 255 <= 0.04045 ? k / 255 / 12.92 : ((k / 255 + 0.055) / 1.055) ** 2.4), shown = x => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
let failed = 0;
for (const which of said('glb') ? ['glb'] : said('real')?.split(',') ?? Object.keys(REAL)) {
  let browser;
  try {
    writeFileSync(join(folder, 'real.glb'), which === 'glb' ? readFileSync(resolve(said('glb'))) : await real(which));
    const told = cut(said('quality') ?? 90);
    console.log(`${which === 'glb' ? said('glb') : `the ${which} of Khronos`}: ${told.triangles} triangles, ${told.bones.length ? `${told.bones.length} bones, ` : ''}${told.pictures.many} pictures in ${told.pictures.pages} pages, ${told.pictures.bytes} bytes; left out: ${told.matters.flatMap(({leftOut}) => leftOut).join(', ') || 'nothing'}`);
    browser = await openEngine('blink', {headless: !gpu, gpu, width: 1000, height: 700, args: gpu ? [] : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader'], homemade: true});
    await browser.goto(await served.address());
    const matters = told.matters.map(({baseColor, emissive, metallic, roughness, ior, picture}) => ({baseColor, emissive, metallic, roughness, ior, picture})), {center, radius, bones} = told;
    const {name, errors, told: pages, own, theirs} = await browser.evaluate(draw, {matters, center, radius, bones, size, FINE, error: Number(said('error') ?? 1)});
    if (errors.length) throw new Error(errors[0]);
    if (gpu && SOFTWARE.test(name)) throw new Error('a graphics processor was asked for: ' + name);
    own.forEach((data, k) => {
      // Theirs begins at the bottom. The mean of what sixteen looks see, as light.
      const ours = Buffer.from(data, 'base64'), [once, many] = theirs.map(list => Buffer.from(list[k], 'base64')), truth = new Float32Array(3 * size * size), flat = (x, y) => 4 * ((size - 1 - y) * size + x);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let j = 0; j < FINE; j++) for (let i = 0; i < FINE; i++) sum += linear[many[4 * (((size - 1 - y) * FINE + j) * size * FINE + x * FINE + i) + c]];
        truth[3 * (y * size + x) + c] = shown(sum / FINE ** 2);
      }
      const back = [0.2, 0.25, 0.3].map(shown), off = pick => {
        let sum = 0, wrong = 0, there = 0;
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
          const at = y * size + x;
          if ([0, 1, 2].every(c => Math.abs(truth[3 * at + c] - back[c]) < 1.5)) continue;
          const away = [0, 1, 2].map(c => Math.abs(pick(x, y, c) - truth[3 * at + c]));
          there++;
          sum += (away[0] + away[1] + away[2]) / 3;
          wrong += Math.max(...away) > 25.5;
        }
        return {mean: sum / there, wrong: wrong / there, there};
      };
      const [a, b] = [off((x, y, c) => ours[4 * (y * size + x) + c]), off((x, y, c) => once[flat(x, y) + c])];
      console.log(`${name}, view ${k}: ${a.there} pixels; this engine ${a.mean.toFixed(2)} of 255 from what Three sees with ${FINE ** 2} looks, ${(100 * a.wrong).toFixed(2)} % of them by a tenth or more; Three with one ${b.mean.toFixed(2)}, ${(100 * b.wrong).toFixed(2)} %`);
      // Those are along the edges, where each has one look at what sixteen see: a few more or less say nothing. And the colour of a picture is told in
      // whole numbers of its own, which is off by up to one of 255 where all of a facet has one colour.
      if (!(a.there > 10_000 && a.mean <= b.mean + 0.25 && a.wrong <= 1.05 * b.wrong)) { failed++; console.log(`view ${k}: this engine is further away than Three itself`); }
      if (said('keep')) { mkdirSync(said('keep'), {recursive: true}); writeFileSync(join(said('keep'), `${which}-own-${k}.rgba`), ours); writeFileSync(join(said('keep'), `${which}-once-${k}.rgba`), once); writeFileSync(join(said('keep'), `${which}-truth-${k}.f32`), Buffer.from(truth.buffer)); }
    });
    console.log(`${pages.hanging} pages hang`);
  } catch (error) { failed++; console.log(error.message.split('\n')[0]); } finally { await browser?.close(); }
}
served.close();
rmSync(folder, {recursive: true, force: true});
if (!failed) console.log('Real files are drawn as Three draws them: OK');
process.exit(failed ? 1 : 0);
