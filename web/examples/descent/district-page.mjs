import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {streetArrays} from './district-mesh.js';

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
  const data='<script type="application/octet-stream" id="nadir-district">'+Buffer.from(bytes).toString('base64')+'</script>';
  return html.replace('<main>',()=>'<main>'+data)
    .replace('<option value="#jogging">',`<option value="#course-ville">Course guidée · Lac → ville</option>
     <option value="#lac-ville">Lac → ville · à pied</option>
     <option value="#entree-ville">Entrée du quartier</option>
     <option value="#avenue">Avenue des arbres</option>
     <option value="#carrefour">Carrefour</option>
     <option value="#portrait-ville">Portrait en ville</option>
     <option value="#peau-ville">Visage · gros plan</option>
     <option value="#profil-ville">Visage · trois quarts</option>
     <option value="#cou-ville">Cou · profil</option>
     <option value="#jogging">`);
}
