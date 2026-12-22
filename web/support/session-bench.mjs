// Shared bench for the session tests: one authority, predicted clients, and
// either injected links or a direct wire. Not part of the published API.
import {createWorld} from '@this-rs/3d/world';
import {createPredictedClient} from '@this-rs/3d/prediction';
import {createSessionClient, createSessionHost, decodeMessage, documentDigest} from '@this-rs/3d/session';

export const SPEED=2;
const ball={kind:'sphere',radius:.3};
export const source={format:'this.world/1',seed:7,scene:{version:'2',nodes:[
  {id:'alpha',position:[-3,0,0],primitive:ball},{id:'beta',position:[3,0,1],primitive:ball},
  {id:'wall',position:[0,1,-3],primitive:{kind:'box',width:6,height:2,depth:.4}},
  {id:'crate',position:[-1,.3,0],primitive:{kind:'box',width:.6,height:.6,depth:.6}}]},
  simulation:{actors:[{id:'alpha',speed:SPEED},{id:'beta',speed:SPEED}],bodies:[
    {id:'wall',mode:'fixed',shape:{kind:'box',halfExtents:[3,1,.2]}},
    {id:'crate',mode:'dynamic',shape:{kind:'box',halfExtents:[.3,.3,.3]},density:40}]}};
// Scripted pads: each actor walks a different, non-periodic pattern.
export const pad=(actor,tick)=>{
  const phase=Math.floor(tick/(actor==='alpha'?37:53))%4, turn=actor==='alpha'?1:-1;
  return [[turn,0],[0,-1],[-turn*.6,.8],[0,0]][phase];
};
export const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const kind=bytes=>{const decoded=decodeMessage(bytes);return decoded.ok?decoded.message:{k:'undecodable'};};

/** A client and its host connection joined by two arrays; `flush` moves what is waiting. */
export async function wire(t,host,{id,actor,predicts=actor??'alpha',document,window=32,doc=source,options={}}){
  const client=await createPredictedClient({createWorld,source:doc,actor:predicts,window});
  t.after(()=>client.dispose());
  const up=[], down=[];
  const session=createSessionClient({client,document,send:bytes=>up.push(bytes),window,...options});
  let connection=host.connect(id,{actor,send:bytes=>down.push(bytes)});
  const peer={client,session,up,down,verdicts:[],
    get connection(){return connection;},
    /** Point the same client at another authority. */
    rebind(next,as=id){connection.close();up.length=down.length=0;connection=next.connect(as,{actor,send:bytes=>down.push(bytes)});},
    async flush(now){
      for(let rounds=0;(up.length||down.length)&&rounds<64;rounds++){
        for(const bytes of up.splice(0))peer.verdicts.push(connection.receive(bytes));
        for(const bytes of down.splice(0))await session.receive(bytes,now);
      }
    },
  };
  return peer;
}

/**
 * Predicting clients and one authority over the links of `net`
 * (recordInjections or replayInjections). Everything is driven by `pump(now)`.
 * `joined` are there from the start; others come in by `join(actor)`. With
 * `keyframes` the authority publishes its state every so many ticks.
 */
export async function bench(t,{net,lead=6,window=32,run='run-1',host:hostOptions={},client:clientOptions={},predict={},journalLimit,joined=['alpha','beta'],keyframes=0,moves=pad}){
  const options=journalLimit===undefined?{}:{journalLimit}, document=await documentDigest(source);
  const host=createSessionHost(await createWorld(source,options),{actors:['alpha','beta'],run,document,window,
    ...(keyframes?{rebuild:visible=>createWorld(source,{...options,visible})}:{}),...hostOptions});
  t.after(()=>host.world.dispose());
  const truth=[{alpha:host.world.pose('alpha').position,beta:host.world.pose('beta').position}];
  const clock={now:0}, peers=[], receipts=[];
  const join=async actor=>{
    const client=await createPredictedClient({createWorld,source,actor,window,...predict});
    t.after(()=>client.dispose());
    // Control without correction: local input applied to a private world.
    const naive=await createWorld(source);
    t.after(()=>naive.dispose());
    const up=net.link(actor+':up'), down=net.link(actor+':down');
    const peer={actor,client,naive,up,down,predicted:[],blind:[],maxLead:0,statuses:new Set(),verdicts:{},
      commands:{sent:0,lost:0},receipts:{first:new Set(),lost:[],resent:[]},messages:{}};
    const tally=(direction,message)=>{const key=direction+':'+message.k;peer.messages[key]=(peer.messages[key]??0)+1;};
    peer.session=createSessionClient({client,document,window,...clientOptions,send(bytes){
      const message=kind(bytes), drawn=up.send(clock.now,bytes);
      tally('up',message);
      if(message.k==='cmd'){peer.commands.sent++;if(drawn===-1)peer.commands.lost++;}
    }});
    peer.connection=host.connect(actor,{actor,send(bytes){
      const message=kind(bytes), drawn=down.send(clock.now,bytes);
      tally('down',message);
      if(message.k!=='rcpt')return;
      const tick=message.receipt.tick;
      if(peer.receipts.first.has(tick))peer.receipts.resent.push(tick);
      else{peer.receipts.first.add(tick);if(drawn===-1)peer.receipts.lost.push(tick);}
    }});
    peers.push(peer);
    return peer;
  };
  for(const actor of joined)await join(actor);
  const pump=async(now,{inputs=true,steps=true}={})=>{
    clock.now=now;
    for(const peer of peers)for(const bytes of peer.down.deliver(now))await peer.session.receive(bytes,now);
    for(const peer of peers){
      const {session,client,actor}=peer;
      // Clients keep `lead` ticks ahead of the host so commands arrive in time.
      while(inputs&&session.status!=='connecting'&&session.status!=='refused'&&client.tick<now+lead){
        const tick=client.tick, move=moves(actor,tick);
        if(!session.input(move))break;
        peer.predicted[tick+1]=client.pose(actor).position;
        // A control that was not there from the start knows nothing to compare with.
        if(peer.naive.tick===tick){peer.naive.step([peer.naive.actor(actor).intent(move,tick)]);peer.blind[tick+1]=peer.naive.pose(actor).position;}
      }
      peer.maxLead=Math.max(peer.maxLead,client.lead);
      peer.statuses.add(session.tick(now));
    }
    for(const peer of peers)for(const bytes of peer.up.deliver(now)){
      const verdict=peer.connection.receive(bytes);
      peer.verdicts[verdict]=(peer.verdicts[verdict]??0)+1;
    }
    if(!steps)return;
    const receipt=host.step();
    receipts.push(receipt);
    truth[receipt.tick]={alpha:host.world.pose('alpha').position,beta:host.world.pose('beta').position};
    if(keyframes&&receipt.tick%keyframes===0)await host.keyframe();
  };
  const run_={get world(){return host.world;},host,peers,truth,document,pump,join,
    /** Every receipt since the start, kept here: a rebuilt world has a journal of its own. */
    receipts,
    /** Inputs for `ticks`, then the host alone, then only the links: what is lost must be asked for. */
    async play({ticks,settle=60,quiet=90}){
      let now=0;
      for(;now<ticks;now++)await pump(now);
      for(;now<ticks+settle;now++)await pump(now,{inputs:false});
      for(;now<ticks+settle+quiet;now++)await pump(now,{inputs:false,steps:false});
      return now;
    },
    /** Everything a second run must reproduce exactly. */
    summary:()=>({host:host.stats(),checkpoint:host.world.checkpoint(),peers:peers.map(peer=>({actor:peer.actor,status:peer.session.status,
      session:peer.session.stats(),client:peer.client.stats(),predicted:peer.predicted,commands:peer.commands,
      lost:peer.receipts.lost,resent:peer.receipts.resent,messages:peer.messages,maxLead:peer.maxLead,
      confirmed:peer.client.confirmedTick,pose:peer.client.pose(peer.actor)}))}),
  };
  return run_;
}
