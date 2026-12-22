import test from 'node:test';
import net from 'node:net';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createPredictedClient} from '@this-rs/3d/prediction';
import {
  NET_TRACE_FORMAT, NET_VERSION, createSessionClient, createSessionHost, decodeMessage, documentDigest,
  encodeMessage, recordInjections, replayInjections,
} from '@this-rs/3d/session';
import {bench, distance, source, wire} from '../support/session-bench.mjs';

const text=bytes=>new TextDecoder().decode(bytes);
const raw=value=>new TextEncoder().encode(typeof value==='string'?value:JSON.stringify(value));
const digest='ab'.repeat(32);
const receipt={tick:3,commands:[{actor:'alpha',observedAt:2,move:[1,0]}],events:[],despawned:[]};
const command={actor:'alpha',tick:4,move:[-.6,.8],jump:true};

test('every message is readable versioned JSON within its bound; hostile bytes are refused without throwing',()=>{
  const messages=[
    {k:'hello',document:digest,from:0},{k:'hello',document:digest,from:12,run:'run-1'},
    {k:'welcome',run:'run-1',tick:12,first:1,window:32},{k:'cmd',run:'run-1',command},
    {k:'need',run:'run-1',from:5,to:9},{k:'rcpt',run:'run-1',receipt},{k:'refuse',reason:'evicted'},
  ];
  for(const message of messages){
    const bytes=encodeMessage(message), seen=JSON.parse(text(bytes));
    equal(seen.v,NET_VERSION);equal(seen.k,message.k);
    deepEqual(decodeMessage(bytes),{ok:true,message:{v:NET_VERSION,...message}},message.k);
  }
  // Fixed shapes are small; a receipt has its own, chosen bound.
  equal(encodeMessage({k:'cmd',run:'run-1',command}).length,98);
  throws(()=>encodeMessage({k:'rcpt',run:'run-1',receipt:{...receipt,events:Array(40).fill({id:'alpha',position:[1,2,3]})}},{maxReceiptBytes:256}),RangeError);
  throws(()=>encodeMessage({k:'cmd',run:'run-1',command:{...command,move:[2,0]}}),TypeError);
  throws(()=>encodeMessage({k:'cmd',run:'run-1',command:{...command,move:[NaN,0]}}),TypeError);
  throws(()=>encodeMessage({k:'hello',document:'short',from:0}),TypeError);
  throws(()=>encodeMessage({k:'rcpt',run:'run-1',receipt,snapshot:{}}),TypeError,'no room for anything but the receipt');
  throws(()=>encodeMessage({k:'checkpoint',run:'run-1'}),TypeError);
  const bad=(value,reason,options)=>deepEqual(decodeMessage(value instanceof Uint8Array?value:raw(value),options),{ok:false,reason},JSON.stringify(value).slice(0,80));
  bad({v:1,k:'hello',document:digest,from:0},'version');
  bad({v:3,k:'kind-of-tomorrow'},'version');
  bad({v:2,k:'constructor'},'malformed');
  bad({v:2,k:'hello',document:digest,from:-1},'malformed');
  bad({v:2,k:'hello',document:digest,from:0,extra:1},'malformed');
  bad({v:2,k:'cmd',run:'run-1',command:{...command,tick:1.5}},'malformed');
  bad({v:2,k:'cmd',run:'run 1',command},'malformed');
  bad({v:2,k:'cmd',run:12,command},'malformed');
  bad({v:2,k:'need',run:'run-1',from:9,to:5},'malformed');
  bad({v:2,k:'refuse',reason:'because'},'malformed');
  bad({v:2,k:'rcpt',run:'run-1',receipt:{tick:0,commands:[]}},'malformed');
  bad('{"v":1,"k":"hello"','malformed');
  bad('[1,2,3]','malformed');
  bad(new Uint8Array([0xff,0xfe,0x7b]),'malformed');
  bad({v:2,k:'need',run:'run-1',from:1,to:2,pad:'x'.repeat(200)},'oversize');
  bad(new Uint8Array(70000),'oversize');
  bad({v:2,k:'rcpt',run:'run-1',receipt:{...receipt,events:Array(40).fill({id:'alpha',position:[1,2,3]})}},'oversize',{maxReceiptBytes:256});
  deepEqual(decodeMessage('{"v":1}'),{ok:false,reason:'malformed'},'not bytes');
});

test('the same document has one digest whatever the key order, and another document another',async()=>{
  const shuffled=JSON.parse(JSON.stringify(source,Object.keys(source).reverse().concat(['version','nodes','id','position','primitive','kind','radius','width','height','depth','actors','bodies','speed','mode','shape','halfExtents','density'])));
  deepEqual(shuffled,source);
  equal(await documentDigest(shuffled),await documentDigest(source));
  equal((await documentDigest(source)).length,64);
  ok(await documentDigest({...source,seed:8})!==await documentDigest(source));
});

test('a trace is the only source of faults: every lost receipt is asked for once and resent once',async t=>{
  const script=overrides=>({format:NET_TRACE_FORMAT,channels:Object.fromEntries(['alpha:up','alpha:down','beta:up','beta:down']
    .map(name=>[name,Object.assign(Array(600).fill(1),overrides[name])]))});
  // Clean link, one tick each way.
  const clean=await bench(t,{net:replayInjections(script({}))});
  await clean.play({ticks:60,settle:20,quiet:0});
  for(const peer of clean.peers){
    equal(peer.session.status,'live');
    deepEqual(peer.receipts.lost,[]);
    // The only request is for the tick stepped before this client was welcomed.
    deepEqual(peer.receipts.resent,[],'no receipt is sent twice');
    equal(peer.session.stats().needs,1);equal(peer.session.stats().hellos,1);
    equal(peer.client.confirmedTick,clean.host.tick-1,'one tick of latency');
    // The first commands named ticks already stepped and were mispredicted; once corrected, own prediction is exact.
    ok(distance(peer.predicted[60],clean.truth[60][peer.actor])<1e-9,'prediction was rebuilt on the authority');
  }
  equal(clean.host.stats().resent,2);
  // The same link, where five consecutive messages to alpha and five commands from alpha are lost.
  const faulty=await bench(t,{net:replayInjections(script({
    'alpha:down':Object.fromEntries([20,21,22,23,24].map(index=>[index,-1])),
    'alpha:up':Object.fromEntries([30,31,32,33,34].map(index=>[index,-1])),
  }))});
  const end=await faulty.play({ticks:60,settle:20,quiet:20});
  const [alpha,beta]=faulty.peers;
  equal(alpha.receipts.lost.length,5);
  deepEqual([...alpha.receipts.resent].sort((a,b)=>a-b),alpha.receipts.lost,'exactly the lost receipts, each once');
  deepEqual(beta.receipts.resent,[]);
  equal(faulty.host.stats().resent,2+5);
  equal(alpha.commands.lost,5);
  const stats=faulty.host.stats();
  // Three commands of each client named ticks already stepped when it was welcomed; five were lost.
  deepEqual({stale:stats.input.stale,early:stats.input.early,duplicate:stats.input.duplicate},{stale:6,early:0,duplicate:0});
  equal(stats.input.accepted,alpha.commands.sent+beta.commands.sent-6-5,'a lost command is simply missing: '+JSON.stringify(stats.input));
  const mistaken=run=>run.peers[0].predicted.slice(20,60).filter((position,k)=>distance(position,run.truth[20+k].alpha)>1e-6).length;
  deepEqual([mistaken(clean),mistaken(faulty)>=5],[0,true],'the lost commands were mispredicted, and corrected');
  for(const peer of faulty.peers){
    ok(distance(peer.predicted[60],faulty.truth[60][peer.actor])<1e-9,'the lost commands no longer show in the prediction');
    equal(peer.client.confirmedTick,faulty.host.tick);
    deepEqual(peer.client.confirmedCheckpoint(),faulty.world.checkpoint());
    deepEqual(peer.client.pose(peer.actor),faulty.world.pose(peer.actor));
  }
  ok(end>0);
  // Running past the end of a trace is an error, never a silent default.
  const short=await bench(t,{net:replayInjections({format:NET_TRACE_FORMAT,channels:{'alpha:up':[1,1,1],'alpha:down':[1,1,1],'beta:up':[1,1,1],'beta:down':[1,1,1]}})});
  await rejects(short.play({ticks:20,settle:0,quiet:0}),/Injection trace exhausted/);
  throws(()=>replayInjections({format:'this.net-trace/0',channels:{}}),TypeError);
  throws(()=>replayInjections({format:NET_TRACE_FORMAT,channels:{a:[1,-2]}}),TypeError);
  throws(()=>replayInjections({format:NET_TRACE_FORMAT,channels:{a:[1]}}).link('b'),/not in the trace/);
});

test('resuming after an outage longer than the window replays receipts; past the retained history the client is refused',async t=>{
  const outage={channel:'beta',from:40,to:120};
  const run=await bench(t,{net:recordInjections({seed:11,latency:1,outages:[outage]})});
  let stalled=0, silentAt;
  for(let now=0;now<200;now++){
    await run.pump(now,{inputs:now<150});
    const beta=run.peers[1];
    if(now===outage.to-1){
      stalled=beta.client.stats().refusedInputs;
      equal(beta.client.lead,32,'prediction stops one window ahead of confirmation');
      equal(beta.session.status,'silent');
      ok(run.host.tick-beta.client.confirmedTick>=78,'the authority went on without it');
    }
    if(silentAt===undefined&&beta.session.status==='silent')silentAt=now;
  }
  for(let now=200;now<230;now++)await run.pump(now,{inputs:false,steps:false});
  const [alpha,beta]=run.peers;
  ok(stalled>0&&silentAt>=outage.from+30&&silentAt<=outage.from+34,`silent after the timeout: tick ${silentAt}`);
  ok(beta.session.stats().hellos>2&&beta.receipts.resent.length>=78,JSON.stringify(beta.session.stats()));
  deepEqual([...beta.statuses].sort(),['connecting','live','silent']);
  deepEqual([...alpha.statuses].sort(),['connecting','live'],'the other client never noticed');
  for(const peer of run.peers){
    equal(peer.session.status,'live');
    deepEqual(peer.client.confirmedCheckpoint(),run.world.checkpoint());
    deepEqual(peer.client.pose('crate'),run.world.pose('crate'));
  }
  // Never more than a window of receipts per request, nor more per tick than the budget.
  ok(run.host.stats().throttled===0&&beta.session.stats().needs>=3);

  // Same outage, but the host retains 64 ticks: tick 40 is gone when the client returns.
  const evicted=await bench(t,{net:recordInjections({seed:11,latency:1,outages:[outage]}),host:{history:64}});
  for(let now=0;now<160;now++)await evicted.pump(now);
  const late=evicted.peers[1], before=late.client.confirmedTick;
  equal(late.session.status,'refused');equal(late.session.reason,'evicted');
  ok(before<evicted.host.firstRetained-1,`confirmed ${before}, first retained ${evicted.host.firstRetained}`);
  throws(()=>late.session.input([1,0]),/Session refused: evicted/);
  equal(evicted.peers[0].session.status,'live');
  equal(late.client.confirmedTick,before,'nothing is applied after the refusal');
});

test('another run of the authority is another generation: its receipts are not followed and old commands are not applied',async t=>{
  const document=await documentDigest(source);
  const first=await createWorld(source), second=await createWorld(source);
  t.after(()=>{first.dispose();second.dispose();});
  const old=createSessionHost(first,{actors:['alpha','beta'],run:'run-1',document});
  const alpha=await wire(t,old,{id:'a',actor:'alpha',document}), beta=await wire(t,old,{id:'b',actor:'beta',document});
  for(const peer of [alpha,beta]){peer.session.tick(0);await peer.flush(0);equal(peer.session.status,'live');}
  for(let now=0;now<30;now++){
    for(const peer of [alpha,beta]){peer.session.input([1,0]);await peer.flush(now);}
    old.step();
    for(const peer of [alpha,beta])await peer.flush(now);
  }
  equal(alpha.client.confirmedTick,30);equal(alpha.session.run,'run-1');
  // The authority restarts on the same document and runs past where the clients were.
  const fresh=createSessionHost(second,{actors:['alpha','beta'],run:'run-2',document});
  for(let tick=0;tick<60;tick++)fresh.step();
  alpha.rebind(fresh);beta.rebind(fresh);
  // 1. A receipt of the new run reaches a client of the old one: ignored.
  equal(await alpha.session.receive(encodeMessage({k:'rcpt',run:'run-2',receipt:second.journal()[30]}),31),'run');
  equal(alpha.client.confirmedTick,30);equal(alpha.session.stats().foreignRun,1);
  // 2. A command of the old run reaches the new authority: refused, never queued.
  alpha.session.input([1,0]);
  await alpha.flush(31);
  deepEqual(alpha.verdicts.slice(-1),['run']);
  deepEqual(fresh.stats().input,{accepted:0,stale:0,early:0,duplicate:0,unknown:0,repaired:0,queued:0});
  equal(alpha.session.status,'refused');equal(alpha.session.reason,'run');
  // 3. A client that greets with the old run is refused, even though its tick exists here.
  beta.session.tick(60);
  await beta.flush(60);
  equal(beta.session.status,'refused');equal(beta.session.reason,'run');
  equal(beta.client.confirmedTick,30);
  equal(fresh.stats().foreignRun,2);
  // A client that starts over joins the new run and catches up by whole windows.
  alpha.connection.close();
  const again=await wire(t,fresh,{id:'a2',actor:'alpha',document});
  for(let now=0;now<12;now++){again.session.tick(now);await again.flush(now);fresh.step();await again.flush(now);}
  equal(again.session.run,'run-2');equal(again.client.confirmedTick,fresh.tick);
  deepEqual(again.client.confirmedCheckpoint(),second.checkpoint());
  // Another document, or another version of the wire, is refused at the greeting.
  const other=await wire(t,fresh,{id:'x',document:await documentDigest({...source,seed:8})});
  other.session.tick(0);await other.flush(0);
  equal(other.session.reason,'document');
  const replies=[], guest=fresh.connect('v2',{send:bytes=>replies.push(decodeMessage(bytes).message)});
  equal(guest.receive(new TextEncoder().encode(JSON.stringify({v:1,k:'hello',document,from:0}))),'version');
  deepEqual(replies,[{v:2,k:'refuse',reason:'version'}]);
});

test('the authority is bounded against floods, oversize, failing transports and receipts over the bound; it never reads a checkpoint',async t=>{
  const document=await documentDigest(source), plain=await createWorld(source);
  t.after(()=>plain.dispose());
  let checkpoints=0;
  const world=new Proxy(plain,{get(target,key){if(key==='checkpoint')checkpoints++;return Reflect.get(target,key);}});
  const host=createSessionHost(world,{actors:['alpha','beta'],run:'r',document,window:8,history:16,resendsPerTick:12,maxPeers:2});
  const got=[], say=message=>encodeMessage(message);
  const one=host.connect('one',{actor:'alpha',send:bytes=>got.push(decodeMessage(bytes).message)});
  equal(one.receive(say({k:'cmd',run:'r',command:{actor:'alpha',tick:0,move:[1,0]}})),'unwelcomed');
  equal(one.receive(say({k:'hello',document,from:0})),'welcome');
  // A hundred commands: only the window is queued.
  const verdicts={};
  for(let tick=0;tick<100;tick++){
    const verdict=one.receive(say({k:'cmd',run:'r',command:{actor:'alpha',tick,move:[1,0]}}));
    verdicts[verdict]=(verdicts[verdict]??0)+1;
  }
  deepEqual(verdicts,{accepted:8,early:92});
  equal(one.receive(say({k:'cmd',run:'r',command:{actor:'beta',tick:1,move:[1,0]}})),'foreign');
  equal(host.stats().input.queued,8);equal(host.stats().foreignActor,1);
  equal(one.receive(new Uint8Array(70000)),'oversize');
  equal(one.receive(new Uint8Array([1,2,3])),'malformed');
  equal(one.receive(say({k:'welcome',run:'r',tick:1,first:1,window:8})),'malformed','a host-to-client kind');
  for(let tick=0;tick<20;tick++)host.step();
  equal(host.firstRetained,5);equal(host.stats().retained,16);
  // Past the history: refused. Within it: a window at most, and a budget per tick.
  equal(one.receive(say({k:'need',run:'r',from:1,to:20})),'evicted');
  equal(one.state,'new');
  equal(one.receive(say({k:'hello',document,from:3})),'evicted');
  equal(one.receive(say({k:'hello',document,from:21})),'run','a tick this authority has not reached');
  equal(one.receive(say({k:'hello',document,from:4})),'welcome');
  got.length=0;
  equal(one.receive(say({k:'need',run:'r',from:5,to:20})),'resent');
  deepEqual(got.map(message=>message.receipt.tick),[5,6,7,8,9,10,11,12],'one window per request');
  equal(host.stats().throttled,0);
  equal(one.receive(say({k:'need',run:'r',from:13,to:20})),'resent');
  deepEqual(got.map(message=>message.receipt.tick).slice(8),[13,14,15,16],'twelve per tick for this peer');
  equal(host.stats().throttled,1);
  host.step();got.length=0;
  one.receive(say({k:'need',run:'r',from:9,to:9}));
  deepEqual(got.map(message=>message.receipt.tick),[9]);
  // Peer limit, and a transport that throws closes that peer only.
  const two=host.connect('two',{actor:'beta',send(){throw new Error('socket closed');}});
  throws(()=>host.connect('three',{send(){}}),RangeError);
  throws(()=>host.connect('one',{send(){}}),/already connected/);
  equal(two.receive(say({k:'hello',document,from:10})),'welcome');
  equal(two.state,'closed');
  got.length=0;host.step();
  equal(got.length,1);equal(host.stats().dropped,1);equal(host.stats().peers,1);
  equal(two.receive(say({k:'hello',document,from:10})),'closed');
  equal(checkpoints,0,'the session never reads a world checkpoint');
  ok(Math.max(...Object.values(host.stats().largest))<1024,JSON.stringify(host.stats().largest));

  // A receipt over the bound cannot be skipped: the peers are told and closed.
  const small=await createWorld(source);
  t.after(()=>small.dispose());
  const tight=createSessionHost(small,{actors:['alpha','beta'],run:'r',document,maxReceiptBytes:256});
  const heard=[], peer=tight.connect('p',{actor:'alpha',send:bytes=>heard.push(decodeMessage(bytes,{maxReceiptBytes:256}).message)});
  const mate=tight.connect('q',{actor:'beta',send(){}});
  for(const [connection,actor] of [[peer,'alpha'],[mate,'beta']]){
    connection.receive(say({k:'hello',document,from:0}));
    equal(connection.receive(say({k:'cmd',run:'r',command:{actor,tick:1,move:[.6,.8],jump:true}})),'accepted');
  }
  tight.step();
  equal(peer.state,'live','a quiet tick fits');
  tight.step();
  deepEqual(heard.map(message=>message.k+(message.reason?':'+message.reason:'')),['welcome','rcpt','refuse:oversize']);
  equal(peer.state,'closed');equal(mate.state,'closed');equal(tight.stats().unsendable,1);equal(small.tick,2);
  equal(peer.receive(say({k:'hello',document,from:1})),'closed');
  throws(()=>createSessionHost(small,{actors:['alpha'],run:'bad run',document}),TypeError);
  throws(()=>createSessionHost(small,{actors:['alpha'],run:'r',document,window:64,history:32}),RangeError);
  throws(()=>createSessionClient({client:{receive(){}},document:'x',send(){}}),TypeError);
});

test('the same session runs over a real TCP socket: the transport is the host’s, the session does not change',async t=>{
  const document=await documentDigest(source), world=await createWorld(source);
  t.after(()=>world.dispose());
  const host=createSessionHost(world,{actors:['alpha','beta'],run:'tcp-1',document});
  // The host's transport: 4-byte length prefix, and a first frame naming who connects.
  const frame=bytes=>{const out=new Uint8Array(4+bytes.length);new DataView(out.buffer).setUint32(0,bytes.length);out.set(bytes,4);return out;};
  const framed=(socket,onFrame)=>{
    let buffer=Buffer.alloc(0);
    socket.on('data',chunk=>{
      buffer=Buffer.concat([buffer,chunk]);
      while(buffer.length>=4&&buffer.length>=4+buffer.readUInt32BE(0)){
        const size=buffer.readUInt32BE(0);
        onFrame(new Uint8Array(buffer.subarray(4,4+size)));
        buffer=buffer.subarray(4+size);
      }
    });
  };
  const inbound=[], sockets=[];
  const server=net.createServer(socket=>{
    sockets.push(socket);
    let connection;
    framed(socket,bytes=>{
      if(connection)return inbound.push([connection,bytes]);
      const actor=new TextDecoder().decode(bytes);
      connection=host.connect(actor,{actor,send:out=>socket.write(frame(out))});
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{for(const socket of sockets)socket.destroy();server.close();});
  const peers=[];
  for(const actor of ['alpha','beta']){
    const client=await createPredictedClient({createWorld,source,actor});
    t.after(()=>client.dispose());
    const socket=net.connect(server.address().port,'127.0.0.1'), inbox=[];
    await new Promise(resolve=>socket.once('connect',resolve));
    sockets.push(socket);
    framed(socket,bytes=>inbox.push(bytes));
    socket.write(frame(new TextEncoder().encode(actor)));
    peers.push({actor,client,inbox,session:createSessionClient({client,document,send:bytes=>socket.write(frame(bytes))})});
  }
  const breathe=()=>new Promise(resolve=>setTimeout(resolve,2));
  const turn=async(now,inputs)=>{
    for(const peer of peers){
      for(const bytes of peer.inbox.splice(0))await peer.session.receive(bytes,now);
      while(inputs&&peer.session.status==='live'&&peer.client.tick<host.tick+6&&peer.session.input([peer.actor==='alpha'?1:-1,0]));
      peer.session.tick(now);
    }
    await breathe();
    for(const [connection,bytes] of inbound.splice(0))connection.receive(bytes);
  };
  let now=0;
  for(;now<90;now++){await turn(now,true);host.step();}
  // The authority stops; the clients catch up over the socket.
  for(const limit=now+2000;now<limit&&peers.some(peer=>peer.client.confirmedTick<host.tick);now++)await turn(now,false);
  const stats=host.stats();
  for(const peer of peers){
    equal(peer.session.status,'live');
    equal(peer.client.confirmedTick,90);
    deepEqual(peer.client.confirmedCheckpoint(),world.checkpoint());
    ok(peer.session.stats().bytesIn>10000&&peer.session.stats().malformed===0);
  }
  ok(stats.input.accepted>100&&stats.malformed===0&&stats.bytesIn>5000,JSON.stringify(stats));
  ok(world.pose('alpha').position[0]>-2.5&&world.pose('beta').position[0]<2.5,'the commands sent over the socket moved the actors');
  t.diagnostic(JSON.stringify({accepted:stats.input.accepted,stale:stats.input.stale,bytesIn:stats.bytesIn,bytesOut:stats.bytesOut,turns:now}));
});

test('load: bytes per tick and receipt size against the number of commanding actors, up to the engine limit',async t=>{
  const rows=[];
  for(const count of [2,16,64,128]){
    const ids=Array.from({length:count},(_,index)=>'a'+String(index).padStart(3,'0'));
    const doc={format:'this.world/1',seed:3,scene:{version:'2',nodes:ids.map((id,index)=>(
      {id,position:[(index%16)*1.5-12,0,Math.floor(index/16)*1.5-6],primitive:{kind:'sphere',radius:.3}}))},
      simulation:{actors:ids.map(id=>({id,speed:2}))}};
    const document=await documentDigest(doc), world=await createWorld(doc);
    const host=createSessionHost(world,{actors:ids,run:'load',document,maxPeers:count+1});
    let down=0, up=0, largest=0;
    const connections=ids.map(id=>{
      const connection=host.connect(id,{actor:id,send(bytes){down+=bytes.length;largest=Math.max(largest,bytes.length);}});
      equal(connection.receive(encodeMessage({k:'hello',document,from:0})),'welcome');
      return connection;
    });
    // One real predicting client follows the busiest world it can afford to.
    const follower=count===16?await wire(t,host,{id:'watch',document,doc,predicts:ids[0]}):undefined;
    if(follower){follower.session.tick(0);await follower.flush(0);}
    down=0;
    const times=[], ticks=40;
    for(let now=0;now<ticks;now++){
      const started=performance.now();
      ids.forEach((id,index)=>{
        const bytes=encodeMessage({k:'cmd',run:'load',command:{actor:id,tick:now+2,move:[Math.cos(index+now/9),Math.sin(index+now/9)].map(v=>Math.round(v*700)/1000)}});
        up+=bytes.length;
        const verdict=connections[index].receive(bytes);
        if(verdict!=='accepted')throw new Error('refused: '+verdict);
      });
      host.step();
      times.push(performance.now()-started);
      if(follower)await follower.flush(now);
    }
    const stats=host.stats();
    equal(stats.input.accepted,count*ticks);
    ok(stats.input.queued<=count*2,'the queue holds the lead, not the history');
    ok(largest<=65536,`a receipt for ${count} actors is ${largest} bytes`);
    if(follower){
      equal(follower.client.confirmedTick,host.tick);
      deepEqual(follower.client.confirmedCheckpoint(),world.checkpoint());
    }
    rows.push({actors:count,receiptBytes:largest,receiptBytesPerActor:Math.round(largest/count),
      upBytesPerPeerTick:Math.round(up/count/ticks),downBytesPerPeerTick:Math.round(down/count/ticks),
      medianHostMs:Number(times.sort((a,b)=>a-b)[ticks/2].toFixed(2))});
    world.dispose();
  }
  // Receipts grow with the actors that command, linearly: nothing quadratic hides in the format.
  for(const row of rows)ok(row.receiptBytesPerActor>=150&&row.receiptBytesPerActor<=230&&row.upBytesPerPeerTick<=100,JSON.stringify(row));
  equal(rows.at(-1).actors,128);
  t.diagnostic(JSON.stringify(rows));
});
