// Reproducible negative controls. Each entry of controlled-defects.json puts
// one deliberate defect into a source file, runs the witness tests that are
// supposed to notice, and requires them to fail. The file is restored whatever
// happens. A defect nobody notices, or one whose `find` text is gone, fails
// this script.
//
//   node scripts/check-controlled-defects.mjs [--issue 168 | --but-issue 390] [--id geo-...] [--part 1/6]
//
// Those of an issue whose witnesses need more than a machine of CI has by itself are run by the job that has it, and left out by the
// other. One after the other they take an hour and a half: `--part` gives each of several machines its share.
import {spawnSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(readFileSync(new URL('controlled-defects.json', import.meta.url), 'utf8'));

export function validate(defects) {
  const seen = new Set();
  for (const defect of defects) {
    const {id, issue, why, file, find, replace, tests, command, fails} = defect;
    const text = value => typeof value === 'string' && value.length > 0;
    if (!text(id) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) || seen.has(id)) throw new TypeError('defect ID missing, malformed or repeated: ' + id);
    seen.add(id);
    if (!Number.isInteger(issue) || !text(why) || !text(file) || !text(find) || typeof replace !== 'string' || find === replace)
      throw new TypeError(id + ': issue, why, file, find and a different replace are required');
    // The witness is either node tests, whose failed names are read, or one command run from web/, whose output is read.
    const list = value => Array.isArray(value) && value.length > 0 && value.every(text);
    if ((tests === undefined) === (command === undefined) || !list(tests ?? command) || !list(fails))
      throw new TypeError(id + ': exactly one of tests and command, and fails, are non-empty lists');
    if (Object.keys(defect).some(key => !['id', 'issue', 'why', 'file', 'find', 'replace', 'tests', 'command', 'fails'].includes(key)))
      throw new TypeError(id + ': unknown field');
  }
  return defects;
}

// Names of the top-level tests that failed, from node's TAP output.
export const failed = output => [...output.matchAll(/^not ok \d+ - (.*)$/gm)].map(match => match[1]);

// What is run here is broken on purpose: it is a witness of nothing (`witness.mjs`). And it is run as from a shell, whoever asks.
const ALONE = {...process.env, NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: undefined, WITNESSES: undefined, CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUNNER: undefined};
function runWitness({tests, command}, only) {
  if (tests) return runTests(tests, only);
  const done = spawnSync(command[0] === 'node' ? process.execPath : command[0], command.slice(1), {cwd: root + 'web', encoding: 'utf8', timeout: 300_000, env: ALONE});
  if (done.error) throw done.error;
  // A command has no test names: `fails` is looked for in what it printed.
  return {status: done.status, failures: [(done.stdout ?? '') + (done.stderr ?? '')]};
}
// Without a defect every test of the files is run; with one, those that are to
// fail. A name that no test has any more fails nothing, and is told as such.
function runTests(tests, only = []) {
  const named = only.map(name => '--test-name-pattern=' + name.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'));
  // The reporter is named: the default differs between Node versions when the output is not a terminal.
  // And run as from a shell: called from a test, node would skip the files.
  // A defect may leave its witness waiting for ever, which is a failure like another; without one, only the whole is limited.
  const limits = only.length ? ['--test-timeout=60000', '--test-force-exit'] : [];
  const done = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...limits, ...named, ...tests], {cwd: root + 'web', encoding: 'utf8', timeout: 300_000, env: ALONE});
  if (done.error) throw done.error;
  return {status: done.status, failures: failed(done.stdout ?? '')};
}

/**
 * What the part `which` of `many` runs, from one on: a witness goes to one part with all of its defects, for it is run once without
 * any. A command takes some ten times as long as a file of tests, and what cargo builds twice that. The heaviest go first, each to
 * the part that has the least to do.
 */
export function shared(defects, which, many) {
  if (!Number.isInteger(many) || many < 1 || !Number.isInteger(which) || which < 1 || which > many) throw new TypeError(`no part ${which} of ${many}`);
  const witnesses = new Map(), parts = Array.from({length: many}, () => ({load: 0, defects: new Set()}));
  for (const defect of defects) {
    const key = (defect.tests ?? defect.command).join(' ');
    if (!witnesses.has(key)) witnesses.set(key, {key, defects: [], each: defect.tests ? 1 : key.includes('cargo') ? 20 : 8});
    witnesses.get(key).defects.push(defect);
  }
  const load = ({defects, each}) => (defects.length + 1) * each;
  for (const witness of [...witnesses.values()].sort((a, b) => load(b) - load(a) || (a.key < b.key ? -1 : 1))) {
    const least = parts.reduce((a, b) => b.load < a.load ? b : a);
    least.load += load(witness);
    for (const defect of witness.defects) least.defects.add(defect);
  }
  return defects.filter(defect => parts[which - 1].defects.has(defect));
}

export function check(defects, {log = () => {}} = {}) {
  const baselines = new Map(), results = [];
  for (const defect of defects) {
    const key = (defect.tests ?? defect.command).join(' ');
    if (!baselines.has(key)) {
      const clean = runWitness(defect);
      if (clean.status !== 0) throw new Error('the witness fails before any defect: ' + key + ' → ' + clean.failures.join(' | ').slice(-2000));
      baselines.set(key, true);
    }
    const path = root + defect.file, original = readFileSync(path, 'utf8');
    const count = original.split(defect.find).length - 1;
    if (count !== 1) throw new Error(defect.id + ': `find` occurs ' + count + ' times in ' + defect.file + ' (expected once)');
    let outcome;
    try {
      writeFileSync(path, original.replace(defect.find, defect.replace));
      outcome = runWitness(defect, defect.fails);
    } finally {
      writeFileSync(path, original);
    }
    const missing = defect.fails.filter(name => !outcome.failures.some(failure => failure.includes(name)));
    const detected = outcome.status !== 0 && missing.length === 0;
    results.push({id: defect.id, issue: defect.issue, detected, failures: defect.tests ? outcome.failures : [], missing});
    log((detected ? 'detected  ' : 'SURVIVED  ') + '#' + defect.issue + ' ' + defect.id + (detected ? '' : ' — expected to fail: ' + missing.join(' | ')));
  }
  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const option = name => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
  const issue = option('--issue'), but = option('--but-issue'), id = option('--id'), part = option('--part')?.split('/').map(Number);
  const asked = validate(manifest.defects).filter(defect => (issue === undefined || defect.issue === Number(issue)) && defect.issue !== Number(but) && (id === undefined || defect.id === id));
  const selected = part ? shared(asked, ...part) : asked;
  if (!selected.length) { console.error('no controlled defect selected'); process.exit(1); }
  const results = check(selected, {log: line => console.log(line)});
  const survived = results.filter(result => !result.detected);
  console.log(JSON.stringify({defects: results.length, detected: results.length - survived.length, survived: survived.map(result => result.id)}));
  process.exit(survived.length ? 1 : 0);
}
