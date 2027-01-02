import * as THREE from 'three';
import {districtDefine,embedDistrict,readAnatomyBundle,readDistrict,readSkinDetail} from './district-page.mjs';
import {bakeLeadThickness,embedLead} from './lead-page.mjs';
// From web/ run node examples/descent/offline.mjs /path/to/nadir.html
import {buildSync} from 'esbuild';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {bakePlanet} from './software-planet.js';
import {maps} from './scans.js';

const kernel=new URL('../../build/planet.wasm',import.meta.url);
const sky=new URL('../../build/sky.wasm',import.meta.url);
function planetDefine(){
  const bytes=existsSync(kernel)?readFileSync(kernel,'base64'):'';
  return {__NADIR_RUST_PLANET__:JSON.stringify(bytes),
    __NADIR_RUST_SKY__:JSON.stringify(existsSync(sky)?readFileSync(sky,'base64'):'')};
}

export function inlineScans(district){
  const urls={};
  for(const [key,name] of Object.entries(maps)){
    const file=new URL('./materials/'+name+'.jpg',import.meta.url);
    urls[key]='data:image/jpeg;base64,'+readFileSync(file,'base64');
  }
  const worker=buildSync({entryPoints:[resolve(import.meta.dirname,'bake-worker.js')],platform:'browser',format:'iife',
    define:{...planetDefine(),...districtDefine(district),__NADIR_BUNDLE__:'true'},target:'es2022',write:false,bundle:true,minify:true,legalComments:'inline'});
  const trees=readFileSync(new URL('./materials/trees.bin',import.meta.url),'base64');
  const wood=readFileSync(new URL('./materials/wood.bin',import.meta.url),'base64');
  return {...planetDefine(),__NADIR_TREES__:JSON.stringify(trees),__NADIR_WOOD__:JSON.stringify(wood),__NADIR_TEXTURES__:JSON.stringify(urls),__NADIR_WORKER__:JSON.stringify(worker.outputFiles[0].text)};
}

// The hosted preview inserts a same-origin browser check. Scope that
// exception to its path at build time. Never use an inbound Host header.
function previewSource(value){
  if(value===undefined)return "'none'";
  const {origin,protocol,hostname}=new URL(value);
  if(protocol!=='https:'||!/^[-a-z0-9.]+$/.test(hostname)||
    (value!==origin&&value!==origin+'/'))throw Error('Expected a canonical HTTPS preview origin');
  return origin+'/cdn-cgi/challenge-platform/';
}

// Pass the output directory from capture-weather.mjs to embed the
// optional recording. No network request is needed in this configuration.
let atlas;
export function buildDescent(recordingDirectory,{webgl=false,gpuOnly=false,previewOrigin,lead,district,portrait=false}={}){
  if(portrait&&(!lead||!district||recordingDirectory))throw Error('Use --portrait-ville with --lead and --district, without a recording');
  if(previewOrigin!==undefined&&!gpuOnly)throw Error('Use --preview-origin with --gpu-only');
  let connect=previewSource(previewOrigin);
  if(lead){
    // GLTFLoader decodes the embedded image buffer views through blob URLs.
    connect=previewOrigin?connect+' blob:':'blob:';
  }
  if(gpuOnly&&(recordingDirectory||webgl))throw Error('Use --gpu-only without a recording or --webgl');
  const source=path=>readFileSync(new URL(path,import.meta.url),'utf8');
  const define={...inlineScans(district),...districtDefine(district),__NADIR_DEVICE__:String(gpuOnly),__NADIR_WEBGL_ONLY__:String(webgl)};
  define.__NADIR_LEAD__=String(!!lead);
  define.__NADIR_PREVIEW__=String(previewOrigin!==undefined);
  if(!gpuOnly){
    atlas??=JSON.stringify(Buffer.from(bakePlanet()).toString('base64'));
    const sky=buildSync({entryPoints:[resolve(import.meta.dirname,'software-worker.js')],platform:'browser',format:'iife',
      define:planetDefine(),target:'es2022',write:false,bundle:true,minify:true,legalComments:'inline'});
    define.__NADIR_PLANET__=atlas;
    define.__NADIR_SKY_WORKER__=JSON.stringify(sky.outputFiles[0].text);
  }
  const bundle=buildSync({entryPoints:[resolve(import.meta.dirname,'player.js')],platform:'browser',format:'iife',
    define,target:'es2022',write:false,bundle:true,minify:true,legalComments:'inline',metafile:true});
  if(gpuOnly&&Object.keys(bundle.metafile.inputs).some(path=>/(?:webgl-relay|software-flight)\.js$/.test(path)))
    throw Error('Fallback included in GPU-only player');
  if(bundle.outputFiles.length!==1||Object.values(bundle.metafile.outputs)[0].imports.length)throw new Error('External source in offline file');
  const js=bundle.outputFiles[0].text.replace(/<\/script/gi,m=>'<\\/'+m.slice(2));
  const license=source('../../node_modules/three/LICENSE');
  let html=embedDistrict(embedLead(source('index.html'),lead,THREE),district);
  if(gpuOnly){
    html=html.replace(/<template(?: id="software-flight")?>[\s\S]*?<\/template>/g,'')
      .replace('<meta charset="utf-8">',`$&\n<meta http-equiv="Content-Security-Policy" content="connect-src ${connect}">`);
  }
  if(portrait)html=html.replace('<main>','<main>\n<script>if(!location.hash)location.replace("#portrait-ville")</script>');
  if(recordingDirectory){
    const data=(name,type)=>'data:'+type+';base64,'+readFileSync(resolve(recordingDirectory,name),'base64');
    const video=data('nadir-vent.mp4','video/mp4'),poster=data('nadir-vent.jpg','image/jpeg');
    html=html.replace('<video ',()=>`<video data-recording="${video}" poster="${poster}" `)
      .replace('id="weather-end"',()=>`id="weather-end" src="${data('nadir-apres.jpg','image/jpeg')}"`)
      .replace('<main>','<main>\n<script>if(!location.hash)location.replace("#meteo")</script>');
  }
  return html.replace(/<script type="importmap">.*?<\/script>/,'')
    .replace('<script type="module" src="./player.js"></script>',()=>'<!-- '+license+' -->\n<script>'+js+'</script>');
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  if(process.argv.includes('--wasm')&&!existsSync(kernel))throw Error('Run bash wasm/build.sh --planet before bundling');
  const recording=process.argv.slice(3).find(value=>!value.startsWith('--'));
  const previewOrigin=process.argv.slice(3).find(value=>value.startsWith('--preview-origin='))?.slice('--preview-origin='.length);
  const leadPath=process.argv.slice(3).find(value=>value.startsWith('--lead='))?.slice('--lead='.length);
  const lead=leadPath===undefined?undefined:readFileSync(resolve(leadPath));
  const district=readDistrict(process.argv.find(arg=>arg.startsWith('--district='))?.slice(11));
  const people=process.argv.slice(3).filter(arg=>arg.startsWith('--passant='));
  if(people.length){
    if(!lead||!district||people.length>2)throw Error('Use one or two --passant with --lead and --district');
    district.details=people.map(arg=>readSkinDetail(resolve(arg.slice(10))));
    district.people=people.map(arg=>bakeLeadThickness(readFileSync(resolve(arg.slice(10))),THREE));
  }
  const anatomyKernel=process.argv.slice(3).find(value=>value.startsWith('--anatomie='))?.slice('--anatomie='.length);
  if(anatomyKernel!==undefined){
    if(!anatomyKernel||!lead||!district)throw Error('Use --anatomie=people-live.wasm with --lead and --district');
    district.anatomy=readAnatomyBundle(anatomyKernel,[leadPath,...people.map(arg=>arg.slice(10))]);
  }
  writeFileSync(resolve(process.argv[2]??'nadir.html'),buildDescent(recording,{webgl:process.argv.includes('--webgl'),gpuOnly:process.argv.includes('--gpu-only'),previewOrigin,lead,district,portrait:process.argv.includes('--portrait-ville')}));
}
