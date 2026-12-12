// Bundle the existing demo and worker into one double-clickable HTML file.
// Only the two known data files can be fetched, both from embedded data URLs.
import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {build} from 'esbuild';

const web=resolve(import.meta.dirname,'..');
const demo=resolve(web,'examples/optics');
const source=name=>readFile(resolve(demo,name),'utf8');

function replace(text,pattern,value) {
  // A changed template should fail the build, never leave a broken relative URL.
  if(!pattern.test(text))throw new Error('Offline template is missing '+pattern);
  return text.replace(pattern,()=>value);
}

async function bundle(name,contents,format='esm') {
  const result=await build({
    stdin:{contents,sourcefile:name,resolveDir:demo},
    bundle:true,platform:'browser',format,target:'es2022',
    write:false,metafile:true,minify:true,legalComments:'inline',
  });
  const outputs=Object.values(result.metafile.outputs);
  if(outputs.length!==1||outputs[0].imports.length)
    throw new Error('Unexpected external assets for '+name);
  return result.outputFiles[0].text;
}

const [template,css,entry,workerSource,scene,wasm,licence]=await Promise.all([
  source('index.html'),source('style.css'),source('main.js'),source('trace-worker.js'),
  source('scene.json'),readFile(resolve(web,'build/optics.wasm')),
  readFile(resolve(web,'node_modules/three/LICENSE'),'utf8'),
]);
if(!WebAssembly.validate(wasm))throw new Error('Invalid optics WASM');
JSON.parse(scene);
const sceneUrl='data:application/json;base64,'+Buffer.from(scene).toString('base64');
const wasmUrl='data:application/wasm;base64,'+wasm.toString('base64');
// A module worker from a file URL has an opaque origin in Chromium.
// The self-contained classic worker has no imports or CORS dependency.
const worker=await bundle('trace-worker.js',workerSource,'iife');
let main=replace(entry,/(['"])\.\/scene\.json\1/g,JSON.stringify(sceneUrl));
main=replace(main,/(['"])\.\.\/\.\.\/build\/optics\.wasm\1/g,JSON.stringify(wasmUrl));
main=replace(main,/new Worker\(new URL\('\.\/trace-worker\.js',import\.meta\.url\),\{type:'module'\}\)/g,'new Worker(offlineWorkerURL)');
// Keep one Blob URL for every worker launch, including backend switches.
const js=await bundle('main.js',`
  const offlineWorkerURL=URL.createObjectURL(new Blob([${JSON.stringify(worker)}],{type:'text/javascript'}));
  addEventListener('pagehide',event=>{if(!event.persisted)URL.revokeObjectURL(offlineWorkerURL)});
  ${main}
`);
if(/<\/script/i.test(js)||/<\/style/i.test(css)||licence.includes('-->'))
  throw new Error('Unsafe inline HTML boundary');

const csp="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data:; connect-src data:";
let html=replace(template,/<meta charset="utf-8">/,
  `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${csp}">`);
html=replace(html,/<link rel="stylesheet" href="\.\/style\.css">/,`<style>\n${css}</style>`);
html=replace(html,/<script type="importmap">[\s\S]*?<\/script>/,`<!--\n${licence}\n-->`);
html=replace(html,/href="\.\/scene\.json"/g,`href="${sceneUrl}"`);
html=replace(html,/<script type="module" src="\.\/main\.js"><\/script>/,`<script type="module">\n${js}</script>`);
const target=resolve(web,'build/Optique.html');
await writeFile(target,html);
console.log('Wrote',target,'('+Buffer.byteLength(html)+' bytes)');
