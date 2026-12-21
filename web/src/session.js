// A session between one authoritative World and its clients, over any byte
// transport the host provides. Every message is readable JSON with a version
// and a kind; only commands and tick receipts cross. No world checkpoint is
// ever encoded. Transport, identity, authentication and rate limiting stay
// with the host: it decides which connection may drive which actor.
import {createInputHost} from './prediction.js';

export const NET_VERSION=1;
export const NET_TRACE_FORMAT='this.net-trace/1';
export const REFUSALS=Object.freeze(['version','document','run','evicted','oversize']);
const TICK=0x7fffffff, RECEIPT_BYTES=65536;
const HEX=/^[0-9a-f]{64}$/, RUN=/^[\w.-]{1,64}$/;
// Largest encoded size of each fixed-shape message; receipts have their own bound.
const BYTES={hello:256,welcome:256,cmd:256,need:128,refuse:128};
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const str=(v,pattern)=>typeof v==='string'&&pattern.test(v);
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const only=(object,keys)=>Object.keys(object).every(key=>keys.includes(key));
const command=c=>plain(c)&&only(c,['actor','tick','move','jump'])&&typeof c.actor==='string'&&c.actor.length>0&&c.actor.length<=64&&
  int(c.tick,0,TICK)&&Array.isArray(c.move)&&c.move.length===2&&c.move.every(Number.isFinite)&&Math.hypot(...c.move)<=1+1e-9&&
  (c.jump===undefined||typeof c.jump==='boolean');
const shapes={
  hello:m=>only(m,['v','k','document','from','run'])&&str(m.document,HEX)&&int(m.from,0,TICK)&&(m.run===undefined||str(m.run,RUN)),
  welcome:m=>only(m,['v','k','run','tick','first','window'])&&str(m.run,RUN)&&int(m.tick,0,TICK)&&int(m.first,1,TICK)&&int(m.window,1,256),
  cmd:m=>only(m,['v','k','run','command'])&&str(m.run,RUN)&&command(m.command),
  need:m=>only(m,['v','k','run','from','to'])&&str(m.run,RUN)&&int(m.from,1,TICK)&&int(m.to,m.from,TICK),
  rcpt:m=>only(m,['v','k','run','receipt'])&&str(m.run,RUN)&&plain(m.receipt)&&int(m.receipt.tick,1,TICK)&&Array.isArray(m.receipt.commands),
  refuse:m=>only(m,['v','k','reason'])&&REFUSALS.includes(m.reason),
};
const encoder=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true});
const limit=(kind,maxReceiptBytes)=>kind==='rcpt'?maxReceiptBytes:BYTES[kind];
const receiptBound=({maxReceiptBytes=RECEIPT_BYTES}={})=>{
  if(!int(maxReceiptBytes,256,1<<20))throw new RangeError('Receipt size bound must lie within 256..1048576 bytes');
  return maxReceiptBytes;
};

/** UTF-8 JSON `{v, k, …}`. Throws on a shape this version does not define or a message over its size bound. */
export function encodeMessage(message,options){
  const maxReceiptBytes=receiptBound(options);
  if(!plain(message)||typeof message.k!=='string'||!Object.hasOwn(shapes,message.k))throw new TypeError('Unknown message kind');
  const full={v:NET_VERSION,...message};
  if(full.v!==NET_VERSION||!shapes[full.k](full))throw new TypeError('Invalid '+full.k+' message');
  const bytes=encoder.encode(JSON.stringify(full));
  if(bytes.length>limit(full.k,maxReceiptBytes))
    throw new RangeError(`${full.k} message of ${bytes.length} bytes exceeds ${limit(full.k,maxReceiptBytes)}`);
  return bytes;
}

/** Never throws on hostile input: `{ok: true, message}` or `{ok: false, reason}`. */
export function decodeMessage(bytes,options){
  const maxReceiptBytes=receiptBound(options);
  if(!(bytes instanceof Uint8Array))return {ok:false,reason:'malformed'};
  if(bytes.length>maxReceiptBytes)return {ok:false,reason:'oversize'};
  let message;
  try{message=JSON.parse(decoder.decode(bytes));}catch{return {ok:false,reason:'malformed'};}
  if(!plain(message)||!int(message.v,0,TICK)||typeof message.k!=='string')return {ok:false,reason:'malformed'};
  // Another version may define kinds this one does not know: say so first.
  if(message.v!==NET_VERSION)return {ok:false,reason:'version'};
  if(!Object.hasOwn(shapes,message.k))return {ok:false,reason:'malformed'};
  if(bytes.length>limit(message.k,maxReceiptBytes))return {ok:false,reason:'oversize'};
  return shapes[message.k](message)?{ok:true,message}:{ok:false,reason:'malformed'};
}

const canonical=v=>Array.isArray(v)?'['+v.map(item=>item===undefined?'null':canonical(item)).join(',')+']'
  :plain(v)?'{'+Object.keys(v).filter(key=>v[key]!==undefined).sort().map(key=>JSON.stringify(key)+':'+canonical(v[key])).join(',')+'}'
  :JSON.stringify(v);
/** SHA-256 of the document with sorted keys: both sides must hold the same world source. */
export async function documentDigest(source){
  if(!plain(source))throw new TypeError('World document');
  const digest=await crypto.subtle.digest('SHA-256',encoder.encode(canonical(source)));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

const counters=()=>({sent:0,received:0,bytesOut:0,bytesIn:0,malformed:0,oversize:0,version:0,foreignRun:0,largest:{}});
const count=(stats,kind,bytes)=>{stats.sent++;stats.bytesOut+=bytes.length;stats.largest[kind]=Math.max(stats.largest[kind]??0,bytes.length);};

/**
 * Authoritative side. `run` names this start of the authority: a client that
 * still carries another run is refused, and so are its commands. Encoded
 * receipts are retained for `history` ticks; an older client cannot resume.
 */
export function createSessionHost(world,{actors,run,document,window=32,history=256,maxReceiptBytes=RECEIPT_BYTES,resendsPerTick=window,maxPeers=64}={}){
  if(!str(run,RUN)||!str(document,HEX))throw new TypeError('Session host needs a run identifier and the document digest');
  if(!int(window,1,256)||!int(history,window,4096)||!int(resendsPerTick,1,256)||!int(maxPeers,1,256))throw new RangeError('Session host bounds');
  const options={maxReceiptBytes:receiptBound({maxReceiptBytes})};
  const input=createInputHost(world,{actors,maxLead:window});
  const base=world.tick, retained=new Map(), peers=new Map();
  const stats={...counters(),resent:0,throttled:0,foreignActor:0,refused:0,unsendable:0,dropped:0};
  const first=()=>Math.max(base,world.tick-history)+1;
  const transmit=(peer,kind,bytes)=>{
    // A failing transport closes that peer; it never stops the authority.
    try{peer.send(bytes);}catch{peer.state='closed';stats.dropped++;return;}
    count(stats,kind,bytes);
  };
  const say=(peer,message)=>transmit(peer,message.k,encodeMessage(message,options));
  const refuse=(peer,reason,state='new')=>{stats.refused++;say(peer,{k:'refuse',reason});peer.state=state;return reason;};
  const open=()=>[...peers.values()].filter(peer=>peer.state!=='closed');
  return {
    run,
    get tick(){return world.tick;},
    get firstRetained(){return first();},
    stats:()=>({...stats,largest:{...stats.largest},input:input.stats(),peers:open().length,retained:retained.size}),
    /** Bind one connection. `actor` is who it may drive (none for an observer); `send` carries bytes to it. */
    connect(id,{actor,send}={}){
      if(typeof id!=='string'||!id||typeof send!=='function')throw new TypeError('Connection needs an identifier and a send function');
      if(actor!==undefined&&!actors.includes(actor))throw new TypeError('Unknown actor for this session: '+actor);
      if(open().some(peer=>peer.id===id||(actor!==undefined&&peer.actor===actor)))throw new Error('Peer or actor already connected: '+id);
      if(open().length>=maxPeers)throw new RangeError('Session peer limit');
      const peer={id,actor,send,state:'new',budget:resendsPerTick};
      peers.set(id,peer);
      return {
        get state(){return peer.state;},
        close(){peer.state='closed';},
        /** Returns what was done with the message; never throws on its content. */
        receive(bytes){
          if(peer.state==='closed')return 'closed';
          stats.received++;stats.bytesIn+=bytes?.length??0;
          const decoded=decodeMessage(bytes,options);
          if(!decoded.ok){
            stats[decoded.reason]++;
            if(decoded.reason==='version')refuse(peer,'version');
            return decoded.reason;
          }
          const message=decoded.message;
          if(message.k==='hello'){
            if(message.document!==document)return refuse(peer,'document');
            // A run it was never given, or a tick this authority has not reached: another generation.
            if((message.run!==undefined&&message.run!==run)||message.from>world.tick){stats.foreignRun++;return refuse(peer,'run');}
            if(message.from<first()-1)return refuse(peer,'evicted');
            peer.state='live';
            say(peer,{k:'welcome',run,tick:world.tick,first:first(),window});
            return 'welcome';
          }
          if(message.k!=='cmd'&&message.k!=='need'){stats.malformed++;return 'malformed';}
          if(message.run!==run){stats.foreignRun++;return refuse(peer,'run');}
          if(peer.state!=='live')return 'unwelcomed';
          if(message.k==='cmd'){
            if(message.command.actor!==peer.actor){stats.foreignActor++;return 'foreign';}
            return input.submit(message.command);
          }
          if(message.from<first())return refuse(peer,'evicted');
          for(let tick=message.from;tick<=Math.min(message.to,world.tick,message.from+window-1);tick++){
            const bytes=retained.get(tick);
            if(!bytes)return refuse(peer,'oversize','closed');
            if(!peer.budget){stats.throttled++;break;}
            peer.budget--;stats.resent++;
            transmit(peer,'rcpt',bytes);
          }
          return 'resent';
        },
      };
    },
    /** Step the world with the commands queued for this tick and send its receipt to every live peer. */
    step(stepOptions){
      const receipt=input.step(stepOptions);
      let bytes;
      try{bytes=encodeMessage({k:'rcpt',run,receipt},options);}catch(error){if(!(error instanceof RangeError))throw error;}
      if(bytes){retained.set(receipt.tick,bytes);retained.delete(receipt.tick-history);}
      else stats.unsendable++;
      for(const peer of peers.values()){
        peer.budget=resendsPerTick;
        if(peer.state!=='live')continue;
        // A receipt over the bound cannot be followed: fail closed rather than skip a tick.
        if(bytes)transmit(peer,'rcpt',bytes);else refuse(peer,'oversize','closed');
      }
      return receipt;
    },
  };
}

/**
 * Client side, around a predicted client. `tick(now)` is called once per
 * local tick: it greets the host until welcomed, asks again for receipts
 * that are known to exist and did not arrive, and greets again after silence.
 */
export function createSessionClient({client,document,send,window=32,retry=4,patience=3,timeout=30,maxReceiptBytes=RECEIPT_BYTES}={}){
  if(!client||typeof client.receive!=='function'||typeof send!=='function'||!str(document,HEX))
    throw new TypeError('Session client needs a predicted client, the document digest and a send function');
  if(!int(window,1,256)||!int(retry,1,256)||!int(patience,0,256)||!int(timeout,retry,4096))throw new RangeError('Session client bounds');
  const options={maxReceiptBytes:receiptBound({maxReceiptBytes})};
  let status='connecting', reason, run, hostTick=0, heard=-Infinity, greeted=-Infinity;
  const seen=new Set(), asked=new Map();
  const stats={...counters(),hellos:0,needs:0};
  const say=message=>{const bytes=encodeMessage(message,options);send(bytes);count(stats,message.k,bytes);};
  const hello=now=>{greeted=now;stats.hellos++;say({k:'hello',document,from:client.confirmedTick,...(run===undefined?{}:{run})});};
  return {
    get status(){return status;},
    get reason(){return reason;},
    get run(){return run;},
    get hostTick(){return hostTick;},
    stats:()=>({...stats,largest:{...stats.largest},asked:asked.size,seen:seen.size}),
    /** Predict one tick and send its command. Before the welcome nothing is sent. */
    input(move,inputOptions){
      if(status==='refused')throw new Error('Session refused: '+reason);
      const made=client.input(move,inputOptions);
      if(made&&run!==undefined)say({k:'cmd',run,command:made});
      return made;
    },
    async receive(bytes,now){
      if(!int(now,0,TICK))throw new RangeError('Local tick');
      stats.received++;stats.bytesIn+=bytes?.length??0;
      const decoded=decodeMessage(bytes,options);
      if(!decoded.ok){stats[decoded.reason]++;return decoded.reason;}
      if(status==='refused')return 'refused';
      const message=decoded.message;
      if(message.k==='refuse'){status='refused';reason=message.reason;return 'refused';}
      if(message.k==='welcome'){
        if(run!==undefined&&message.run!==run){stats.foreignRun++;return 'run';}
        run=message.run;status='live';heard=now;hostTick=Math.max(hostTick,message.tick);
        // What the host stepped before this welcome will not come by itself: ask at once.
        for(let tick=client.confirmedTick+1;tick<=Math.min(message.tick,client.confirmedTick+window);tick++)
          if(!seen.has(tick)&&!asked.has(tick))asked.set(tick,now-retry);
        return 'welcome';
      }
      if(message.k!=='rcpt'){stats.malformed++;return 'malformed';}
      // Only the run this client was welcomed into is followed.
      if(message.run!==run){stats.foreignRun++;return 'run';}
      const tick=message.receipt.tick;
      heard=now;status='live';hostTick=Math.max(hostTick,tick);
      if(tick>client.confirmedTick&&tick<=client.confirmedTick+window)seen.add(tick);
      await client.receive(message.receipt);
      for(const held of seen)if(held<=client.confirmedTick)seen.delete(held);
      if(client.status!=='live'){status='refused';reason=client.status;}
      return 'receipt';
    },
    tick(now){
      if(!int(now,0,TICK))throw new RangeError('Local tick');
      if(status==='refused')return status;
      if(status==='live'&&now-heard>timeout)status='silent';
      // Greeting doubles as a probe: the welcome says how far the host is.
      if(status!=='live'||now-heard>=2*retry){
        if(now-greeted>=retry)hello(now);
        if(status!=='live')return status;
      }
      const last=Math.min(hostTick,client.confirmedTick+window);
      let from, ranges=0;
      const flush=to=>{
        if(from===undefined)return;
        stats.needs++;ranges++;say({k:'need',run,from,to});from=undefined;
      };
      for(let tick=client.confirmedTick+1;tick<=last&&ranges<4;tick++){
        let due=false;
        if(!seen.has(tick)){
          // A receipt that is merely late gets `patience` ticks before the first request.
          if(!asked.has(tick))asked.set(tick,now+patience-retry);
          due=now-asked.get(tick)>=retry;
        }
        if(due){asked.set(tick,now);from??=tick;}else flush(tick-1);
      }
      flush(last);
      for(const tick of asked.keys())if(tick<=client.confirmedTick)asked.delete(tick);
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
