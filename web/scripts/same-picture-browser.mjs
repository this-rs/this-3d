// The same picture from both engines (examples/same-picture/witness.mjs) in the real browsers of this machine: what Three
// draws of each scene against what the Rust tracer drew of it.
//
//   node scripts/same-picture-browser.mjs [blink] [gecko] [webkit] [--gpu] [--only=wrapped,cut]
import {samePictureWitness} from '../examples/same-picture/witness.mjs';
import {asked, openStage, reference} from './support/stage.mjs';

const references = {scenes: reference('same-picture-scenes.json'), tracer: reference('same-picture-tracer.json')}, {engines, only, gpu} = asked();
for (const engine of engines) {
  const stage = await openStage(engine, {gpu});
  try {
    console.log(JSON.stringify({browser: stage.version, platform: `${process.platform} ${process.arch}`, ...await samePictureWitness(stage.call, references, {only, gpu})}));
    console.log(`Same picture browser check: OK (${stage.version})`);
  } finally { await stage.close(); }
}
process.exit(0);
