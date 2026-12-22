// The cell loader of a Node process: files from the disk or over the network,
// read and decoded in worker threads.
import {Worker} from 'node:worker_threads';
import {createCellLoader as create} from './cell-loader.js';
import {readTile} from './cell-read-node.js';

const threads=()=>{
  const worker=new Worker(new URL('./cell-worker-node.js',import.meta.url));
  // A loader left open does not keep a process alive that has nothing else to do.
  worker.unref();
  return {post:message=>worker.postMessage(message),listen(answer,crash){worker.on('message',answer);worker.on('error',crash);},stop:()=>worker.terminate(),busy:on=>on?worker.ref():worker.unref()};
};
export const createCellLoader=options=>create({worker:threads,read:readTile,...options});
