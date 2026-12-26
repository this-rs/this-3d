// A candidate, and two projects made for the purpose that take it and nothing else of this repository: one by the packed npm
// file, held by its digest in the lock, the other by Cargo, at the commit. Both run the scene that goes everywhere
// (docs/one-scene.md) and have to say the same numbers, to the bit. What is packed is what the commit has in it, and not what
// happens to lie in the working tree.
//
//   node scripts/check-candidate.mjs [--out=DIR]
//
// `--out` keeps the npm file and `candidate.json`. Nothing is published.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {gunzipSync, gzipSync} from 'node:zlib';

const root = fileURLToPath(new URL('../', import.meta.url)), out = process.argv.find(arg => arg.startsWith('--out='))?.slice(6), staging = mkdtempSync(join(tmpdir(), 'this-3d-candidate-')), check = (held, message) => { if (!held) throw new Error('candidate: ' + message); };
const tried = (command, args, cwd, env = {}) => spawnSync(command, args, {cwd, encoding: 'utf8', maxBuffer: 1 << 28, env: {...process.env, ...env}});
function run(command, args, cwd, env) { const {status, stdout, stderr, error} = tried(command, args, cwd, env); if (error || status !== 0) throw new Error(`${command} ${args.join(' ')}\n${stdout}${stderr}`, {cause: error}); return stdout; }
const git = (...args) => run('git', args, root).trim(), hash = (bytes, kind = 'sha256', as = 'hex') => createHash(kind).update(bytes).digest(as), folder = name => { const path = join(staging, name); mkdirSync(path, {recursive: true}); return path; };

try {
  const commit = git('rev-parse', 'HEAD'), tree = git('rev-parse', 'HEAD^{tree}');
  // The commit alone, as a repository of one: the same tree, to the digest, wherever its history is.
  const source = folder('source'), packed = join(staging, 'source.tar'), named = ['-c', 'user.name=candidate', '-c', 'user.email=candidate@example.invalid', '-c', 'core.autocrlf=false'];
  run('git', ['archive', '--format=tar', '-o', packed, commit], root); run('tar', ['-xf', packed, '-C', source]);
  run('git', ['init', '-q'], source); run('git', ['add', '-Af'], source); run('git', [...named, 'commit', '-q', '-m', `candidate ${commit}`], source);
  check(run('git', ['rev-parse', 'HEAD^{tree}'], source).trim() === tree, 'what was taken out of the commit is not its tree'); const rev = run('git', ['rev-parse', 'HEAD'], source).trim();

  // By npm.
  const by = folder('npm'), [{filename, version, entryCount}] = JSON.parse(run('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', by], source)), file = join(by, filename), bytes = readFileSync(file), integrity = 'sha512-' + hash(bytes, 'sha512', 'base64');
  writeFileSync(join(by, 'package.json'), JSON.stringify({name: 'by-npm', private: true, type: 'module', dependencies: {'@this-rs/3d': 'file:./' + filename}}));
  const quiet = ['--ignore-scripts', '--no-audit', '--no-fund', '--omit=peer', '--cache=' + folder('cache')];
  run('npm', ['install', ...quiet], by);
  const held = JSON.parse(readFileSync(join(by, 'package-lock.json'), 'utf8')).packages['node_modules/@this-rs/3d'];
  check(held.integrity === integrity && held.version === version, `the lock holds ${held.integrity}, and the file is ${integrity}`);
  rmSync(join(by, 'node_modules'), {recursive: true}); run('npm', ['ci', ...quiet], by);
  // One letter that changed on the way, in a file that is packed as well as before: the lock lets nothing in.
  const other = folder('tampered'); for (const name of ['package.json', 'package-lock.json']) copyFileSync(join(by, name), join(other, name));
  const changed = gunzipSync(bytes), at = changed.indexOf("'this.world/1'"); check(at > 0, 'there is no letter to change'); changed[at + 12] = '9'.charCodeAt(0); writeFileSync(join(other, filename), gzipSync(changed));
  const refused = tried('npm', ['ci', ...quiet.slice(0, -1), '--cache=' + folder('other-cache')], other); check(refused.status !== 0 && /EINTEGRITY/.test(refused.stderr) && !existsSync(join(other, 'node_modules/@this-rs/3d/package.json')), 'a file with another letter is taken: ' + refused.stderr.slice(0, 200));
  const installed = join(by, 'node_modules/@this-rs/3d'), scene = join(installed, 'web/examples/one-scene'), node = JSON.parse(run(process.execPath, [join(scene, 'host.mjs')], by));

  // By Cargo, at the commit.
  const cargo = folder('cargo'), from = `{ git = ${JSON.stringify(pathToFileURL(source).href)}, rev = "${rev}" }`, crates = ['this-3d-native-world', 'this-3d-optics'];
  writeFileSync(join(cargo, 'Cargo.toml'), `[package]\nname = "by-cargo"\nversion = "0.0.0"\nedition = "2024"\n\n[workspace]\n\n[dependencies]\n${crates.map(name => `${name} = ${from}`).join('\n')}\nserde_json = "1.0"\n`);
  mkdirSync(join(cargo, 'src')); copyFileSync(join(source, 'scripts/fixtures/consumers/candidate/main.rs'), join(cargo, 'src/main.rs')); copyFileSync(join(source, 'Cargo.lock'), join(cargo, 'Cargo.lock'));
  const rust = JSON.parse(run('cargo', ['run', '--quiet', '--', scene], cargo, {CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? join(cargo, 'target')}));
  const lock = readFileSync(join(cargo, 'Cargo.lock'), 'utf8'); for (const name of crates) check(new RegExp(`name = "${name}"\\nversion = "[^"]+"\\nsource = "git\\+[^"]*rev=${rev}#${rev}"`).test(lock), `the lock of Cargo does not hold ${name} at that commit`);

  const {firstDivergence} = await import(pathToFileURL(join(installed, 'web/authoring/world-inspect.js')).href), parts = firstDivergence(node.frames, rust.frames) ?? firstDivergence(node.rays, rust.rays);
  check(!parts, 'the two part: ' + JSON.stringify(parts)); check(node.frames.length === 240 && node.refused.untouched, 'the scene was not run');
  const members = JSON.parse(run('cargo', ['metadata', '--no-deps', '--format-version', '1'], source)).packages.map(({name, version}) => ({name, version})).sort((a, b) => a.name < b.name ? -1 : 1);
  const told = {schema: 'this.candidate/1', version, commit, tree, npm: {file: filename, bytes: bytes.length, files: entryCount, integrity, sha256: hash(bytes)}, crates: members, surface: hash(readFileSync(join(source, 'docs/public-surface.json'))), scene: {ticks: node.frames.length, numbers: hash(JSON.stringify([node.frames, node.rays]))}};
  if (out) { mkdirSync(resolve(out), {recursive: true}); copyFileSync(file, join(resolve(out), filename)); writeFileSync(join(resolve(out), 'candidate.json'), JSON.stringify(told, null, 1) + '\n'); }
  console.log(JSON.stringify(told, null, 1));
  console.log(`Candidate ${version} of ${commit.slice(0, 12)}: taken by npm and by Cargo, the same ${node.frames.length} ticks to the bit; one letter changed is refused.`);
} finally { rmSync(staging, {recursive: true, force: true}); }
