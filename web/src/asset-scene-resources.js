const texturesOf=material=>Object.values(material).filter(value=>value?.isTexture);
// What is lent to a scene, or by one, is for who lent it to dispose of: the materials of a document that an asset wears, and the
// geometries and the textures of assets that were decoded once for several scenes.
const lent=new WeakSet();
const materialsOf=root=>{
  const worn=new Set();
  root.traverse(o=>{for(const material of [o.material].flat())if(material&&!lent.has(material))worn.add(material);});
  return worn;
};
const ownTextures=root=>[...materialsOf(root)].flatMap(texturesOf).filter(texture=>!lent.has(texture));
const closable=root=>new Set(ownTextures(root).map(({image})=>image).filter(image=>typeof image?.close==='function'));
// A picture several loaded assets show is closed with the last of them, in whatever order they go.
const holders=new WeakMap();
export function holdPictures(root){
  for(const image of closable(root))holders.set(image,(holders.get(image)??0)+1);
}
export const pictureOpen=({data})=>typeof data?.close!=='function'||holders.has(data);

function release(roots,disposables){
  const images=new Set();
  for(const root of roots){
    for(const item of [...materialsOf(root),...ownTextures(root)])disposables.add(item);
    for(const image of closable(root)){
      const left=(holders.get(image)??1)-1;
      if(left>0)holders.set(image,left);else{holders.delete(image);images.add(image);}
    }
  }
  for(const item of disposables)item.dispose();
  for(const image of images)image.close();
}

// Releases resources owned by decoded GLB subtrees. Deduplicate references
// across primitives and nodes, including bitmaps shared by cloned textures.
export function disposeAssetRoots(roots){
  const disposables=new Set();
  for(const root of roots)root.traverse(({geometry,skeleton})=>{
    for(const item of [geometry,skeleton])if(item&&!lent.has(item))disposables.add(item);
  });
  release(roots,disposables);
}

/** Has every mesh of a decoded asset wear a material of its scene. What it wore by itself is released. */
export function lendMaterial(root,material){
  release([root],new Set());
  lent.add(material);
  root.traverse(o=>{if(o.isMesh)o.material=material;});
}

/** Has the copies of a decoded asset leave its geometries and its textures to it. Returns what takes them back. */
export function lendAsset(root){
  const items=[...materialsOf(root)].flatMap(texturesOf);
  root.traverse(({geometry})=>{if(geometry)items.push(geometry);});
  for(const item of items)lent.add(item);
  return ()=>{for(const item of items)lent.delete(item);};
}
