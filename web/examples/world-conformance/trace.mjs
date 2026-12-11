// Authored synthetic fixture; no renderer, input device or wall clock required.
const node=(id,position)=>({id,position,primitive:{kind:'box'}});
const source={
  format:'this.world/1',seed:714,
  scene:{version:'2',nodes:[
    node('walker',[-2,0,0]),node('observer',[3,0,0]),node('wall',[0,1,0]),
    node('lift',[2,.2,4]),node('outlier',[1,-2,7]),
  ]},
  simulation:{
    actors:[{id:'walker',speed:3,spawnJitter:.08},{id:'observer',sight:7}],
    bodies:[
      {id:'wall',mode:'fixed',shape:{kind:'box',halfExtents:[.2,1,2]}},
      {id:'lift',mode:'kinematic',shape:{kind:'box',halfExtents:[.5,.2,.5]}},
      {id:'outlier',mode:'dynamic',shape:{kind:'sphere',radius:.1}},
    ],
    paths:[{id:'lift',keys:[{tick:0,position:[2,.2,4]},{tick:120,position:[2,2.2,4]}]}],
  },
};
const ids=source.scene.nodes.map(n=>n.id);

export async function makeTrace(createWorld,{restoreAt=[]}={}){
  const worldDocument=structuredClone(source);
  const frames=[],checkpoints=new Set(restoreAt);
  let world=await createWorld(worldDocument,{journalLimit:8});
  try{
    for(let i=0;i<120;i++){
      if(checkpoints.has(i)){
        const snapshot=structuredClone(world.checkpoint());
        world.dispose();
        world=await createWorld(worldDocument,{snapshot,journalLimit:8});
      }
      const observed=world.actor('observer').observe();
      const receipt=world.step([world.actor('walker').intent(i<95?[1,0]:[-1,0],world.tick)]);
      frames.push({tick:receipt.tick,receipt,observation:observed,
        poses:ids.map(id=>world.pose(id)??null),removal:world.removal('outlier')??null});
    }
    return {format:'this-3d.world-conformance/1',frames};
  }finally{world.dispose();}
}

export function firstDifference(expected,actual){
  if(expected.format!==actual.format)return {field:'format',expected:expected.format,actual:actual.format};
  if(expected.frames.length!==actual.frames.length)
    return {field:'frame count',expected:expected.frames.length,actual:actual.frames.length};
  for(let i=0;i<expected.frames.length;i++){
    const a=expected.frames[i],b=actual.frames[i];
    for(const field of ['tick','receipt','observation','poses','removal']){
      if(JSON.stringify(a[field])!==JSON.stringify(b[field]))
        return {tick:a.tick,field,expected:a[field],actual:b[field]};
    }
  }
  return null;
}
