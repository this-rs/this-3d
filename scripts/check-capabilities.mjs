// The support matrix: one line that a machine reads for each capability of the engine, and what holds it up.
//
//   node scripts/check-capabilities.mjs                   every line holds: its entries, its witnesses, its defects, its page
//   node scripts/check-capabilities.mjs --write           the same, and writes the table of docs/capabilities.md
//   node scripts/check-capabilities.mjs --installed DIR   in a project that installed the package, every entry has the names that it declares
//
// A line without a proof is refused, and so is one whose proof has never been seen to fail.
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const BACKENDS = Object.freeze(['node', 'browser', 'native', 'leptos']);
// Public and verified; shown by a test of its own, or by an example, and by nobody who installed it; not there; nobody looked.
export const LEVELS = Object.freeze(['verified', 'isolated', 'absent', 'untested']);
export const STABILITY = Object.freeze(['stable', 'bounded', 'experimental']);
const AXES = [6, 14, 15], TEXTS = ['takes', 'gives', 'limits', 'result'], FIELDS = ['id', 'axis', 'entries', 'crates', ...TEXTS, 'formats', 'stability', 'levels', 'witnesses', 'negative', 'consumers', 'doc'];
const bad = (row, message) => { throw new Error(`capabilities: ${row?.id ?? 'a line'}: ${message}`); };
const strings = list => Array.isArray(list) && list.every(item => typeof item === 'string' && item.length > 0) && new Set(list).size === list.length;

/** The file of an entry of the package, as `exports` gives it. */
export function fileOf(exports, entry) {
  let value = exports[entry];
  while (value && typeof value === 'object') value = value.import ?? value.node ?? value.default;
  return value?.replace(/^\.\//, '');
}

/** The modules that these files are made of, themselves among them, by what they import. */
export function madeOf(files, read) {
  const all = new Set(files);
  for (const file of all) for (const [, from] of (read(file) ?? '').matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) { const path = join(file, '..', from); if (read(path) !== null) all.add(path); }
  return all;
}

/**
 * Holds every line to the tree it speaks of. `tree` is `{exports, defects, crates, read, ran}`: the `exports` of the package, the
 * controlled defects, the crates by name, `read(path)` for the text of a file or null, and `ran`, the text of everything that CI runs.
 */
export function verifyCapabilities(document, {exports, defects, crates, read, ran}) {
  if (document?.schema !== 'this.capabilities/1' || !Array.isArray(document.capabilities) || !document.capabilities.length) bad(null, 'not a matrix this script reads');
  const ids = new Set(), told = new Set(), byId = new Map(defects.map(defect => [defect.id, defect]));
  for (const row of document.capabilities) {
    if (typeof row?.id !== 'string' || !/^[a-z0-9-]{3,40}$/.test(row.id) || ids.has(row.id)) bad(row, 'an identity of its own');
    ids.add(row.id);
    for (const field of Object.keys(row)) if (!FIELDS.includes(field)) bad(row, `${field} is not a field`);
    if (!AXES.includes(row.axis)) bad(row, 'belongs to no axis');
    for (const field of TEXTS) if (typeof row[field] !== 'string' || row[field].length < 8 || row[field].length > 300) bad(row, `${field} says nothing, or too much`);
    if (!STABILITY.includes(row.stability)) bad(row, 'how stable it is');
    for (const field of ['entries', 'crates', 'formats', 'negative', 'consumers']) if (!strings(row[field])) bad(row, `${field} is not a list of names`);
    if (!row.entries.length && !row.crates.length) bad(row, 'nothing to import it from');
    for (const entry of row.entries) { if (!fileOf(exports, entry)) bad(row, `${entry} is no entry of the package`); told.add(entry); }
    for (const crate of row.crates) if (!crates.includes(crate)) bad(row, `${crate} is no crate`);
    if (read(`docs/${row.doc}.md`) === null) bad(row, 'no page of its own');
    if (Object.keys(row.levels ?? {}).join() !== BACKENDS.join() || !Object.values(row.levels).every(level => LEVELS.includes(level))) bad(row, `a level for each of ${BACKENDS.join(', ')}`);
    const files = madeOf(row.entries.map(entry => fileOf(exports, entry)), read), seen = Object.entries(row.levels).filter(([, level]) => level === 'verified').map(([backend]) => backend);
    if (!seen.length) bad(row, 'verified nowhere');
    for (const backend of Object.keys(row.witnesses ?? {})) if (!['verified', 'isolated'].includes(row.levels[backend])) bad(row, `${backend} is ${row.levels[backend]} and has a witness`);
    for (const [backend, level] of Object.entries(row.levels)) {
      if (level !== 'verified' && level !== 'isolated') continue;
      const list = row.witnesses?.[backend];
      if (!Array.isArray(list) || !list.length) bad(row, `${backend} is ${level} and nothing shows it`);
      for (const {file, name, ...rest} of list) {
        const text = typeof file === 'string' ? read(file) : null;
        if (text === null || Object.keys(rest).length) bad(row, `${backend}: no witness ${file}`);
        if (typeof name !== 'string' || name.length < 6 || !text.includes(name)) bad(row, `${backend}: ${file} has nothing called “${name}”`);
        if (!ran(file)) bad(row, `${backend}: nobody runs ${file}`);
      }
    }
    // Whoever installed the package, or depends on the crate, is the one it is verified for.
    if ((row.levels.node === 'verified' || row.levels.browser === 'verified') && !row.consumers.length) bad(row, 'nobody who installed the package uses it');
    for (const consumer of row.consumers) {
      const text = read(consumer);
      if (text === null) bad(row, `no consumer ${consumer}`);
      if (!row.entries.some(entry => text.includes(`'@this-rs/3d${entry.slice(1)}'`)) && !row.crates.some(crate => text.includes(crate))) bad(row, `${consumer} does not use it`);
    }
    // A proof that cannot fail proves nothing: a defect that was put there on purpose, and that its witnesses saw.
    if (!row.negative.length) bad(row, 'nothing has been seen to make its witness fail');
    const tests = new Set(Object.values(row.witnesses).flat().map(({file}) => file.replace(/^web\//, '')));
    for (const id of row.negative) {
      const defect = byId.get(id);
      if (!defect) bad(row, `no defect ${id}`);
      const own = files.has(defect.file) || row.crates.some(crate => crate === 'this-3d' ? /^src\//.test(defect.file) : defect.file.startsWith(`crates/${crate.slice('this-3d-'.length)}/`));
      if (!own && ![...(defect.tests ?? []), ...(defect.command ?? [])].some(file => tests.has(file))) bad(row, `${id} is neither in it nor seen by its witnesses`);
    }
  }
  const silent = Object.keys(exports).filter(entry => !told.has(entry));
  if (silent.length) bad(null, `nothing is said of ${silent.join(', ')}`);
  const count = {}; for (const {levels} of document.capabilities) for (const [backend, level] of Object.entries(levels)) (count[backend] ??= {})[level] = (count[backend][level] ?? 0) + 1;
  return {capabilities: document.capabilities.length, entries: told.size, levels: count};
}

const cell = text => text.replaceAll('|', '\\|');
/** The same lines as tables, for who reads them. */
export function writeTable({capabilities}, exports) {
  const mark = {verified: '●', isolated: '◐', absent: '–', untested: '?'}, title = {15: 'Runtime, world and rendering (#15)', 14: 'Physics and fluids (#14)', 6: 'Assets (#6)'};
  return [15, 14, 6].flatMap(axis => [`### ${title[axis]}`, '', '| Capability | Takes → gives | Node | Browser | Rust | Leptos | Measured | Limits |', '| --- | --- | :-: | :-: | :-: | :-: | --- | --- |',
    ...capabilities.filter(row => row.axis === axis).map(({id, takes, gives, levels, result, limits, doc, entries, crates, stability, formats}) => `| [**${id}**](${doc}.md)<br>${[...entries.map(entry => `\`${entry}\``), ...crates.map(crate => `\`${crate}\``)].join(' ')}<br>${[stability, ...formats.map(format => `\`${format}\``)].join(', ')} | ${cell(takes)} → ${cell(gives)} | ${BACKENDS.map(backend => mark[levels[backend]]).join(' | ')} | ${cell(result)} | ${cell(limits)} |`), '']).join('\n');
}

/** In a project that installed the package: every entry opens, and has at run time the names that its declarations give. */
export async function verifyInstalled(project, exports) {
  const need = createRequire(join(resolve(project), 'package.json')), here = join(resolve(project), 'node_modules/@this-rs/3d'), three = (() => { try { need.resolve('three'); return true; } catch { return false; } })(), rows = [];
  for (const [entry, conditions] of Object.entries(exports)) {
    const file = fileOf(exports, entry), types = typeof conditions === 'object' ? conditions.types ?? conditions.node?.types : null;
    if (!existsSync(join(here, file))) throw new Error(`capabilities: ${entry} was not packed`);
    let module;
    try { module = await import(pathToFileURL(join(here, file)).href); }
    catch (error) { if (!three && /Cannot find package 'three'/.test(error.message)) { rows.push({entry, needs: 'three'}); continue; } throw error; }
    if (!types || !existsSync(join(here, types))) throw new Error(`capabilities: ${entry} is not declared`);
    const text = readFileSync(join(here, types), 'utf8'), names = [...text.matchAll(/^export (?:declare )?(?:async )?(?:function|const|let|class|enum) (\w+)/gm)].map(([, name]) => name);
    for (const name of names) if (!(name in module)) throw new Error(`capabilities: ${entry} declares ${name} and has none`);
    rows.push({entry, names: names.length});
  }
  return {entries: rows.length, opened: rows.filter(({needs}) => !needs).length, names: rows.reduce((sum, {names = 0}) => sum + names, 0), withoutThree: rows.filter(({needs}) => needs).map(({entry}) => entry)};
}

const root = fileURLToPath(new URL('../', import.meta.url));
/** This repository, as `verifyCapabilities` reads it. */
export function tree(at = root) {
  const text = path => { const file = join(at, path); return existsSync(file) ? readFileSync(file, 'utf8') : null; }, json = path => JSON.parse(text(path));
  const flows = ['ci', 'browser-engines', 'graphics-processor', 'consumer-contract', 'native-conformance', 'world', 'fluid3d'].map(name => text(`.github/workflows/${name}.yml`) ?? ''), scripts = json('web/package.json').scripts, all = [...flows, ...Object.values(scripts)].join('\n');
  const members = text('Cargo.toml').match(/members\s*=\s*\[([^\]]*)\]/)?.[1].match(/"([^"]+)"/g).map(name => name.slice(1, -1)) ?? [], named = path => text(path)?.match(/^name\s*=\s*"([^"]+)"/m)?.[1];
  const crates = ['Cargo.toml', ...members.map(member => member === '.' ? 'Cargo.toml' : `${member}/Cargo.toml`), 'crates/leptos/Cargo.toml'].map(named).filter(Boolean);
  return {exports: json('package.json').exports, defects: json('scripts/controlled-defects.json').defects, crates: [...new Set(crates)], read: text,
    // The tests of the web package run all together, those of a crate with it; a page is run by its name.
    ran: file => /^web\/test\/[^/]+\.test\.mjs$/.test(file) ? /npm test|node --test/.test(all) : /^(crates\/[^/]+\/)?(tests|src|examples)\//.test(file) || all.includes(file.split('/').at(-1))};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2), installed = args.includes('--installed') ? args[args.indexOf('--installed') + 1] : null;
  try {
    const here = tree();
    if (installed) console.log(JSON.stringify(await verifyInstalled(installed, here.exports)));
    else {
      const document = JSON.parse(readFileSync(join(root, 'docs/capabilities.json'), 'utf8')), told = verifyCapabilities(document, here), page = join(root, 'docs/capabilities.md'), text = readFileSync(page, 'utf8'), [head, , tail] = text.split(/<!-- (?:lines|end) -->/), next = `${head}<!-- lines -->\n\n${writeTable(document, here.exports)}\n<!-- end -->${tail}`;
      if (args.includes('--write')) writeFileSync(page, next); else if (next !== text) throw new Error('capabilities: docs/capabilities.md is not of these lines: run with --write');
      console.log(JSON.stringify(told));
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
