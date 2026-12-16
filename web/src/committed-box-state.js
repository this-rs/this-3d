// Internal bridge shared by the engine and renderer. Does not load physics.
const committedBoxWorlds=new WeakMap();
export function readCommittedBoxPresentation(handle,sceneKey,id,expectedTick){
  const entry=committedBoxWorlds.get(handle);
  if(!entry)throw new TypeError('Box presentation requires an actual World');
  if(entry.sceneKey!==sceneKey)throw new TypeError('Box presentation: wrong authored scene');
  const sample=entry.boxGeometry(id);
  if(!sample||(expectedTick!==undefined&&sample.tick!==expectedTick))
    throw new TypeError('Box presentation: stale or unavailable committed box');
  return sample;
}

export function registerCommittedBoxWorld(handle,sceneKey,boxGeometry){
  committedBoxWorlds.set(handle,{sceneKey,boxGeometry});
}
