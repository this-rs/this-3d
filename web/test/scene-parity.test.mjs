import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateSceneV2} from '../src/scene-schema.js';
import {SCENE_TABLE} from '../src/scene-table.js';
import {SCENE_PRIMITIVE_FIELDS} from '../src/scene-primitive-fields.js';
import {render} from '../scripts/gen-scene-table.mjs';
import {catalogue} from '../examples/same-picture/generate.mjs';

// The same documents are loaded by crates/optics/tests/scene_parity.rs.
const cases=JSON.parse(readFileSync(new URL('../../crates/optics/tests/fixtures/scene-parity.json',import.meta.url),'utf8'));
const table=new URL('../src/scene-table.js',import.meta.url);

test('every parity document gets the expected verdict from the web validator',async()=>{
  const assetCatalog=await catalogue();
  for(const c of cases){
    const options=c.assets?{assetCatalog}:{};
    if(c.web)validateSceneV2(structuredClone(c.doc),options);
    else throws(()=>validateSceneV2(structuredClone(c.doc),options),TypeError,c.name);
    // Without what it shows no document that has an asset is one.
    if(c.assets)throws(()=>validateSceneV2(structuredClone(c.doc)),TypeError,c.name);
  }
  ok(cases.filter(c=>c.assets).length>15);
});

test('the only web/optics disagreements are documented gaps, and every gap is a real one',()=>{
  for(const c of cases)equal(c.web===c.optics,c.gap===undefined,c.name);
  ok(cases.filter(c=>c.doc.camera?.kind==='orthographic').some(c=>c.optics),'orthographic is rendered by both');
});

test('the parity corpus covers every table field group, primitive and texture type',()=>{
  const text=JSON.stringify(cases.map(c=>c.doc));
  for(const kind of Object.keys(SCENE_PRIMITIVE_FIELDS))ok(text.includes('"kind":"'+kind+'"'),kind);
  for(const type of Object.keys(SCENE_TABLE.procedural.types))ok(text.includes('"type":"'+type+'"'),type);
  for(const field of [...SCENE_TABLE.fields.material.split(' '),...SCENE_TABLE.fields.node.split(' ')].filter(f=>f!=='id'))
    ok(text.includes('"'+field+'"'),field);
});

test('generated scene-table.js matches the JSON shared with the Rust parser',async()=>{
  equal((await import('node:fs')).readFileSync(table,'utf8'),render());
  deepEqual(SCENE_PRIMITIVE_FIELDS,SCENE_TABLE.primitives);
});
