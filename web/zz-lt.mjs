// scratch: the liquid-light witness with the traced page in the place of the followed one
import {liquidLightCost, liquidLightWitness} from './examples/liquid-light/witness.mjs';
import {asked, openStage, reference} from './scripts/support/stage.mjs';
const references = {films: reference('film-reference-scenes.json'), filmTracer: reference('film-reference-tracer.json'), scenes: reference('liquid-light-scenes.json'), tracer: reference('liquid-light-tracer.json')};
const {engines, only, gpu} = asked();
for (const engine of engines) {
  const stage = await openStage(engine, {gpu});
  const call = (name, ...args) => name === 'mount' && args[3]?.light === 'followed' ? stage.call(name, ...args.slice(0, 3), {...args[3], light: 'traced'}) : stage.call(name, ...args);
  try {
    if (process.argv.includes('--cost')) console.log(JSON.stringify(await liquidLightCost(call, references.scenes, {frames: gpu ? 60 : 4})));
    else console.log(JSON.stringify(await liquidLightWitness(call, references, {only, light: 'traced'})));
  } finally { await stage.close(); }
}
process.exit(0);
