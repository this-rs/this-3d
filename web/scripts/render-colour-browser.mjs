// The render contract (examples/render-contract/witness.mjs) in the real
// browsers of this machine, each at the end of its own driver, over what the
// engine mounts in a page (test/fixtures/render-contract.html).
//
//   node scripts/render-colour-browser.mjs [blink] [gecko] [webkit] [--gpu] [--only=matter:spot,glass]
import {renderWitness} from '../examples/render-contract/witness.mjs';
import {asked, openStage, reference} from './support/stage.mjs';

const references = {scenes: reference('lit-reference-scenes.json'), tracer: reference('lit-reference-tracer.json'), matters: reference('matter-reference.json'), motion: reference('perspective-motion.json')};
const {engines, only, gpu} = asked();
for (const engine of engines) {
  const stage = await openStage(engine, {gpu});
  try {
    console.log(JSON.stringify({browser: stage.version, platform: `${process.platform} ${process.arch}`, ...await renderWitness(stage.call, references, {only, gpu})}));
    console.log(`Render colour browser check: OK (${stage.version})`);
  } finally { await stage.close(); }
}
process.exit(0);
