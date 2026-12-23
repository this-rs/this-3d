// scratch: what a page draws of a document: node zz-shot.mjs scene.json out.rgb way seconds width height [samples]
import {readFileSync, writeFileSync} from 'node:fs';
import {openStage} from './scripts/support/stage.mjs';
const [file, out, way, seconds = '0', w = '480', h = '320', samples = '4'] = process.argv.slice(2), doc = JSON.parse(readFileSync(file)), stage = await openStage(process.env.ENGINE ?? 'blink', {});
const {pixels} = way === 'view' ? await stage.call('trace', doc, +w, +h, 1, +seconds, true) : await stage.call('mount', doc, +w, +h, {light: way, samples: +samples}, +seconds);
writeFileSync(out, Uint8Array.from(pixels)); await stage.close();
