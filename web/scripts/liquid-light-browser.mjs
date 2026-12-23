// The light of a liquid (examples/liquid-light/witness.mjs) in the real browsers of this machine, each at the end of its own
// driver, over what the engine mounts in a page (test/fixtures/render-contract.html).
//
//   node scripts/liquid-light-browser.mjs [blink] [gecko] [webkit] [--gpu] [--only=film,rough] [--cost]
//
// `--gpu` refuses a software rasteriser. `--cost` adds what a frame costs, on the machine that it names.
import {liquidLightCost, liquidLightWitness} from '../examples/liquid-light/witness.mjs';
import {machine} from '../support/machine.mjs';
import {asked, openStage, reference} from './support/stage.mjs';

const references = {films: reference('film-reference-scenes.json'), filmTracer: reference('film-reference-tracer.json'), scenes: reference('liquid-light-scenes.json'), tracer: reference('liquid-light-tracer.json')};
const {engines, only, gpu} = asked();
for (const engine of engines) {
  const stage = await openStage(engine, {gpu});
  try {
    const report = await liquidLightWitness(stage.call, references, {only});
    if (gpu && /swiftshader|llvmpipe|software|basic render/i.test(report.renderer)) throw new Error('a graphics processor was asked for: ' + report.renderer);
    console.log(JSON.stringify({browser: stage.version, platform: `${process.platform} ${process.arch}`, ...report}));
    if (process.argv.includes('--cost')) console.log(JSON.stringify({browser: stage.version, machine: machine(), ...await liquidLightCost(stage.call, references.scenes, {frames: gpu ? 60 : 6})}));
    console.log(`Liquid light browser check: OK (${stage.version})`);
  } finally { await stage.close(); }
}
process.exit(0);
