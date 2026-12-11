const registries=new WeakMap();

export function pickRegistryState(registry){
  return registries.get(registry);
}

export function insidePickScene(anchor,node){
  for(let parent=node;parent;parent=parent.parent)if(parent===anchor)return true;
  return false;
}

/** Host-owned identities anchored to one scene, not batch slot numbers. */
export function createScenePickRegistry(anchor){
  if(!anchor?.isObject3D)throw new TypeError('Expected a pick scene anchor');
  const state={anchor,ids:new Map(),roots:new Map(),batches:new Map()};
  const registry=Object.freeze({
    register(id,root){
      if(typeof id!=='string'||!id||!root?.isObject3D||!insidePickScene(anchor,root))
        throw new TypeError('Expected a nonempty ID and a root attached to the pick scene');
      if(state.ids.has(id)||state.roots.has(root)||state.batches.has(root))
        throw new TypeError('Pick ID or root already registered');
      const entry={id,root,slot:undefined};
      state.ids.set(id,entry);state.roots.set(root,entry);
      // A stale release belongs only to its own registration, never a reload.
      return ()=>{
        if(state.ids.get(id)!==entry)return false;
        state.ids.delete(id);
        const {root,slot}=entry;
        if(slot===undefined)state.roots.delete(root);
        else {
          const slots=state.batches.get(root);
          slots.delete(slot);
          if(!slots.size)state.batches.delete(root);
        }
        entry.root=undefined;
        return true;
      };
    },
  });
  registries.set(registry,state);
  return registry;
}

export function transferPickBatch(state,batch,objects){
  if(!state)return;
  const slots=new Map();
  objects.forEach((root,slot)=>{
    const entry=state.roots.get(root);
    if(!entry)return;
    state.roots.delete(root);
    entry.root=batch;entry.slot=slot;
    slots.set(slot,entry);
  });
  if(slots.size)state.batches.set(batch,slots);
}
