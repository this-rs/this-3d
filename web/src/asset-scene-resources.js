// Releases resources owned by decoded GLB subtrees. Deduplicate references
// across primitives and nodes, including bitmaps shared by cloned textures.
export function disposeAssetRoots(roots){
  const disposables=new Set(),images=new Set();
  for(const root of roots)root.traverse(o=>{
    if(o.geometry)disposables.add(o.geometry);
    if(o.skeleton)disposables.add(o.skeleton);
    if(!o.material)return;
    for(const material of [o.material].flat()){
      disposables.add(material);
      for(const value of Object.values(material)){
        if(!value?.isTexture)continue;
        disposables.add(value);
        if(typeof value.image?.close==='function')images.add(value.image);
      }
    }
  });
  for(const item of disposables)item.dispose();
  for(const image of images)image.close();
}
