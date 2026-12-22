// A landing with a shut gate, two characters and a spare body, the story
// they belong to, and the rules that play them. Used by the narrative
// witnesses and by the NPC recipe; nothing here is part of the public API.
import {STORY_FORMAT} from '@this-rs/3d/narrative';

const ball={kind:'sphere',radius:.3};
/** Keeper and porter start side by side; the gate closes the way east; the relief body waits to the west. */
export const landing={format:'this.world/1',seed:23,scene:{version:'2',title:'The landing at dusk',nodes:[
  {id:'keeper',position:[-2,0,0],primitive:ball},{id:'porter',position:[-2,0,1.5],primitive:ball},{id:'relief',position:[-4,0,-2],primitive:ball},
  {id:'gate',position:[4,1,0],primitive:{kind:'box',width:.4,height:2,depth:6}},
  {id:'shed',position:[-2,1,9],primitive:{kind:'box',width:2,height:2,depth:2}}]},
  simulation:{actors:[{id:'keeper',speed:2},{id:'porter',speed:2},{id:'relief',speed:2}],bodies:[
    {id:'gate',mode:'fixed',shape:{kind:'box',halfExtents:[.2,1,3]}},
    {id:'shed',mode:'fixed',shape:{kind:'box',halfExtents:[1,1,1]}}]}};
export const ferry={format:STORY_FORMAT,id:'ferry',revision:3,chapters:[
  {id:'dusk',title:'Dusk at the landing',facts:[
    {id:'gate-road',text:'The road east goes through the gate.'},{id:'ferry-last',text:'The last ferry leaves at dusk.'}]},
  {id:'night',title:'Night',facts:[{id:'lamp-oil',text:'The lamp oil is kept in the shed.'}]}],
  characters:[
    {id:'mara',profile:{version:2,name:'Mara',role:'gate keeper',voice:'terse',goals:['reach the east road']},knows:['gate-road','lamp-oil']},
    {id:'noor',profile:{version:1,name:'Noor',role:'ferry hand',goals:['fetch oil from the shed']},knows:['ferry-last','lamp-oil']},
    {id:'zed',profile:{version:1,name:'Zed',role:'passer-by'}}]};
export const SHUT='The east gate is shut.';

const seen=(context,id)=>context.observation.visible.find(pose=>pose.id===id);
const far=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
// Stopped with the gate at arm's length: that is the gate, not a stumble.
const stoppedAtGate=context=>{
  const gate=seen(context,'gate'),me=context.observation.self.position;
  return gate&&gate.position[0]-me[0]<1?context.memory.attested.find(row=>row.kind==='decision'&&row.data.reason==='blocked'):undefined;
};
const gateNote=context=>context.memory.memory.find(row=>row.data.text.startsWith('The east gate is shut'));
/**
 * The rules of the two characters, as a controller sees a turn: a context in,
 * an answer out. They read nothing but the context.
 */
export const rules={
  // Mara walks east until the gate stops her. She notes it, citing the event; from then on the note is what she goes by:
  // she turns back and tells whoever she sees.
  mara(context){
    const me=context.observation.self.position,known=gateNote(context);
    if(!known){
      const stopped=stoppedAtGate(context);
      if(!stopped)return {intent:{move:[1,0],ticks:60}};
      return {intent:{move:[-1,0],ticks:30},notes:[{class:'memory',text:'The east gate is shut: I was stopped at it at tick '+stopped.tick+'.',source:stopped.id},
        {class:'hypothesis',text:'It may open at dawn.'}]};
    }
    const told=context.memory.dialogue.some(row=>row.kind==='said'&&row.data.text===SHUT);
    if(told||!context.ticket.capabilities.includes('speak'))return me[0]>-3?{intent:{move:[-1,0],ticks:30}}:{intent:{}};
    // Not told yet: say it to the porter if she is in sight, otherwise walk toward the shed, where she went.
    if(seen(context,'porter'))return {intent:{say:{to:'noor',text:SHUT}}};
    return {intent:{move:me[0]>-2?[-1,0]:[0,1],ticks:20}};
  },
  // Noor goes to the shed. What she is told she keeps as hearsay.
  noor(context){
    const me=context.observation.self.position,shed=seen(context,'shed');
    const news=context.heard.find(event=>event.text===SHUT);
    const notes=news?[{class:'hypothesis',text:'Mara says the east gate is shut. I have not seen it.'}]:[];
    // What was said is in the context of the next turn, with its record: only then can it be cited.
    if(shed&&far(me,shed.position)<2.2)return {intent:{},notes};
    // Thirty ticks at most, and no further than a step short of the shed (a thirtieth of a metre per tick).
    return {intent:{move:[0,1],ticks:shed?Math.max(1,Math.min(30,Math.floor((far(me,shed.position)-2.15)*30))):30},notes};
  },
};

/**
 * Play `ticks` ticks: a character takes a turn whenever it has nothing in
 * progress, the world steps once per tick, and the outboxes are published
 * every `every` ticks. `answer(character, context, decide)` may be
 * asynchronous: a rule, a player or a model behind a harness.
 */
export const byRule=(character,context,decide)=>{
  const reply=rules[character](context);
  return {reply,decision:decide(reply)};
};
export async function play(host,world,characters,ticks,{answer=byRule,every=30,log=[]}={}){
  const busy=new Map(characters.map(character=>[character,0]));
  for(let tick=0;tick<ticks;tick++){
    for(const character of characters){
      if(busy.get(character)>0)continue;
      const context=await host.turn(character);
      // The answerer hands its reply to `decide` itself, so that it gets the receipt back.
      // (It may pass the ticket as it came back to it; by default the one of the context.)
      const {reply,decision}=await answer(character,context,(reply,ticket=context.ticket)=>host.decide(ticket,reply));
      log.push({tick:world.tick,character,context,reply,decision});
      // A walk keeps the character busy until it ends; anything else is done in a tick.
      busy.set(character,decision.status==='queued'&&decision.kind==='move'?Infinity:decision.status==='queued'&&decision.kind==='wait'?20:1);
    }
    const {decisions}=host.step();
    for(const decision of decisions)if(decision.kind==='move'&&decision.status!=='committed')busy.set(decision.character,0);
    for(const [character,left] of busy)if(Number.isFinite(left)&&left>0)busy.set(character,left-1);
    if((tick+1)%every===0)await host.flush();
  }
  await host.flush();
  return log;
}

/**
 * Play a recorded log again from the world's current tick to `until`: the
 * same turns at the same ticks, answered from the log. No rule and no model
 * runs.
 */
export async function replay(host,world,log,until){
  const pending=log.filter(row=>row.tick>=world.tick);
  while(world.tick<until){
    while(pending.length&&pending[0].tick===world.tick){
      const {character,reply}=pending.shift();
      host.decide((await host.turn(character)).ticket,reply);
    }
    host.step();
  }
  await host.flush();
}
