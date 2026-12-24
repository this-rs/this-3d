// The light of a liquid (examples/liquid-light/witness.mjs) in the real browsers of this machine, each at the end of its own
// driver, over what the engine mounts in a page (test/fixtures/render-contract.html).
//
//   node scripts/liquid-light-browser.mjs [blink] [gecko] [webkit] [--gpu] [--only=film,rough] [--light=traced] [--cost]
//
// The light is `followed` through pictures of the scene, then `traced` through the scene itself: `--light` asks for one of them.
// `--gpu` refuses a software rasteriser. `--cost` adds what a frame costs, on the machine that it names.
import {liquidLightCost, liquidLightWitness} from '../examples/liquid-light/witness.mjs';
import {machine} from '../support/machine.mjs';
import {asked, openStage, reference} from './support/stage.mjs';

const references = {films: reference('film-reference-scenes.json'), filmTracer: reference('film-reference-tracer.json'), scenes: reference('liquid-light-scenes.json'), tracer: reference('liquid-light-tracer.json')};
const {engines, only, gpu} = asked(), lights = process.argv.find(name => name.startsWith('--light='))?.slice(8).split(',') ?? ['followed', 'traced'];
for (const engine of engines) {
  const stage = await openStage(engine, {gpu});
  try {
    for (const light of lights) {
      const report = await liquidLightWitness(stage.call, references, {only, light});
      if (gpu && /swiftshader|llvmpipe|software|basic render/i.test(report.renderer)) throw new Error('a graphics processor was asked for: ' + report.renderer);
      console.log(JSON.stringify({browser: stage.version, platform: `${process.platform} ${process.arch}`, ...report}));
    }
    if (process.argv.includes('--cost')) console.log(JSON.stringify({browser: stage.version, machine: machine(), ...await liquidLightCost(stage.call, references.scenes, gpu ? {} : {frames: 6, small: .25})}));
    console.log(`Liquid light browser check: OK (${stage.version})`);
  } finally { await stage.close(); }
}
process.exit(0);
