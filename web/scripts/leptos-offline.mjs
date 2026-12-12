// Inline the release Leptos application and benchmark into a file:// demo.
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {build} from 'esbuild';

const web=resolve(import.meta.dirname,'..');
const app=resolve(web,'../crates/leptos');
const [shell,wasm,scene,licence]=await Promise.all([
  readFile(resolve(app,'examples/scene.html'),'utf8'),
  readFile(resolve(app,'target/browser/scene_bg.wasm')),
  readFile(resolve(web,'examples/optics/scene.json'),'utf8'),
  readFile(resolve(web,'node_modules/three/LICENSE'),'utf8'),
]);
if(!WebAssembly.validate(wasm))throw Error('Missing Leptos WASM build');
const moduleTag=/<script type="module">([\s\S]*?)<\/script>/;
const inline=(text,find,value)=>{
  if(!text.includes(find))throw Error('Offline template is missing '+find);
  return text.replace(find,()=>value);
};
let entry=shell.match(moduleTag)[1];
entry=inline(entry,"const mode = query.get('mode');","const mode = 'demo';");
entry=inline(entry,"await (await fetch('../../../web/examples/optics/scene.json')).json()",JSON.stringify(JSON.parse(scene)));
entry=inline(entry,'await init();',
  "await init({module_or_path:Uint8Array.from(atob('"+wasm.toString('base64')+"'),c=>c.charCodeAt(0))});");
const bundle=await build({
  stdin:{contents:entry,resolveDir:resolve(app,'examples'),sourcefile:'scene.js'},
  bundle:true,format:'esm',target:'es2022',platform:'browser',write:false,minify:true,
  legalComments:'inline',metafile:true,
  alias:{
    'three':resolve(web,'node_modules/three/build/three.module.js'),
    '@this-rs/3d/scene-v2':resolve(web,'src/scene-v2.js'),
    '@this-rs/3d/optics/three':resolve(web,'src/optics-three.js'),
  },
});
const outputs=Object.values(bundle.metafile.outputs);
const js=bundle.outputFiles[0].text;
if(outputs.length!==1||outputs[0].imports.length||/<\/script/i.test(js)||licence.includes('-->'))
  throw Error('Unexpected Leptos bundle boundary');
const csp="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data:";
const html=shell.replace('<meta charset="utf-8">','<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="'+csp+'">')
  .replace(/<script type="importmap">[\s\S]*?<\/script>/,()=>'<!--\n'+licence+'\n-->')
  .replace(moduleTag,()=>'<script type="module">\n'+js+'</script>');
await mkdir(resolve(web,'build'),{recursive:true});
await writeFile(resolve(web,'build/Leptos.html'),html);
console.log('Leptos.html',Buffer.byteLength(html),'bytes');
