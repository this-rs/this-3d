// Who a character is, and which body it has, are two things. The body is an
// engine handle: an ID and, for a dynamic body, the generation the world
// holds. The character is an identity the host keeps, bound explicitly to a
// branch and to one body at a time. A controller — a rule outside the tick, a
// player, a model behind a harness — never holds the world: it is handed a
// ticket and an observation, both plain data, and answers with an intent that
// is validated against the incarnation, the body, the tick and the
// capabilities the host granted. The world keeps stepping meanwhile.
import {createDecisionScheduler} from './decision-scheduler.js';

export const INCARNATION_FORMAT='this.incarnation/1';
export const TICKET_FORMAT='this.ticket/1';
export const CAPABILITIES=Object.freeze(['move','speak','push']);
const LIMITS={characters:128,heard:16,text:280,force:1e6,spent:1024,events:256};
const scope=value=>typeof value==='string'&&/^[a-zA-Z0-9._-]{1,128}$/.test(value);
const name=value=>typeof value==='string'&&value.length<=64&&/^[a-z0-9]+(?:[-.][a-z0-9]+)*$/.test(value);
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const int=(value,min,max)=>Number.isInteger(value)&&value>=min&&value<=max;
const vector=(value,size,limit)=>Array.isArray(value)&&value.length===size&&value.every(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=limit);
function need(ok,message){
  if(!ok)throw new TypeError('incarnation: '+message);
}
// A ticket that crossed a process boundary may come back with its keys in another order; nothing else may differ.
const TICKET_FIELDS=['format','id','world','branch','character','incarnation','observedAt'];
const sameTicket=(given,issued)=>Object.keys(given).length===TICKET_FIELDS.length+2&&TICKET_FIELDS.every(key=>given[key]===issued[key])&&
  plain(given.body)&&Object.keys(given.body).length===3&&['kind','id','generation'].every(key=>given.body[key]===issued.body[key])&&
  Array.isArray(given.capabilities)&&given.capabilities.length===issued.capabilities.length&&given.capabilities.every((item,index)=>item===issued.capabilities[index]);

export function createCast(world,{worldId,branch,maxAgeTicks=300,maxPlanTicks=60,maxMillis,now=()=>performance.now(),step,checkpoint}={}){
  need(Number.isInteger(world?.tick)&&typeof world.actor==='function'&&typeof world.step==='function'&&typeof world.pose==='function'&&
    typeof world.rigidBodyReference==='function','expected a world');
  need(scope(worldId)&&scope(branch),'expected a world identity and a branch');
  need(int(maxAgeTicks,1,3600)&&int(maxPlanTicks,1,600)&&(maxMillis===undefined||(typeof maxMillis==='number'&&maxMillis>0))&&typeof now==='function'&&
    (step===undefined||typeof step==='function'),'invalid limits, clock or step');
  // The scheduler sees a world whose step is the host's own: a module host, for instance.
  const route=step??((commands,options)=>world.step(commands,options));
  const scheduler=createDecisionScheduler({get tick(){return world.tick;},actor:id=>world.actor(id),step:route},{maxAgeTicks,maxPlanTicks});
  const roster=new Map(),carried=new Map(),tickets=new Map(),pending=new Map(),plans=new Map(),pushes=new Map(),heard=new Map();
  const halted=new Set(),outgoing=[],waits=[],dropped=[],log=[];
  let nextTicket=0,sequence=0,missing=[];

  const keyOf=handle=>handle.kind+':'+handle.id;
  const handleOf=body=>{
    need(plain(body)&&Object.keys(body).length===1&&(typeof body.actor==='string'||typeof body.body==='string'),'a body is {actor: id} or {body: id}');
    if(body.actor!==undefined){
      let found;
      try{found=world.actor(body.actor);}catch{/* unknown */}
      need(found&&world.pose(body.actor),'the world has no actor '+body.actor);
      // The world never retires an actor: it has one generation.
      return {kind:'actor',id:body.actor,generation:0};
    }
    const reference=world.rigidBodyReference(body.body);
    need(reference,'the world holds no dynamic body '+body.body);
    return {kind:'body',id:body.body,generation:reference.generation};
  };
  const live=handle=>handle.kind==='actor'?world.pose(handle.id)!=null:world.rigidBodyReference(handle.id)?.generation===handle.generation;
  const view=record=>({format:INCARNATION_FORMAT,world:worldId,branch,character:record.character,incarnation:record.incarnation,
    body:record.body&&{...record.body},capabilities:[...record.capabilities],boundAt:record.boundAt});
  const event=(row,status,reason,kind)=>({ticket:row.ticket.id,character:row.ticket.character,incarnation:row.ticket.incarnation,
    observedAt:row.ticket.observedAt,validatedAt:world.tick,status,...(kind===undefined?{}:{kind}),...(reason===undefined?{}:{reason})});
  const spend=row=>{
    row.state='used';
    if(pending.get(row.ticket.character)===row.ticket.id)pending.delete(row.ticket.character);
    // Keep enough spent tickets to tell "already used" from "never issued".
    if(tickets.size>LIMITS.spent)for(const [id,old] of tickets){
      if(old.state!=='pending'){tickets.delete(id);if(tickets.size<=LIMITS.spent)break;}
    }
  };
  const capabilitiesFor=(handle,capabilities)=>{
    need(Array.isArray(capabilities)&&new Set(capabilities).size===capabilities.length&&capabilities.every(item=>CAPABILITIES.includes(item)),
      'capabilities are distinct entries of '+CAPABILITIES.join(', '));
    need(handle.kind==='actor'||!capabilities.includes('move'),'only an actor can move on intents');
    need(handle.kind==='actor'||!capabilities.includes('speak'),'only an actor is heard');
    need(handle.kind==='body'||!capabilities.includes('push'),'only a dynamic body takes pushes');
    return [...capabilities].sort();
  };
  const attach=(character,body,capabilities)=>{
    const handle=handleOf(body);
    need(!carried.has(keyOf(handle)),handle.id+' already carries '+carried.get(keyOf(handle)));
    const record={character,incarnation:(roster.get(character)?.incarnation??0)+1,body:handle,capabilities:capabilitiesFor(handle,capabilities),boundAt:world.tick};
    roster.set(character,record);carried.set(keyOf(handle),character);
    return view(record);
  };
  // Whatever the old incarnation was waiting for, or doing, ends with it.
  const detach=record=>{
    carried.delete(keyOf(record.body));
    const waiting=tickets.get(pending.get(record.character));
    if(waiting){waiting.handle?.cancel();waiting.state='superseded';pending.delete(record.character);}
    const plan=plans.get(record.character);
    if(plan){halted.add(record.body.id);plan.reason='stale-incarnation';}
    const push=pushes.get(record.character);
    if(push){pushes.delete(record.character);dropped.push(event(push.row,push.started?'stopped':'rejected','stale-incarnation','push'));}
    record.body=null;
  };

  if(checkpoint!==undefined){
    need(plain(checkpoint)&&checkpoint.format===INCARNATION_FORMAT&&Array.isArray(checkpoint.characters)&&checkpoint.characters.length<=LIMITS.characters&&
      int(checkpoint.sequence,0,Number.MAX_SAFE_INTEGER)&&int(checkpoint.tickets,0,Number.MAX_SAFE_INTEGER),'invalid cast checkpoint');
    need(checkpoint.world===worldId&&checkpoint.branch===branch,'this checkpoint belongs to '+String(checkpoint.world)+'/'+String(checkpoint.branch)+', not to '+worldId+'/'+branch);
    need(checkpoint.tick===world.tick,'the cast was saved at tick '+String(checkpoint.tick)+', the world is at '+world.tick);
    sequence=checkpoint.sequence;nextTicket=checkpoint.tickets;
    for(const saved of checkpoint.characters){
      need(plain(saved)&&name(saved.character)&&!roster.has(saved.character)&&int(saved.incarnation,1,Number.MAX_SAFE_INTEGER)&&int(saved.boundAt,0,world.tick)&&
        Array.isArray(saved.capabilities)&&saved.capabilities.every(item=>CAPABILITIES.includes(item)),'invalid character in the cast checkpoint');
      const record={character:saved.character,incarnation:saved.incarnation,body:null,capabilities:[...saved.capabilities],boundAt:saved.boundAt};
      roster.set(saved.character,record);
      if(saved.body===null)continue;
      need(plain(saved.body)&&['actor','body'].includes(saved.body.kind)&&typeof saved.body.id==='string'&&int(saved.body.generation,0,Number.MAX_SAFE_INTEGER),'invalid body in the cast checkpoint');
      const handle={kind:saved.body.kind,id:saved.body.id,generation:saved.body.generation};
      // The same incarnation goes on only if the world still holds that very body.
      if(live(handle)&&!carried.has(keyOf(handle))){record.body=handle;carried.set(keyOf(handle),saved.character);}
      else missing.push(saved.character);
    }
  }

  return {
    get tick(){return world.tick;},
    world:worldId,branch,
    /** Characters whose saved body the restored world no longer holds: they are known, and unbound. */
    get missing(){return [...missing];},
    /** Give a character its first body on this branch. */
    bind({character,body,capabilities=['move']}={}){
      need(name(character),'invalid character identity');
      need(!roster.get(character)?.body,character+' already has a body: use rebind');
      need(roster.size<LIMITS.characters||roster.has(character),'the cast is full');
      const record=attach(character,body,capabilities);
      missing=missing.filter(entry=>entry!==character);
      return record;
    },
    /** Another body for the same character: a new incarnation. Tickets and plans of the old one are void. */
    rebind(character,body,{capabilities}={}){
      const record=roster.get(character);
      need(record?.body,character+' has no body to leave');
      const handle=handleOf(body);
      need(!carried.has(keyOf(handle)),handle.id+' already carries '+carried.get(keyOf(handle)));
      const kept=capabilitiesFor(handle,capabilities??record.capabilities);
      detach(record);
      return attach(character,body,kept);
    },
    release(character){
      const record=roster.get(character);
      need(record?.body,character+' has no body to leave');
      detach(record);
      return view(record);
    },
    incarnation(character){
      const record=roster.get(character);
      return record&&view(record);
    },
    incarnations:()=>[...roster.values()].sort((a,b)=>a.character<b.character?-1:1).map(view),
    /** Start a turn: a ticket and what this body observes now, both plain data. */
    begin(character){
      const record=roster.get(character);
      need(record?.body,String(character)+' has no body on '+worldId+'/'+branch);
      if(!live(record.body))throw new RangeError('incarnation: the body of '+character+' is gone: rebind it');
      const previous=tickets.get(pending.get(character));
      if(previous){previous.handle?.cancel();previous.state='superseded';}
      let handle,observation;
      if(record.body.kind==='actor'){handle=scheduler.begin(record.body.id);observation=handle.observation;}
      else{
        const pose=world.pose(record.body.id);
        observation={tick:world.tick,self:{id:pose.id,position:[...pose.position],rotation:[...pose.rotation]},visible:[]};
      }
      const ticket=Object.freeze({format:TICKET_FORMAT,id:++nextTicket,world:worldId,branch,character,incarnation:record.incarnation,
        body:Object.freeze({...record.body}),observedAt:world.tick,capabilities:Object.freeze([...record.capabilities])});
      tickets.set(ticket.id,{ticket,handle,issued:now(),state:'pending',visible:new Set(observation.visible.map(pose=>pose.id))});
      pending.set(character,ticket.id);
      const mail=heard.get(character)??[];
      heard.delete(character);
      return {ticket,observation,heard:mail};
    },
    /**
     * Answer a ticket. `{move, ticks?, target?}`, `{say: {to, text}}`,
     * `{push: {force?, torque?, ticks?}}`, or `{}` to do nothing. Never throws on
     * what a controller sent: a refusal is an event with its reason.
     */
    submit(ticket,intent){
      const loose={ticket:ticket?.id,character:ticket?.character,incarnation:ticket?.incarnation,observedAt:ticket?.observedAt,validatedAt:world.tick,status:'rejected'};
      if(!plain(ticket)||ticket.format!==TICKET_FORMAT||!Number.isInteger(ticket.id))return {...loose,reason:'invalid-ticket'};
      if(ticket.world!==worldId||ticket.branch!==branch)return {...loose,reason:'foreign-ticket'};
      const row=tickets.get(ticket.id);
      if(!row)return {...loose,reason:'unknown-ticket'};
      // The cast goes by what it issued, never by what comes back.
      if(!sameTicket(ticket,row.ticket))return {...loose,reason:'forged-ticket'};
      const refuse=(reason,kind)=>{spend(row);return event(row,'rejected',reason,kind);};
      if(row.state==='used')return event(row,'rejected','already-used');
      const record=roster.get(row.ticket.character);
      if(!record?.body||record.incarnation!==row.ticket.incarnation)return refuse('stale-incarnation');
      if(row.state==='superseded')return event(row,'rejected','superseded');
      if(!live(record.body))return refuse('stale-body');
      if(world.tick-row.ticket.observedAt>maxAgeTicks)return refuse('expired');
      if(maxMillis!==undefined&&now()-row.issued>maxMillis)return refuse('over-budget');
      if(!plain(intent))return refuse('invalid-intent');
      const keys=Object.keys(intent);
      const kind=keys.length===0?'wait':intent.say!==undefined?'say':intent.push!==undefined?'push':intent.move!==undefined?'move':undefined;
      if(kind===undefined||keys.some(key=>!({wait:[],say:['say'],push:['push'],move:['move','ticks','target']})[kind].includes(key)))return refuse('invalid-intent');
      const allowed={wait:undefined,say:'speak',push:'push',move:'move'}[kind];
      if(allowed&&!record.capabilities.includes(allowed))return refuse('not-permitted',kind);
      if(kind==='wait'){waits.push(row);spend(row);return event(row,'queued',undefined,kind);}
      if(kind==='move'){
        const answer=row.handle.submit({move:intent.move,...(intent.ticks===undefined?{}:{ticks:intent.ticks}),...(intent.target===undefined?{}:{target:intent.target})});
        spend(row);
        if(answer.status!=='queued')return event(row,'rejected',answer.reason,kind);
        // This actor may still carry the plan of a character that just left it: the new plan replaced it.
        for(const [other,entry] of plans)if(entry.actor===record.body.id&&other!==row.ticket.character){
          plans.delete(other);halted.delete(entry.actor);dropped.push(event(entry.row,'stopped','stale-incarnation','move'));
        }
        plans.set(row.ticket.character,{row,plan:answer.id,actor:record.body.id});
        return event(row,'queued',undefined,kind);
      }
      if(kind==='say'){
        const {to,text}=plain(intent.say)?intent.say:{};
        if(!plain(intent.say)||Object.keys(intent.say).some(key=>key!=='to'&&key!=='text')||typeof text!=='string'||!text.length||text.length>LIMITS.text||
           !name(to)||to===row.ticket.character)return refuse('invalid-intent',kind);
        const listener=roster.get(to);
        if(!listener?.body)return refuse('unknown-listener',kind);
        // Speech reaches who the speaker could perceive when it was observed, and nobody else.
        if(!row.visible.has(listener.body.id))return refuse('out-of-reach',kind);
        outgoing.push({row,to,text});spend(row);
        return event(row,'queued',undefined,kind);
      }
      const {force,torque,ticks=1}=plain(intent.push)?intent.push:{};
      if(!plain(intent.push)||Object.keys(intent.push).some(key=>!['force','torque','ticks'].includes(key))||(force===undefined&&torque===undefined)||
         (force!==undefined&&!vector(force,3,LIMITS.force))||(torque!==undefined&&!vector(torque,3,LIMITS.force))||!int(ticks,1,maxPlanTicks))return refuse('invalid-intent',kind);
      const replaced=pushes.get(row.ticket.character);
      pushes.set(row.ticket.character,{row,force:force&&[...force],torque:torque&&[...torque],remaining:ticks,started:false});
      spend(row);
      return {...event(row,'queued',undefined,kind),...(replaced?{replaced:replaced.row.ticket.id}:{})};
    },
    /** One world step with the host's own commands, the plans in progress and the speech queued since the last one. */
    step(manual=[],options={}){
      need(Array.isArray(manual)&&plain(options),'expected commands and options');
      const tick=world.tick,commands=[...manual],wrenches=[...(options.wrenches??[])],pushing=[],gone=[];
      // A plan of an incarnation that ended is stopped by the host's own override.
      for(const actor of halted)if(!commands.some(command=>command?.actor===actor)&&world.pose(actor))commands.push(world.actor(actor).intent([0,0],tick));
      // A body the host retires in this very step takes no push in it.
      const leaving=new Set((options.despawns??[]).map(row=>row?.body));
      for(const [character,push] of pushes){
        const record=roster.get(character);
        if(!live(record.body)){gone.push([character,push]);continue;}
        if(leaving.has(record.body.id))continue;
        wrenches.push({body:record.body.id,atTick:tick,generation:record.body.generation,...(push.force?{force:[...push.force]}:{}),...(push.torque?{torque:[...push.torque]}:{})});
        pushing.push([character,push]);
      }
      // If the world refuses the batch this throws, and nothing below has happened.
      const result=scheduler.step(commands,wrenches.length?{...options,wrenches}:options);
      const decisions=dropped.splice(0);
      halted.clear();
      for(const [character,push] of gone){pushes.delete(character);decisions.push({...event(push.row,push.started?'stopped':'rejected','stale-body','push'),validatedAt:tick});}
      for(const decision of result.decisions){
        const character=[...plans].find(([,entry])=>entry.plan===decision.id)?.[0];
        if(character===undefined){
          // A ticket that was still waiting when the host overrode its actor.
          const owner=carried.get('actor:'+decision.actor),row=tickets.get(pending.get(owner));
          if(row){row.state='superseded';pending.delete(owner);decisions.push({...event(row,'rejected',decision.reason,'move'),validatedAt:decision.validatedAt});}
          continue;
        }
        const entry=plans.get(character);
        const reason=decision.reason==='manual-override'&&entry.reason?entry.reason:decision.reason;
        decisions.push({...event(entry.row,decision.status,reason,'move'),validatedAt:decision.validatedAt});
        if(decision.status!=='committed')plans.delete(character);
      }
      for(const [character,push] of pushing){
        if(!push.started){push.started=true;decisions.push({...event(push.row,'committed',undefined,'push'),validatedAt:tick});}
        if(--push.remaining<=0){pushes.delete(character);decisions.push(event(push.row,'stopped','completed','push'));}
      }
      for(const row of waits.splice(0))decisions.push({...event(row,'committed',undefined,'wait'),validatedAt:tick});
      const events=[];
      for(const {row,to,text} of outgoing.splice(0)){
        const speaker=roster.get(row.ticket.character),listener=roster.get(to);
        if(!speaker?.body||speaker.incarnation!==row.ticket.incarnation||!listener?.body){
          decisions.push({...event(row,'rejected','stale-incarnation','say'),validatedAt:tick});continue;
        }
        const said={kind:'said',seq:++sequence,tick:result.receipt.tick,from:{character:speaker.character,incarnation:speaker.incarnation},
          to:{character:to,incarnation:listener.incarnation},text};
        events.push(said);log.push(said);
        if(log.length>LIMITS.events)log.shift();
        decisions.push({...event(row,'committed',undefined,'say'),validatedAt:tick});
        const box=heard.get(to)??[];
        box.push(structuredClone(said));
        if(box.length>LIMITS.heard)box.shift();
        heard.set(to,box);
      }
      return {receipt:result.receipt,decisions,events};
    },
    /** The last communication events, oldest first. They are not in the world journal. */
    events:()=>structuredClone(log),
    /** The host's identity table. Tickets and plans in progress are not saved: after a restart a controller starts a new turn. */
    checkpoint(){
      return {format:INCARNATION_FORMAT,world:worldId,branch,tick:world.tick,sequence,tickets:nextTicket,
        characters:[...roster.values()].sort((a,b)=>a.character<b.character?-1:1).map(record=>({character:record.character,incarnation:record.incarnation,
          body:record.body&&{...record.body},capabilities:[...record.capabilities],boundAt:record.boundAt}))};
    },
  };
}
