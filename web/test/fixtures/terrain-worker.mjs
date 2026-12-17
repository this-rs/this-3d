// Node counterpart of the browser Worker in docs/terrain-web.md.
import {parentPort, workerData} from 'node:worker_threads';
import {createTerrainTiles, terrainTileTransferList} from '@this-rs/3d/terrain';

const terrain = await createTerrainTiles(workerData.module);
parentPort.on('message', request => {
  const tile = terrain.generateTile(request);
  parentPort.postMessage(tile, terrainTileTransferList(tile));
});
parentPort.postMessage('ready');
