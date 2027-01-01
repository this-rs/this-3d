// The same source and camera through four independent native cooks.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const [root, option, ...extra] = process.argv.slice(2);
assert(root && !extra.length && (option === undefined || option === '--source-only'));
const read = (variant, file) => readFileSync(join(root, variant, file));
const json = (v, f) => JSON.parse(read(v, f));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const variants = ['empty', 'fitted', 'resolved', 'planned'];
const source = json('empty', 'source.json');
const empty = json('empty', 'scene.json');
const proposal = json('fitted', 'furnishing.json');
const design = json('resolved', 'furnishing.json');
const planned = json('planned', 'furnishing.json');
const engine = 'this-inert-generator::cdcl_open';
assert.equal(source.parcel_id, 'nadir/1/front/15/16383/16384/13721/waterfront/1/2/1');
assert(source.levels.length === 1 && source.top_ceiling_mm > 0);
assert(proposal.program === 'cafe' && proposal.fixtures.length >= 20 && proposal.groups.length >= 7 && proposal.clearances.length >= 6);
for (const k of ['fixtures', 'groups', 'clearances']) assert.deepEqual(proposal[k], design[k], k);
const tables = proposal.groups.filter(id => id.startsWith('table-'));
const chairs = proposal.groups.filter(id => id.startsWith('chair-'));
assert(tables.length === 4 && chairs.length === 8);
assert(planned.design.engine === engine && planned.design.variables > 0 && planned.design.clauses > 0);
assert(planned.design.aisle_width_mm >= 1400 && planned.clearances.length >= 6);
assert.deepEqual(planned.groups, design.groups);
assert.notDeepEqual(planned.fixtures, design.fixtures);
assert(!read('planned','place.clus').equals(read('resolved','place.clus')));

for (const plan of [design, planned]) {
  assert.equal(plan.program, 'cafe');
  assert.equal(plan.chair_box_fixtures_are_allocations_only, true);
  assert.deepEqual(plan.resolved_chairs.map(c => c.group), chairs);
  assert.deepEqual(plan.chair_pairs.map(p => p.table), tables);
  for (const [k, pair] of plan.chair_pairs.entries()) {
    const id = pair.table.slice('table-'.length), members = plan.resolved_chairs.slice(2*k, 2*k+2);
    assert.deepEqual(pair.groups, ['chair-'+id+'b', 'chair-'+id+'f']);
    assert.deepEqual(members.map(c => c.group), pair.groups);
    assert(pair.engine === engine && pair.axes === 20 && pair.variables === 94 && pair.clauses === 1490 && pair.metrics.steps > 0);
    for (const c of members) {
      assert(c.solver.engine === engine && c.solver.variables > 0 && c.solver.clauses > 0);
      assert.deepEqual(c.solver.metrics, {$ref:'#/chair_pairs/'+k+'/metrics'});
      assert(pair.common_seat_height_mm === 440 && c.solver.dimensions_mm.seat_height === pair.common_seat_height_mm);
      assert(c.parts.length === 9 && c.parts.reduce((n,p) => n+p.triangles, 0) === 13420);
    }
  }
}
// Changes to allocation preserve all the native part and UV receipts.
const parts = plan => plan.resolved_chairs.map(({group, solver, parts}) => ({group, solver, parts}));
assert.deepEqual(parts(planned), parts(design));
const pictured = scene => scene.matters.filter(m => Number.isSafeInteger(m.picture) && m.picture >= 0).length;
for (const variant of variants) {
  const scene = json(variant,'scene.json');
  assert.deepEqual(json(variant,'source.json'), source);
  for (const k of ['views','lamps','light','width','height']) assert.deepEqual(scene[k], empty[k], k);
  if (variant !== 'empty') assert(pictured(scene) >= pictured(empty)+2);
  assert.equal(scene.views.length, 48);
  assert(scene.views.every((v,i) => v.calm === (i===0) && v.bounced && v.whole && v.steady && v.reflections));
  assert(scene.lamps.length === 1 && !scene.lamps[0].direction);
  assert.equal(scene.light.environment.toneMapping, 'photograph-hdr');
  assert.equal(scene.light.environment.sky.mode, 'gradient');
}
if (option === '--source-only') {
  console.log('Four native source variants verified. Render checks pending.');
  process.exit(0);
}

function photometry(variant, last, i) {
  const photo = last.photometry;
  assert.equal(photo.kind, 'native-photograph-readback-v1');
  assert.equal(photo.frame, i);
  assert.equal(photo.sceneSHA256, sha(read(variant,'scene.json')));
  for (const [kind, size] of [['eye',921632],['view',384],['depth',4*empty.width*empty.height],
                               ['light',8*empty.width*empty.height],['steady',8*empty.width*empty.height]]) {
    const file = i+'.'+kind+'.bin', part = photo.parts[kind];
    const raw = read(variant,'seen/'+file);
    assert.equal(part.file,file);
    assert.equal(part.bytes,size);
    assert.equal(raw.length,size);
    assert.equal(sha(raw),part.sha256);
  }
  const view = read(variant,'seen/'+i+'.view.bin');
  assert.equal(view.readUInt32LE(68*4),1);
  assert.equal(view.readUInt32LE(70*4),7);
  const oracle = fileURLToPath(new URL('../crates/places/tests/fixtures/atelier/atelier-photometry-oracle.mjs', import.meta.url));
  // Discard the atelier-specific regions and keep the frame-wide replay.
  const {areas, ...proof} = JSON.parse(execFileSync(process.execPath, [oracle, '--capture',
    join(root,variant,'scene.json'),join(root,variant,'seen')]));
  assert(proof.sampleCount === 14400 && proof.maxError <= 2);
  assert.equal(proof.displayReplay, 'extended-agx-bounded-odds-v1');
  assert.deepEqual(proof.phaseGains.map(p => [p.phase, p.long]), [[15,16],[31,32],[47,48]]);
  // scene.json references local names, shared even when the cooked geometry differs.
  proof.files = Object.fromEntries(['place.clus','place.pics','furnishing.json','seen/'+i+'.seen','seen/'+i+'.rgba']
    .map(name => [name,sha(read(variant,name))]));
  writeFileSync(join(root,variant,'display.json'), JSON.stringify(proof,null,2)+'\n');
}

let previous;
for (const variant of variants) {
  const report = json(variant,'seen/told.json');
  assert(/Apple.*Metal/i.test(report.name) && !/software|swiftshader|llvmpipe/i.test(report.name), report.name);
  assert.equal(report.views.length, empty.views.length);
  const last = report.views.at(-1), i = report.views.length - 1;
  const counts = (a,size) => Array.isArray(a) && a.length === size && a.every(n => Number.isSafeInteger(n) && n >= 0);
  const positive = a => counts(a,2) && a[0]+a[1] > 0;
  assert.deepEqual(last.short, []);
  assert(last.waiting === 0 && positive(last.visible) && positive(last.triangles));
  assert(counts(last.pictures,3) && last.pictures[0] > 0 && last.pictures.slice(1).every(n => n===0));
  const bytes = read(variant,'seen/'+i+'.rgba');
  const seen = read(variant,'seen/'+i+'.seen');
  assert.equal(bytes.length,4*empty.width*empty.height);
  assert.equal(seen.length,3*bytes.length);
  if (previous) assert(!previous.equals(bytes),'Visually unchanged '+variant);
  previous = bytes;
  let min=255, max=0, openings=0, black=0;
  for (let at=0; at<bytes.length; at+=4) {
    for (let k=0; k<3; k++) {
      min = Math.min(min,bytes[at+k]);
      max = Math.max(max,bytes[at+k]);
    }
    if (seen.readUInt32LE(3*at) !== 0xffffffff) continue;
    assert(seen.readUInt32LE(3*at+4) === 0xffffffff && seen.readUInt32LE(3*at+8) === 0xffffffff);
    openings++;
    if (Math.max(bytes[at],bytes[at+1],bytes[at+2]) < 8) black++;
  }
  assert(max-min >= 8 && openings > 0 && openings < bytes.length/4 && black === 0);
  if (variant === 'resolved' || variant === 'planned') photometry(variant,last,i);
  console.log({variant,adapter:report.name,last,range:[min,max],openings,black});
}
