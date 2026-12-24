// Writes what others read of the scene: the asset that it shows; its document, what is asked of it and its asset, for a native
// host (`crates/native-world/examples/one-scene.rs`); and where everything is at the ticks whose picture is drawn, for the
// scenes of `../same-picture`. `--check` fails when a file is stale.
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assets} from '../same-picture/assets.mjs';
import {approve, open, play} from './run.mjs';
import {ASSET, MOMENTS, fixture} from './scene.mjs';

const near = name => new URL(name, import.meta.url);
/** The bytes of each file, by its name. */
export async function files() {
  const {glb, sha256} = assets().find(({id}) => id === ASSET.id), bytes = Buffer.from(glb, 'base64'), told = fixture();
  if (sha256 !== ASSET.sha256 || createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error(`scene.mjs approves ${ASSET.sha256}, and the asset is ${sha256}`);
  const world = await open(told, await approve(new Uint8Array(bytes)));
  try {
    const {frames} = play(world, told), text = value => Buffer.from(JSON.stringify(value) + '\n');
    return {'bust.glb': bytes, 'native.json': text({fixture: told, assets: [{id: ASSET.id, sha256, glb}], moments: MOMENTS, width: 48, height: 36}),
      'moments.json': text(MOMENTS.map(tick => ({tick, poses: frames[tick - 1].poses})))};
  } finally { world.dispose(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) for (const [name, bytes] of Object.entries(await files())) {
  if (!process.argv.includes('--check')) writeFileSync(near(name), bytes);
  else if (!readFileSync(near(name)).equals(bytes)) { console.error(name + ' is stale: run node examples/one-scene/generate.mjs'); process.exitCode = 1; }
}
