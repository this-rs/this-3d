// Input scheduling for an authoritative World and client-side prediction
// with bounded rollback. Only commands and tick receipts cross the boundary:
// both are plain versioned JSON, never an opaque physics checkpoint.
// Transport, identity, authentication and rate limiting belong to the host.
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const MAX_WINDOW=256;
const replayOptions=({origin,wrenches,despawns,spawns})=>({
  ...(origin?{origin}:{}),...(wrenches?{wrenches}:{}),...(despawns?{despawns}:{}),...(spawns?{spawns}:{}),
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
export function createInputHost(given,{actors,maxLead=32}={}){
  let world=given;
  if(!Array.isArray(actors)||!actors.length||actors.some(id=>typeof id!=='string')||new Set(actors).size!==actors.length)
    throw new TypeError('Input host needs the distinct actor IDs it accepts commands for');
  if(!int(maxLead,1,MAX_WINDOW))throw new RangeError('Input host lead window');
  for(const id of actors)world.actor(id);
  const allowed=new Set(actors), queued=new Map();
  const stats={accepted:0,stale:0,early:0,duplicate:0,unknown:0,repaired:0};
  return {
    get tick(){return world.tick;},
    stats:()=>({...stats,queued:queued.size}),
    /** Go on with another world at the same tick: the one an authority rebuilds from its visible state. */
    replace(next){
      if(next.tick!==world.tick)throw new RangeError('A world is replaced at its own tick');
      for(const id of actors)next.actor(id);
      world=next;
    },
    /** Returns the verdict; the queue holds at most actors × maxLead commands. One sent `again` counts only if it was missing. */
    submit(raw,{again=false}={}){
      const command=readCommand(raw), key=command.actor+'\u0000'+command.tick;
      const verdict=!allowed.has(command.actor)?'unknown':command.tick<world.tick?'stale'
        :command.tick>=world.tick+maxLead?'early':queued.has(key)?'duplicate':'accepted';
      if(!again)stats[verdict]++;
      else if(verdict==='accepted')stats.repaired++;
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
export async function createPredictedClient({createWorld,source,actor,window=32,others='still'}){
  if(typeof createWorld!=='function'||typeof actor!=='string'||!int(window,1,MAX_WINDOW))
    throw new TypeError('Predicted client needs createWorld, a source document, an actor and a window within 1..256');
  if(others!=='still'&&others!=='repeat')throw new TypeError('Other actors are predicted still or repeating');
  let confirmed=await createWorld(source), predicted=await createWorld(source);
  confirmed.actor(actor);
  let status='live';
  const pending=[];        // local commands for ticks >= confirmed.tick, oldest first
  const guesses=new Map(); // predicted receipt per tick, for comparison
  const held=new Map();    // authoritative receipts that arrived early
  const stats={predicted:0,confirmed:0,matched:0,rollbacks:0,resimulated:0,duplicates:0,stale:0,buffered:0,refusedInputs:0,dropped:0,keyframes:0};
  const intentOf=(world,command)=>world.actor(actor).intent(command.move,command.tick,command.jump===undefined?{}:{jump:command.jump});
  // What the others did last, which is most often what they do next.
  const last=new Map();
  // The state the confirmed world was built from, until the authority says it went on from the same.
  let adopted;
  const advance=command=>{
    const tick=predicted.tick, intents=[...last].map(([id,move])=>predicted.actor(id).intent(move,tick));
    if(command)intents.push(intentOf(predicted,command));
    guesses.set(tick+1,predicted.step(intents));
    stats.predicted++;
  };
  // Whether something confirmed since is not what was predicted.
  let astray=false;
  const rebuild=async()=>{
    const target=predicted.tick, stale=predicted;
    predicted=await createWorld(source,{snapshot:confirmed.checkpoint()});
    stale.dispose();
    guesses.clear();
    astray=false;stats.rollbacks++;
    // Replay local input over the confirmed state, up to where prediction stood. Behind the authority, there is none.
    while(predicted.tick<target){
      advance(pending.find(command=>command.tick===predicted.tick));
      stats.resimulated++;
    }
  };
  const confirm=async ({receipt,key})=>{
    const rebuilt=Boolean(key||adopted);
    if(rebuilt){
      // The authority went on from the state everyone can read: so does this one, if it reads the same. One that came
      // in by a state must have been given that one.
      const state=adopted??confirmed.visible();
      if(!key||await key.digest(state)!==key.key){status='desynchronized';return;}
      if(!adopted){
        const stale=confirmed;
        confirmed=await createWorld(source,{visible:state});
        stale.dispose();
      }
      adopted=undefined;stats.keyframes++;
    }
    const replayed=confirmed.step(receipt.commands,replayOptions(receipt));
    // Same document, same commands, different result: this build cannot
    // follow that authority. Fail closed.
    if(!same(replayed,receipt)){status='desynchronized';return;}
    stats.confirmed++;
    if(others==='repeat'){last.clear();for(const {actor:id,move} of receipt.commands)if(id!==actor)last.set(id,move);}
    while(pending.length&&pending[0].tick<confirmed.tick)pending.shift();
    const guess=guesses.get(receipt.tick);
    guesses.delete(receipt.tick);
    // A prediction made from the world before that is not one of this world, however alike the ticks look.
    if(!rebuilt&&!astray&&predicted.tick>=confirmed.tick&&guess&&same(guess,receipt))stats.matched++;
    else astray=true;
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
    confirmedVisible:()=>confirmed.visible(),
    /**
     * Go on from a visible state, whatever was known before: the way into a run
     * already under way. The next receipt must carry the digest of that state,
     * or it is not the one the authority went on from. Local input still ahead
     * of it is kept.
     */
    async adopt(state){
      if(status!=='live')throw new Error('Predicted client is '+status);
      const next=await createWorld(source,{visible:state});
      try{next.actor(actor);}catch(error){next.dispose();throw error;}
      const stale=confirmed, target=predicted.tick;
      confirmed=next;stale.dispose();adopted=structuredClone(state);
      for(const tick of held.keys())if(tick<=confirmed.tick)held.delete(tick);
      while(pending.length&&pending[0].tick<confirmed.tick)pending.shift();
      if(target<=confirmed.tick)last.clear();
      await rebuild();
      return status;
    },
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
    /**
     * Accept an authoritative receipt in any order; duplicates and old ticks
     * are counted and ignored. `key`, with a function that digests a visible
     * state, says that the authority rebuilt its world before this tick.
     */
    async receive(receipt,key){
      if(status!=='live')throw new Error('Predicted client is '+status);
      if(receipt===null||typeof receipt!=='object'||!int(receipt.tick,1,0x7fffffff)||!Array.isArray(receipt.commands))
        throw new TypeError('Invalid tick receipt');
      if(receipt.tick<=confirmed.tick){stats.stale++;return status;}
      if(held.has(receipt.tick)){stats.duplicates++;return status;}
      if(receipt.tick>confirmed.tick+window){stats.dropped++;return status;}
      held.set(receipt.tick,{receipt:structuredClone(receipt),...(key?{key}:{})});
      if(receipt.tick!==confirmed.tick+1)stats.buffered++;
      while(status==='live'&&held.has(confirmed.tick+1)){
        const next=held.get(confirmed.tick+1);
        held.delete(confirmed.tick+1);
        await confirm(next);
      }
      // Once for all the receipts that were waiting for this one.
      if(astray&&status==='live')await rebuild();
      return status;
    },
    dispose(){confirmed.dispose();predicted.dispose();status='disposed';},
  };
  return client;
}
