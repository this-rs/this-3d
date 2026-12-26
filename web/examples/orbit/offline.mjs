// From web/ run node examples/orbit/offline.mjs /path/to/orbit.html
import {buildSync} from 'esbuild';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export function buildOrbit(){
  const source=path=>readFileSync(new URL(path,import.meta.url),'utf8');
  const bundle=buildSync({entryPoints:[resolve(import.meta.dirname,'player.js')],platform:'browser',format:'iife',
    target:'es2022',write:false,bundle:true,minify:true,legalComments:'inline',metafile:true});
  if(bundle.outputFiles.length!==1||Object.values(bundle.metafile.outputs)[0].imports.length)throw new Error('External source in offline file');
  const js=bundle.outputFiles[0].text.replace(/<\/script/gi,m=>'<\\/'+m.slice(2));
  const license=source('../../node_modules/three/LICENSE');
  return source('index.html').replace(/<script type="importmap">.*?<\/script>/,'')
    .replace(/src="([a-z]+\.jpg)"/g,(_,name)=>{
      const jpeg=readFileSync(new URL(name,import.meta.url));
      return 'src="data:image/jpeg;base64,'+jpeg.toString('base64')+'"';
    })
    .replace('<script type="module" src="./player.js"></script>',()=>'<!-- '+license+' -->\n<script>'+js+'</script>');
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  writeFileSync(resolve(process.argv[2]??'orbit.html'),buildOrbit());
}
