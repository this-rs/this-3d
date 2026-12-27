// Probe only: each page that has come is written to where it goes by itself, instead of all being gathered first and written at once.
import {readFileSync, writeFileSync} from 'node:fs';
const file = new URL('../../web/src/virtual-geometry-pictures.js', import.meta.url);
let text = readFileSync(file, 'utf8');
for (const [find, put] of [['loaded.set(page, 4 * at);', 'device.queue.writeBuffer(arrived, 4 * at, page);'], ['device.queue.writeBuffer(arrived, 0, load, 0, at);', 'device.queue.writeBuffer(arrived, 0, load, 0, table.length);']]) {
  if (!text.includes(find)) throw new Error('not found: ' + find);
  text = text.replace(find, () => put);
}
writeFileSync(file, text);
