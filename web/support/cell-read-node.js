// A tile's file in Node: from the disk, or over the network.
import {readFile} from 'node:fs/promises';
import {fetchTile} from './cell-fetch.js';

export const readTile=(url,options)=>new URL(url).protocol==='file:'?readFile(new URL(url),{signal:options.signal}):fetchTile(url,options);
