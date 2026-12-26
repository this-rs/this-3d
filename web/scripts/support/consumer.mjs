// The package as a stranger has it: packed, installed in an empty project, and served to a browser under its own names. Nothing
// of this repository is read from there, but what a witness hands over.
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const web = fileURLToPath(new URL('../..', import.meta.url)), root = resolve(web, '..');
/** What a command prints; what it said is told when it fails. */
export function run(command, args, cwd) {
  const done = spawnSync(command, args, {cwd, encoding: 'utf8', maxBuffer: 1 << 28});
  if (done.error || done.status !== 0) throw new Error(`${command} ${args.join(' ')}\n${done.stdout}${done.stderr}`, {cause: done.error});
  return done.stdout;
}
/** Where the ledger of WebGL objects is served, for a page that is asked to count its own. */
export const LEDGER = '/instrument/webgl-ledger.mjs';
const KINDS = {html: 'text/html', wasm: 'application/wasm', json: 'application/json', glb: 'model/gltf-binary'};
// A page that shares its process with no other is given a finer clock: a millisecond is as long as a tick, elsewhere than in Chrome.
const ISOLATED = {'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin'};

/** `three`: with the peer that a page needs, or without it, as on a server. */
export function openConsumer(name, {three = true} = {}) {
  const staging = mkdtempSync(join(tmpdir(), `this-3d-${name}-`)), project = join(staging, 'consumer'), installed = join(project, 'node_modules/@this-rs/3d');
  mkdirSync(project);
  const [{filename}] = JSON.parse(run('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', staging], root)), {version} = JSON.parse(readFileSync(join(web, 'package-lock.json'), 'utf8')).packages['node_modules/three'];
  writeFileSync(join(project, 'package.json'), JSON.stringify({name: name + '-consumer', private: true, type: 'module'}));
  run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact', join(staging, filename), ...(three ? ['three@' + version] : ['--omit=peer'])], project);
  /** The names of the package, as a bundler would have them, for a page that is served as it is. */
  const names = () => {
    const {exports} = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')), map = {three: '/node_modules/three/build/three.module.js', 'three/addons/': '/node_modules/three/examples/jsm/', '@dimforge/rapier3d-compat': '/node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs'};
    for (const [entry, {import: path}] of Object.entries(exports)) if (path) map['@this-rs/3d' + entry.slice(1)] = '/node_modules/@this-rs/3d' + path.slice(1);
    return `<script type="importmap">${JSON.stringify({imports: map})}</script>`;
  };
  return {
    staging, project, installed,
    /** The address of a file of the package. */
    path: file => '/node_modules/@this-rs/3d/' + file,
    /** Serves the project, its names in `page`; `heard` is told what a page posts of itself to `/report`. */
    async serve(page, heard = () => {}) {
      const map = names(), server = createServer(async (req, res) => {
        const {pathname} = new URL(req.url, 'http://127.0.0.1');
        try {
          if (req.method === 'POST' && pathname === '/report') { const chunks = []; for await (const chunk of req) chunks.push(chunk); heard(JSON.parse(Buffer.concat(chunks))); res.writeHead(204).end(); return; }
          if (req.method !== 'GET' || pathname.includes('..') || !pathname.startsWith('/node_modules/') && pathname !== LEDGER) throw new Error('not served');
          const body = await readFile(pathname === LEDGER ? join(web, 'test/fixtures/webgl-ledger.mjs') : join(project, pathname));
          res.writeHead(200, {'Content-Type': KINDS[pathname.split('.').at(-1)] ?? 'text/javascript', 'Cache-Control': 'no-store', ...ISOLATED}).end(pathname === page ? String(body).replace('<style>', map + '<style>') : body);
        } catch { res.writeHead(404).end(); }
      });
      await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
      return {origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close()};
    },
    remove() { rmSync(staging, {recursive: true, force: true}); },
  };
}
