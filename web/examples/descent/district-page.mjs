import {readDetail} from '../../presentation/people-detail.js';
import {existsSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {inspectLocalGlb,POSITION_MORPH_PROFILE} from '../../src/asset-catalog.js';
import {join} from 'node:path';
import {crowdPlan} from './sidewalk.js';
import {streetArrays} from './district-mesh.js';

// The companion must come from the same People export as its surface.
// Neither the WASM nor its per-person data are part of the terrain worker.
export function readAnatomyBundle(kernelPath,glbPaths){
  if(!kernelPath)return;
  const wasm=readFileSync(kernelPath);
  if(!WebAssembly.validate(wasm))throw Error('Invalid People Live module');
  const bodies=glbPaths.map(path=>{
    if(!/\.glb$/i.test(path))throw Error('Expected a GLB for People Live');
    return readFileSync(path.replace(/\.glb$/i,'.anatomy.bin'));
  });
  return {wasm,bodies};
}

export function embedAnatomy(html,anatomy){
  if(!anatomy)return html;
  const {wasm,bodies}=anatomy;
  const pack=(id,bytes)=>'<script type="application/octet-stream" id="'+id+'">'+Buffer.from(bytes).toString('base64')+'</script>';
  const data=pack('people-solver',wasm)+bodies.map((body,i)=>pack('people-anatomy-'+i,body)).join('');
  const marker=html.includes('<!--donnees-->')?'<!--donnees-->':'<main>';
  if(!html.includes(marker))throw Error('Missing People Live insertion point');
  return html.replace(marker,()=>marker+data);
}

export function readSkinDetail(path){
  if(!/\.glb$/i.test(path))throw Error('Expected a GLB for People detail');
  const companion=path.replace(/\.glb$/i,'.skin.bin');
  if(!existsSync(companion))return;
  const bytes=readFileSync(companion);
  readDetail(bytes,readFileSync(path));
  return bytes;
}

export function readDistrict(dir){
  if(dir===undefined)return;
  const plan=JSON.parse(readFileSync(join(dir,'rues.json'),'utf8'));
  const bytes=readFileSync(join(dir,'rues.bin'));
  streetArrays(plan,bytes);
  return {plan,bytes};
}

// Only the survey travels into the terrain worker. Keep the vertex payload
// out of JS source, and never fetch or build a second scene at the town line.
export function districtDefine(district){
  return {__NADIR_DISTRICT__:JSON.stringify(district?.plan??null)};
}
export function embedDistrict(html,district){
  if(!district)return html;
  const {plan,bytes}=district;
  streetArrays(plan,bytes);
  // The working set is bounded independently of the size of the city.
  // Never send meshes or human textures through the terrain worker.
  const people=district.people??[];
  if(!Array.isArray(people)||people.length>2)throw Error('At most two local pedestrians');
  if(district.anatomy&&district.anatomy.bodies.length!==people.length+1)throw Error('Missing People Live body');
  html=embedAnatomy(html,district.anatomy);
  const residents=people.map((body,i)=>{
    inspectLocalGlb(body,{},POSITION_MORPH_PROFILE);
    const digest=createHash('sha256').update(body).digest('hex');
    const detail=district.details?.[i];
    const skin=detail?'<script type="application/octet-stream" id="people-detail-'+i+'">'+Buffer.from(detail).toString('base64')+'</script>':'';
    return skin+'<script type="application/octet-stream" data-pedestrian="'+digest+'">'+Buffer.from(body).toString('base64')+'</script>';
  }).join('');
  const promenade=people.length&&crowdPlan({...plan,x:0,z:0},4).length;
  const data='<script type="application/octet-stream" id="nadir-district">'+Buffer.from(bytes).toString('base64')+'</script>';
  return html.replace('<main>',()=>'<main>'+data+residents)
    .replace('<option value="#jogging">',`<option value="#course-ville">Course guidée · Lac → ville</option>
     <option value="#lac-ville">Lac → ville · à pied</option>
     <option value="#entree-ville">Entrée du quartier</option>
     <option value="#avenue">Avenue des arbres</option>
     <option value="#carrefour">Carrefour</option>
     ${residents?'<option value="#passants-ville">Passants · trottoir</option>':''}
     ${promenade?'<option value="#foule">Foule · promenade</option>':''}
     <option value="#portrait-ville">Portrait en ville</option>
     <option value="#peau-ville">Visage · gros plan</option>
     <option value="#profil-ville">Visage · trois quarts</option>
     <option value="#cou-ville">Cou · profil</option>
     <option value="#jogging">`);
}
