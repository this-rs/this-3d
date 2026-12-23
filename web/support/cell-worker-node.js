// The worker of a Node process: see cell-loader-node.js.
import {parentPort} from 'node:worker_threads';
import {serveCells} from './cell-work.js';
import {readTile} from './cell-read-node.js';

const serve=serveCells({read:readTile,post:(message,transfer)=>parentPort.postMessage(message,transfer)});
parentPort.on('message',serve);
