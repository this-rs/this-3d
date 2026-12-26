// A temple in ruins to walk through, drawn by this engine alone, and what a frame of it takes on this machine.
//
//   cargo run --release -p this-3d-clusters --example temple -- experiments/temple/data [step in millimetres: 9]
//   node experiments/temple/temple.mjs [--data=folder] [--port=8080]          to look at it
//   node experiments/temple/temple.mjs --measure [--gpu] [--parts]            to time it, in Chrome
import {createReadStream, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url)), told = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3), has = name => process.argv.includes(`--${name}`);
const folder = resolve(told('data') ?? resolve(root, 'data')), engine = resolve(root, '../../web/src'), types = {html: 'text/html', js: 'text/javascript', json: 'application/json'};
const server = createServer((req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1'), name = pathname === '/' ? 'index.html' : pathname.split('/').pop();
  const from = /^\/data\/[\w.-]+$/.test(pathname) ? folder : /^\/engine\/virtual-geometry[\w-]*\.js$/.test(pathname) ? engine : /^\/([\w-]+\.(js|html))?$/.test(pathname) ? root : null;
  try {
    const path = resolve(from, name), {size} = statSync(path);
    res.writeHead(200, {'Content-Type': types[name.split('.').pop()] ?? 'application/octet-stream', 'Content-Length': size});
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(Number(told('port') ?? 0), '127.0.0.1', done));
const address = `http://127.0.0.1:${server.address().port}/`;
if (!has('measure')) console.log(address);
else {
  const [{openEngine}, {machine}] = await Promise.all([import('../../web/scripts/support/engines.mjs'), import('../../web/support/machine.mjs')]), gpu = has('gpu');
  // The third place is in the midst of the columns; the fifth on the steps, with all of it ahead; the sixteenth between the wall and the columns.
  const looks = has('parts') ? [['day', 4], ['night', 4]].map(([hour, place]) => ({size: [1920, 1080], hour, place, without: [[], ['pictures, ask'], ['shadow, pages', 'shadow, choose', 'shadow, draw'], ['near, choose', 'near, unfold'], ['light, follow'],
    ['light, settle'], ['steady', 'around', 'steady, of fewer'], ['shade']]}))
    : [[1280, 720, 1], [1920, 1080, 1], [2560, 1440, 0.6]].flatMap(([width, height, share]) => ['day', 'dusk', 'night'].flatMap(hour => [0, 4, 15].map(place => ({size: [width, height], share, hour, place}))));
  const asked = gpu ? {looks} : {looks: looks.slice(0, 1).map(own => ({...own, size: [160, 90]})), frames: 2, calm: 2};
  console.log(JSON.stringify({machine: machine()}));
  const browser = await openEngine('blink', {headless: !gpu, gpu, width: 900, height: 700, args: gpu ? [] : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader']});
  try {
    await browser.goto(`${address}#measure`);
    const lines = await browser.evaluate(async asked => { while (!globalThis.temple) await new Promise(done => setTimeout(done, 50)); return globalThis.temple(asked); }, asked);
    for (const line of lines) console.log(JSON.stringify(line));
    if (!lines.length || lines.some(line => line.error)) process.exitCode = 1;
  } finally { await browser.close(); server.close(); }
}
