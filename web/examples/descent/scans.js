import {TextureLoader,RepeatWrapping} from 'three';

export const maps={earth:'rocky_trail',gravel:'rocky_trail-normal',slab:'rock_face_03',fracture:'rock_face_03-normal',
  snowNormal:'snow_02_nor_gl',snowHeight:'snow_02_disp',snowRoughness:'snow_02_rough'};

// Each standalone build includes the same bytes as the served demo.
// Load the whole set before the first frame so a late normal map cannot
// change the result of a screenshot or leave a stale reflection behind.
export async function loadScans(anisotropy) {
  const loader=new TextureLoader(),textures={};
  const embedded=typeof __NADIR_TEXTURES__==='undefined'?null:__NADIR_TEXTURES__;
  await Promise.all(Object.entries(maps).map(async([key,name])=>{
    const url=embedded?embedded[key]:'./materials/'+name+'.jpg';
    const texture=await loader.loadAsync(url);
    texture.wrapS=texture.wrapT=RepeatWrapping;
    texture.anisotropy=key==='earth'||key==='gravel'?Math.min(4,anisotropy):1;
    // Both maps are sampled as stored. The material decodes the colour
    // after combining it with the procedural mineral tint.
    textures[key]=texture;
  }));
  return textures;
}
