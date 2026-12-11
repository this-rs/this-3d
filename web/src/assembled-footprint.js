const units=['geometryBufferBytes','materials','textures','sourceTexels'];

export function assembledLimits(input){
  if(input===undefined)return undefined;
  if(!input||typeof input!=='object'||Array.isArray(input))throw new TypeError('Invalid assembled scene limits');
  const limits=Object.create(null);
  for(const key of Object.keys(input)){
    const value=input[key];
    if(!units.includes(key)||!Number.isSafeInteger(value)||value<0)throw new TypeError('Invalid assembled scene limit: '+key);
    limits[key]=value;
  }
  return limits;
}

// Count allocation identity, not draw calls or GPU residency.
export function assembledFootprint(scene,ownedMaterials,ownedTextures){
  const buffers=new Set(),geometries=new Set(),materials=new Set(ownedMaterials),textures=new Set(ownedTextures),images=new Set();
  const add=attribute=>{
    const buffer=(attribute?.data??attribute)?.array?.buffer;
    if(buffer)buffers.add(buffer);
  };
  scene.traverse(object=>{
    const g=object.geometry;
    if(g&&!geometries.has(g)){
      geometries.add(g);
      add(g.index);
      for(const attribute of Object.values(g.attributes))add(attribute);
      for(const attributes of Object.values(g.morphAttributes))for(const attribute of attributes)add(attribute);
    }
    if(object.material)for(const m of [object.material].flat())materials.add(m);
  });
  for(const m of materials)for(const value of Object.values(m))if(value?.isTexture)textures.add(value);
  let sourceTexels=0;
  for(const texture of textures){
    const image=texture.image;
    if(images.has(image))continue;
    if(!image||!Number.isSafeInteger(image.width)||image.width<=0||
      !Number.isSafeInteger(image.height)||image.height<=0)throw new TypeError('Unmeasurable assembled texture source');
    images.add(image);
    sourceTexels+=image.width*image.height;
    if(!Number.isSafeInteger(sourceTexels))throw new RangeError('Assembled texture source texels overflow');
  }
  return Object.freeze({geometryBufferBytes:[...buffers].reduce((sum,buffer)=>sum+buffer.byteLength,0),
    materials:materials.size,textures:textures.size,sourceTexels});
}

export function requireAssembledFootprint(footprint,limits){
  if(!limits)return;
  for(const key of units)if(footprint[key]>limits[key]){
    throw new RangeError('Assembled scene exceeds '+key+': '+footprint[key]+' > '+limits[key]);
  }
}
