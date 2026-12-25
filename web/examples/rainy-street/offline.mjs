// Bundle local geometry, the traffic sequencer and shaders for use without a server.
import {buildSync} from 'esbuild';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export function buildStreet({gallery=false,dual=false,stills=false,capture=false}={}){
  const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
  const bundle=buildSync({
    entryPoints:[resolve(import.meta.dirname,'main.mjs')],platform:'browser',format:'iife',
    target:'es2022',write:false,bundle:true,minify:true,legalComments:'inline',metafile:true
  });
  const result=bundle.outputFiles;
  if(result.length!==1||Object.values(bundle.metafile.outputs)[0].imports.length)
    throw Error('Expected a standalone page');
  const js=result[0].text.replace(/<\/script/gi,m=>'<\\/'+m.slice(2));
  // Keep the photographs available even when scripts or GPU features are blocked.
  let html=read('index.html').replace(/src="\.\/(habitacle|trottoir)\.jpg"/g,(_,name)=>{
    if(capture)return '';
    const data=readFileSync(new URL(name+'.jpg',import.meta.url));
    return 'src="data:image/jpeg;base64,'+data.toString('base64')+'"';
  }).replace(/<script type="importmap">.*?<\/script>/,'')
    .replace('<script type="module" src="./main.mjs"></script>',
      ()=>'<!-- '+read('../../node_modules/three/LICENSE')+' -->\n<script>'+js+'</script>');
  if(gallery||dual)html=html.replace('<video id="movie"','<video id="movie" poster="carrefour.jpg" src="carrefour.mp4"')
    .replace('preload="metadata" hidden','preload="metadata"')
    .replace('id="media" hidden','id="media"');
  if(dual)html=html.replace('</video>',
    '</video><video id="curbMovie" src="trottoir.mp4" poster="trottoir.jpg" controls muted loop playsinline preload="metadata" hidden aria-label="Carrefour la nuit sous la pluie, depuis le trottoir"></video>');
  if(stills)html=html.replace('<body>','<body data-stills>');
  return html;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const file=resolve(process.argv[2]??'rainy-street.html');
  writeFileSync(file,buildStreet({gallery:process.argv.includes('--gallery'),dual:process.argv.includes('--dual'),stills:process.argv.includes('--stills')}));
  console.log(file);
}
