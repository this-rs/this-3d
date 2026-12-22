const texturesOf=material=>Object.values(material).filter(value=>value?.isTexture);
function each(root,visit){
  root.traverse(o=>{if(o.material)for(const material of [o.material].flat())visit(o,material);else visit(o);});
}
function closable(root){
  const images=new Set();
  each(root,(o,material)=>{if(material)for(const {image} of texturesOf(material))if(typeof image?.close==='function')images.add(image);});
  return images;
}
// A picture several loaded assets show is closed with the last of them, in whatever order they go.
const holders=new WeakMap();
export function holdPictures(root){
  for(const image of closable(root))holders.set(image,(holders.get(image)??0)+1);
}
export const pictureOpen=({data})=>typeof data?.close!=='function'||holders.has(data);

// Releases resources owned by decoded GLB subtrees. Deduplicate references
// across primitives and nodes, including bitmaps shared by cloned textures.
export function disposeAssetRoots(roots){
  const disposables=new Set(),images=new Set();
  for(const root of roots){
    each(root,(o,material)=>{
      if(o.geometry)disposables.add(o.geometry);
      if(o.skeleton)disposables.add(o.skeleton);
      if(!material)return;
      disposables.add(material);
      for(const texture of texturesOf(material))disposables.add(texture);
    });
    for(const image of closable(root)){
      const left=(holders.get(image)??1)-1;
      if(left>0)holders.set(image,left);else{holders.delete(image);images.add(image);}
    }
  }
  for(const item of disposables)item.dispose();
  for(const image of images)image.close();
}
