import {readFile} from 'node:fs/promises';
const filename=process.argv[2]??new URL('./target/wasm32-unknown-unknown/debug/terrain_budget_consumer.wasm',import.meta.url);
const {instance}=await WebAssembly.instantiate(await readFile(filename));
const seams=instance.exports.verify_terrain_budget();
if(seams!==612)throw new Error('WASM terrain contract failed: '+seams);
console.log('WASM public terrain consumer: 612 bit-exact border-vertex comparisons; byte budgets and release passed.');
const union=instance.exports.verify_terrain_union();
if(union!==952)throw new Error('WASM terrain union contract failed: '+union);
console.log('WASM public terrain union: 952 bit-exact border-vertex comparisons; shared admission and release passed.');
