// Execute the same bounded authored fixture through whichever public World
// implementation the caller supplies. No renderer or node-only imports.
export async function makePortableTrace(createWorld,document,verifyRemoval){
  if(!Number.isSafeInteger(document.ticks)||document.ticks<1||document.ticks>3600)
    throw new Error('invalid portable trace length');
  const world=await createWorld(document.world,{journalLimit:0});
  try{
    const frames=[];
    for(let i=0;i<document.ticks;i++){
      const {tick,commands,events,despawned,sensorEvents}=world.step();
      if(!Array.isArray(commands)||commands.length||!Array.isArray(events)||events.length)
        throw new Error('portable fixture acquired commands or events');
      frames.push({tick,poses:document.world.scene.nodes.map(({id})=>world.pose(id)??null),despawned,
        ...(sensorEvents?{sensorEvents}:{})});
    }
    if(verifyRemoval)for(const frame of frames)for(const event of frame.despawned)
      verifyRemoval(world.removal(event.id),event);
    return {format:document.format,frames};
  }finally{world.dispose();}
}
