import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {ShaderLib} from 'three';
import {airText, airUrl, catalogue, raysText, raysUrl, scenesText, scenesUrl} from '../examples/same-picture/generate.mjs';
import {PATTERNS, UNIT, WIDTH, frames} from '../examples/same-picture/scenes.mjs';
import {ASIDE, judge, limitsOf, moved, unpack} from '../examples/same-picture/witness.mjs';
import {createSceneMaterial, createSceneShadowMaterial} from '../src/scene-material.js';
import {EFFECT_COMMON, EFFECT_FIELDS, EFFECT_LIMITS} from '../src/scene-effects-schema.js';
import {ENVIRONMENT_FIELDS, FOG_MODES, POST_EFFECTS, POST_FIELDS, SHADOW_FIELDS, SKY_MODES, TONE_MAPPINGS} from '../src/scene-environment-schema.js';
import {LIGHT_KINDS, SCENE_FIELDS, validateSceneV2} from '../src/scene-schema.js';

const read = url => JSON.parse(readFileSync(url, 'utf8'));
const table = read(new URL('../../crates/optics/src/scene-table.json', import.meta.url)), tracer = read(new URL('../../crates/optics/tests/fixtures/same-picture-tracer.json', import.meta.url));

test('the stored scenes are the ones the generator writes, and they say everything that a document can say of a surface', async () => {
  const assetCatalog = await catalogue();
  for (const [url, text] of [[scenesUrl, scenesText()], [airUrl, airText()], [raysUrl, await raysText()]]) assert.equal(readFileSync(url, 'utf8'), text, 'run node web/examples/same-picture/generate.mjs');
  const said = frames(), materials = said.flatMap(({scene}) => scene.materials), textures = said.flatMap(({scene}) => scene.textures ?? []).map(({procedural}) => procedural);
  for (const {scene} of said) validateSceneV2(scene, {assetCatalog});
  assert.deepEqual(said.map(({name}) => name), tracer.frames.map(({name}) => name));
  const used = list => new Set(list.flatMap(Object.keys)), unsaid = (group, list) => table.fields[group].split(' ').filter(field => !used(list).has(field));
  assert.deepEqual([unsaid('material', materials), unsaid('texture', said.flatMap(({scene}) => scene.textures ?? [])), unsaid('procedural', [...textures, ...PATTERNS])], [[], [], []]);
  for (const list of [textures, PATTERNS]) assert.deepEqual([...new Set(list.map(({type}) => type))].sort(), Object.keys(table.procedural.types).sort());
  assert.deepEqual([...new Set(materials.map(({alphaMode = 'opaque'}) => alphaMode))].sort(), ['blend', 'mask', 'opaque']);
  // Every solid that can wear a texture does, and is seen from two sides.
  const worn = said.filter(({name}) => name.startsWith('wrapped')).map(({scene}) => scene.nodes.map(({primitive}) => primitive.kind));
  assert.deepEqual(worn, [0, 1].map(() => Object.keys(table.primitives).filter(kind => kind !== 'arrow').sort((a, b) => worn[0].indexOf(a) - worn[0].indexOf(b))));
});

test('they say everything that a document can say of what is around its surfaces, and a field without a scene is told', () => {
  const airs = frames().map(({scene}) => scene.environment).filter(Boolean), blocks = {environment: airs, ...Object.fromEntries(['sky', 'fog', 'environmentLighting'].map(name => [name, airs.map(air => air[name]).filter(Boolean)]))};
  assert.deepEqual(Object.keys(ENVIRONMENT_FIELDS), Object.keys(blocks));
  const unsaid = Object.entries(ENVIRONMENT_FIELDS).flatMap(([name, fields]) => fields.split(' ').filter(field => !blocks[name].some(block => block[field] !== undefined)));
  // Both draw a fog that thins out upwards as one that does not.
  assert.deepEqual(unsaid, ['heightFalloff']);
  const unseen = (all, name, field, usual) => all.filter(value => !blocks[name].some(block => (block[field] ?? usual) === value));
  assert.deepEqual([unseen(SKY_MODES, 'sky', 'mode', 'gradient'), unseen(TONE_MAPPINGS, 'environment', 'toneMapping', 'none'), unseen(FOG_MODES, 'fog', 'mode'), unseen(['sky'], 'environmentLighting', 'source')], [[], [], ['none', 'exp', 'height'], []]);
});

test('they say everything that a document can say of what comes after its picture', () => {
  const posts = frames().map(({scene}) => scene.post).filter(Boolean);
  assert.deepEqual(Object.keys(POST_FIELDS).sort(), [...POST_EFFECTS].sort());
  assert.deepEqual(Object.entries(POST_FIELDS).flatMap(([name, fields]) => fields.split(' ').filter(field => !posts.some(post => post[name]?.[field] !== undefined)).map(field => `${name}.${field}`)), []);
  // Each by itself, so that none hides what another does, and all of them at once.
  const many = posts.map(post => Object.keys(post).length);
  assert.ok(Math.max(...many) === POST_EFFECTS.length && POST_EFFECTS.every(name => posts.some(post => post[name] && Object.keys(post).length <= 2)));
});

test('they say everything else that a document can say: a field added to the format without a scene here is told', () => {
  const scenes = frames().map(({scene}) => scene), all = name => scenes.map(scene => scene[name]).filter(Boolean), cameras = all('camera'), lights = all('lights').flat(), shadows = lights.map(light => light.shadow).filter(Boolean), nodes = all('nodes').flat(), effects = all('effects').flat();
  /** The fields that none of these has, but for those that are looked at elsewhere or that no picture shows. */
  const unsaid = (name, fields, blocks, apart = {}) => fields.filter(field => { const said = blocks.some(block => block[field] !== undefined); assert.ok(!said || !apart[field], `${name}.${field} has a scene`); return !said && !apart[field]; }).map(field => `${name}.${field}`);
  const split = text => text.split(' '), meshes = nodes.map(node => node.mesh).filter(Boolean);
  assert.deepEqual([
    ...unsaid('scene', split(SCENE_FIELDS.scene), scenes),
    ...unsaid('camera', split(SCENE_FIELDS.camera), cameras),
    ...unsaid('light', split(SCENE_FIELDS.light), lights),
    ...unsaid('light.shadow', split(SHADOW_FIELDS), shadows, {caustics: 'web/examples/liquid-light'}),
    ...unsaid('node', split(table.fields.node), nodes, {label: 'words that a page lays over its picture'}),
    ...unsaid('instance', split(table.fields.instance), nodes.flatMap(node => node.instances ?? [])),
    ...unsaid('mesh', split(table.fields.mesh), meshes),
    ...Object.entries(table.primitives).flatMap(([kind, fields]) => unsaid(kind, fields, nodes.map(node => node.primitive).filter(primitive => primitive?.kind === kind))),
    ...Object.entries(EFFECT_FIELDS).flatMap(([kind, fields]) => unsaid(kind, Object.keys(fields), effects.filter(effect => effect.kind === kind), kind === 'billboards' ? {text: 'letters are the page\'s alone'} : {})),
    ...unsaid('effect', EFFECT_COMMON, effects), ...unsaid('effectLimits', EFFECT_LIMITS, all('effectLimits')),
  ], []);
  // And what each may be told as.
  const unseen = (all, values) => all.filter(value => !values.includes(value));
  assert.deepEqual([unseen(['perspective', 'orthographic'], cameras.map(({kind = 'perspective'}) => kind)), unseen(LIGHT_KINDS, lights.map(({kind}) => kind)), unseen(['ccw', 'cw'], meshes.map(({winding = 'ccw'}) => winding)), unseen([true, false], nodes.map(({visible = true}) => visible)), unseen([true, false], effects.map(({enabled = true}) => enabled))], [[], [], [], [], []]);
});

test('the measure of a picture against another: what the tracer drew passes, a pixel aside or a byte too many does not', () => {
  for (const stored of tracer.frames) for (const way of ['screen', 'traced', 'view']) {
    const traced = unpack(stored, UNIT), limits = limitsOf(187, stored.name, way), told = judge(traced, traced.colour, limits);
    assert.deepEqual([told.beyond.length, told.stray.length, told.middle], [0, 0, 0], stored.name);
    assert.equal(told.pixels + told.edges, traced.ids.length);
    const brighter = traced.colour.map(value => value + limits.strict + 1);
    assert.ok(judge(traced, moved(traced.colour, WIDTH), limits).beyond.length > ASIDE * traced.ids.length, stored.name + ', a column and a row aside');
    // Where a step to the side shows the same thing, a byte beyond the limit is one too many.
    assert.ok(judge(traced, brighter, limits).beyond.length >= told.exact, stored.name + ', too bright');
  }
  // Before its version 186 Three drew by another law: its limits are wider, and said apart.
  assert.ok(limitsOf(183, 'matters').strict > 10 * limitsOf(187, 'matters').strict && limitsOf(183, 'cut').strict > limitsOf(187, 'cut').strict);
  // The law of rays is the tracer's, whatever its version, and a view has no triangle in the place of a round side.
  for (const way of ['traced', 'view']) assert.deepEqual(limitsOf(183, 'matters', way), limitsOf(187, 'matters', way));
  assert.ok(limitsOf(187, 'matters', 'traced').strict < limitsOf(187, 'matters').strict && limitsOf(187, 'matters', 'view').edge < limitsOf(187, 'matters', 'traced').edge);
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
