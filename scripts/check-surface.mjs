// What the package gives by name, held to what was written down: each public entry with the names and the types that it declares,
// and each format with its version. More of it is written down and that is all. What is taken away, renamed, or a format that
// goes on to another version, has to be said in CHANGELOG.md first, among what is not released yet.
//
//   node scripts/check-surface.mjs            # the tree gives what docs/public-surface.json says
//   node scripts/check-surface.mjs --write    # writes it down again, unless something went that nobody was told of
import {existsSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const SURFACE = 'this.surface/1';
const FORMAT = /'((?:this(?:-3d)?|metagochi)\.[a-z0-9][a-z0-9.-]*\/\d+)'/g;
/** The names that a declaration file gives, those of the files that it passes on included. `read(path)` gives a text. */
export function declared(path, read, seen = new Set()) {
  if (seen.has(path)) return {names: new Set(), types: new Set()};
  seen.add(path);
  const text = read(path).replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, ''), names = new Set(), types = new Set(), near = file => join(dirname(path), file).replace(/\.m?js$/, '.d.ts');
  for (const [, name] of text.matchAll(/^export (?:declare )?(?:async )?(?:function|const|let|class|enum) (\w+)/gm)) names.add(name);
  for (const [, name] of text.matchAll(/^export (?:declare )?(?:type|interface) (\w+)/gm)) types.add(name);
  for (const [, all, list, from] of text.matchAll(/^export (type )?\{([^}]*)\}(?: from '([^']+)')?/gm)) {
    const other = from?.startsWith('.') ? declared(near(from), read, new Set(seen)) : null;
    for (const item of list.split(',').map(item => item.trim()).filter(Boolean)) {
      const [, only, name, as] = item.match(/^(type )?(\w+)(?: as (\w+))?$/); (all || only || other?.types.has(name) ? types : names).add(as ?? name);
    }
  }
  for (const [, from] of text.matchAll(/^export \* from '(\.[^']+)'/gm)) { const other = declared(near(from), read, seen); for (const name of other.names) names.add(name); for (const name of other.types) types.add(name); }
  return {names, types};
}
/** Every entry, by the file that declares it, and every format that the packed code writes or reads. */
export function surfaceOf({exports, version, read, sources}) {
  const entries = Object.fromEntries(Object.entries(exports).sort(([a], [b]) => a < b ? -1 : 1).map(([entry, conditions]) => {
    const {names, types} = declared((conditions.types ?? conditions.node?.types).replace(/^\.\//, ''), read); return [entry, {names: [...names].sort(), types: [...types].sort()}];
  }));
  return {schema: SURFACE, version, entries, formats: [...new Set(sources.flatMap(path => [...read(path).matchAll(FORMAT)].map(([, format]) => format)))].sort()};
}
/** What is new and what is gone, each as `./entry name` or as the format itself. */
export function changes(before, now) {
  const list = ({entries, formats}) => new Set([...Object.entries(entries).flatMap(([entry, {names, types}]) => [entry, ...names.map(name => `${entry} ${name}`), ...types.map(name => `${entry} ${name}`)]), ...formats]), [a, b] = [list(before), list(now)];
  return {added: [...b].filter(one => !a.has(one)), gone: [...a].filter(one => !b.has(one))};
}
/** Of what is gone, that which the part of the changelog that is not released yet does not name: `name`, or `./entry` for all of one. */
export function untold(gone, changelog) {
  const [, part = ''] = changelog.match(/^## Unreleased$([^]*?)(?=^## |(?![^]))/m) ?? [], told = new Set([...part.matchAll(/`([^`]+)`/g)].map(([, name]) => name));
  return gone.filter(one => !one.split(' ').some(name => told.has(name)));
}

export function tree(root = fileURLToPath(new URL('../', import.meta.url))) {
  const read = path => readFileSync(join(root, path), 'utf8'), {exports, version, files} = JSON.parse(read('package.json'));
  const walk = path => readdirSync(join(root, path), {withFileTypes: true}).flatMap(one => one.isDirectory() ? walk(`${path}/${one.name}`) : /\.m?js$/.test(one.name) ? [`${path}/${one.name}`] : []);
  return {root, exports, version, read, sources: files.filter(path => !path.endsWith('examples') && existsSync(join(root, path))).flatMap(walk)};
}
/** Refuses a tree that is not what was written, or a changelog without the version that the package has. */
export function verifySurface({stored, now, changelog, write = false}) {
  const {added, gone} = changes(stored, now), silent = untold(gone, changelog), few = list => list.slice(0, 8).join(', ') + (list.length > 8 ? ` and ${list.length - 8} more` : '');
  if (!changelog.includes(`\n## ${now.version}`)) throw new Error(`surface: CHANGELOG.md says nothing of version ${now.version}`);
  if (silent.length) throw new Error('surface: gone, and CHANGELOG.md does not say so among what is not released: ' + few(silent));
  if (!write && (added.length || gone.length || stored.version !== now.version)) throw new Error(`surface: docs/public-surface.json is not of this tree${added.length ? ', new: ' + few(added) : ''}${gone.length ? ', gone: ' + few(gone) : ''}: run with --write`);
  return {entries: Object.keys(now.entries).length, names: Object.values(now.entries).reduce((sum, {names}) => sum + names.length, 0), types: Object.values(now.entries).reduce((sum, {types}) => sum + types.length, 0), formats: now.formats.length, ...(write ? {added: added.length, gone: gone.length} : {})};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const here = tree(), file = join(here.root, 'docs/public-surface.json'), now = surfaceOf(here), write = process.argv.includes('--write'), stored = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {version: null, entries: {}, formats: []};
    const told = verifySurface({stored, now, changelog: here.read('CHANGELOG.md'), write});
    if (write) writeFileSync(file, `{\n "schema": ${JSON.stringify(now.schema)},\n "version": ${JSON.stringify(now.version)},\n "entries": {\n${Object.entries(now.entries).map(([entry, row]) => `  ${JSON.stringify(entry)}: ${JSON.stringify(row)}`).join(',\n')}\n },\n "formats": ${JSON.stringify(now.formats)}\n}\n`);
    console.log(JSON.stringify(told));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
