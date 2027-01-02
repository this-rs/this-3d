import {districtDefine,embedDistrict} from './district-page.mjs';
import {embedLead} from './lead-page.mjs';
import {cpSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {basename, join} from 'node:path';
import {loadPlanet} from './planet-kernel.js';

// A host supplies its own esbuild and dependency resolution. In particular,
// a read-only Cargo checkout does not have or need a node_modules folder.
// Keep the worker, player and maps separate for hosts with a self-only CSP.
export async function buildExplorer({build, outdir, planet, sky, lead, district, plugins = [], target = 'es2022'}) {
  const bytes = readFileSync(planet);
  loadPlanet(bytes); // Validate the actual ABI before writing any output.
  const define = {...districtDefine(district), __NADIR_RUST_PLANET__: JSON.stringify(bytes.toString('base64')),
    // Optional planner of the reflected clouds. Empty: integrate them directly.
    __NADIR_RUST_SKY__: JSON.stringify(sky ? readFileSync(sky, 'base64') : '')};
  const base = {platform: 'browser', bundle: true, minify: true, legalComments: 'inline',
    target, plugins, metafile: true, write: false};
  const compile = async (entry, format, flags) => {
    const result = await build({...base, format, entryPoints: [join(import.meta.dirname, entry)],
      define: {...define, ...flags}});
    const files = Object.keys(result.metafile.inputs);
    if (files.some(file => /(?:webgl-relay|software-flight)\.js$/.test(file)) ||
        result.outputFiles.length !== 1 || Object.values(result.metafile.outputs).some(file => file.imports.length)) {
      throw new Error('Expected a local WebGL player and a self-contained worker');
    }
    return result.outputFiles[0].contents;
  };
  const worker = await compile('bake-worker.js', 'iife', {__NADIR_BUNDLE__: 'true'});
  const player = await compile('player.js', 'esm', {
    __NADIR_LEAD__: String(!!lead), __NADIR_DEVICE__: 'true', __NADIR_DESKTOP__: 'true',
    __NADIR_WORKER__: JSON.stringify({url: './bake-worker.js'}),
  });
  const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
    .replace(/<script type="importmap">.*?<\/script>/, '')
    .replace(/<template(?: id="software-flight")?>[\s\S]*?<\/template>/g, '');
  mkdirSync(outdir, {recursive: true});
  cpSync(join(import.meta.dirname, 'materials'), join(outdir, 'materials'), {
    recursive: true, filter: source => !basename(source).startsWith('snow_02_') && basename(source)!=='bonjour.mp3',
  });
  writeFileSync(join(outdir, 'bake-worker.js'), worker);
  writeFileSync(join(outdir, 'player.js'), player);
  writeFileSync(join(outdir, 'index.html'), embedDistrict(embedLead(html,lead),district));
}
