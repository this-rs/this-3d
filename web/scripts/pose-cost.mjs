// What a pose of an animation graph costs, by number of bones, on the machine
// that runs this, named in the report: in Node, then in each browser asked for.
//
//   node scripts/pose-cost.mjs [blink] [gecko] [webkit] [--budget]
//
// `--budget` compares Node's figures with the thresholds written below before
// the run they judge: over one of them, the exit code is 1. A browser is
// reported and not judged.
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {machine, rounded} from '../support/machine.mjs';
import {measureNames, measurePoseGraph} from '../support/pose-graph-bench.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

// Median microseconds of one pose while a blend of two clips fades in, fixed on 2026-12-22 for the profile "GitHub-hosted
// ubuntu-latest, Node 24" before it ever ran this: about four times what a two-core virtual machine (Node 22) had taken.
const BUDGET = {4: 30, 24: 90, 64: 200, 256: 800};
// Four times the bones: how much more the pose may cost. It was 6.5 times while every step of it wrote named objects.
const GROWTH = 6;
const SIZES = [4, 24, 64, 256], fixture = '/test/fixtures/pose-cost.html', root = fileURLToPath(new URL('..', import.meta.url));
const tidy = row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace('Microseconds', 'Us').replace('Nanoseconds', 'Ns'), rounded(value)]));

async function inBrowser(engine) {
  const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null;
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (pathname !== fixture && !/^\/(?:presentation\/[\w-]+\.js|support\/pose-graph-bench\.mjs)$/.test(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript'}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink'});
    await browser.goto(`http://127.0.0.1:${server.address().port}${fixture}`);
    for (let k = 0; await browser.evaluate(() => document.getElementById('result').textContent) !== 'ready'; k++) { if (k > 150) throw new Error('the page did not start'); await new Promise(done => setTimeout(done, 100)); }
    const ask = (kind, bones) => browser.evaluate((kind, options) => window.poseCost(kind, options), kind, {bones, rounds: 21, least: 10}), rows = [], names = [];
    for (const bones of SIZES) rows.push(tidy(await ask('pose', bones)));
    for (const bones of SIZES.slice(2)) names.push(tidy(await ask('names', bones)));
    return {where: browser.version, rows, names};
  } finally { await browser?.close(); display?.close(); await new Promise(done => server.close(done)); }
}

const rows = SIZES.map(bones => tidy(measurePoseGraph({bones}))), names = SIZES.slice(2).map(bones => tidy(measureNames({bones})));
const reports = [{where: 'node ' + process.version, rows, names}];
for (const engine of process.argv.slice(2).filter(name => !name.startsWith('--'))) reports.push(await inBrowser(engine));
console.log(JSON.stringify({profile: machine(), reports}, null, 1));
if (process.argv.includes('--budget')) {
  const over = rows.filter(({bones, fadingUs}) => fadingUs > BUDGET[bones]).map(({bones, fadingUs}) => `${bones} bones: ${fadingUs} µs, ${BUDGET[bones]} allowed`), growth = rows[3].fadingUs / rows[2].fadingUs;
  if (growth > GROWTH) over.push(`from 64 to 256 bones the cost is ${rounded(growth)} times as much, ${GROWTH} allowed`);
  if (over.length) { console.error('Pose budget exceeded: ' + over.join('; ')); process.exit(1); }
  console.log('Pose budget: OK');
}
process.exit(0);
