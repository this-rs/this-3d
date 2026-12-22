// The worker of a page: see cell-loader.js.
import {serveCells} from './cell-work.js';
import {fetchTile} from './cell-fetch.js';

const serve=serveCells({read:fetchTile,post:(message,transfer)=>self.postMessage(message,transfer)});
self.onmessage=({data})=>{serve(data);};
