// What a compressed file saves, and what it costs to have the plain one back: the same models as this package reads them, through
// what any server does to a file it sends, packed by gltfpack (meshopt) and by Draco. The tools are not of this package:
//
//   npm install --prefix /tmp/codecs --ignore-scripts gltfpack@1.3.0 draco3dgltf@1.5.7
//   node scripts/compression-cost.mjs /tmp/codecs/node_modules
//
// Positions are rounded to 14 bits by both and normals to 8, which are the defaults of the first. Prints Markdown.
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync} from 'node:zlib';
import {expandGlb} from '../authoring/glb-expand.js';
import {cookStaticMeshGlb} from '../authoring/mesh-asset.js';
import {makeProfileRig} from '../examples/loaded-glb-profile/rig.mjs';
import {inspectLocalGlb} from '../src/asset-catalog.js';
import {machine} from '../support/machine.mjs';

const tools = resolve(process.argv[2] ?? ''), need = createRequire(join(tools, 'here.js')), staging = mkdtempSync(join(tmpdir(), 'this-3d-codecs-'));
const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1];
/** The middle one of fifteen, once it has been compiled. */
async function cost(work) { const took = []; for (let k = 0; k < 20; k++) { const since = performance.now(); await work(); if (k >= 5) took.push(performance.now() - since); } return middle(took); }

/** A ball in relief of `n` by `m` sides, the size of a head. */
function relief(n, m) {
  const positions = [], faces = [], far = (up, turn) => .2 * (1 + .12 * Math.sin(5 * turn) * Math.sin(up) ** 3 + .05 * Math.sin(17 * up) * Math.cos(9 * turn) * Math.sin(up)), at = (j, i) => 1 + (j - 1) * n + i % n;
  const point = (j, i) => { const [up, turn] = [Math.PI * j / m, 2 * Math.PI * i / n], r = far(up, turn); return [r * Math.sin(up) * Math.sin(turn), r * Math.cos(up), r * Math.sin(up) * Math.cos(turn)]; };
  positions.push(point(0, 0)); for (let j = 1; j < m; j++) for (let i = 0; i < n; i++) positions.push(point(j, i)); positions.push(point(m, 0));
  for (let i = 0; i < n; i++) { faces.push([0, at(1, i), at(1, i + 1)]); for (let j = 1; j < m - 1; j++) faces.push([at(j, i), at(j + 1, i), at(j + 1, i + 1)], [at(j, i), at(j + 1, i + 1), at(j, i + 1)]); faces.push([at(m - 1, i), positions.length - 1, at(m - 1, i + 1)]); }
  return cookStaticMeshGlb({positions, faces: faces.map(vertices => ({vertices}))});
}
const models = [['relief, no texture', relief(64, 99)], ['relief, no texture', relief(128, 197)], ['cloth of eight bones, a clip and a texture', (made => made.bytes ?? made)(makeProfileRig())]].map(([name, bytes]) => [name, Buffer.from(bytes)]);

/** What a file has in it, as arrays. */
function read(glb) {
  const long = glb.readUInt32LE(12), {accessors, bufferViews, meshes} = JSON.parse(glb.subarray(20, 20 + long)), {attributes, indices} = meshes[0].primitives[0];
  const list = (at, width, Kind) => { const {bufferView, byteOffset = 0, count} = accessors[at], from = 28 + long + (bufferViews[bufferView].byteOffset ?? 0) + byteOffset, bytes = glb.subarray(from, from + count * width * Kind.BYTES_PER_ELEMENT); return new Kind(Uint8Array.from(bytes).buffer); };
  return {points: list(attributes.POSITION, 3, Float32Array), normals: list(attributes.NORMAL, 3, Float32Array), triangles: Uint32Array.from(list(indices, 1, accessors[indices].componentType === 5125 ? Uint32Array : Uint16Array))};
}
const [encoder, decoder] = [await need('draco3dgltf').createEncoderModule({}), await need('draco3dgltf').createDecoderModule({})];
function byDraco({points, normals, triangles}) {
  const maker = new encoder.Encoder(), builder = new encoder.MeshBuilder(), mesh = new encoder.Mesh(), count = points.length / 3;
  builder.AddFacesToMesh(mesh, triangles.length / 3, triangles);
  builder.AddFloatAttributeToMesh(mesh, encoder.POSITION, count, 3, points); builder.AddFloatAttributeToMesh(mesh, encoder.NORMAL, count, 3, normals);
  maker.SetSpeedOptions(3, 3); maker.SetAttributeQuantization(encoder.POSITION, 14); maker.SetAttributeQuantization(encoder.NORMAL, 8); maker.SetEncodingMethod(encoder.MESH_EDGEBREAKER_ENCODING);
  const out = new encoder.DracoInt8Array(), size = maker.EncodeMeshToDracoBuffer(mesh, out), bytes = Int8Array.from({length: size}, (_, k) => out.GetValue(k));
  for (const thing of [out, mesh, builder, maker]) encoder.destroy(thing);
  return bytes;
}
function fromDraco(bytes) {
  const reader = new decoder.Decoder(), buffer = new decoder.DecoderBuffer(), mesh = new decoder.Mesh();
  buffer.Init(bytes, bytes.length); if (!reader.DecodeBufferToMesh(buffer, mesh).ok()) throw new Error('Draco');
  const take = (size, read) => { const at = decoder._malloc(size); try { read(at); return decoder.HEAPU8.slice(at, at + size); } finally { decoder._free(at); } }, points = mesh.num_points(), faces = mesh.num_faces();
  const got = [take(12 * faces, at => reader.GetTrianglesUInt32Array(mesh, 12 * faces, at)), ...[decoder.POSITION, decoder.NORMAL].map(kind => take(12 * points, at => reader.GetAttributeDataArrayForAllPoints(mesh, reader.GetAttribute(mesh, reader.GetAttributeId(mesh, kind)), decoder.DT_FLOAT32, 12 * points, at)))];
  for (const thing of [mesh, buffer, reader]) decoder.destroy(thing);
  return got;
}

const kB = bytes => (bytes / 1000).toFixed(bytes < 1e5 ? 1 : 0), ms = value => value.toFixed(value < 10 ? 1 : 0), here = machine();
console.log(`${here.cpu}, Node ${process.versions.node}\n\n| Model | Triangles | Plain | gzip | brotli | meshopt | meshopt, gzip | Draco | Unpacked by gzip, brotli | By this package, from meshopt | By Draco | Admitted, plain |\n| --- | ${Array(11).fill('---').join(' | ')} |`);
try {
  for (const [name, glb] of models) {
    const [source, packed] = ['plain.glb', 'packed.glb'].map(file => join(staging, file)); writeFileSync(source, glb);
    execFileSync(process.execPath, [join(tools, 'gltfpack/cli.js'), '-i', source, '-o', packed, '-cc', '-kn'], {stdio: 'pipe'});
    const {triangles} = inspectLocalGlb(glb), small = readFileSync(packed), {bytes: back} = await expandGlb(small), zipped = gzipSync(glb, {level: 9}), brotli = brotliCompressSync(glb), still = !name.includes('bones'), draco = still ? byDraco(read(glb)) : null;
    // What comes back is admitted, and has as many triangles.
    if (inspectLocalGlb(back).triangles !== triangles) throw new Error('triangles were lost');
    const times = [await cost(() => gunzipSync(zipped)), await cost(() => brotliDecompressSync(brotli)), await cost(() => expandGlb(small)), draco ? await cost(() => fromDraco(draco)) : null, await cost(() => inspectLocalGlb(glb))];
    console.log(`| ${name} | ${triangles.toLocaleString('en')} | ${kB(glb.length)} | ${kB(zipped.length)} | ${kB(brotli.length)} | ${kB(small.length)} | ${kB(gzipSync(small, {level: 9}).length)} | ${draco ? kB(draco.length) : '–'} | ${ms(times[0])}, ${ms(times[1])} | ${ms(times[2])} | ${draco ? ms(times[3]) : '–'} | ${ms(times[4])} |`);
  }
} finally { rmSync(staging, {recursive: true, force: true}); }
