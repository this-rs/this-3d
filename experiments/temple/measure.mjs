// What the temple takes on this machine's own graphics processor, in Chrome: `node measure.mjs FOLDER OUT [--few]`.
import {createServer} from 'node:http';
import {createReadStream, mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {extname, join} from 'node:path';
const {openEngine} = await import(process.env.ENGINES ?? '../../web/scripts/support/engines.mjs');
const [, , folder, out, ...more] = process.argv, few = more.includes('--few'), print = more.includes('--print'), parts = more.includes('--parts'), kinds = {'.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json'};
mkdirSync(out, {recursive: true});
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (req.method === 'POST') {
    const parts = []; for await (const part of req) parts.push(part);
    const bytes = Buffer.concat(parts);
    if (path.startsWith('/shows/')) { writeFileSync(join(out, path.slice(7) + '.jpg'), bytes); if (print) for (let at = 0, text = bytes.toString('base64'); at < text.length; at += 20000) console.log(`IMAGE ${path.slice(7)} ${at / 20000} ${text.slice(at, at + 20000)}`); } else console.log(bytes.toString());
    res.end(); return;
  }
  const file = join(folder, path === '/' ? 'index.html' : decodeURIComponent(path));
  try { const {size} = statSync(file); res.writeHead(200, {'content-type': kinds[extname(file)] ?? 'application/octet-stream', 'content-length': size}); createReadStream(file).pipe(res); } catch { res.writeHead(404); res.end(); }
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const browser = await openEngine('blink', process.env.TINY ? {headless: true, width: 900, height: 700} : {gpu: true, width: 900, height: 700}), address = `http://127.0.0.1:${server.address().port}/`;
if (more.includes('--without')) {
  const tiny = process.env.TINY, shadow = ['shadow, pages', 'shadow, choose', 'shadow, draw'], near = ['near, choose', 'near, unfold'], light = ['light, follow', 'light, settle'], rest = [...shadow, ...near, ...light, 'pictures, ask', 'sort', 'shade', 'lamps, learn', 'steady', 'around', 'steady, of fewer'];
  const pieces = [[], ...['leave', 'set_walks', 'follow', 'back', 'settle_cells', 'settle_guides'].map(name => ['program ' + name]), ['program settle_cells', 'program settle_guides'], ['program follow', 'program back'], ['light, follow'], ['light, settle'], ['shade'], []];
  const without = more.includes('--pieces') ? pieces : [[], ['pictures, ask'], shadow, ['shadow, pages'], near, ['light, follow'], ['light, settle'], light, ['pyramid'], ['pyramid, later'], ['sort'], ['steady', 'around', 'steady, of fewer'], ['shade'], ['shade', 'steady', 'around', 'steady, of fewer'], rest,
    [...rest, 'draw, later', 'choose, later', 'pyramid, later'], [...rest, 'draw, later', 'choose, later', 'pyramid, later', 'pyramid', 'draw'], []];
  await browser.close();
  const own = await openEngine('blink', tiny ? {headless: true, args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'], width: 900, height: 700} : {gpu: true, width: 900, height: 700});
  try {
    await own.goto(address + `index.html#mesure${tiny ? '-petit' : ''}`);
    console.log('TEMPLE', await own.evaluate(async asks => {
      globalThis.templeAsks = asks;
      globalThis.templeSays = line => fetch('/says', {method: 'POST', body: 'TEMPLE ' + JSON.stringify(line)});
      try { while (!globalThis.temple) await new Promise(ok => setTimeout(ok, 50)); await globalThis.temple; return 'done'; } catch (error) { return String(error?.stack ?? error); }
    }, {dropped: tiny ? [{size: [160, 90], share: 1, hour: 'day', place: 4, calm: 2, many: 1, without: without.slice(0, 3)}]
      : more.includes('--pieces') ? [['day', 4, 1920, 1080, 1], ['night', 4, 1920, 1080, 1], ['day', 4, 1280, 720, 1]].map(([hour, place, w, h, share]) => ({size: [w, h], share, hour, place, without}))
      : [['day', 4, 1920, 1080, 1], ['night', 4, 1920, 1080, 1], ['day', 4, 1280, 720, 1], ['day', 15, 1920, 1080, 1], ['day', 4, 1920, 1080, 0.6]].map(([hour, place, w, h, share]) => ({size: [w, h], share, hour, place, without}))}));
  } finally { await own.close().catch(() => {}); }
  server.close();
  process.exit(0);
}
if (more.includes('--clock')) {
  await browser.close();
  const tiny = process.env.TINY, args = ['--enable-webgpu-developer-features', ...tiny ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'] : []];
  for (const steps of [false, true]) {
    const own = await openEngine('blink', {...tiny ? {headless: true} : {gpu: true}, args, width: 900, height: 700});
    try {
      await own.goto(address + `index.html#mesure${steps ? '-pas' : ''}${tiny ? '-petit' : ''}`);
      const what = tiny ? {size: [160, 90], calm: 2, many: 2} : {size: [1920, 1080]};
      console.log('TEMPLE', await own.evaluate(async asks => {
        globalThis.templeAsks = asks;
        globalThis.templeSays = line => fetch('/says', {method: 'POST', body: 'TEMPLE ' + JSON.stringify(line)});
        try { while (!globalThis.temple) await new Promise(ok => setTimeout(ok, 50)); await globalThis.temple; return 'done'; } catch (error) { return String(error?.stack ?? error); }
      }, {timed: tiny ? [{share: 1, hour: 'day', place: 4, ...what}] : ['day', 'night'].flatMap(hour => [4, 15].map(place => ({share: 1, hour, place, ...what}))).concat([{share: 1, hour: 'day', place: 4, size: [1280, 720]}, {share: 1, hour: 'night', place: 4, size: [1280, 720]}])}));
    } finally { await own.close().catch(() => {}); }
  }
  server.close();
  process.exit(0);
}
if (more.includes('--tries')) {
  const tiny = process.env.TINY, at = (hour, more = {}) => ({size: tiny ? [160, 90] : [1920, 1080], share: 1, hour, place: 4, ...tiny && {calm: 2, many: 1}, ...more}), one = async (essai, trials) => {
    const own = await openEngine('blink', tiny ? {headless: true, args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'], width: 900, height: 700} : {gpu: true, width: 900, height: 700});
    try {
      await own.goto(address + `index.html${essai ? '?essai=' + essai : ''}#mesure${tiny ? '-petit' : ''}`);
      const said = await Promise.race([own.evaluate(async asks => {
        globalThis.templeAsks = asks;
        globalThis.templeSays = line => fetch('/says', {method: 'POST', body: 'TEMPLE ' + JSON.stringify(line)});
        try { while (!globalThis.temple) await new Promise(ok => setTimeout(ok, 50)); await globalThis.temple; return 'done'; } catch (error) { return String(error?.stack ?? error); }
      }, {trials}), new Promise(ok => setTimeout(ok, 180_000, 'late'))]);
      if (said !== 'done') console.log('TEMPLE', essai, said);
    } finally { await own.close().catch(() => {}); }
  };
  await browser.close();
  if (tiny) { await one('', [at('day'), at('day', {hard: true})]); await one('nosun+noaround', [at('day')]); await one('nolook', [at('night')]); server.close(); process.exit(0); }
  for (let round = 0; round < 2; round++) {
    const told = name => more.find(own => own.startsWith(`--${name}=`))?.slice(name.length + 3).split(',') ?? [];
    for (const essai of told('day')) await one(essai, [at('day')]);
    for (const essai of told('night')) await one(essai, [at('night')]);
  }
  server.close();
  process.exit(0);
}
const asks = parts ? {sizes: [], places: [], hours: [], frames: 60, picture: [1920, 1080], looks: ['day', 'dusk', 'night'].flatMap(hour => [0, 6].map(place => ({hour, place}))),
    parts: [{size: [1920, 1080], share: 1, hour: 'day', place: 4}, {size: [1280, 720], share: 1, hour: 'day', place: 4}, {size: [1920, 1080], share: 1, hour: 'night', place: 4}, {size: [1920, 1080], share: 1, hour: 'day', place: 15}]}
  : few ? {sizes: [[1280, 720, 1]], places: [0], hours: ['day', 'night'], frames: 60, picture: [1280, 720], looks: [{hour: 'day', place: 0}]}
  : {sizes: [[1280, 720, 1], [1920, 1080, 1], [2560, 1440, 0.6]], places: [0, 4, 6, 15], hours: ['day', 'dusk', 'night'], frames: 160, picture: [1920, 1080],
    looks: ['day', 'dusk', 'night'].flatMap(hour => [0, 6, 14, 28].map(place => ({hour, place}))).concat([{hour: 'day', place: 0, show: 1}, {hour: 'day', place: 0, show: 2}])};
await browser.goto(address + `index.html#mesure${parts ? '-pas' : ''}`);
// The page waits for what it is asked: it is told before its files are there.
const told = await browser.evaluate(async asks => {
  globalThis.templeAsks = asks;
  globalThis.templeSays = line => fetch('/says', {method: 'POST', body: 'TEMPLE ' + JSON.stringify(line)});
  globalThis.templeShows = (name, blob) => fetch('/shows/' + name, {method: 'POST', body: blob});
  try { while (!globalThis.temple) await new Promise(ok => setTimeout(ok, 50)); await globalThis.temple; return 'done'; } catch (error) { return String(error?.stack ?? error); }
}, asks);
console.log('TEMPLE', told);
await browser.close(); server.close();
process.exit(told === 'done' ? 0 : 1);
