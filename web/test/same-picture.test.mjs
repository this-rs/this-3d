import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {ShaderLib} from 'three';
import {scenesText, scenesUrl} from '../examples/same-picture/generate.mjs';
import {PATTERNS, UNIT, frames} from '../examples/same-picture/scenes.mjs';
import {judge, leastAside, limitsOf, unpack} from '../examples/same-picture/witness.mjs';
import {createSceneMaterial, createSceneShadowMaterial} from '../src/scene-material.js';
import {validateSceneV2} from '../src/scene-schema.js';

const read = url => JSON.parse(readFileSync(url, 'utf8'));
const table = read(new URL('../../crates/optics/src/scene-table.json', import.meta.url)), tracer = read(new URL('../../crates/optics/tests/fixtures/same-picture-tracer.json', import.meta.url));

test('the stored scenes are the ones the generator writes, and they say everything that a document can say of a surface', () => {
  assert.equal(readFileSync(scenesUrl, 'utf8'), scenesText(), 'run node web/examples/same-picture/generate.mjs');
  const said = frames(), materials = said.flatMap(({scene}) => scene.materials), textures = said.flatMap(({scene}) => scene.textures ?? []).map(({procedural}) => procedural);
  for (const {scene} of said) validateSceneV2(scene);
  assert.deepEqual(said.map(({name}) => name), tracer.frames.map(({name}) => name));
  // A clear body has its own scenes (`clear-bodies.md`): what a picture of it needs is not a field of its surface alone.
  const elsewhere = new Set(['ior', 'transmission', 'thickness', 'attenuationColor', 'attenuationDistance']), used = list => new Set(list.flatMap(Object.keys));
  const unsaid = (group, list) => table.fields[group].split(' ').filter(field => !elsewhere.has(field) && !used(list).has(field));
  assert.deepEqual([unsaid('material', materials), unsaid('texture', said.flatMap(({scene}) => scene.textures ?? [])), unsaid('procedural', [...textures, ...PATTERNS])], [[], [], []]);
  for (const list of [textures, PATTERNS]) assert.deepEqual([...new Set(list.map(({type}) => type))].sort(), Object.keys(table.procedural.types).sort());
  assert.deepEqual([...new Set(materials.map(({alphaMode}) => alphaMode))].sort(), ['blend', 'mask', undefined]);
  // Every solid that can wear a texture does, and is seen from two sides.
  const worn = said.filter(({name}) => name.startsWith('wrapped')).map(({scene}) => scene.nodes.map(({primitive}) => primitive.kind));
  assert.deepEqual(worn, [0, 1].map(() => Object.keys(table.primitives).filter(kind => kind !== 'arrow').sort((a, b) => worn[0].indexOf(a) - worn[0].indexOf(b))));
});

test('the measure of a picture against another: what the tracer drew passes, a pixel aside or a byte too many does not', () => {
  const slack = Object.fromEntries(frames().map(frame => [frame.name, frame.slack]));
  for (const stored of tracer.frames) {
    const traced = unpack(stored, UNIT), limits = limitsOf(187, stored.name), told = judge(traced, traced.colour, limits);
    assert.deepEqual([told.beyond.length, told.stray.length, told.middle], [0, 0, 0], stored.name);
    assert.equal(told.pixels + told.edges, traced.ids.length);
    const aside = traced.colour.map((_, at) => traced.colour[at + 3] ?? 0), brighter = traced.colour.map(value => value + limits.strict + 1), seen = traced.ids.filter(id => id).length;
    assert.ok(judge(traced, aside, limits).beyond.length > seen * leastAside(slack[stored.name]), stored.name + ', a pixel aside');
    // Where a step to the side shows the same thing, a byte beyond the limit is one too many.
    assert.ok(judge(traced, brighter, limits).beyond.length >= told.exact, stored.name + ', too bright');
  }
  // Before its version 186 Three drew by another law: its limits are wider, and said apart.
  assert.ok(limitsOf(183, 'matters').strict > 10 * limitsOf(187, 'matters').strict && limitsOf(183, 'cut').strict > limitsOf(187, 'cut').strict);
});

test('a projected material with holes casts the shadow of its holes, and no other needs a program of its own for it', () => {
  const plain = {id: 'm', baseColorTexture: 't'};
  for (const material of [plain, {...plain, mapping: 'triplanar'}, {...plain, alphaCutoff: .5}, {id: 'm', mapping: 'triplanar', roughnessTexture: 't', alphaCutoff: .5}]) assert.equal(createSceneShadowMaterial(material), undefined);
  const shade = createSceneShadowMaterial({...plain, mapping: 'triplanar', mappingScale: 2, alphaMode: 'mask', alphaCutoff: .5}), {vertexShader, fragmentShader} = ShaderLib.depth, shader = {uniforms: {}, vertexShader, fragmentShader};
  shade.onBeforeCompile(shader);
  assert.equal(shader.uniforms.tpScale.value, 2);
  assert.ok(shader.fragmentShader.includes('diffuseColor*=tpSample(map)') && shader.vertexShader.includes('vTpPos=position'));
  // It is not the program of the surface, which reads five textures.
  const surface = createSceneMaterial({...plain, mapping: 'triplanar', alphaCutoff: .5}, () => null);
  assert.notEqual(shade.customProgramCacheKey(), surface.customProgramCacheKey());
  surface.dispose(); shade.dispose();
});

test('the table of what a bounce loses, in the shader of the tracer, is the sum it stands for', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/gen-energy-table.mjs', import.meta.url)), '--check'], {stdio: 'pipe'});
});
