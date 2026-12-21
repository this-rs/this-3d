// node web/examples/render-contract/generate.mjs [--check]
import {readFileSync, writeFileSync} from 'node:fs';
import {fixture, serialize} from './reference.mjs';

const path = new URL('../../../crates/optics/tests/fixtures/perspective-motion.json', import.meta.url);
const text = serialize(fixture());
if (process.argv.includes('--check')) {
  if (readFileSync(path, 'utf8') !== text) {
    console.error('perspective-motion.json is stale: run node web/examples/render-contract/generate.mjs');
    process.exit(1);
  }
} else writeFileSync(path, text);
