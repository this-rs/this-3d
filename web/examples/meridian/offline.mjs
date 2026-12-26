import './build-solver.mjs';
// From web/ run node examples/meridian/offline.mjs /path/to/meridian.html
import {buildSync} from 'esbuild';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export function buildMeridian(){
  const read=(name,encoding='utf8')=>readFileSync(new URL(name,import.meta.url),encoding);
  const bundle=buildSync({
    entryPoints:[resolve(import.meta.dirname,'player.js')],target:'es2022',platform:'browser',format:'iife',
    bundle:true,write:false,minify:true,legalComments:'inline',metafile:true
  });
  if(bundle.outputFiles.length!==1 || Object.values(bundle.metafile.outputs).some(file=>file.imports.length)){
    throw new Error('External source in standalone player');
  }
  const script=bundle.outputFiles[0].text.replace(/<\/script/gi,m=>'<\\/'+m.slice(2));
  const license=read('../../node_modules/three/LICENSE');
  return read('index.html').replace(/<script type="importmap">.*?<\/script>/,'')
    .replace(/src="([a-z]+\.jpg)"/g,(_,name)=>'src="data:image/jpeg;base64,'+read(name,'base64')+'"')
    .replace('<script type="module" src="./player.js"></script>',()=>'<!-- '+license+' -->\n<script>'+script+'</script>');
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  writeFileSync(resolve(process.argv[2]??'meridian.html'),buildMeridian());
}
