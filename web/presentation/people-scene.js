import {createAssetCatalog,POSITION_MORPH_PROFILE} from '../src/asset-catalog.js';
import {loadAssetGlb} from '../src/asset-three.js';
import {createPeopleRig} from './people-lead.js';

import {attachDetail,readDetail} from './people-detail.js';

// Scene exports have ribbon hair, eight facial shapes and a smaller atlas.
// Keep the catalogue check (including the byte and morph budgets) before
// decoding. One mixer and one set of tissue histories per living person.
export async function createPasserby(bytes,sha256,options){
  const catalog=await createAssetCatalog([{
    id:'passant',provenance:'this-3d-people',license:'MIT AND Apache-2.0',bytes,sha256,
  }],{},POSITION_MORPH_PROFILE);
  const gltf=await loadAssetGlb(catalog,'passant');
  // Install the optional curves before the first light pass enumerates
  // casters. The nine bitmaps still wait for the pedestrian to approach.
  const detailInfo=options?.detail&&readDetail(options.detail);
  const actor=await createPeopleRig(gltf,detailInfo?.groups.length?
    {...options,hairDetail:detailInfo}:options);
  if(options?.detail){
    const detail=attachDetail(actor,options.detail);
    if(!options.deferDetail){
      try{await detail.request();}
      catch(error){actor.dispose();throw error;}
    }
  }
  return actor;
}
