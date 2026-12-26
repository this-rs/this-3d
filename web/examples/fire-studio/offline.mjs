// From web/ run npm run fire:offline -- /path/to/combustion.html
import {buildSync} from 'esbuild';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export function buildStudio(){
  const source=path=>readFileSync(new URL(path,import.meta.url),'utf8');
  const bundle=buildSync({entryPoints:[resolve(import.meta.dirname,'main.mjs')],platform:'browser',format:'esm',target:'es2022',
    write:false,bundle:true,minify:true,legalComments:'inline',metafile:true});
  if(bundle.outputFiles.length!==1||Object.values(bundle.metafile.outputs)[0].imports.length)throw new Error('External source in offline file');
  const js=bundle.outputFiles[0].text.replace(/<\/script/gi,m=>'<\\/'+m.slice(2));
  const license=source('../../node_modules/three/LICENSE');
  return source('index.html').replace(/<script type="importmap">.*?<\/script>/,'')
    .replace('<script type="module" src="./main.mjs"></script>',()=>'<!-- '+license+' -->\n<script type="module">'+js+'</script>');
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const file=resolve(process.argv[2]??'fire-studio.html');
  writeFileSync(file,buildStudio());console.log(file);
}
