// The same frame out of a page and out of the native host, both of which carry out what `crates/clusters/gpu` says: the same
// clusters are chosen, to the last one, and where both show the same triangle the picture is the same. What is hidden is known by
// the depths that were drawn, and two rasterisers put an edge a hair apart: of the clusters that are drawn when what is hidden is
// left out, one in two hundred may be drawn by one of them alone. It has no pixel, or it would show in the picture. A picture that is
// told from many frames is the same in both too, whether all of the screen is drawn each time or a quarter of it.
//
//   node scripts/virtual-geometry-browser.mjs [blink] [gecko] [webkit] [--gpu] [--few] [--stone] [--native=frames] [--surfaces=folder]
//
// Rust draws first, natively (`crates/clusters-gpu/examples/frames.rs`), and the page is given what came of it. `--gpu` refuses a
// software rasteriser; without it a software one does, on both sides. `--few` looks from two places, and goes on two walks.
import {execFileSync} from 'node:child_process';
import {createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {virtualView} from '../src/virtual-geometry.js';
import {openDisplay, openEngine} from './support/engines.mjs';
import {homemade} from './support/homemade.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), argv = process.argv.slice(2), gpu = argv.includes('--gpu'), few = argv.includes('--few');
const names = argv.filter(name => !name.startsWith('--')), said = name => argv.find(own => own.startsWith(`--${name}=`))?.slice(name.length + 3);
const folder = mkdtempSync(join(tmpdir(), 'this-3d-')), cargo = (...args) => execFileSync('cargo', args, {stdio: ['ignore', 'inherit', 'inherit']});
const SIZE = [800, 450], SOFTWARE = /swiftshader|llvmpipe|software|basic render/i;

/** Numbers that come one after the other, the same every time. */
let seed = 11;
const chance = (a, b) => { seed = seed * 48271 % 2147483647; return Math.fround(a + (b - a) * seed / 2147483647); };
const things = [{surface: 1, scale: 11, rows: [11, 0, 0, 0, 0, 11, 0, -3, 0, 0, 11, 0], matter: 1}];
for (let k = 0; k < 600; k++) {
  const s = chance(0.3, 1.4), turn = chance(0, 6.283), [c, d] = [s * Math.cos(turn), s * Math.sin(turn)].map(Math.fround);
  things.push({surface: 0, scale: s, rows: [c, 0, d, chance(-28, 28), 0, s, 0, chance(-3, 3), -d, 0, c, chance(-28, 28)], matter: k % 3 ? 0 : 3});
}
// And arms, some of them near where one looks and walks, that hang on five bones and are held otherwise in each view.
const JOINTS = [0, 0.45, 0.9, 1.3, 1.65], ARMS = [[-8.2, -2.7, 7.6, 1.2], [-9.4, -3, 5.8, 1.5], [-7.4, -2.6, 9, 0.9], [0.4, -0.4, -0.6, 1], [-1.4, -1, -1.6, 1.3], [1.6, 0, 1, 0.7], [-14, -1.5, 12, 2], [9, 1, 20, 2.4]];
ARMS.forEach(([x, y, z, s], k) => things.push({surface: 2, scale: s, rows: [0, 0, s, x, s, 0, 0, y, 0, s, 0, z], matter: k % 4, bones: JOINTS.length * k}));
/** Where the bones of an arm carry what is at rest, at a moment: three rows of a matrix for each, that turns about its joint with all that comes after it. */
function pose(which, when) {
  let turn = [1, 0, 0, 0, 1, 0, 0, 0, 1], at = [0, 0, 0], before = 0;
  return JOINTS.map((joint, k) => {
    at = at.map((x, i) => x + turn[3 * i] * (joint - before));
    before = joint;
    const angle = 0.7 * Math.sin(which + 1.3 * k + 0.4 * when), [c, s] = [Math.cos(angle), Math.sin(angle)], own = k % 2 ? [c, -s, 0, s, c, 0, 0, 0, 1] : [c, 0, s, 0, 1, 0, -s, 0, c], old = turn;
    turn = old.map((_, i) => [0, 1, 2].reduce((sum, m) => sum + old[3 * Math.floor(i / 3) + m] * own[3 * m + i % 3], 0));
    return [0, 1, 2].flatMap(i => [turn[3 * i], turn[3 * i + 1], turn[3 * i + 2], at[i] - turn[3 * i] * joint]).map(Math.fround);
  });
}
// Two ways to go: around the stones, and close over the ground, that has the pictures, up to where the sky begins. With `--few` it is looked from where they begin.
const steps = 10, around = k => ({eye: [14 * Math.cos(0.4 + 0.003 * k), 2.5, 14 * Math.sin(0.4 + 0.003 * k)], at: [0, 0, 0]});
const along = k => ({eye: [-6 - 0.04 * k, 0, 12 - 0.02 * k], at: [-9 - 0.04 * k, -2, 7 - 0.02 * k]});
const looks = few ? [around(0), along(0)] : [...Array.from({length: 6}, (_, k) => ({eye: [30 * Math.cos(k / 14), 2 + 0.4 * k, 30 * Math.sin(k / 14)], at: [0, 0, 0]})),
  {eye: [4, 0.5, 3], at: [-3, 0, -4]}, {eye: [3.8, 0.7, 3.1], at: [-3, 0, -4]}, {eye: [12, 60, 40], at: [0, 0, 0]}, {eye: [30, 3, 0], at: [0, 0, 0], error: 4}];
const lights = {sun: [0.48, 0.64, 0.6, 0.00465], sunlight: [2.4, 2.2, 1.9, 0], above: [0.5, 0.62, 0.85, 0], below: [0.25, 0.22, 0.18, 0], behind: [0.3, 0.42, 0.62, 0]};
// The ground and the path that winds through it each have a picture on them.
const matters = [{baseColor: [0.42, 0.38, 0.34], roughness: 0.8}, {baseColor: [0.5, 0.8, 0.3], roughness: 0.95, picture: 0}, {baseColor: [0.9, 0.8, 0.6], roughness: 0.7, picture: 1},
  {baseColor: [0.9, 0.6, 0.3], roughness: 0.35, metallic: 1}];
// Compare the optional shader on a rotating stone and on the two parts
// of the ground, with the original error tolerances and camera paths.
if (argv.includes('--stone')) {
  matters[0].stone = {size: 0.13, relief: 0.8};
  matters[1].stone = {size: 0.42, world: true};
  matters[2].stone = {size: 0.42, relief: 0, world: true};
}
// The same, with a metal that is smooth enough to show what is around it: for the walk in which it does.
const polished = matters.map(own => own.metallic ? {...own, roughness: 0.12} : own);
// Some of them soft, every third a cone, and one that casts no shadow.
const lamps = Array.from({length: 40}, (_, k) => ({position: [chance(-26, 26), chance(-1.5, 3), chance(-26, 26)], color: [chance(0.3, 1), chance(0.3, 1), chance(0.3, 1)],
  intensity: 30, distance: chance(4, 8), castsShadow: k > 0, radius: k % 4 ? 0 : 0.2, ...k % 3 === 0 && {direction: [chance(-0.5, 0.5), -1, chance(-0.5, 0.5)], angle: 50, penumbra: 0.5}}));
// As much room as every view needs at once, seen from high above as well: with less, some pages of the shadows wait for the next frame, and
// which goes by chance.
const scene = {width: SIZE[0], height: SIZE[1], joints: JOINTS.length, rooms: {clusters: 1 << 19, near: 1 << 13, leaves: 392}, pictures: 'ground.pics', files: ['stone.clus', 'ground.clus', 'arm.clus'], things, matters, lamps, light: lights, 
  views: looks.map(look => virtualView(look, ...SIZE)).flatMap(view => [{...view, fast: false, calm: true}, view])};
// And walks, of which each frame goes on from the one before; in the last one light goes on from what it falls on, and the metal shows what is
// around it. The pages of the pictures hang
// there before one begins, at both ends of each: when each of them comes goes by chance.
const seen = (way, k, more) => scene.views.push({...virtualView(way(k), ...SIZE), when: k, ...more});
for (const way of [along, around]) for (const k of few ? [steps - 1] : [0, steps - 1]) seen(way, k, {fast: false, calm: true});
const still = scene.views.length, walks = few ? [[along, 0.5, false], [around, 0.5, true]] : [[around, 1, false], [along, 0.5, false], [around, 1, true]];
for (const [way, share, bounced] of walks) for (let k = 0; k < steps; k++) {
  seen(way, k, {steady: true, share, bounced, reflections: bounced, ...bounced && k === 0 && {matters: polished}, cut: k === 0, environment: {sky: {mode: 'procedural', sunDirection: [0.48, 0.64, 0.6], turbidity: 12},
    fog: {mode: 'exp2', color: [0.4, 0.45, 0.55], density: 0.02}, exposure: 0.7, toneMapping: share < 1 ? 'aces' : bounced ? 'photograph' : 'agx'}});
}
scene.views.forEach((view, k) => { view.bones = ARMS.flatMap((_, which) => pose(which, view.when ?? k >> 1)); });

const surfaces = resolve(said('surfaces') ?? folder);
if (!said('surfaces')) cargo('run', '--release', '--locked', '--quiet', '--manifest-path', join(root, '../Cargo.toml'), '-p', 'this-3d-clusters', '--example', 'stones', '--', folder);
writeFileSync(join(folder, 'scene.json'), JSON.stringify({...scene, pictures: join(surfaces, scene.pictures), files: scene.files.map(file => join(surfaces, file))}));
const native = join(folder, 'native'), args = [join(folder, 'scene.json'), native];
if (said('native')) execFileSync(resolve(said('native')), args, {stdio: 'inherit'});
else cargo('run', '--release', '--locked', '--quiet', '--manifest-path', join(root, '../crates/clusters-gpu/Cargo.toml'), '--example', 'frames', '--', ...args);
const rust = JSON.parse(readFileSync(join(native, 'told.json'), 'utf8'));
console.log(`natively: ${rust.name}`);
if (gpu && SOFTWARE.test(rust.name)) throw new Error('a graphics processor was asked for: ' + rust.name);
// Of what bends enough is seen to be judged.
const seenOf = k => { const who = new Uint32Array(new Uint8Array(readFileSync(join(native, `${k}.seen`))).buffer); let many = 0; for (let i = 0; i < who.length; i += 3) if (who[i] !== 0xffffffff && who[i] >= things.length - ARMS.length) many++; return 3 * many / who.length; };
const arms = Math.max(...scene.views.flatMap((view, k) => view.steady ? [] : [seenOf(k)]));
console.log(`arms that bend at ${(100 * arms).toFixed(1)} % of the pixels of a view`);
if (arms < 0.01) throw new Error('nothing that bends is seen');
scene.views.forEach((view, k) => { if (view.calm) view.frames = rust.views[k].frames; });

const served = homemade((req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname.slice(1);
  if (name === '') return res.writeHead(200, {'Content-Type': 'text/html'}).end('<!doctype html><meta charset="utf-8"><title>The same frame</title>');
  const path = [[/^src\/[\w.-]+\.js$/, root], [/^native\/[\w.-]+$/, folder], [/^[\w.-]+\.(clus|pics)$/, surfaces]].find(([form]) => form.test(name))?.[1];
  if (!path || !existsSync(join(path, name))) return res.writeHead(404).end();
  const long = statSync(join(path, name)).size, head = {'Content-Type': name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'};
  // Of pictures only the parts are asked for that are looked at.
  const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '')?.map(Number) ?? [];
  if (from === undefined) res.writeHead(200, {...head, 'Content-Length': long});
  else res.writeHead(206, {...head, 'Content-Length': Math.min(to + 1, long) - from, 'Content-Range': `bytes ${from}-${Math.min(to + 1, long) - 1}/${long}`});
  createReadStream(join(path, name), from === undefined ? {} : {start: from, end: to}).pipe(res);
});

/** Draws every view in the page, and holds each to what Rust drew. */
async function draw(scene) {
  const {createVirtualGeometry, openPictures} = await import('/src/virtual-geometry.js'), errors = [];
  const adapter = await navigator.gpu?.requestAdapter({powerPreference: 'high-performance'});
  if (!adapter) return {errors: ['this browser has no graphics processor to give']};
  const {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage} = adapter.limits, {vendor, architecture, description} = adapter.info;
  const device = await adapter.requestDevice({requiredLimits: {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage}, requiredFeatures: ['texture-compression-bc'].filter(name => adapter.features.has(name))});
  device.addEventListener('uncapturederror', event => errors.push(event.error.message));
  const file = async name => (await fetch('/' + name)).arrayBuffer(), {width, height} = scene;
  const drawing = createVirtualGeometry(device, {surfaces: await Promise.all(scene.files.map(file)), format: 'rgba8unorm', rooms: scene.rooms,
    pictures: await openPictures('/' + scene.pictures)});
  await drawing.ready();
  drawing.make(scene.matters);
  drawing.shine(scene.lamps);
  const screen = device.createTexture({size: [width, height], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC});
  const read = async (size, copyOf) => {
    const copy = device.createBuffer({size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ}), encoder = device.createCommandEncoder();
    copyOf(encoder, copy);
    device.queue.submit([encoder.finish()]);
    await copy.mapAsync(GPUMapMode.READ);
    const out = copy.getMappedRange().slice();
    copy.destroy();
    return out;
  };
  // Rows of a copy are as long as a multiple of 256 bytes.
  const across = Math.ceil(width / 64) * 64;
  const texture = async from => {
    const wide = new Uint32Array(await read(4 * across * height, (encoder, buffer) => encoder.copyTextureToBuffer({texture: from}, {buffer, bytesPerRow: 4 * across}, [width, height])));
    const out = new Uint32Array(width * height);
    for (let y = 0; y < height; y++) out.set(wide.subarray(y * across, y * across + width), y * width);
    return out;
  };
  const told = [];
  for (const [k, view] of scene.views.entries()) {
    drawing.resize(width, height, view.share);
    if (view.matters) drawing.make(view.matters);
    drawing.stand(scene.things.map(thing => thing.bones === undefined ? thing : {...thing, bones: view.bones.slice(thing.bones, thing.bones + scene.joints).flat()}));
    const once = whole => {
      const encoder = device.createCommandEncoder();
      drawing.draw(encoder, {...scene.light, ...view, whole}, screen.createView());
      device.queue.submit([encoder.finish()]);
      return drawing.tell();
    };
    // As many frames as Rust drew until each page of a picture hung that it looks at. What comes after that is of no use here.
    if (view.calm) {
      drawing.only(drawing.passes.indexOf('pictures, ask') + 1);
      let calm = 0, pictures;
      for (let frames = 0; frames < view.frames; frames++) {
        ({pictures} = await once(true));
        // What is asked for comes over the network, and a graphics processor draws frames faster than that.
        if (pictures.waiting) await new Promise(done => setTimeout(done, 100));
        calm = pictures.waiting || pictures.lacking ? 0 : calm + 1;
      }
      if (calm < 2) return {errors: [`view ${k}: pages are still missing: ${JSON.stringify(pictures)}`]};
      drawing.only();
    }
    if (drawing.lost.length) return {errors: [`page ${drawing.lost[0].join(': ')}`]};
    const counts = await once(), size = drawing.buffers.drawn.size, colour = new Uint8Array((await texture(screen)).buffer);
    if (view.steady) {
      const picture = new Uint8Array(await file(`native/${k}.rgba`));
      let sum = 0, over = 0;
      for (let i = 0; i < colour.length; i += 4) {
        const off = [0, 1, 2].map(c => Math.abs(colour[i + c] - picture[i + c]));
        sum += (off[0] + off[1] + off[2]) / 3;
        if (Math.max(...off) > 16) over++;
      }
      told.push({counts, steady: {mean: 4 * sum / colour.length, over: 4 * over / colour.length}});
      continue;
    }
    const seen = await texture(drawing.textures.seen);
    const drawn = new Uint32Array(await read(size, (encoder, buffer) => encoder.copyBufferToBuffer(drawing.buffers.drawn, 0, buffer, 0, size)));
    // A cluster by its thing and by its number: in which order they were chosen is not said.
    const name = at => drawn[16 * at + 6] * 2 ** 26 + drawn[16 * at + 7], chosen = [];
    for (const [list, many] of [['drawn', counts.visible[0]], ['drawn, later', counts.visible[1]]]) for (let i = 0; i < many; i++) chosen.push(name(drawing.first[list] + i));
    const [theirs, picture, who] = [new Uint32Array(await file(`native/${k}.drawn`)), new Uint8Array(await file(`native/${k}.rgba`)), new Uint32Array(await file(`native/${k}.seen`))];
    const named = new Set(), own = new Set(chosen);
    for (let i = 0; i < theirs.length; i += 2) named.add(theirs[i] * 2 ** 26 + theirs[i + 1]);
    const only = [chosen.filter(one => !named.has(one)).length, [...named].filter(one => !own.has(one)).length];
    let covered = 0, same = 0, most = 0, over = 0;
    for (let i = 0; i < seen.length; i++) {
      const there = who[3 * i] !== 0xffffffff, here = seen[i] !== 0xffffffff;
      if (there || here) covered++;
      if (there !== here || there && (name(seen[i] >>> 7) !== who[3 * i] * 2 ** 26 + who[3 * i + 1] || (seen[i] & 127) !== who[3 * i + 2])) continue;
      if (there) same++;
      let off = 0;
      for (let c = 0; c < 3; c++) off = Math.max(off, Math.abs(colour[4 * i + c] - picture[4 * i + c]));
      most = Math.max(most, off);
      if (off > 2) over++;
    }
    told.push({counts, twice: chosen.length - own.size, only, covered: covered / seen.length, same: same / covered, most, over});
  }
  return {name: [vendor, architecture, description].filter(Boolean).join(' '), errors, told};
}

let failed = 0;
for (const engine of names.length ? names : ['blink']) {
  const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null;
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !gpu, gpu, width: 1000, height: 700,
      args: gpu ? [] : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'], prefs: {'dom.webgpu.enabled': true}, homemade: true});
    await browser.goto(await served.address());
    const {name, errors, told} = await browser.evaluate(draw, scene);
    if (errors.length) throw new Error(errors[0]);
    if (gpu && SOFTWARE.test(name)) throw new Error('a graphics processor was asked for: ' + name);
    const wrong = [], word = JSON.stringify;
    for (const [k, {counts, steady, twice, only, covered, same, most, over}] of told.entries()) {
      const {short, waiting, near} = rust.views[k];
      if (counts.short.length || short.length || counts.shadow.waiting || waiting) wrong.push(`view ${k}: no room for ${word(counts.short)} here, ${word(short)} natively; ${counts.shadow.waiting} and ${waiting} pages wait`);
      if (steady) {
        // An edge is a hair apart in two rasterisers, and in the first frames it is still seen from one place. Light that goes on is looked for by
        // chance: where two processors round a number otherwise a way goes elsewhere, and what it finds is seen for some frames around where it began.
        // With arms that bend it was 0.232 % in the second frame and 0.151 % in the sixth: single pixels, on edges and on what glints.
        const {share, bounced} = scene.views[k], at = (k - still) % steps, last = at === steps - 1, [most, apart] = bounced ? [last ? 0.3 : 0.4, 0.004] : [0.3, at < 1 ? 0.003 : at < 5 ? 0.0025 : 0.002];
        if (last) console.log(`${browser.version} (${name}), frame ${steps} of a walk, ${share} of each side drawn${bounced ? ', light goes on and the metal mirrors' : ''}: `
          + `${steady.mean.toFixed(3)} of 255 apart on the average, more than 16 at ${(100 * steady.over).toFixed(3)} % of the pixels`);
        // The world that it meets is made of the same clusters, but for one that a number rounded otherwise lets in or leaves out.
        if (Math.abs(counts.near - near) > 4) wrong.push(`view ${k}: light meets a world of ${counts.near} clusters here, and of ${near} natively`);
        if (steady.mean > most || steady.over > apart) wrong.push(`view ${k}: another picture after some frames: ${word(steady)}`);
        continue;
      }
      const own = rust.views[k], all = scene.views[k].fast === false, many = counts.visible[0] + counts.visible[1];
      console.log(`${browser.version} (${name}), view ${k >> 1}${all ? '' : ', what is hidden left out'}: ${many} clusters, ${counts.triangles[0] + counts.triangles[1]} triangles, `
        + `${(100 * covered).toFixed(1)} % of the screen; the same triangle on ${(100 * same).toFixed(2)} % of that, at most ${most} of 255 apart, more than 2 at ${over} of ${Math.round(covered * same * scene.width * scene.height)}; clusters that one of the two alone chose: ${only[0] + only[1]}`);
      if (Math.max(...only) > (all ? 0 : many / 200) || twice) wrong.push(`view ${k}: ${only[0]} clusters that Rust did not choose, ${only[1]} that only Rust did, ${twice} twice`);
      if (all && word([counts.visible, counts.clusters, counts.nodes]) !== word([own.visible, own.clusters, own.nodes])) wrong.push(`view ${k}: ${word(counts)} and not ${word(own)}`);
      if (covered < 0.3) wrong.push(`view ${k}: next to nothing is seen`);
      if (same < 0.97) wrong.push(`view ${k}: another triangle at ${(100 - 100 * same).toFixed(2)} % of the pixels`);
      // An edge of a shadow goes by the depth that was drawn.
      if (over > covered * scene.width * scene.height / 1000) wrong.push(`view ${k}: the same triangle has another light at ${over} pixels, at most ${most} of 255 off`);
    }
    if (wrong.length) throw new Error(wrong.join('\n'));
    console.log(`${browser.version}: the clusters that Rust chose, all of them and no other, and its picture of each triangle`);
  } catch (error) { failed++; console.error(`${engine}: ${error.message}`); } finally { await browser?.close(); display?.close(); }
}
served.close();
rmSync(folder, {recursive: true, force: true});
if (!failed) console.log('The same frame in a page and natively: OK');
process.exit(failed ? 1 : 0);
