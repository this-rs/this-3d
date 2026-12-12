import type {createWorld,Observation} from './world.js';

type World = Pick<Awaited<ReturnType<typeof createWorld>>,'actor'|'tick'>;
export type Percept = {id:string; observation:Observation};
export type PerceptRecord = {source:string; tick:number; data:string};
export type PerceptStore = {
  /** Durable, idempotent on (source,tick). Reject different data at the same key. */
  append(row:PerceptRecord):Promise<void>;
  /** Only this source, through the given tick inclusive, newest first. */
  recent(source:string,through:number,limit:number):Promise<PerceptRecord[]>;
};
export function bindActorMemory(world:World,binding:{
  worldId:string; sessionId:string; actorId:string; store:PerceptStore;
}):{
  /** Observe the bound actor now. Acknowledgement may arrive at a later tick. */
  remember():Promise<Percept>;
  /** Defaults to 8, range 1–32. */
  recall(limit?:number):Promise<Percept[]>;
};
/** Uses an existing @obrain-db/js handle. The host owns the writer and its lifetime. */
export function createObrainPerceptStore(db:{
  execute(query:string,params:Record<string,unknown>):Promise<{toArray():object[]}>;
  createNode(labels:string[],properties:object):unknown;
  checkpoint():void;
}):PerceptStore;
