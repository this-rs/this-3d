// Probe only: what each part of the last pass of a 4K frame costs, by drawing the same walk with several versions of that one
// program, in turn, on the same machine at the same moment.
import {createReadStream, readFileSync, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), field = resolve(root, 'examples/billion/field');
const types = {html: 'text/html', js: 'text/javascript', json: 'application/json'};
const program = readFileSync(resolve(root, 'src/virtual-geometry-program.js'), 'utf8').split('\n');
const at = program.findIndex(line => line.startsWith('export const modules = '));
const modules = JSON.parse(program[at].slice('export const modules = '.length).replace(/;\s*$/, ''));

const START = '  let own_ = pixel_of(place);\n  let told_mean';
const variants = {
  base: [],
  // Nothing but one look at what was drawn and the colours of a screen: what the pass costs for being there.
  floor: [[START, '  let own_ = pixel_of(place);\n  if (uv.x >= 0.0) { return kept_as(textureLoad(light, own_, 0).rgb, 0.0); }\n  let told_mean']],
  // The same without the curve of the screen.
  bare: [[START, '  let own_ = pixel_of(place);\n  if (uv.x >= 0.0) { let c = textureLoad(light, own_, 0).rgb; return Kept(vec4<f32>(c, 0.0), vec4<f32>(c, 1.0)); }\n  let told_mean']],
  // The past looked up by one look between four pixels, and not by five.
  one: [['  let size = vec2<f32>(view.outer);\n  let at = uv * size;\n  let one', '  if (uv.x > -1.0) { return textureSampleLevel(past, smoothly, uv, 0.0); }\n  let size = vec2<f32>(view.outer);\n  let at = uv * size;\n  let one']],
  // Without asking whether something moved in the way of a light.
  still: [['if (textureLoad(lit, own_, 0).y > 0.0)', 'if (textureLoad(lit, own_, 0).y > 2.0)']],
};
const texts = Object.fromEntries(Object.entries(variants).map(([name, changes]) => {
  let text = modules['steady.wgsl'];
  for (const [from, to] of changes) {
    if (!text.includes(from)) throw new Error(`${name}: not found: ${from}`);
    text = text.replace(from, () => to);
  }
  const lines = program.slice();
  lines[at] = 'export const modules = ' + JSON.stringify({...modules, 'steady.wgsl': text}) + ';';
  return [name, lines.join('\n')];
}));

const server = createServer((req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  const [, name, rest] = /^\/v\/(\w+)(\/.*)$/.exec(pathname) ?? [null, null, pathname];
  if (name && rest === '/src/virtual-geometry-program.js') { res.writeHead(200, {'Content-Type': 'text/javascript'}).end(texts[name]); return; }
  const path = /^\/field\/[\w.-]+$/.test(rest) ? resolve(field, rest.slice(7)) : /^\/(examples\/billion|src)\/[\w.-]+$/.test(rest) ? resolve(root, '.' + rest) : null;
  try {
    res.writeHead(200, {'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream', 'Content-Length': statSync(path).size});
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const browser = await openEngine('blink', {headless: false, gpu: true, width: 1340, height: 860});
const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1];
const told = Object.fromEntries(Object.keys(variants).map(name => [name, []]));
try {
  const names = Object.keys(variants);
  for (let round = 0; round < 5; round++) {
    for (let k = 0; k < names.length; k++) {
      // Each of them first as often as the others, and there and back.
      const name = names[(round % 2 ? names.length - 1 - k + round : k + round) % names.length];
      await browser.goto(`http://127.0.0.1:${server.address().port}/v/${name}/examples/billion/index.html?bench&field=/field/`);
      const own = await browser.evaluate(async () => {
        while (!window.billion) await new Promise(done => setTimeout(done, 50));
        const own = await window.billion.start();
        const told = await window.billion.measure(own, {width: 3840, height: 2160, share: 0.5, from: 0.3, to: 0.4, more: {steady: true}, shown: false, steps: 120});
        return {...told, errors: own.errors.splice(0)};
      });
      told[name].push(own);
      console.log(`${name} | ${JSON.stringify({passes: own.passes, through: own.through, alone: own.alone, errors: own.errors.slice(0, 2)})}`);
    }
  }
} finally {
  await browser.close();
  server.close();
  console.log('\n| variant | last pass, ms | from | to | all passes, ms | two on the way, ms |\n| --- | --- | --- | --- | --- | --- |');
  for (const [name, list] of Object.entries(told)) if (list.length) {
    const own = list.map(x => x.passes?.['steady, of fewer'] ?? NaN), all = list.map(x => Object.values(x.passes ?? {}).reduce((a, b) => a + b, 0));
    console.log(`| ${name} | ${middle(own).toFixed(2)} | ${Math.min(...own).toFixed(2)} | ${Math.max(...own).toFixed(2)} | ${middle(all).toFixed(2)} | ${middle(list.map(x => x.through)).toFixed(2)} |`);
  }
}
