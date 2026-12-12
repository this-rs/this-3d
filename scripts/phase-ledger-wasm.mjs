// Execute the test-only Rust module, not JS implementations of its exports.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [module, inputDir, outputDir] = process.argv.slice(2);
const { instance } = await WebAssembly.instantiate(readFileSync(module));
const { reserve_input, evaluate_input, result_ptr, memory } = instance.exports;
const files = readdirSync(inputDir);
assert.ok(files.length);
for (const name of files) {
  const input = readFileSync(join(inputDir, name));
  const ptr = reserve_input(input.length / 8);
  new Uint8Array(memory.buffer, ptr, input.length).set(input);
  const bytes = 8 * evaluate_input();
  writeFileSync(join(outputDir, name), new Uint8Array(memory.buffer, result_ptr(), bytes));
}
console.log("Executed Rust WASM:", files.length, "packets");
