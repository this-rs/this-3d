import {CHECKPOINT_PRODUCER,CHECKPOINT_RAPIER_VERSION,CHECKPOINT_RAPIER_INTEGRITY} from './checkpoint-producer-generated.js';
import {detached} from './detached.js';

// A versioned codec registry, deliberately not a glob over producer hashes.
// These builds share the complete physics/2 binding schema and the same
// exact Rapier lock entry; they do NOT share a physics trajectory contract.
// Every new entry must have a real historical fixture, not a relabelled one.
const CODEC = Object.freeze({
  format:'metagochi.physics/2',
  binding:'this-3d.physics-binding/1',
  version:'0.21.0',
  integrity:'sha512-tCl1HPGwOhn5aCQbgqWbOH+Nx/5fnr3IPAnzQuR7zIhC/raqi2yxC6LhvZqjdI2El5hQgY5RDAwDrAjAi2FdPA==',
});
// The state ABI is an intentionally versioned data contract, independent of
// the source fingerprint. Bump physics-binding/1 when a restore mapping or
// solver snapshot interpretation changes incompatibly; backend lock changes
// automatically change the codec ID. Never reuse an ID for incompatible data.
const STATE_BINDING='this-3d.physics-binding/1';
export const CHECKPOINT_STATE_CODEC=STATE_BINDING+':rapier/'+CHECKPOINT_RAPIER_VERSION+':'+CHECKPOINT_RAPIER_INTEGRITY;
const prefix='this-3d.web-checkpoint-producer/1:sha256:';
const historic = new Map([
  ['f4682b036edb7b49506f2334e647b57124a7fda68fc93234d82b40ac4e96e40d','825e5d98675d2355158ae6db18d1e118df4faeeb'],
  ['17a5190ae2ab36f02d92f2cee3e5d579bb7b29292e71d65a3f374c0c3a5e9d1f','c1ac415dd744f048db17ebbc0d0a5ea6ee938dc0'],
  ['eaa80fe4764a8356ea86db2ca6009b8f83faace6a8e1b6665582ef5d9997e07c','5fa44e15f8387ae6ce28ee5dfcadb4643d83c220'],
  ['6dba6f7068d2b8d593ff093129232835a58ff90377f03f401115374b19418480','44fee1c339e2963d02903ebf88b568bf6f545392'],
].map(([digest,ref])=>[prefix+digest,ref]));

export const ACCEPT_PHYSICS_CHANGE='accept-physics-change';

// Numeric state has its own ABI, with no Rapier dependency. Each format
// version is part of the codec; breaking mapping changes bump this contract.
const NUMERIC_BINDING='this-3d.numeric-state/1';
const numericFormats=new Set(['this-3d.shallow-water/1','this-3d.shallow-water-2d/5',
  'this-3d.hydrostatic-plate/1','this-3d.hydrostatic-plate-2d/1','this-3d.hydrostatic-plate-pair-2d/1',
  'this.granular-layer/1','this.spring-lattice/1','this.coupling-port/1','this.coupling-network/1','this.porous-coupon/1','this.film/1','this.porous-medium/1','this.free-surface/1']);
export const numericStateCodec=format=>NUMERIC_BINDING+':'+format;
function leaves(snapshot){
  if(numericFormats.has(snapshot?.format))return [snapshot];
  switch(snapshot?.format){
    case CODEC.format: return [snapshot];
    case 'this.world.snapshot/2':
    case 'this.3d.lab.checkpoint/3':
      return [snapshot.physics];
    case 'this.coupled.snapshot/1':
    case 'this-3d.reciprocal-drag/2':
    case 'this-3d.spatial-water-exchange/2':
    case 'this-3d.spatial-water-exchange-2d/1':
      if(snapshot.world?.format!=='this.world.snapshot/2')throw new TypeError('Unsupported nested World checkpoint format');
      return snapshot.format==='this-3d.spatial-water-exchange-2d/1'
        ?[snapshot.world.physics,snapshot.water]:[snapshot.world.physics];
    default: throw new TypeError('Unsupported checkpoint migration format');
  }
}
function planLeaf(saved){
  const rigid=saved?.format===CODEC.format;
  if(!rigid&&!numericFormats.has(saved?.format))throw new TypeError('Unsupported checkpoint format');
  const currentCodec=rigid?CHECKPOINT_STATE_CODEC:numericStateCodec(saved.format);
  const from=saved.producer,to=CHECKPOINT_PRODUCER;
  if(from===to){
    if(saved.stateCodec!==currentCodec)throw new TypeError('Checkpoint state codec does not match this build');
    return {mode:'exact-producer',from,to,determinism:'same-producer-only'};
  }
  const revision=historic.get(from);
  const legacyABI=rigid
    ?STATE_BINDING===CODEC.binding&&CHECKPOINT_RAPIER_VERSION===CODEC.version&&CHECKPOINT_RAPIER_INTEGRITY===CODEC.integrity
    :NUMERIC_BINDING==='this-3d.numeric-state/1';
  const knownLegacy=saved.stateCodec===undefined&&revision!==undefined&&legacyABI;
  // A codec claim from trusted storage is a compatibility declaration, not authentication.
  const sameCodec=typeof from==='string'&&from.startsWith(prefix)&&
    /^[a-f0-9]{64}$/.test(from.slice(prefix.length))&&saved.stateCodec===currentCodec;
  if(!knownLegacy&&!sameCodec)
    throw new TypeError('Unsupported checkpoint producer migration; use the original reader or a portable journal');
  return {mode:'data-migration',from,to,...(knownLegacy?{sourceRevision:revision}:{}),determinism:'not-guaranteed'};
}

/** Inspect provenance, not content or authenticity. Never decodes a snapshot. */
export function planCheckpointMigration(snapshot){
  const headers=leaves(snapshot),plans=headers.map(planLeaf);
  if(plans.some(p=>p.from!==plans[0].from))throw new TypeError('Mixed checkpoint producers');
  // A mixed fluid/rigid envelope must have both of its expected schemas.
  if(snapshot?.format==='this-3d.spatial-water-exchange-2d/1'&&
     (headers[0]?.format!==CODEC.format||headers[1]?.format!=='this-3d.shallow-water-2d/5'))
    throw new TypeError('Unsupported nested checkpoint formats');
  if(!numericFormats.has(snapshot?.format)&&snapshot?.format!=='this-3d.spatial-water-exchange-2d/1'&&headers[0]?.format!==CODEC.format)
    throw new TypeError('Unsupported physics checkpoint format');
  return Object.freeze(plans[0]);
}
function admit(saved,format,mode){
  if(saved?.format!==format)throw new TypeError('Unsupported '+(format===CODEC.format?'physics ':'')+'checkpoint format; expected '+format);
  if(mode===undefined&&saved.producer!==CHECKPOINT_PRODUCER)
    throw new TypeError((format===CODEC.format?'Physics checkpoint':'Numeric checkpoint')+' producer does not match this build');
  if(mode!==undefined&&mode!==ACCEPT_PHYSICS_CHANGE)throw new TypeError('Invalid checkpoint migration mode');
  return planLeaf(saved).mode==='data-migration';
}
export function admitPhysicsCheckpoint(saved,mode){return admit(saved,CODEC.format,mode)}
export function admitNumericCheckpoint(saved,format,mode){
  if(!numericFormats.has(format))throw new TypeError('Unsupported numeric checkpoint format');
  return admit(saved,format,mode);
}
function clocks(saved){
  return [saved.tick,saved.time,...leaves(saved).flatMap(leaf=>[leaf.tick,leaf.time])];
}

/**
 * Stage an explicit migration through the checkpoint's real owner. The owner
 * must restore with the supplied mode, validate its own source/options/assets
 * and expose checkpoint()/dispose(). Never overwrites the original snapshot.
 * For persistent storage: publish the returned checkpoint and report together
 * in a new revision after validation, retaining the original.
 */
export async function migrateTrustedCheckpoint(snapshot,{restore,mode}={}){
  const report=planCheckpointMigration(snapshot);
  if(mode!==ACCEPT_PHYSICS_CHANGE)throw new TypeError('Explicit accept-physics-change required for migration');
  if(typeof restore!=='function')throw new TypeError('A checkpoint owner restore function is required');
  const originalClocks=clocks(snapshot), originalFormat=snapshot.format;
  // Stage a detached copy; owner validation cannot mutate the source save.
  const target=await restore(detached(snapshot,'checkpoint'),mode);
  try{
    const checkpoint=target.checkpoint();
    if(checkpoint.format!==originalFormat||planCheckpointMigration(checkpoint).mode!=='exact-producer'||
       clocks(checkpoint).some((clock,index)=>clock!==originalClocks[index]))
      throw new TypeError('Migrated checkpoint owner returned an incompatible format, producer or clock');
    return {checkpoint,report};
  }finally{target.dispose?.();}
}
