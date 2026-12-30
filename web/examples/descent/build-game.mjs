// Bundle the same growing stock and material files as the flight. Keep
// esbuild in the host so the host can select its own platform and target.
import {existsSync,readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {packGrowth} from './game-growth.js';
import {currentBed,loadPlanet} from './planet-kernel.js';
import {createPlanetCurrents} from '../../src/ocean-currents.js';
import {bindDescent} from '../../src/descent.js';

// Bake the mixed layer with the same WASM terrain as the published
// viewer. Neither a worker nor a new play session has to solve it again.
const localGeneration=new URL('../../build/generation.wasm',import.meta.url);
let previous,encoded,usedSolver;
export function currentDefine(planet,generation=existsSync(localGeneration)?localGeneration:null){
  if(previous!==planet||usedSolver!==generation){
    const kernel=loadPlanet(Buffer.from(planet,'base64'));
    const solver=generation?{descend:bindDescent(new WebAssembly.Instance(
      new WebAssembly.Module(readFileSync(generation))).exports)}:undefined;
    const height=currentBed((x,y,z,mode)=>kernel.planet_height(x,y,z,mode==='orbit'?2:0));
    const {bytes}=createPlanetCurrents({solver,height});
    encoded=JSON.stringify(Buffer.from(bytes.buffer).toString('base64'));
    usedSolver=generation;
    previous=planet;
  }
  return {__NADIR_CURRENTS__:encoded};
}

const base=dirname(fileURLToPath(import.meta.url));
function embed(path,name,data){
  return {contents:'const '+name+'='+JSON.stringify(data)+';\n'+readFileSync(path,'utf8'),
    resolveDir:base,loader:'js'};
}

export function gameAssets(build,generation){
  const define=build.initialOptions?.define;
  if(define?.__NADIR_RUST_PLANET__&&!define.__NADIR_CURRENTS__){
    const planet=JSON.parse(define.__NADIR_RUST_PLANET__);
    if(planet)Object.assign(define,currentDefine(planet,generation));
  }
  build.onLoad({filter:/game-scans\.js$/},({path})=>{
    if(path!==join(base,'game-scans.js'))return;
    const scans={};
    for(const name of ['rocky_trail','rock_face_03'])for(const suffix of ['.jpg','-normal.jpg']){
      const file=name+suffix;
      scans[file]='data:image/jpeg;base64,'+readFileSync(join(base,'materials',file),'base64');
    }
    return embed(path,'__NADIR_SCANS__',scans);
  });
  build.onLoad({filter:/game-forest\.js$/},({path})=>{
    if(path!==join(base,'game-forest.js'))return;
    const trees=packGrowth(readFileSync(join(base,'materials','trees.bin')));
    return embed(path,'__NADIR_GROWTH__',trees);
  });
}
