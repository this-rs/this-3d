// Probe only: what the first frames of a new place cost, in 4K a quarter drawn, and which pass of them takes it. The eye walks,
// then stands elsewhere all at once, as a walk that begins again does.
import {createReadStream, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), field = process.env.FIELD ?? resolve(root, 'examples/billion/field');
const types = {html: 'text/html', js: 'text/javascript', json: 'application/json'};
const server = createServer((req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  const path = /^\/field\/[\w.-]+$/.test(pathname) ? resolve(field, pathname.slice(7)) : /^\/(examples\/billion|src)\/[\w.-]+$/.test(pathname) ? resolve(root, '.' + pathname) : null;
  try {
    res.writeHead(200, {'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream', 'Content-Length': statSync(path).size});
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const soft = process.env.SOFT === '1';
const browser = await openEngine('blink', {headless: soft, gpu: !soft, width: 1340, height: 860, args: soft ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'] : []});
try {
  await browser.goto(`http://127.0.0.1:${server.address().port}/examples/billion/index.html?bench&field=/field/`);
  await browser.evaluate(async () => { while (!window.billion) await new Promise(done => setTimeout(done, 50)); window.own = await window.billion.start(); });
  const told = await browser.evaluate(async ({width, height, warm, turns}) => {
    const own = window.own, {device, drawing, format} = own;
    own.size(width, height, 0.5);
    drawing.stand(own.field.things);
    const screen = device.createTexture({size: [width, height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT});
    const round = x => Math.round(x * 10) / 10;
    const draw = async share => {
      const began = performance.now();
      device.queue.submit([own.frame(own.walk(share), screen, {steady: true}).finish()]);
      await device.queue.onSubmittedWorkDone();
      return performance.now() - began;
    };
    const stay = async (share, many) => { let last; for (let k = 0; k < many; k++) last = await draw(share + 0.0003 * k); return last; };
    // The first frames after all was made anew.
    const first = [];
    for (let k = 0; k < 8; k++) first.push(round(await draw(0.4 + 0.0003 * k)));
    // The first frames of another place, one by one, and what the engine says it did in each.
    const cuts = [];
    for (let turn = 0; turn < turns; turn++) {
      await stay(0.4, warm);
      const frames = [];
      for (let k = 0; k < 8; k++) {
        const ms = await draw(0.3 + 0.0003 * k);
        const t = await drawing.tell();
        frames.push({ms: round(ms), pages: t.shadow.pages, casts: t.shadow.clusters, waiting: t.shadow.waiting, coarser: round(t.shadow.coarser.sun), clusters: t.clusters, visible: t.visible[0] + t.visible[1], late: t.visible[1], short: t.short});
      }
      cuts.push(frames);
    }
    // Which passes the first and the second frame of another place spend it in: the frame cut off after so many passes.
    const names = drawing.passes, upTo = names.map(() => [[], []]);
    for (let turn = 0; turn < turns; turn++) {
      for (let which = 0; which < 2; which++) {
        for (let n = 1; n <= names.length; n++) {
          await stay(0.4, warm);
          if (which === 1) await draw(0.3);
          drawing.only(n);
          upTo[n - 1][which].push(await draw(0.3 + 0.0003 * which));
          drawing.only();
        }
      }
    }
    // And a frame of the walk as it goes on, the same way.
    const going = names.map(() => []);
    for (let turn = 0; turn < turns; turn++) {
      await stay(0.3, warm);
      for (let n = 1, k = 0; n <= names.length; n++, k++) {
        await stay(0.3 + 0.001 * k, 2);
        drawing.only(n);
        going[n - 1].push(await draw(0.3 + 0.001 * k + 0.0006));
        drawing.only();
      }
    }
    screen.destroy();
    const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1];
    return {first, cuts, passes: names.map((name, i) => ({name, first: round(middle(upTo[i][0])), second: round(middle(upTo[i][1])), going: round(middle(going[i]))})), errors: own.errors.splice(0).slice(0, 3)};
  }, {width: Number(process.env.WIDE ?? 3840), height: Number(process.env.HIGH ?? 2160), warm: Number(process.env.WARM ?? 30), turns: Number(process.env.TURNS ?? 5)});
  console.log('errors', JSON.stringify(told.errors));
  console.log('the first frames after all was made anew, ms:', told.first.join(', '));
  told.cuts.forEach((frames, turn) => { console.log(`another place, turn ${turn + 1}`); frames.forEach((f, k) => console.log(`  frame ${k + 1}: ${JSON.stringify(f)}`)); });
  console.log('\n| the frame up to and with | first of another place | second | of the walk going on |\n| --- | --- | --- | --- |');
  for (const pass of told.passes) console.log(`| ${pass.name} | ${pass.first} | ${pass.second} | ${pass.going} |`);
} finally { await browser.close(); server.close(); }
