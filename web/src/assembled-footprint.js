export const assembledUnits=['geometryBufferBytes','materials','textures','sourceTexels'];

export function assembledLimits(input){
  if(input===undefined)return undefined;
  if(!input||typeof input!=='object'||Array.isArray(input))throw new TypeError('Invalid assembled scene limits');
  const limits=Object.create(null);
  for(const key of Object.keys(input)){
    const value=input[key];
    if(!assembledUnits.includes(key)||!Number.isSafeInteger(value)||value<0)throw new TypeError('Invalid assembled scene limit: '+key);
    limits[key]=value;
  }
  return limits;
}

// Count allocation identity, not draw calls or GPU residency.
export function assembledResources(scene,ownedMaterials,ownedTextures,ownedGeometries=[]){
  const buffers=new Set(),geometries=new Set(),materials=new Set(ownedMaterials),textures=new Set(ownedTextures),images=new Set();
  const add=attribute=>{
    const buffer=(attribute?.data??attribute)?.array?.buffer;
    if(buffer)buffers.add(buffer);
  };
  const addGeometry=g=>{
    if(g&&!geometries.has(g)){
      geometries.add(g);
      add(g.index);
      for(const attribute of Object.values(g.attributes))add(attribute);
      for(const attributes of Object.values(g.morphAttributes))for(const attribute of attributes)add(attribute);
    }
  };
  for(const geometry of ownedGeometries)addGeometry(geometry);
  scene.traverse(object=>{
    addGeometry(object.geometry);
    add(object.instanceMatrix);
    if(object.material)for(const m of [object.material].flat())materials.add(m);
  });
  for(const m of materials)for(const value of Object.values(m))if(value?.isTexture)textures.add(value);
  for(const texture of textures){
    const image=texture.image;
    if(images.has(image))continue;
    if(!image||!Number.isSafeInteger(image.width)||image.width<=0||
      !Number.isSafeInteger(image.height)||image.height<=0)throw new TypeError('Unmeasurable assembled texture source');
    images.add(image);
  }
  return {
    geometryBufferBytes:new Map([...buffers].map(buffer=>[buffer,buffer.byteLength])),
    materials:new Map([...materials].map(material=>[material,1])),
    textures:new Map([...textures].map(texture=>[texture,1])),
    sourceTexels:new Map([...images].map(image=>[image,image.width*image.height])),
  };
}

export function assembledTotals(resources){
  return Object.freeze(Object.fromEntries(assembledUnits.map(key=>{
    let total=0;
    for(const cost of resources[key].values())total+=cost;
    if(!Number.isSafeInteger(total))throw new RangeError('Assembled scene footprint overflow: '+key);
    return [key,total];
  })));
}

export function assembledFootprint(...args){
  return assembledTotals(assembledResources(...args));
}

export function requireAssembledFootprint(footprint,limits,prefix='Assembled scene'){
  if(!limits)return;
  for(const key of assembledUnits)if(footprint[key]>limits[key]){
    throw new RangeError(prefix+' exceeds '+key+': '+footprint[key]+' > '+limits[key]);
  }
}
