// A session between one authoritative World and its clients, over any byte
// transport the host provides. Every message has a version and a kind, and is
// readable JSON or its compact equivalent; commands, tick receipts and states
// anyone can read cross, never a world checkpoint. Transport, identity,
// authentication and rate limiting stay with the host: it decides which
// connection may drive which actor.
import {packValue,unpackValue} from './compact.js';
import {createInputHost} from './prediction.js';

export const NET_VERSION=2;
export const NET_TRACE_FORMAT='this.net-trace/1';
export const REFUSALS=Object.freeze(['version','document','run','evicted','oversize']);
export const CODECS=Object.freeze(['json','compact']);
const TICK=0x7fffffff, RECEIPT_BYTES=65536, STATE_BYTES=1<<20;
const HEX=/^[0-9a-f]{64}$/, RUN=/^[\w.-]{1,64}$/;
// Largest encoded size of each fixed-shape message; receipts, states and views have their own bounds.
const BYTES={hello:256,welcome:256,cmd:512,need:128,seen:128,refuse:128};
// First byte of a compact message, which no JSON text starts with; then the version.
const COMPACT=0xc3;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const str=(v,pattern)=>typeof v==='string'&&pattern.test(v);
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const only=(object,keys)=>Object.keys(object).every(key=>keys.includes(key));
const stamp=at=>at===undefined||int(at,0,TICK);
const command=c=>plain(c)&&only(c,['actor','tick','move','jump'])&&typeof c.actor==='string'&&c.actor.length>0&&c.actor.length<=64&&
  int(c.tick,0,TICK)&&Array.isArray(c.move)&&c.move.length===2&&c.move.every(Number.isFinite)&&Math.hypot(...c.move)<=1+1e-9&&
  (c.jump===undefined||typeof c.jump==='boolean');
// One entity of a view: who, which life of it, where in millimetres, and unless it is upright which way in ten-thousandths.
// One that was in the base already is named by its rank there, and told by how much it moved and turned.
const small=v=>int(v,-0x7fffffff,0x7fffffff);
const viewRow=row=>Array.isArray(row)&&(typeof row[0]==='string'
  ?(row.length===5||row.length===9)&&row[0].length>0&&row[0].length<=64&&int(row[1],0,TICK)&&row.slice(2).every(small)
  :(row.length===4||row.length===8)&&int(row[0],0,TICK)&&row.slice(1).every(small));
const shapes={
  // `at`: when the client asked, by its own clock. What answers that request says it back.
  hello:m=>only(m,['v','k','document','from','run','at'])&&str(m.document,HEX)&&int(m.from,0,TICK)&&(m.run===undefined||str(m.run,RUN))&&stamp(m.at),
  welcome:m=>only(m,['v','k','run','tick','first','window','at'])&&str(m.run,RUN)&&int(m.tick,0,TICK)&&int(m.first,1,TICK)&&int(m.window,1,256)&&stamp(m.at),
  // A command, and the last few before it in case they were lost.
  cmd:m=>only(m,['v','k','run','command','before'])&&str(m.run,RUN)&&command(m.command)&&
    (m.before===undefined||(Array.isArray(m.before)&&m.before.length>0&&m.before.length<=4&&m.before.every(command))),
  need:m=>only(m,['v','k','run','from','to','at'])&&str(m.run,RUN)&&int(m.from,1,TICK)&&int(m.to,m.from,TICK)&&stamp(m.at),
  // `key`: before this tick the authority rebuilt its world from its visible state, of this digest.
  rcpt:m=>only(m,['v','k','run','receipt','key','at'])&&str(m.run,RUN)&&plain(m.receipt)&&int(m.receipt.tick,1,TICK)&&Array.isArray(m.receipt.commands)&&
    (m.key===undefined||str(m.key,HEX))&&stamp(m.at),
  state:m=>only(m,['v','k','run','document','state'])&&str(m.run,RUN)&&str(m.document,HEX)&&plain(m.state)&&int(m.state.tick,0,TICK),
  // What lies around one viewer: what changed since `base`, or everything.
  view:m=>only(m,['v','k','run','tick','base','rows','gone'])&&str(m.run,RUN)&&int(m.tick,0,TICK)&&(m.base===undefined||int(m.base,0,m.tick))&&
    Array.isArray(m.rows)&&m.rows.every(viewRow)&&(m.gone===undefined||(Array.isArray(m.gone)&&m.gone.every(rank=>int(rank,0,TICK)))),
  seen:m=>only(m,['v','k','run','tick'])&&str(m.run,RUN)&&int(m.tick,0,TICK),
  refuse:m=>only(m,['v','k','reason'])&&REFUSALS.includes(m.reason),
};
const encoder=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true});
const limit=(kind,{maxReceiptBytes,maxStateBytes})=>kind==='rcpt'||kind==='view'?maxReceiptBytes:kind==='state'?maxStateBytes:BYTES[kind];
// Without a bound of its own a state is held to that of a receipt.
const bounds=({maxReceiptBytes=RECEIPT_BYTES,maxStateBytes=maxReceiptBytes,codec='json'}={})=>{
  if(!int(maxReceiptBytes,256,1<<20))throw new RangeError('Receipt size bound must lie within 256..1048576 bytes');
  if(!int(maxStateBytes,256,1<<24))throw new RangeError('State size bound must lie within 256..16777216 bytes');
  if(!CODECS.includes(codec))throw new TypeError('Unknown codec: '+codec);
  return {maxReceiptBytes,maxStateBytes,codec};
};

/**
 * `{v, k, …}` as UTF-8 JSON, or with `codec: 'compact'` as the same values in
 * fewer bytes. Throws on a shape this version does not define or a message over
 * its size bound.
 */
export function encodeMessage(message,options){
  const bound=bounds(options);
  if(!plain(message)||typeof message.k!=='string'||!Object.hasOwn(shapes,message.k))throw new TypeError('Unknown message kind');
  const full={v:NET_VERSION,...message};
  if(full.v!==NET_VERSION||!shapes[full.k](full))throw new TypeError('Invalid '+full.k+' message');
  let bytes;
  if(bound.codec==='json')bytes=encoder.encode(JSON.stringify(full));
  else{const {v,...rest}=full;bytes=packValue(rest,[COMPACT,v]);}
  if(bytes.length>limit(full.k,bound))
    throw new RangeError(`${full.k} message of ${bytes.length} bytes exceeds ${limit(full.k,bound)}`);
  return bytes;
}

/** Never throws on hostile input: `{ok: true, message}`, with `codec: 'compact'` when it was, or `{ok: false, reason}`. */
export function decodeMessage(bytes,options){
  const bound=bounds(options);
  if(!(bytes instanceof Uint8Array))return {ok:false,reason:'malformed'};
  if(bytes.length>Math.max(bound.maxReceiptBytes,bound.maxStateBytes))return {ok:false,reason:'oversize'};
  let message;
  const compact=bytes[0]===COMPACT;
  if(compact){
    // The version is read first: another one may write its values in another way.
    if(bytes.length<3)return {ok:false,reason:'malformed'};
    if(bytes[1]!==NET_VERSION)return {ok:false,reason:'version'};
    try{message=unpackValue(bytes,2);}catch{return {ok:false,reason:'malformed'};}
    if(!plain(message)||Object.hasOwn(message,'v')||typeof message.k!=='string')return {ok:false,reason:'malformed'};
    message={v:NET_VERSION,...message};
  }else{
    try{message=JSON.parse(decoder.decode(bytes));}catch{return {ok:false,reason:'malformed'};}
    if(!plain(message)||!int(message.v,0,TICK)||typeof message.k!=='string')return {ok:false,reason:'malformed'};
    // Another version may define kinds this one does not know: say so first.
    if(message.v!==NET_VERSION)return {ok:false,reason:'version'};
  }
  if(!Object.hasOwn(shapes,message.k))return {ok:false,reason:'malformed'};
  if(bytes.length>limit(message.k,bound))return {ok:false,reason:'oversize'};
  return shapes[message.k](message)?{ok:true,message,...(compact?{codec:'compact'}:{})}:{ok:false,reason:'malformed'};
}

const canonical=v=>Array.isArray(v)?'['+v.map(item=>item===undefined?'null':canonical(item)).join(',')+']'
  :plain(v)?'{'+Object.keys(v).filter(key=>v[key]!==undefined).sort().map(key=>JSON.stringify(key)+':'+canonical(v[key])).join(',')+'}'
  :JSON.stringify(v);
const sha256=async value=>{
  const digest=await crypto.subtle.digest('SHA-256',encoder.encode(canonical(value)));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
};
/** SHA-256 of the document with sorted keys: both sides must hold the same world source. */
export async function documentDigest(source){
  if(!plain(source))throw new TypeError('World document');
  return sha256(source);
}
/** SHA-256 of a visible state, told the same way: two sides that agree on it can go on from it. */
export async function stateDigest(state){
  if(!plain(state)||!int(state.tick,0,TICK))throw new TypeError('Visible state');
  return sha256(state);
}

const counters=()=>({sent:0,received:0,bytesOut:0,bytesIn:0,malformed:0,oversize:0,version:0,foreignRun:0,largest:{}});
const count=(stats,kind,bytes)=>{stats.sent++;stats.bytesOut+=bytes.length;stats.largest[kind]=Math.max(stats.largest[kind]??0,bytes.length);};

// --- What lies around a viewer ----------------------------------------------
// Every entity once per tick, as a row all viewers share. A row that says the
// same thing as at the last tick is the same row, so that what a viewer lacks
// is found by looking at which rows it was sent, not at what they say.
const MILLIMETRE=1000, TURN=10000, MAX_KEPT=64;
const whole=v=>Math.round(v)||0, UPRIGHT=[0,0,0,TURN];
const ranks=ids=>[...ids].sort();
const turnOf=row=>row.length>5?row.slice(5):UPRIGHT;
/** What makes `row` out of what the other side has. */
const difference=(rank,before,row)=>{
  const moved=[2,3,4].map(i=>row[i]-before[i]), turned=turnOf(row).map((v,i)=>v-turnOf(before)[i]);
  return [rank,...moved,...(turned.some(Boolean)?turned:[])];
};
const applied=(before,[,x,y,z,...turned])=>{
  const turn=turnOf(before).map((v,i)=>v+(turned[i]??0));
  return [before[0],before[1],before[2]+x,before[3]+y,before[4]+z,...(turn[0]||turn[1]||turn[2]?turn:[])];
};
function createAreas({cell=8,reach=1,keep=.25,kept=MAX_KEPT}={}){
  if(!(cell>=1&&cell<=1000)||!int(reach,0,8)||!(keep>=0&&keep<=1)||!int(kept,2,256))throw new RangeError('Session areas');
  const ticks=new Map();
  let latest=new Map();
  const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
  return {
    /** Read the world once, after a step. */
    observe(source,ids){
      // Told from the document, wherever the frame of the authority is: a viewer sees nobody jump when it moves.
      const rows=new Map(), cells=new Map(), [ox,oy,oz]=source.origin??[0,0,0];
      for(const id of ids()){
        const pose=source.pose(id);
        if(!pose)continue;
        const {position,rotation}=pose, [x,y,z]=[position[0]+ox,position[1]+oy,position[2]+oz], turned=rotation.map(v=>whole(v*TURN)), [a,b,c]=turned;
        const row=[id,source.rigidBodyReference(id)?.generation??0,whole(x*MILLIMETRE),whole(y*MILLIMETRE),whole(z*MILLIMETRE),...(a||b||c?turned:[])];
        const before=latest.get(id)?.row;
        const entry={row:before&&same(before,row)?before:row,x,z};
        rows.set(id,entry);
        const key=Math.floor(x/cell)+','+Math.floor(z/cell);
        if(!cells.has(key))cells.set(key,[]);
        cells.get(key).push(id);
      }
      latest=rows;
      ticks.set(source.tick,{rows,cells});
      for(const tick of ticks.keys())if(tick<=source.tick-kept)ticks.delete(tick);
    },
    /**
     * Who concerns a viewer at `at`: everything in the cells within `reach` of
     * its own, and what it already saw until that is a quarter of a cell further.
     */
    around(tick,at,held){
      const {rows,cells}=ticks.get(tick), found=new Set(), i=Math.floor(at[0]/cell), j=Math.floor(at[1]/cell);
      for(let di=-reach;di<=reach;di++)for(let dj=-reach;dj<=reach;dj++)for(const id of cells.get((i+di)+','+(j+dj))??[])found.add(id);
      const [x0,x1]=[(i-reach-keep)*cell,(i+reach+1+keep)*cell], [z0,z1]=[(j-reach-keep)*cell,(j+reach+1+keep)*cell];
      for(const id of held??[]){
        const entry=rows.get(id);
        if(entry&&entry.x>=x0&&entry.x<x1&&entry.z>=z0&&entry.z<z1)found.add(id);
      }
      return found;
    },
    row:(tick,id)=>ticks.get(tick)?.rows.get(id)?.row,
    place:(tick,id)=>{const entry=ticks.get(tick)?.rows.get(id);return entry&&[entry.x,entry.z];},
    has:tick=>ticks.has(tick),
  };
}

/**
 * Authoritative side. `run` names this start of the authority: a client that
 * still carries another run is refused, and so are its commands. Encoded
 * receipts are retained for `history` ticks; a client older than that comes in
 * by the last state the host has published, if there is one.
 *
 * `rebuild(state)` makes a world of this document from a visible state. With it
 * `keyframe()` publishes such a state, and the authority goes on from it like
 * everyone who enters there. `areas` serves the viewers.
 */
export function createSessionHost(given,{actors,run,document,window=32,history=256,maxReceiptBytes=RECEIPT_BYTES,maxStateBytes=STATE_BYTES,resendsPerTick=window,maxPeers=64,rebuild,areas,entities}={}){
  if(!str(run,RUN)||!str(document,HEX))throw new TypeError('Session host needs a run identifier and the document digest');
  if(!int(window,1,256)||!int(history,window,4096)||!int(resendsPerTick,1,256)||!int(maxPeers,1,256))throw new RangeError('Session host bounds');
  if(rebuild!==undefined&&typeof rebuild!=='function')throw new TypeError('Session host rebuilds with a function');
  if((areas===undefined)!==(entities===undefined)||(entities!==undefined&&typeof entities!=='function'&&!Array.isArray(entities)))throw new TypeError('Session areas need the entities they show, and no others');
  const {maxReceiptBytes:receiptBytes,maxStateBytes:stateBytes}=bounds({maxReceiptBytes,maxStateBytes}), options={maxReceiptBytes:receiptBytes,maxStateBytes:stateBytes};
  let world=given;
  const input=createInputHost(world,{actors,maxLead:window});
  const base=world.tick, retained=new Map(), peers=new Map();
  const stats={...counters(),resent:0,throttled:0,foreignActor:0,refused:0,unsendable:0,dropped:0,keyframes:0,entered:0,views:0};
  const around=areas===undefined?undefined:createAreas(areas), shown=typeof entities==='function'?entities:()=>entities;
  around?.observe(world,shown);
  // The last published state: its tick, its digest until the next receipt carries it, its message.
  let key;
  const first=()=>Math.max(base,world.tick-history)+1;
  const transmit=(peer,kind,bytes)=>{
    // A failing transport closes that peer; it never stops the authority.
    try{peer.send(bytes);}catch{peer.state='closed';stats.dropped++;return;}
    count(stats,kind,bytes);
  };
  // A message for several peers is written once in each codec they read; an answer to one of them says which request it answers.
  const written=message=>{const made={};return (codec,at)=>at===undefined?made[codec]??=encodeMessage(message,{...options,codec}):encodeMessage({...message,at},{...options,codec});};
  const say=(peer,message)=>transmit(peer,message.k,encodeMessage(message,{...options,codec:peer.codec}));
  const refuse=(peer,reason,state='new')=>{stats.refused++;say(peer,{k:'refuse',reason});peer.state=state;return reason;};
  const open=()=>[...peers.values()].filter(peer=>peer.state!=='closed');
  const show=peer=>{
    const tick=world.tick, at=peer.at??(peer.actor===undefined?undefined:around.place(tick,peer.actor));
    if(!at)return;
    const held=peer.shown.get(peer.latest), ids=around.around(tick,at,held);
    // The newest view this peer says it has, if the rows of that tick are still here.
    const from=peer.seen!==undefined&&around.has(peer.seen)?peer.shown.get(peer.seen):undefined;
    const order=ranks(from??[]), rank=new Map(order.map((id,at)=>[id,at])), rows=[], gone=order.flatMap((id,at)=>ids.has(id)?[]:[at]);
    for(const id of [...ids].sort()){
      const row=around.row(tick,id), before=rank.has(id)?around.row(peer.seen,id):undefined;
      // Another life under the same name is somebody else.
      if(!before||before[1]!==row[1])rows.push(row);
      else if(before!==row)rows.push(difference(rank.get(id),before,row));
    }
    peer.shown.set(tick,ids);peer.latest=tick;
    for(const old of peer.shown.keys())if(!around.has(old)||(peer.seen!==undefined&&old<peer.seen))peer.shown.delete(old);
    stats.views++;
    try{say(peer,{k:'view',run,tick,...(from?{base:peer.seen}:{}),rows,...(gone.length?{gone}:{})});}
    catch(error){if(!(error instanceof RangeError))throw error;refuse(peer,'oversize','closed');}
  };
  return {
    run,
    get tick(){return world.tick;},
    /** The world of the authority: another one after each keyframe. */
    get world(){return world;},
    get firstRetained(){return first();},
    /** Tick of the last published state, by which one can still enter. */
    get keyTick(){return key?.tick;},
    stats:()=>({...stats,largest:{...stats.largest},input:input.stats(),peers:open().length,retained:retained.size}),
    /**
     * Bind one connection. `actor` is who it may drive (none for an observer);
     * `send` carries bytes to it. A `view` peer is told what lies around its
     * actor, or around the place `look` gives, instead of every receipt.
     */
    connect(id,{actor,send,view=false}={}){
      if(typeof id!=='string'||!id||typeof send!=='function'||typeof view!=='boolean')throw new TypeError('Connection needs an identifier and a send function');
      if(actor!==undefined&&!actors.includes(actor))throw new TypeError('Unknown actor for this session: '+actor);
      if(view&&!around)throw new TypeError('This session has no areas to view');
      if(open().some(peer=>peer.id===id||(actor!==undefined&&peer.actor===actor)))throw new Error('Peer or actor already connected: '+id);
      if(open().length>=maxPeers)throw new RangeError('Session peer limit');
      const peer={id,actor,send,view,state:'new',codec:'json',budget:resendsPerTick,shown:new Map(),seen:undefined,latest:undefined,at:undefined};
      peers.set(id,peer);
      return {
        get state(){return peer.state;},
        close(){peer.state='closed';},
        /** Where an observer looks, in metres on the ground: `[x, z]`. */
        look(at){
          if(!view||!Array.isArray(at)||at.length!==2||!at.every(Number.isFinite))throw new TypeError('A viewer looks at a place [x, z]');
          peer.at=[...at];
        },
        /** Returns what was done with the message; never throws on its content. */
        receive(bytes){
          if(peer.state==='closed')return 'closed';
          stats.received++;stats.bytesIn+=bytes?.length??0;
          // Nothing a client sends is as long as a state.
          const decoded=decodeMessage(bytes,{maxReceiptBytes:receiptBytes});
          if(!decoded.ok){
            stats[decoded.reason]++;
            if(decoded.reason==='version')refuse(peer,'version');
            return decoded.reason;
          }
          // Each peer is answered in the codec it writes.
          peer.codec=decoded.codec??'json';
          const message=decoded.message;
          if(message.k==='hello'){
            if(message.document!==document)return refuse(peer,'document');
            // A run it was never given, or a tick this authority has not reached: another generation.
            if((message.run!==undefined&&message.run!==run)||message.from>world.tick){stats.foreignRun++;return refuse(peer,'run');}
            if(!view&&message.from<first()-1){
              // Too old for the receipts. It may still come in by the last published state, and be told everything since.
              if(!key||key.tick<first()-1)return refuse(peer,'evicted');
              let state;
              try{state=key.message(peer.codec);}catch(error){if(!(error instanceof RangeError))throw error;return refuse(peer,'oversize','closed');}
              stats.entered++;
              transmit(peer,'state',state);
            }
            peer.state='live';
            say(peer,{k:'welcome',run,tick:world.tick,first:first(),window,...(message.at===undefined?{}:{at:message.at})});
            return 'welcome';
          }
          if(!['cmd','need','seen'].includes(message.k)){stats.malformed++;return 'malformed';}
          if(message.run!==run){stats.foreignRun++;return refuse(peer,'run');}
          if(peer.state!=='live')return 'unwelcomed';
          if(message.k==='seen'){
            // Only what it was sent, and never backwards.
            if(!view||!peer.shown.has(message.tick)||message.tick<(peer.seen??0))return 'ignored';
            peer.seen=message.tick;
            return 'seen';
          }
          if(message.k==='cmd'){
            const commands=[...(message.before??[]),message.command];
            if(commands.some(({actor})=>actor!==peer.actor)){stats.foreignActor++;return 'foreign';}
            // The ones before it were sent already: they count only if they are news.
            for(const command of commands.slice(0,-1))input.submit(command,{again:true});
            return input.submit(message.command);
          }
          if(view)return 'ignored';
          if(message.from<first())return refuse(peer,'evicted');
          for(let tick=message.from;tick<=Math.min(message.to,world.tick,message.from+window-1);tick++){
            const receipt=retained.get(tick);
            if(!receipt)return refuse(peer,'oversize','closed');
            if(!peer.budget){stats.throttled++;break;}
            peer.budget--;stats.resent++;
            transmit(peer,'rcpt',receipt(peer.codec,message.at));
          }
          return 'resent';
        },
      };
    },
    /** Step the world with the commands queued for this tick and send its receipt to every live peer. */
    step(stepOptions){
      const receipt=input.step(stepOptions), follows=key?.tick===receipt.tick-1;
      let bytes=written({k:'rcpt',run,receipt,...(follows?{key:key.digest}:{})});
      try{bytes('json');}catch(error){if(!(error instanceof RangeError))throw error;bytes=undefined;}
      if(bytes){retained.set(receipt.tick,bytes);retained.delete(receipt.tick-history);}
      else stats.unsendable++;
      around?.observe(world,shown);
      for(const peer of peers.values()){
        peer.budget=resendsPerTick;
        if(peer.state!=='live')continue;
        if(peer.view){show(peer);continue;}
        // A receipt over the bound cannot be followed: fail closed rather than skip a tick.
        if(bytes)transmit(peer,'rcpt',bytes(peer.codec));else refuse(peer,'oversize','closed');
      }
      return receipt;
    },
    /**
     * Publish the state of the world at this tick, and go on from it: the
     * world is rebuilt from what is published, so that whoever enters by it
     * runs the same one. The world it replaces is disposed of.
     */
    async keyframe(){
      if(!rebuild)throw new Error('This session cannot rebuild its world');
      // Asked twice at one tick, it is one state: everyone goes on from the same.
      if(key?.tick===world.tick)return {tick:key.tick,digest:key.digest};
      const tick=world.tick, state=world.visible(), digest=await stateDigest(state), next=await rebuild(structuredClone(state));
      if(world.tick!==tick){next.dispose();throw new Error('The world moved while its keyframe was made');}
      input.replace(next);
      world.dispose();world=next;
      key={tick,digest,message:written({k:'state',run,document,state})};
      stats.keyframes++;
      return {tick,digest};
    },
  };
}

// How long the link takes to answer, in ticks: a smoothed round trip and how
// much it varies (Jacobson and Karels). Every answer says which request it is
// for, so that the answer to a second one is never taken for that to the first.
const LEAST=4;
function createPace(least,most){
  let smoothed, spread=0;
  return {
    sample(took){
      if(!(took>=0))return;
      if(smoothed===undefined){smoothed=took;spread=took/2;}
      else{spread=.75*spread+.25*Math.abs(smoothed-took);smoothed=.875*smoothed+.125*took;}
    },
    /** What to wait before asking again, twice as long each time nothing came. */
    wait:asked=>Math.min(most,Math.max(least,Math.ceil((smoothed===undefined?least:smoothed+Math.max(1,2*spread))))*2**Math.min(4,Math.max(0,asked-1))),
    get roundTrip(){return smoothed;},
  };
}

/**
 * Client side, around a predicted client. `tick(now)` is called once per
 * local tick: it greets the host until welcomed, asks again for receipts
 * that are known to exist and did not arrive, and greets again after silence.
 * Without `retry` the delay between two requests follows the link, and
 * without `patience` so does the time a receipt is given before the first.
 */
export function createSessionClient({client,document,send,window=32,retry,patience,timeout=30,buffer=4*window,maxReceiptBytes=RECEIPT_BYTES,maxStateBytes=STATE_BYTES,codec='json',repeats=0}={}){
  if(!client||typeof client.receive!=='function'||typeof send!=='function'||!str(document,HEX))
    throw new TypeError('Session client needs a predicted client, the document digest and a send function');
  if(!int(window,1,256)||(retry!==undefined&&!int(retry,1,256))||(patience!==undefined&&!int(patience,0,256))||!int(timeout,retry??1,4096)||!int(buffer,window,4096)||!int(repeats,0,4))throw new RangeError('Session client bounds');
  const options=bounds({maxReceiptBytes,maxStateBytes,codec}), pace=createPace(LEAST,Math.min(64,timeout));
  // What share of the receipts had to be asked for lately. A request that fails, or whose answer does, holds back all
  // that follows for a round trip or two: where that would take more than a tenth of the time, the first requests are
  // made close to each other.
  let missed=0;
  const copies=()=>{
    const failing=1-(1-missed)**2, held=missed*2*(pace.roundTrip??0);
    let count=1;
    while(count<4&&held*failing**count>.1)count++;
    return count;
  };
  const wait=times=>retry??(times<copies()?2:pace.wait(times-copies()+1));
  // How long after a later one a receipt that was only late has come: the most seen, forgotten slowly.
  let lateness=3;
  const given=()=>patience??Math.ceil(lateness);
  let status='connecting', reason, run, hostTick=0, passed=0, heard=-Infinity, greeted=-Infinity, greetings=0;
  const seen=new Set(), asked=new Map(), recent=[];
  // Receipts further ahead than the predicted client looks: they are not asked for twice.
  const kept=new Map();
  const stats={...counters(),hellos:0,needs:0,requested:0,adopted:0};
  const say=message=>{const bytes=encodeMessage(message,options);send(bytes);count(stats,message.k,bytes);};
  const hello=now=>{greeted=now;greetings++;stats.hellos++;say({k:'hello',document,from:client.confirmedTick,...(run===undefined?{}:{run}),at:now});};
  const end=why=>{status='refused';reason=why;return 'refused';};
  const give=({receipt,key})=>client.receive(receipt,...(key===undefined?[]:[{key,digest:stateDigest}]));
  const catchUp=async()=>{
    for(let tick=client.confirmedTick+1;kept.size&&client.status==='live'&&tick<=client.confirmedTick+window;tick++){
      const message=kept.get(tick);
      if(message&&kept.delete(tick))await give(message);
    }
    for(const tick of kept.keys())if(tick<=client.confirmedTick)kept.delete(tick);
  };
  const settle=()=>{
    for(const held of seen)if(held<=client.confirmedTick)seen.delete(held);
    for(const tick of asked.keys())if(tick<=client.confirmedTick)asked.delete(tick);
  };
  return {
    get status(){return status;},
    get reason(){return reason;},
    get run(){return run;},
    get hostTick(){return hostTick;},
    /** Ticks between a request and its answer, as measured. */
    get roundTrip(){return pace.roundTrip;},
    /** Ticks a receipt that is missing is given to come by itself. */
    get patience(){return given();},
    stats:()=>({...stats,largest:{...stats.largest},asked:asked.size,seen:seen.size,kept:kept.size}),
    /** Predict one tick and send its command. Before the welcome nothing is sent. */
    input(move,inputOptions){
      if(status==='refused')throw new Error('Session refused: '+reason);
      const made=client.input(move,inputOptions);
      if(made&&run!==undefined){
        say({k:'cmd',run,command:made,...(recent.length?{before:[...recent]}:{})});
        if(repeats){recent.push(made);if(recent.length>repeats)recent.shift();}
      }
      return made;
    },
    async receive(bytes,now){
      if(!int(now,0,TICK))throw new RangeError('Local tick');
      stats.received++;stats.bytesIn+=bytes?.length??0;
      const decoded=decodeMessage(bytes,options);
      if(!decoded.ok){stats[decoded.reason]++;return decoded.reason;}
      if(status==='refused')return 'refused';
      const message=decoded.message;
      if(message.k==='refuse')return end(message.reason);
      if(message.k==='state'){
        // The way in for one that is too late for the receipts. Another document, or another run, is not a way in.
        if(message.document!==document)return end('document');
        if(run!==undefined&&message.run!==run){stats.foreignRun++;return 'run';}
        if(message.state.tick<=client.confirmedTick)return 'stale';
        try{await client.adopt(message.state);}catch(error){if(!(error instanceof TypeError)&&!(error instanceof RangeError))throw error;return end('state');}
        run=message.run;stats.adopted++;await catchUp();settle();
        return 'state';
      }
      if(message.k==='welcome'){
        if(run!==undefined&&message.run!==run){stats.foreignRun++;return 'run';}
        // Too far ahead of what is confirmed here: the state that leads there was lost, and will be sent again.
        if(message.first>client.confirmedTick+1)return 'early';
        run=message.run;status='live';heard=now;hostTick=Math.max(hostTick,message.tick);
        pace.sample(now-message.at);
        greetings=0;
        // What the host stepped before this welcome will not come by itself: it is asked for at once.
        passed=Math.max(passed,message.tick);
        return 'welcome';
      }
      if(message.k!=='rcpt'){stats.malformed++;return 'malformed';}
      // Only the run this client was welcomed into is followed.
      if(message.run!==run){stats.foreignRun++;return 'run';}
      const tick=message.receipt.tick;
      heard=now;status='live';hostTick=Math.max(hostTick,tick);
      if(message.at!==undefined){
        pace.sample(now-message.at);
        // What was asked for before this, or with this and comes earlier in it, should have been here by now.
        if(retry===undefined)for(const [other,request] of asked)
          if(request.at!==undefined&&(request.at<message.at||(request.at===message.at&&other<tick)))request.due=Math.min(request.due,now+given());
      }
      const news=tick>client.confirmedTick&&!seen.has(tick);
      if(news&&tick>passed){
        missed+=((message.at===undefined?0:1)-missed)/64;
        if(message.at===undefined)lateness=asked.has(tick)?Math.min(window,Math.max(lateness,now-asked.get(tick).noted+1)):Math.max(1,lateness*.995);
      }
      const ahead=tick-client.confirmedTick;
      if(ahead>window){
        if(ahead>buffer)passed=Math.max(passed,tick); // and no more: it is let go, and will not come again by itself
        else if(news){seen.add(tick);kept.set(tick,message);}
        return 'receipt';
      }
      if(news)seen.add(tick);
      await give(message);
      await catchUp();
      settle();
      if(client.status!=='live')end(client.status);
      return 'receipt';
    },
    tick(now){
      if(!int(now,0,TICK))throw new RangeError('Local tick');
      if(status==='refused')return status;
      if(status==='live'&&now-heard>timeout)status='silent';
      // Greeting doubles as a probe: the welcome says how far the host is.
      if(status!=='live'||now-heard>=2*(retry??LEAST)){
        if(now-greeted>=wait(greetings))hello(now);
        if(status!=='live')return status;
      }
      // No more at once than one window, which is what the host answers in one of its ticks.
      const last=Math.min(hostTick,client.confirmedTick+buffer);
      let from, newest, ranges=0, wanted=0;
      const flush=to=>{
        if(from===undefined)return;
        stats.needs++;ranges++;say({k:'need',run,from,to,at:now});from=undefined;
      };
      for(let tick=client.confirmedTick+1;tick<=last&&ranges<4&&wanted<window;tick++){
        let due=false;
        if(!seen.has(tick)){
          // A receipt that is merely late is given the time to come before the first request.
          if(!asked.has(tick))asked.set(tick,{noted:now,due:tick<=passed?now:now+given(),times:0});
          due=asked.get(tick).due<=now;
        }
        if(due){const request=asked.get(tick);request.times++;request.at=now;request.due=now+wait(request.times);stats.requested++;wanted++;from??=tick;newest=tick;}else flush(newest);
      }
      flush(newest);
      return status;
    },
  };
}

/**
 * Client of a `view` connection: what lies around its actor, tick after tick,
 * and nothing about the rest. It simulates nothing. `entities()` is what the
 * newest view says, in metres.
 */
export function createViewClient({document,send,timeout=30,maxReceiptBytes=RECEIPT_BYTES,codec='compact'}={}){
  if(typeof send!=='function'||!str(document,HEX))throw new TypeError('View client needs the document digest and a send function');
  if(!int(timeout,1,4096))throw new RangeError('View client bounds');
  const options=bounds({maxReceiptBytes,codec}), pace=createPace(LEAST,Math.min(64,timeout)), views=new Map();
  const stats={...counters(),hellos:0,applied:0,late:0,lacking:0};
  let status='connecting', reason, run, tick=-1, heard=-Infinity, greeted=-Infinity, greetings=0;
  const say=message=>{const bytes=encodeMessage(message,options);send(bytes);count(stats,message.k,bytes);};
  const read=([id,generation,x,y,z,...turn])=>({id,generation,position:[x,y,z].map(v=>v/MILLIMETRE),rotation:turn.length?turn.map(v=>v/TURN):[0,0,0,1]});
  return {
    get status(){return status;},
    get reason(){return reason;},
    get run(){return run;},
    /** Tick of the newest view, or −1. */
    get viewTick(){return tick;},
    stats:()=>({...stats,largest:{...stats.largest},held:views.size}),
    /** By ID. */
    entities:()=>[...views.get(tick)?.values()??[]].map(read).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0),
    entity:id=>{const row=views.get(tick)?.get(id);return row&&read(row);},
    /** Drive the actor of this connection. The command names the tick it is for: the host's, and what the link takes. */
    command(command){
      if(status!=='live')return false;
      say({k:'cmd',run,command});
      return true;
    },
    receive(bytes,now){
      if(!int(now,0,TICK))throw new RangeError('Local tick');
      stats.received++;stats.bytesIn+=bytes?.length??0;
      const decoded=decodeMessage(bytes,options);
      if(!decoded.ok){stats[decoded.reason]++;return decoded.reason;}
      if(status==='refused')return 'refused';
      const message=decoded.message;
      if(message.k==='refuse'){status='refused';reason=message.reason;return 'refused';}
      if(message.k==='welcome'){
        if(run!==undefined&&message.run!==run){stats.foreignRun++;return 'run';}
        run=message.run;status='live';heard=now;
        pace.sample(now-message.at);
        greetings=0;
        return 'welcome';
      }
      if(message.k!=='view'){stats.malformed++;return 'malformed';}
      if(message.run!==run){stats.foreignRun++;return 'run';}
      heard=now;status='live';
      if(views.has(message.tick)||message.tick<=tick-MAX_KEPT){stats.late++;return 'late';}
      const base=message.base===undefined?new Map():views.get(message.base);
      // Told against a view that is no longer here: nothing can be made of it, nor is there need if a newer one came first.
      if(!base){const kind=message.tick<tick?'late':'lacking';stats[kind]++;return kind;}
      const order=ranks(base.keys()), made=new Map(base);
      if((message.gone??[]).some(rank=>rank>=order.length)||message.rows.some(([who])=>typeof who==='number'&&who>=order.length)){stats.malformed++;return 'malformed';}
      for(const rank of message.gone??[])made.delete(order[rank]);
      for(const row of message.rows)if(typeof row[0]==='string')made.set(row[0],row);else made.set(order[row[0]],applied(base.get(order[row[0]]),row));
      views.set(message.tick,made);stats.applied++;
      tick=Math.max(tick,message.tick);
      // The host never goes back before a view it was told of.
      for(const old of views.keys())if(old<(message.base??0)||old<=tick-MAX_KEPT)views.delete(old);
      say({k:'seen',run,tick});
      return 'view';
    },
    /** Once per local tick: greets the host until welcomed, and again after a silence. */
    tick(now){
      if(!int(now,0,TICK))throw new RangeError('Local tick');
      if(status==='refused')return status;
      if(status==='live'&&now-heard>timeout)status='silent';
      if(status!=='live'&&now-greeted>=pace.wait(greetings)){greeted=now;greetings++;stats.hellos++;say({k:'hello',document,from:0,...(run===undefined?{}:{run}),at:now});}
      return status;
    },
  };
}

// --- Local fault injection -------------------------------------------------
// A fate per message, in send order, per channel: -1 lost, d delivered after d
// ticks, [d1, d2] delivered twice. Unequal delays reorder. The trace is the
// only source of faults when replayed.
const fate=f=>f===-1||int(f,0,4096)||(Array.isArray(f)&&f.length===2&&f.every(d=>int(d,0,4096)));
function channel(next){
  const queue=[];
  let order=0;
  return {
    send(now,bytes){
      const drawn=next(now);
      if(drawn!==-1)for(const delay of [drawn].flat())queue.push({at:now+delay,order:order++,bytes:bytes.slice()});
      return drawn;
    },
    deliver(now){
      const due=queue.filter(row=>row.at<=now).sort((a,b)=>a.at-b.at||a.order-b.order);
      for(const row of due)queue.splice(queue.indexOf(row),1);
      return due.map(row=>row.bytes);
    },
    get waiting(){return queue.length;},
  };
}
const hash=name=>{let h=0x811c9dc5;for(const c of name)h=Math.imul(h^c.codePointAt(0),0x01000193)>>>0;return h;};

/** Draw fates from a seed and write them down. `outages` cut the channels whose name starts with `channel` during [from, to). */
export function recordInjections({seed=1,latency=0,jitter=0,loss=0,duplicate=0,outages=[]}={}){
  if(!int(seed,0,0xffffffff)||!int(latency,0,1024)||!int(jitter,0,1024)||!(loss>=0&&loss<1)||!(duplicate>=0&&duplicate<=1)||!Array.isArray(outages)||
     outages.some(o=>!plain(o)||!int(o.from,0,TICK)||!int(o.to,o.from,TICK)||(o.channel!==undefined&&typeof o.channel!=='string')))
    throw new TypeError('Injection profile');
  const channels={};
  return {
    link(name){
      if(typeof name!=='string'||!name||Object.hasOwn(channels,name))throw new Error('Channel name must be new: '+name);
      const fates=channels[name]=[], cut=outages.filter(o=>name.startsWith(o.channel??''));
      let state=(seed^hash(name))>>>0;
      const random=()=>(state=(Math.imul(state,1664525)+1013904223)>>>0)/2**32;
      const delay=()=>latency+Math.floor(random()*(jitter+1));
      return channel(now=>{
        const drawn=cut.some(o=>now>=o.from&&now<o.to)||random()<loss?-1:random()<duplicate?[delay(),delay()]:delay();
        fates.push(drawn);
        return drawn;
      });
    },
    trace:()=>({format:NET_TRACE_FORMAT,channels:structuredClone(channels)}),
  };
}

/** Replay a trace: no random source. Running past its end throws; `unused()` counts fates never consumed. */
export function replayInjections(trace){
  if(!plain(trace)||trace.format!==NET_TRACE_FORMAT||!plain(trace.channels)||
     Object.values(trace.channels).some(fates=>!Array.isArray(fates)||!fates.every(fate)))
    throw new TypeError('Injection trace');
  const cursors=new Map(Object.keys(trace.channels).map(name=>[name,0])), opened=new Set();
  return {
    link(name){
      if(!cursors.has(name)||opened.has(name))throw new Error('Channel is not in the trace or already open: '+name);
      opened.add(name);
      const fates=trace.channels[name];
      return channel(()=>{
        const at=cursors.get(name);
        if(at>=fates.length)throw new Error('Injection trace exhausted on '+name);
        cursors.set(name,at+1);
        return structuredClone(fates[at]);
      });
    },
    unused:()=>Object.keys(trace.channels).reduce((sum,name)=>sum+trace.channels[name].length-cursors.get(name),0),
  };
}
