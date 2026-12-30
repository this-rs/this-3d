// Bundle the same growing stock and material files as the flight. Keep
// esbuild in the host so the host can select its own platform and target.
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {packGrowth} from './game-growth.js';

const base=dirname(fileURLToPath(import.meta.url));
function embed(path,name,data){
  return {contents:'const '+name+'='+JSON.stringify(data)+';\n'+readFileSync(path,'utf8'),
    resolveDir:base,loader:'js'};
}

export function gameAssets(build){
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
