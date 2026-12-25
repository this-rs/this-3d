// What a character is in the story, and what it remembers, belong to the
// host. The story is game data: a versioned profile and the canonical facts
// of each chapter. Memory is one isolated space per character, campaign and
// branch, provisioned when the host starts. It holds four classes of record
// that are never mixed: `attested` (a percept, an accepted decision, a body
// taken — written by the host from engine events), `dialogue` (what was said
// and heard, written by the host from accepted speech), and the two a
// controller may write, `memory` and `hypothesis`. Every record is anchored
// to the world, the branch, the incarnation and the tick it came from, and a
// write is idempotent on that anchor. Nothing here calls a model.

import {detached} from './detached.js';

export const STORY_FORMAT='this.story/1';
export const MEMORY_FORMAT='this.memory/1';
export const TURN_FORMAT='this.turn/1';
export const MEMORY_CLASSES=Object.freeze(['attested','dialogue','memory','hypothesis']);
const KINDS={attested:['percept','decision','body'],dialogue:['said','heard'],memory:['note'],hypothesis:['note']};
const KIND_ORDER=['body','percept','decision','said','heard','note'];
const LIMITS={chapters:32,facts:64,characters:64,text:400,note:500,data:16384,outbox:256,recall:32,notes:4,ordinal:99999,tick:9e9,incarnation:99999999,contextBytes:65536};
const ENCODER=new TextEncoder();
const scope=value=>typeof value==='string'&&/^[a-zA-Z0-9._-]{1,128}$/.test(value);
const name=value=>typeof value==='string'&&value.length<=64&&/^[a-z0-9]+(?:[-.][a-z0-9]+)*$/.test(value);
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const int=(value,min,max)=>Number.isInteger(value)&&value>=min&&value<=max;
const text=(value,max)=>typeof value==='string'&&value.length>0&&value.length<=max;
function need(ok,message){
  if(!ok)throw new TypeError('narrative: '+message);
}
const only=(value,keys,label)=>need(plain(value)&&Object.keys(value).every(key=>keys.includes(key)),'invalid '+label);

// --- The story: game data -------------------------------------------------
/** A versioned story: chapters of canonical facts, and for each character a versioned profile and what it knows. */
export function createStory(source){
  source=detached(source,'story');
  only(source,['format','id','revision','chapters','characters'],'story');
  need(source.format===STORY_FORMAT,'unsupported story format '+String(source.format));
  need(name(source.id)&&int(source.revision,1,0x7fffffff),'invalid story identity or revision');
  need(Array.isArray(source.chapters)&&source.chapters.length>0&&source.chapters.length<=LIMITS.chapters,'expected 1..'+LIMITS.chapters+' chapters');
  const facts=new Map(),chapters=[];
  for(const chapter of source.chapters){
    only(chapter,['id','title','facts'],'chapter');
    need(name(chapter.id)&&!chapters.includes(chapter.id)&&(chapter.title===undefined||text(chapter.title,120)),'invalid or duplicate chapter');
    need(Array.isArray(chapter.facts??[])&&(chapter.facts??[]).length<=LIMITS.facts,'invalid facts of chapter '+chapter.id);
    for(const fact of chapter.facts??[]){
      only(fact,['id','text'],'fact');
      need(name(fact.id)&&!facts.has(fact.id)&&text(fact.text,LIMITS.text),'invalid or duplicate fact in chapter '+chapter.id);
      facts.set(fact.id,{id:fact.id,chapter:chapter.id,text:fact.text});
    }
    chapters.push(chapter.id);
  }
  need(Array.isArray(source.characters)&&source.characters.length>0&&source.characters.length<=LIMITS.characters,'expected 1..'+LIMITS.characters+' characters');
  const characters=new Map();
  for(const character of source.characters){
    only(character,['id','profile','knows'],'character');
    need(name(character.id)&&!characters.has(character.id),'invalid or duplicate character');
    only(character.profile,['version','name','role','voice','goals'],'profile of '+character.id);
    const {version,name:called,role,voice,goals=[]}=character.profile;
    need(int(version,1,0x7fffffff)&&text(called,80)&&(role===undefined||text(role,120))&&(voice===undefined||text(voice,120))&&
      Array.isArray(goals)&&goals.length<=8&&goals.every(goal=>text(goal,160)),'invalid profile of '+character.id);
    need(Array.isArray(character.knows??[])&&(character.knows??[]).every(id=>facts.has(id))&&new Set(character.knows??[]).size===(character.knows??[]).length,
      character.id+' knows a fact the story does not hold');
    characters.set(character.id,{profile:structuredClone(character.profile),knows:new Set(character.knows??[])});
  }
  return {
    id:source.id,revision:source.revision,
    chapters:()=>[...chapters],
    characters:()=>[...characters.keys()],
    /**
     * What a controller is told about who it plays: the profile, and the
     * canonical facts this character knows in the chapters up to `through`.
     */
    brief(character,{through=chapters[chapters.length-1]}={}){
      const entry=characters.get(character);
      need(entry,'the story has no character '+String(character));
      need(chapters.includes(through),'the story has no chapter '+String(through));
      const open=new Set(chapters.slice(0,chapters.indexOf(through)+1));
      return {story:{id:source.id,revision:source.revision},chapter:through,character,profile:structuredClone(entry.profile),
        canon:[...facts.values()].filter(fact=>entry.knows.has(fact.id)&&open.has(fact.chapter)).map(fact=>({...fact}))};
    },
  };
}

// --- Memory records and stores ----------------------------------------------
const spaceOf=({world,campaign,branch,character})=>MEMORY_FORMAT+'/'+world+'/'+campaign+'/'+branch+'/'+character;
const idOf=record=>record.space+'/'+record.incarnation+'/'+record.tick+'/'+record.kind+'/'+record.ordinal;
// One key that orders the records of a space: by tick, then incarnation, kind and ordinal. Fixed width, so
// that it sorts as text the way it sorts as numbers; two records of a space never share it.
const pad=(value,width)=>String(value).padStart(width,'0');
const orderOf=record=>pad(record.tick,10)+'/'+pad(record.incarnation,8)+'/'+KIND_ORDER.indexOf(record.kind)+'/'+pad(record.ordinal,5);
const newestFirst=(a,b)=>a.order<b.order?1:a.order>b.order?-1:0;
function checkRecord(record,space){
  need(plain(record)&&record.space===space&&MEMORY_CLASSES.includes(record.class)&&KINDS[record.class].includes(record.kind)&&
    int(record.incarnation,1,LIMITS.incarnation)&&int(record.tick,0,LIMITS.tick)&&int(record.ordinal,0,LIMITS.ordinal)&&
    typeof record.data==='string'&&record.data.length<=LIMITS.data&&record.id===idOf(record)&&record.order===orderOf(record),'invalid memory record');
  return record;
}

/** A store in the process, for scripted runs and tests. Records are immutable: the same one again is kept, another under the same ID is refused. */
export function createMemoryStore(){
  const rows=new Map();
  return {
    async put(record){
      const held=rows.get(record.id),line=JSON.stringify(record);
      if(held===undefined){rows.set(record.id,line);return 'stored';}
      if(held!==line)throw new Error('Conflicting memory record '+record.id);
      return 'kept';
    },
    async recent(space,through,limit,cls){
      return [...rows.values()].map(line=>JSON.parse(line)).filter(row=>row.space===space&&row.class===cls&&row.tick<=through)
        .sort(newestFirst).slice(0,limit);
    },
    async get(id){
      const line=rows.get(id);
      return line===undefined?undefined:JSON.parse(line);
    },
    get size(){return rows.size;},
  };
}

/**
 * Several stores read as one, only the last of which is written. For a base
 * that a later session can reopen for reading but not for writing: each
 * session writes its own segment over the closed ones. A record found in an
 * earlier segment is kept there, never copied; a different fact under its
 * anchor is refused, whichever segment holds it.
 */
export function createLayeredMemoryStore({earlier=[],current}={}){
  const shaped=store=>typeof store?.get==='function'&&typeof store.recent==='function';
  need(Array.isArray(earlier)&&earlier.length<=64&&earlier.every(shaped)&&(current===undefined||(shaped(current)&&typeof current.put==='function'))&&
    (earlier.length>0||current!==undefined),'expected earlier stores to read and at most one current store to write');
  const layers=current===undefined?earlier:[...earlier,current];
  return {
    async put(record){
      for(const store of earlier){
        const held=await store.get(record.id);
        if(held===undefined)continue;
        if(JSON.stringify(held)!==JSON.stringify(record))throw new Error('Conflicting memory record '+record.id);
        return 'kept';
      }
      if(current===undefined)throw new Error('This memory is read-only: no segment is open for writing');
      return current.put(record);
    },
    async get(id){
      for(let index=layers.length-1;index>=0;index--){
        const held=await layers[index].get(id);
        if(held!==undefined)return held;
      }
      return undefined;
    },
    async recent(space,through,limit,cls){
      const seen=new Map();
      for(const store of layers)for(const row of await store.recent(space,through,limit,cls))if(!seen.has(row.id))seen.set(row.id,row);
      return [...seen.values()].sort(newestFirst).slice(0,limit);
    },
  };
}

// A single writer owns a database handle: serialize, and let a failed write be retried.
const queues=new WeakMap();
function serialize(db,operation){
  const result=(queues.get(db)??Promise.resolve()).then(operation);
  queues.set(db,result.then(()=>{},()=>{}));
  return result;
}
/**
 * The same store on an Obrain database the host opened. Structural dependency
 * on `@obrain-db/js`: nothing is imported here. Every query is fixed and
 * filtered on the space; no schema is discovered and no query comes from a
 * controller.
 */
export function createObrainMemoryStore(db){
  need(typeof db?.execute==='function'&&typeof db.createNode==='function'&&typeof db.checkpoint==='function','expected an Obrain database handle');
  const fields=' RETURN m._uuid AS rid, m._agent AS rspace, m._class AS rclass, m._kind AS rkind, m._incarnation AS rbody, m._tick AS rtick, m._ordinal AS rslot, m._order AS rpos, m._data AS rdata';
  const unpack=row=>({space:row.rspace,class:row.rclass,kind:row.rkind,incarnation:row.rbody,tick:row.rtick,ordinal:row.rslot,data:row.rdata,id:row.rid,order:row.rpos});
  return {
    put(record){
      return serialize(db,async()=>{
        const held=(await db.execute('MATCH (m:CharacterMemory) WHERE m._uuid = $rid'+fields+' LIMIT 2',{rid:record.id})).toArray().map(unpack);
        let outcome='kept';
        if(!held.length){
          db.createNode(['CharacterMemory'],{_uuid:record.id,_agent:record.space,_class:record.class,_kind:record.kind,_incarnation:record.incarnation,
            _tick:record.tick,_ordinal:record.ordinal,_order:record.order,_data:record.data});
          outcome='stored';
        }else if(held.length!==1||JSON.stringify(held[0])!==JSON.stringify(record))throw new Error('Conflicting memory record '+record.id);
        // Durable before it is reported, on a first write and on a retry alike.
        db.checkpoint();
        return outcome;
      });
    },
    get(id){
      return serialize(db,async()=>{
        const held=(await db.execute('MATCH (m:CharacterMemory) WHERE m._uuid = $rid'+fields+' LIMIT 2',{rid:id})).toArray().map(unpack);
        if(held.length>1)throw new Error('Conflicting memory record '+id);
        return held[0];
      });
    },
    recent(space,through,limit,cls){
      need(int(limit,1,LIMITS.recall),'expected 1..'+LIMITS.recall+' records');
      return serialize(db,async()=>(await db.execute('MATCH (m:CharacterMemory) WHERE m._agent = $rspace AND m._class = $rclass AND m._tick <= $through'+fields+
        ' ORDER BY rpos DESC LIMIT '+limit,{rspace:space,rclass:cls,through})).toArray().map(unpack));
    },
  };
}

/**
 * The memory of one character on one branch of one campaign. Records go to a
 * bounded outbox first, in the tick that produced them; `publish` sends them
 * to the store later, outside the simulation loop, and may be repeated.
 */
function createCharacterMemory(scopeOf,store,limit,saved){
  const space=spaceOf(scopeOf),outbox=[],recent=new Map();
  let status=store?'bound':'absent',failure,resumed=0;
  const counts={attested:0,dialogue:0,memory:0,hypothesis:0,published:0,kept:0,unrecorded:0};
  if(saved!==undefined){
    need(plain(saved)&&saved.format===MEMORY_FORMAT&&saved.space===space&&Array.isArray(saved.pending)&&saved.pending.length<=limit,
      'this memory checkpoint is not the one of '+space);
    for(const record of saved.pending)outbox.push(structuredClone(checkRecord(record,space)));
    if(outbox.length&&store){status='resumed';resumed=outbox.length;}
  }
  const queue=(cls,kind,{incarnation,tick,ordinal=0},data)=>{
    need(MEMORY_CLASSES.includes(cls)&&KINDS[cls].includes(kind),'a '+String(cls)+' record cannot be a '+String(kind));
    need(int(incarnation,1,LIMITS.incarnation)&&int(tick,0,LIMITS.tick)&&int(ordinal,0,LIMITS.ordinal),'a record needs its incarnation, tick and ordinal');
    let line;
    try{line=JSON.stringify(data);}catch{line=undefined;}
    need(typeof line==='string'&&line.length<=LIMITS.data,'record data must be JSON within '+LIMITS.data+' characters');
    // With no store the host was told at start: nothing is queued, and it is counted.
    if(!store){counts.unrecorded++;return {status:'absent'};}
    const record={space,class:cls,kind,incarnation,tick,ordinal,data:line};
    record.id=idOf(record);record.order=orderOf(record);
    // Published a moment ago: nothing to send again.
    const sent=recent.get(record.id);
    if(sent!==undefined){
      if(sent!==JSON.stringify(record))throw new Error('narrative: conflicting record for '+record.id);
      return {status:'kept',id:record.id};
    }
    const twin=outbox.find(row=>row.id===record.id);
    if(twin){
      if(JSON.stringify(twin)!==JSON.stringify(record))throw new Error('narrative: conflicting record for '+record.id);
      return {status:'queued',id:record.id};
    }
    if(outbox.length>=limit)throw new RangeError('narrative: the outbox of '+scopeOf.character+' is full ('+limit+'): publish before recording more');
    outbox.push(record);counts[cls]++;
    return {status:'queued',id:record.id};
  };
  return {
    space,
    status:()=>status,
    pending:()=>outbox.length,
    counts:()=>({...counts}),
    queue,
    /** Send the outbox to the store, oldest first. A failure keeps what is left and says so; a retry sends it again. */
    async publish(){
      if(!store)return {status:'absent',published:0,kept:0,pending:0};
      let published=0,kept=0;
      while(outbox.length){
        let outcome;
        try{outcome=await store.put(structuredClone(outbox[0]));}
        catch(error){
          status='lost';failure=String(error?.message??error);
          return {status,published,kept,pending:outbox.length,error:failure};
        }
        if(outcome!=='stored'&&outcome!=='kept')throw new Error('narrative: invalid store answer');
        const done=outbox.shift();
        recent.set(done.id,JSON.stringify(done));
        if(recent.size>512)recent.delete(recent.keys().next().value);
        if(outcome==='stored'){published++;counts.published++;}else{kept++;counts.kept++;}
      }
      const report={status:'bound',published,kept,pending:0,...(status==='lost'||status==='resumed'?{resumed:status==='resumed'?resumed:published+kept}:{})};
      status='bound';failure=undefined;resumed=0;
      return report;
    },
    /** The newest records of each class through a tick, newest first, checked against this space. */
    async recall({through,limit=8,classes=MEMORY_CLASSES}={}){
      need(int(through,0,LIMITS.tick)&&int(limit,1,LIMITS.recall)&&Array.isArray(classes)&&classes.every(cls=>MEMORY_CLASSES.includes(cls)),'invalid recall');
      const out={status,through,pending:outbox.length,...(failure===undefined?{}:{error:failure})};
      for(const cls of MEMORY_CLASSES)out[cls]=[];
      if(!store)return out;
      for(const cls of classes){
        let rows;
        try{rows=await store.recent(space,through,limit,cls);}
        catch(error){
          status='lost';failure=String(error?.message??error);
          return {...out,status,error:failure};
        }
        need(Array.isArray(rows)&&rows.length<=limit,'invalid memory result');
        let last;
        for(const row of rows){
          checkRecord(row,space);
          need(row.class===cls&&row.tick<=through&&(last===undefined||row.order<last),'memory out of scope or order');
          last=row.order;
        }
        // What is still in the outbox is remembered too, and marked as not yet durable.
        const waiting=outbox.filter(row=>row.class===cls&&row.tick<=through&&!rows.some(held=>held.id===row.id));
        out[cls]=[...rows.map(row=>[row,true]),...waiting.map(row=>[row,false])].sort((a,b)=>newestFirst(a[0],b[0])).slice(0,limit)
          .map(([row,durable])=>({id:row.id,kind:row.kind,incarnation:row.incarnation,tick:row.tick,data:JSON.parse(row.data),...(durable?{}:{durable:false})}));
      }
      return out;
    },
    /**
     * The record a note cites, if this space holds it: in the store, or still in
     * the outbox. A character resolves sources in its own space only.
     */
    async source(id){
      if(typeof id!=='string'||!id.startsWith(space+'/')||!store)return undefined;
      let row=outbox.find(record=>record.id===id);
      if(!row){
        try{row=await store.get(id);}
        catch(error){status='lost';failure=String(error?.message??error);return undefined;}
      }
      if(row===undefined)return undefined;
      checkRecord(row,space);
      return {id:row.id,class:row.class,kind:row.kind,incarnation:row.incarnation,tick:row.tick,data:JSON.parse(row.data)};
    },
    checkpoint:()=>({format:MEMORY_FORMAT,space,pending:structuredClone(outbox)}),
  };
}

/**
 * The memory spaces of a campaign branch, provisioned once: one per listed
 * character and no other. The store is not handed out. With no store, memory
 * is `absent`, and every space says so.
 */
export function createMemoryHost({world,campaign,branch,store,characters,outbox=LIMITS.outbox,checkpoint}={}){
  need(scope(world)&&scope(campaign)&&scope(branch),'expected world, campaign and branch identities');
  need(store===undefined||(typeof store?.put==='function'&&typeof store.recent==='function'&&typeof store.get==='function'),'a store has put, get and recent');
  need(Array.isArray(characters)&&characters.length>0&&characters.length<=LIMITS.characters&&characters.every(name)&&new Set(characters).size===characters.length,
    'expected the characters whose memory is provisioned');
  need(int(outbox,1,4096),'invalid outbox limit');
  if(checkpoint!==undefined){
    need(plain(checkpoint)&&checkpoint.format===MEMORY_FORMAT&&plain(checkpoint.memories),'invalid memory checkpoint');
    need(checkpoint.world===world&&checkpoint.campaign===campaign&&checkpoint.branch===branch,
      'this memory checkpoint belongs to '+String(checkpoint.world)+'/'+String(checkpoint.campaign)+'/'+String(checkpoint.branch));
    need(Object.keys(checkpoint.memories).every(character=>characters.includes(character)),'the memory checkpoint holds a character that is not provisioned');
  }
  const spaces=new Map(characters.map(character=>[character,
    createCharacterMemory({world,campaign,branch,character},store,outbox,checkpoint?.memories[character])]));
  return {
    world,campaign,branch,
    characters:()=>[...spaces.keys()],
    /** The memory of a provisioned character. Anyone else has none here: no default space, no fallback. */
    open(character){
      const memory=spaces.get(character);
      need(memory,'no memory space was provisioned for '+String(character)+' on '+world+'/'+campaign+'/'+branch);
      return memory;
    },
    async publish(){
      const report={};
      for(const [character,memory] of spaces)report[character]=await memory.publish();
      return report;
    },
    checkpoint:()=>({format:MEMORY_FORMAT,world,campaign,branch,
      memories:Object.fromEntries([...spaces].map(([character,memory])=>[character,memory.checkpoint()]))}),
  };
}

// --- One interface for a rule, a player or a model ----------------------------
const bytesOf=value=>ENCODER.encode(JSON.stringify(value)).byteLength;
// Four ordinals per ticket, within the range a record may carry.
const slot=ticket=>(ticket%25000)*LIMITS.notes;
/**
 * Turns over a cast (`@this-rs/3d/incarnation`), a story and a memory host.
 * `turn` gives a controller everything it may know, as plain data within a
 * byte budget; `decide` takes its answer; `step` advances the world and
 * records what was accepted. Whoever answers — a rule, a player, a model
 * behind a harness — sees the same two shapes.
 */
export function createNarrativeHost({cast,story,memory,chapter,contextBytes=8192,recall=6,now=()=>performance.now()}={}){
  need(typeof cast?.begin==='function'&&typeof cast.submit==='function'&&typeof cast.step==='function'&&scope(cast.world)&&scope(cast.branch),'expected a cast');
  need(typeof story?.brief==='function','expected a story');
  need(memory===undefined||(typeof memory?.open==='function'&&memory.world===cast.world&&memory.branch===cast.branch),
    'the memory host must be the one of this world and branch');
  need(int(contextBytes,512,LIMITS.contextBytes)&&int(recall,1,LIMITS.recall)&&typeof now==='function','invalid context budget, recall limit or clock');
  need(chapter===undefined||story.chapters().includes(chapter),'the story has no chapter '+String(chapter));
  const measures=new Map(),open=new Map(),accepted=new Map();
  const measure=character=>{
    if(!measures.has(character))measures.set(character,{turns:0,contextBytes:{last:0,max:0},trimmed:0,decisions:{queued:0,rejected:0,committed:0,stopped:0},
      decisionTicks:{last:0,max:0},decisionMillis:{last:0,max:0},notes:0});
    return measures.get(character);
  };
  const spaceFor=character=>memory?.characters().includes(character)?memory.open(character):undefined;
  const record=(character,cls,kind,anchor,data)=>spaceFor(character)?.queue(cls,kind,anchor,data);
  return {
    /** Everything this character may know now: who it is, what it sees and hears, what it remembers. Plain data. */
    async turn(character){
      const {ticket,observation,heard}=cast.begin(character);
      const brief=story.brief(character,chapter===undefined?{}:{through:chapter});
      const space=spaceFor(character);
      const body=cast.incarnation(character);
      // The same anchors give the same records: recording a body or a percept twice stores it once.
      record(character,'attested','body',{incarnation:ticket.incarnation,tick:body.boundAt},{body:ticket.body,boundAt:body.boundAt});
      record(character,'attested','percept',{incarnation:ticket.incarnation,tick:ticket.observedAt},{observation});
      const remembered=space?await space.recall({through:ticket.observedAt,limit:recall}):
        {status:'absent',through:ticket.observedAt,pending:0,attested:[],dialogue:[],memory:[],hypothesis:[]};
      // A note may cite the attested record it was drawn from: say whether this space still holds it.
      for(const cls of ['memory','hypothesis'])for(const row of remembered[cls]){
        if(typeof row.data?.source!=='string')continue;
        const cited=await space.source(row.data.source);
        row.source=cited&&(cited.class==='attested'||cited.class==='dialogue')?{id:cited.id,class:cited.class,kind:cited.kind,tick:cited.tick}:{id:row.data.source,missing:true};
      }
      const context={format:TURN_FORMAT,ticket,observation,heard,brief,memory:remembered};
      // Stay within the budget by dropping the oldest remembered records, the longest class first.
      let trimmed=0;
      while(bytesOf(context)>contextBytes){
        const longest=MEMORY_CLASSES.map(cls=>remembered[cls]).sort((a,b)=>b.length-a.length)[0];
        if(!longest.length)throw new RangeError('narrative: the context of '+character+' does not fit in '+contextBytes+' bytes even with no memory');
        longest.pop();trimmed++;
      }
      context.budget={bytes:bytesOf(context),limit:contextBytes,trimmed};
      const row=measure(character);
      row.turns++;row.trimmed+=trimmed;row.contextBytes.last=context.budget.bytes;row.contextBytes.max=Math.max(row.contextBytes.max,context.budget.bytes);
      open.set(ticket.id,{issued:now(),shown:new Set([...remembered.attested,...remembered.dialogue].map(row=>row.id))});
      if(open.size>4096)open.delete(open.keys().next().value);
      return context;
    },
    /**
     * The controller's answer to a turn: `{intent, notes?}`. A note is the
     * controller's own `memory` or `hypothesis`; it is kept only when the
     * decision is accepted, and never becomes an attested fact.
     */
    decide(ticket,answer){
      const intent=plain(answer)?answer.intent:undefined,notes=plain(answer)?answer.notes??[]:[];
      // A note may cite a record of the context of this very turn, and nothing else: no invented source.
      const shown=open.get(ticket?.id)?.shown;
      const shaped=plain(answer)&&Object.keys(answer).every(key=>key==='intent'||key==='notes')&&Array.isArray(notes)&&notes.length<=LIMITS.notes&&
        notes.every(note=>plain(note)&&Object.keys(note).every(key=>['class','text','source'].includes(key))&&(note.class==='memory'||note.class==='hypothesis')&&text(note.text,LIMITS.note));
      const sourced=shaped&&notes.every(note=>note.source===undefined||shown?.has(note.source)===true);
      let decision=cast.submit(ticket,shaped&&sourced?intent:null);
      if(shaped&&!sourced&&decision.reason==='invalid-intent')decision={...decision,reason:'unsourced-note'};
      const character=decision.character;
      if(typeof character==='string'&&measures.has(character)){
        const row=measures.get(character),timing=open.get(decision.ticket);
        row.decisions[decision.status]++;
        if(timing){
          const ticks=decision.validatedAt-decision.observedAt,millis=now()-timing.issued;
          row.decisionTicks.last=ticks;row.decisionTicks.max=Math.max(row.decisionTicks.max,ticks);
          row.decisionMillis.last=millis;row.decisionMillis.max=Math.max(row.decisionMillis.max,millis);
          open.delete(decision.ticket);
        }
        if(decision.status==='queued'){
          // What was accepted goes into the record of the decision, when the step commits it.
          accepted.set(decision.ticket,structuredClone(intent));
          if(accepted.size>4096)accepted.delete(accepted.keys().next().value);
          notes.forEach((note,index)=>record(character,note.class,'note',{incarnation:decision.incarnation,tick:decision.observedAt,ordinal:slot(decision.ticket)+index},
            {ticket:decision.ticket,text:note.text,...(note.source===undefined?{}:{source:note.source})}));
          row.notes+=notes.length;
        }
      }
      return decision;
    },
    /** One world step. Accepted decisions and delivered speech are recorded for who they concern. */
    step(manual=[],options={}){
      const result=cast.step(manual,options);
      for(const decision of result.decisions){
        if(typeof decision.character!=='string')continue;
        if(measures.has(decision.character)&&decision.status!=='queued')measures.get(decision.character).decisions[decision.status]++;
        // A refusal is not something that happened in the world: it is not attested.
        if(decision.status!=='committed'&&decision.status!=='stopped')continue;
        // One anchor per ticket and outcome: a plan that ends and the next one that starts may share a tick.
        const ordinal=slot(decision.ticket)+(decision.status==='committed'?0:1);
        record(decision.character,'attested','decision',{incarnation:decision.incarnation,tick:decision.validatedAt,ordinal},
          {ticket:decision.ticket,kind:decision.kind,status:decision.status,...(decision.reason===undefined?{}:{reason:decision.reason}),observedAt:decision.observedAt,
            ...(accepted.has(decision.ticket)?{intent:accepted.get(decision.ticket)}:{})});
        if(decision.status==='stopped'||decision.kind==='say'||decision.kind==='wait')accepted.delete(decision.ticket);
      }
      for(const said of result.events){
        record(said.from.character,'dialogue','said',{incarnation:said.from.incarnation,tick:said.tick,ordinal:said.seq%(LIMITS.ordinal+1)},{to:said.to.character,text:said.text,seq:said.seq});
        record(said.to.character,'dialogue','heard',{incarnation:said.to.incarnation,tick:said.tick,ordinal:said.seq%(LIMITS.ordinal+1)},{from:said.from.character,text:said.text,seq:said.seq});
      }
      return result;
    },
    /** Publish the outboxes. Outside the simulation loop; safe to repeat. */
    flush:()=>memory?memory.publish():Promise.resolve({}),
    /** What the turns cost: context bytes, decision delay in ticks and on the host clock, records written. */
    metrics(){
      const out={};
      for(const [character,row] of measures)out[character]={...structuredClone(row),records:spaceFor(character)?.counts()??null};
      return out;
    },
    /**
     * The two host-side tables, to save next to a world checkpoint. They are
     * two saves, not one transaction: after a restart the outbox is published
     * again, and the store keeps what it already had.
     */
    checkpoint:()=>({cast:cast.checkpoint(),memory:memory?memory.checkpoint():null}),
  };
}
