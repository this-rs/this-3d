// Input scheduling for an authoritative World and client-side prediction
// with bounded rollback. Only commands and tick receipts cross the boundary:
// both are plain versioned JSON, never an opaque physics checkpoint.
// Transport, identity, authentication and rate limiting belong to the host.
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const MAX_WINDOW=256;
const replayOptions=({wrenches,despawns,spawns})=>({
  ...(wrenches?{wrenches}:{}),...(despawns?{despawns}:{}),...(spawns?{spawns}:{}),
});
function readCommand(command){
  if(command===null||typeof command!=='object'||Array.isArray(command)||
     Object.keys(command).some(key=>!['actor','tick','move','jump'].includes(key))||
     typeof command.actor!=='string'||!int(command.tick,0,0x7fffffff)||
     !Array.isArray(command.move)||command.move.length!==2||!command.move.every(Number.isFinite)||Math.hypot(...command.move)>1+1e-9||
     (command.jump!==undefined&&typeof command.jump!=='boolean'))
    throw new TypeError('Invalid input command');
  return {actor:command.actor,tick:command.tick,move:[...command.move],...(command.jump===undefined?{}:{jump:command.jump})};
}

/**
 * Authoritative side. Commands name the tick they are meant for; one that
 * arrives after its tick is refused, never applied late.
 */
export function createInputHost(world,{actors,maxLead=32}={}){
  if(!Array.isArray(actors)||!actors.length||actors.some(id=>typeof id!=='string')||new Set(actors).size!==actors.length)
    throw new TypeError('Input host needs the distinct actor IDs it accepts commands for');
  if(!int(maxLead,1,MAX_WINDOW))throw new RangeError('Input host lead window');
  for(const id of actors)world.actor(id);
  const allowed=new Set(actors), queued=new Map();
  const stats={accepted:0,stale:0,early:0,duplicate:0,unknown:0};
  return {
    get tick(){return world.tick;},
    stats:()=>({...stats,queued:queued.size}),
    /** Returns the verdict; the queue holds at most actors × maxLead commands. */
    submit(raw){
      const command=readCommand(raw), key=command.actor+'\u0000'+command.tick;
      const verdict=!allowed.has(command.actor)?'unknown':command.tick<world.tick?'stale'
        :command.tick>=world.tick+maxLead?'early':queued.has(key)?'duplicate':'accepted';
      stats[verdict]++;
      if(verdict==='accepted')queued.set(key,command);
      return verdict;
    },
    /** Apply the commands queued for the current tick and return its receipt. */
    step(options={}){
      const tick=world.tick, intents=[];
      for(const actor of [...allowed].sort()){
        const key=actor+'\u0000'+tick, command=queued.get(key);
        if(!command)continue;
        intents.push(world.actor(actor).intent(command.move,tick,command.jump===undefined?{}:{jump:command.jump}));
      }
      // Validation happens inside step: a refused batch leaves the queue intact.
      const receipt=world.step(intents,options);
      for(const actor of allowed)queued.delete(actor+'\u0000'+tick);
      return receipt;
    },
    /** Retransmission from the host journal; undefined once a tick has been evicted. */
    receipt(tick){
      const journal=world.journal(), first=world.tick-journal.length+1;
      return int(tick,first,world.tick)?journal[tick-first]:undefined;
    },
  };
}

/**
 * Client side. `confirmed` replays authoritative receipts from the shared
 * document; `predicted` runs ahead on local input and is rebuilt from the
 * confirmed state whenever a receipt disagrees with what was predicted.
 */
export async function createPredictedClient({createWorld,source,actor,window=32}){
  if(typeof createWorld!=='function'||typeof actor!=='string'||!int(window,1,MAX_WINDOW))
    throw new TypeError('Predicted client needs createWorld, a source document, an actor and a window within 1..256');
  let confirmed=await createWorld(source), predicted=await createWorld(source);
  confirmed.actor(actor);
  let status='live';
  const pending=[];        // local commands for ticks >= confirmed.tick, oldest first
  const guesses=new Map(); // predicted receipt per tick, for comparison
  const held=new Map();    // authoritative receipts that arrived early
  const stats={predicted:0,confirmed:0,matched:0,rollbacks:0,resimulated:0,duplicates:0,stale:0,buffered:0,refusedInputs:0,dropped:0};
  const intentOf=(world,command)=>world.actor(actor).intent(command.move,command.tick,command.jump===undefined?{}:{jump:command.jump});
  const advance=command=>{
    const tick=predicted.tick;
    guesses.set(tick+1,predicted.step(command?[intentOf(predicted,command)]:[]));
    stats.predicted++;
  };
  const rebuild=async()=>{
    const target=predicted.tick, stale=predicted;
    predicted=await createWorld(source,{snapshot:confirmed.checkpoint()});
    stale.dispose();
    guesses.clear();
    stats.rollbacks++;
    // Replay local input over the confirmed state, up to where prediction stood.
    while(predicted.tick<target){
      advance(pending.find(command=>command.tick===predicted.tick));
      stats.resimulated++;
    }
  };
  const confirm=async receipt=>{
    const replayed=confirmed.step(receipt.commands,replayOptions(receipt));
    // Same document, same commands, different result: this build cannot
    // follow that authority. Fail closed.
    if(!same(replayed,receipt)){status='desynchronized';return;}
    stats.confirmed++;
    while(pending.length&&pending[0].tick<confirmed.tick)pending.shift();
    const guess=guesses.get(receipt.tick);
    guesses.delete(receipt.tick);
    if(predicted.tick>=confirmed.tick&&guess&&same(guess,receipt)){stats.matched++;return;}
    if(predicted.tick<confirmed.tick){
      // The authority is ahead of local prediction: jump to it.
      const stale=predicted;
      predicted=await createWorld(source,{snapshot:confirmed.checkpoint()});
      stale.dispose();guesses.clear();stats.rollbacks++;
    }else await rebuild();
  };
  const client={
    get status(){return status;},
    get tick(){return predicted.tick;},
    get confirmedTick(){return confirmed.tick;},
    get lead(){return predicted.tick-confirmed.tick;},
    stats:()=>({...stats,pending:pending.length,held:held.size}),
    pose:id=>predicted.pose(id),
    confirmedPose:id=>confirmed.pose(id),
    confirmedCheckpoint:()=>confirmed.checkpoint(),
    /** Ticks whose receipt has not arrived although a later one has. */
    missing(){
      const ticks=[];
      if(held.size)for(let tick=confirmed.tick+1;tick<Math.max(...held.keys());tick++)if(!held.has(tick))ticks.push(tick);
      return ticks;
    },
    /**
     * Predict one tick. Returns the command to send, or undefined (and no
     * prediction) once the client is a whole window ahead of confirmation.
     */
    input(move,options={}){
      if(status!=='live')throw new Error('Predicted client is '+status);
      if(predicted.tick-confirmed.tick>=window){stats.refusedInputs++;return undefined;}
      const command=move===undefined||move===null?undefined
        :readCommand({actor,tick:predicted.tick,move,...(options.jump===undefined?{}:{jump:options.jump})});
      if(command)pending.push(command);
      advance(command);
      return command&&{...command,move:[...command.move]};
    },
    /** Accept an authoritative receipt in any order; duplicates and old ticks are counted and ignored. */
    async receive(receipt){
      if(status!=='live')throw new Error('Predicted client is '+status);
      if(receipt===null||typeof receipt!=='object'||!int(receipt.tick,1,0x7fffffff)||!Array.isArray(receipt.commands))
        throw new TypeError('Invalid tick receipt');
      if(receipt.tick<=confirmed.tick){stats.stale++;return status;}
      if(held.has(receipt.tick)){stats.duplicates++;return status;}
      if(receipt.tick>confirmed.tick+window){stats.dropped++;return status;}
      held.set(receipt.tick,structuredClone(receipt));
      if(receipt.tick!==confirmed.tick+1)stats.buffered++;
      while(status==='live'&&held.has(confirmed.tick+1)){
        const next=held.get(confirmed.tick+1);
        held.delete(next.tick);
        await confirm(next);
      }
      return status;
    },
    dispose(){confirmed.dispose();predicted.dispose();status='disposed';},
  };
  return client;
}
