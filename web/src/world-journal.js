import {createWorld} from './world.js';
import {ACCEPT_PHYSICS_CHANGE} from './checkpoint-migration.js';
import {detached} from './detached.js';

export const PORTABLE_WORLD_JOURNAL_FORMAT='this.world.journal/1';
const MAX_FRAMES=16384;
const recordIds=(snapshot)=>[...new Set([
  ...snapshot.physics.pets.map(x=>x.key),...snapshot.physics.props.map(x=>x.key),
  ...snapshot.despawned.map(x=>x.id),
])].sort();
function observed(world,snapshot){
  return recordIds(snapshot).map(id=>({
    id,pose:world.pose(id)??null,
    kinematics:world.rigidBodyKinematics(id)??null,
    removal:world.removal(id)??null,
  }));
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

/**
 * Export a COMPLETE committed receipt journal. Never treat a ring tail, or a
 * continuation after restoring an opaque checkpoint, as a history from zero.
 * Source includes the authored JSON and referenced asset digests.
 */
export function exportWorldJournal(world){
  const frames=world.journal();
  if(world.journalStartTick!==1||frames.length!==world.tick||frames.length>MAX_FRAMES||
     frames.some((frame,i)=>frame.tick!==i+1))
    throw new TypeError('A complete World journal from tick zero is required');
  const snapshot=world.checkpoint();
  return {format:PORTABLE_WORLD_JOURNAL_FORMAT,source:snapshot.source,
    producer:snapshot.physics.producer,tick:world.tick,frames,final:observed(world,snapshot)};
}

/**
 * Replay only accepted public commands/options on a fresh world; no decoder
 * for obsolete opaque bytes is needed. A different producer can change the
 * branch of history. Never publish a partial world if a command is refused.
 * Receipts and final observations are witnesses, not a proof of bit parity.
 */
export async function replayWorldJournal(source,journal,{assetCatalog,mode,signal}={}){
  if(mode!==undefined&&mode!==ACCEPT_PHYSICS_CHANGE)throw new TypeError('Invalid journal replay mode');
  if(journal?.format!==PORTABLE_WORLD_JOURNAL_FORMAT||typeof journal.source!=='string'||
     typeof journal.producer!=='string'||!Number.isSafeInteger(journal.tick)||journal.tick<0||
     journal.tick>MAX_FRAMES||!Array.isArray(journal.frames)||journal.frames.length!==journal.tick||
     !Array.isArray(journal.final)||journal.frames.some((frame,i)=>frame?.tick!==i+1||!Array.isArray(frame.commands)))
    throw new TypeError('Invalid or incomplete portable World journal');
  signal?.throwIfAborted();
  journal=detached(journal,'journal');
  const world=await createWorld(source,{assetCatalog,journalLimit:0});
  try{
    signal?.throwIfAborted();
    const initial=world.checkpoint();
    if(initial.source!==journal.source)throw new TypeError('Journal source or asset catalog mismatch');
    const changed=initial.physics.producer!==journal.producer;
    if(changed&&mode!==ACCEPT_PHYSICS_CHANGE)throw new TypeError('Explicit accept-physics-change required for cross-producer replay');
    let firstReceiptDifference=null;
    for(const entry of journal.frames){
      signal?.throwIfAborted();
      const options={};
      for(const field of ['origin','wrenches','despawns','spawns','boxResizes']){
        if(entry[field]!==undefined)options[field]=entry[field];
      }
      const receipt=world.step(entry.commands,options);
      if(firstReceiptDifference===null&&!same(receipt,entry))firstReceiptDifference=receipt.tick;
    }
    const checkpoint=world.checkpoint();
    const finalMatches=same(observed(world,checkpoint),journal.final);
    const report={from:journal.producer,to:checkpoint.physics.producer,tick:world.tick,
      firstReceiptDifference,finalMatches,determinism:'not-guaranteed'};
    // Without explicit branching, even a same-producer witness mismatch is
    // a failure. A host may inspect a changed result only by opting in.
    if((firstReceiptDifference!==null||!finalMatches)&&mode!==ACCEPT_PHYSICS_CHANGE)
      throw new Error('World journal replay diverged from committed witnesses');
    return {checkpoint,report};
  }finally{world.dispose();}
}
