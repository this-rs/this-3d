// The same picture from both engines (examples/same-picture/witness.mjs) in the real browsers of this machine: what a page
// draws of each scene against what the Rust tracer drew of it.
//
//   node scripts/same-picture-browser.mjs [blink] [gecko] [webkit] [--gpu] [--only=wrapped,cut] [--ways=screen,traced,view] [--cost]
//
// `--gpu` refuses a software rasteriser. `--cost` adds what a frame costs by each way, on the machine that it names.
import {inlined} from '../examples/same-picture/assets.mjs';
import {changed, measured} from '../examples/same-picture/scenes.mjs';
import {samePictureCost, samePictureWitness} from '../examples/same-picture/witness.mjs';
import {machine} from '../support/machine.mjs';
import {asked, openStage, reference} from './support/stage.mjs';

const references = {scenes: reference('same-picture-scenes.json'), tracer: reference('same-picture-tracer.json'), changed: changed(), inlined: inlined()}, {engines, only, gpu} = asked();
const ways = process.argv.find(name => name.startsWith('--ways='))?.slice(7).split(',');
for (const engine of engines) {
  const stage = await openStage(engine, {gpu});
  try {
    console.log(JSON.stringify({browser: stage.version, platform: `${process.platform} ${process.arch}`, ...await samePictureWitness(stage.call, references, {only, ways, gpu})}));
    if (process.argv.includes('--cost')) console.log(JSON.stringify({browser: stage.version, machine: machine(), ...await samePictureCost(stage.call, {scenes: references.scenes, measured: measured()}, gpu ? {} : {frames: 3, size: [320, 180]})}));
    console.log(`Same picture browser check: OK (${stage.version})`);
  } finally { await stage.close(); }
}
process.exit(0);
