// What a cell brings is published at a tick boundary: its collision and its
// view, whole or not at all (`createCellPublisher`), or each on its own, the
// ground that the world needs around whoever moves and the view, wider and at
// several levels of detail (`createCellStreams`). Built on the cell
// residency: the world's step is the one act that can refuse, the view is
// touched only once the world has accepted, and the world is never rolled
// back: what a view could not show is taken out again.
import {createCellResidency} from './cell-residency.js';

// Births, and removals, that a world takes in one tick.
const BATCH=32;
const fail=message=>{throw new TypeError('cell publication: '+message);};
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const said=error=>String(error?.message??error), keyOf=cell=>cell[0]+','+cell[1];
const nameOf=cell=>'cell-'+cell.map(v=>v<0?'n'+-v:v).join('-');

// The stage of a view: puts on, replaces, takes off, and knows what is there. A view that throws is told as a fault;
// what it could not take off is asked for again at every step, and not released before.
function createStage(view,placeOf){
  if(!view||['show','swap','hide'].some(name=>typeof view[name]!=='function'))fail('view needs show, swap and hide');
  for(const name of ['stage','move'])if(view[name]!==undefined&&typeof view[name]!=='function')fail('view.'+name+' must be a function');
  const items=new Map(), faults=[], stuck=new Set();
  let tick=-1, origin=[0,0,0];
  const at=cell=>placeOf(cell).map((v,k)=>v-origin[k]);
  /** Null, or why it threw. */
  const call=(name,cell,...args)=>{
    try{view[name](cell,...args);return null;}
    catch(error){const reason=said(error);faults.push({tick,cell:[...cell],call:name,reason});return reason;}
  };
  const quietly=item=>{try{view.hide(item.cell,item.visual);return true;}catch{return false;}};
  const hide=item=>{if(item.shown&&call('hide',item.cell,item.visual)===null)item.shown=false;};
  const show=item=>{
    const reason=call('show',item.cell,item.visual,at(item.cell));
    // Half on stage is not on stage.
    if(reason===null)item.shown=true;else quietly(item);
    return reason;
  };
  return {
    faults,
    /** What a view is made of, held until it is off stage. */
    hold:(cell,visual,{revision,level},free)=>({cell:[...cell],visual,revision,...(level===undefined?{}:{level}),shown:false,free,release(){if(this.shown)stuck.add(this);else free();}}),
    listed:()=>[...items.values()].sort((a,b)=>a.cell[0]-b.cell[0]||a.cell[1]-b.cell[1]),
    /**
     * One publication. What the view cannot take is refused before the world
     * hears of it; `act` then does what the world is asked, and if it throws
     * nothing has changed here; the change itself follows. Returns what is
     * `refused`, whose old version stays, and what is `lost`: in the world,
     * and seen by nobody. `relaid` tells the changes that replace ground.
     */
    play(change,now,frame,act,relaid=()=>false){
      const refused=[], lost=[], taken=[];
      tick=now;origin=frame.origin;
      for(const item of [...stuck])if(quietly(item)){item.shown=false;stuck.delete(item);item.free();}
      for(const row of change.added){
        const {cell,revision,level,resource:{item}}=row, reason=view.stage?call('stage',cell,item.visual,{revision,...(level===undefined?{}:{level})}):null;
        if(reason===null)taken.push(row);else refused.push({cell,reason});
      }
      act(taken);
      for(const {cell,resource:{item}} of change.removed){items.delete(keyOf(cell));hide(item);}
      if(view.move&&elsewhere(frame.now,origin))for(const item of items.values()){
        const reason=item.shown?call('move',item.cell,item.visual,at(item.cell)):null;
        if(reason!==null)lost.push({cell:item.cell,reason});
      }
      for(const row of taken){
        const {cell,resource:{item}}=row, there=row.replaces?.item;
        let reason;
        if(there?.shown){
          // All or nothing: when it throws, what was there is still there, and stays, with the ground that it
          // stands for. If that ground has gone, so must what is seen of it.
          reason=call('swap',cell,item.visual,there.visual,at(cell));
          if(reason===null){item.shown=true;there.shown=false;}
          else if(relaid(row))hide(there);
          else{refused.push({cell,reason});continue;}
        }else reason=show(item);
        if(reason!==null)lost.push({cell,reason});
        items.set(keyOf(cell),item);
      }
      return {refused,lost};
    },
    clear(){for(const item of items.values())hide(item);items.clear();},
    close(){for(const item of stuck){quietly(item);item.free();}stuck.clear();},
  };
}
// What a cell puts in the world: a body of the document, or a copy of one with its own place and its own surface.
function readSpawn(spawn,cell,placeOf){
  if(spawn===null||spawn===undefined)return null;
  if(!record(spawn)||Object.keys(spawn).some(key=>!['body','like','position','rotation','surface'].includes(key)))fail('spawn must be {body, like, position, rotation, surface}');
  const body=spawn.body??nameOf(cell), position=spawn.position??(spawn.like===undefined?undefined:placeOf(cell));
  if(typeof body!=='string'||(position!==undefined&&!vector(position)))fail('invalid spawn');
  return {...spawn,body,...(position?{position}:{})};
}
const readMade=(made,what)=>{if(!made||typeof made.dispose!=='function')fail('prepare must return {'+what+', dispose}');return made;};
const readRecentre=recentre=>{
  if(recentre!==undefined&&(!record(recentre)||!(recentre.beyond>0&&recentre.beyond<=8192)))fail('recentre must be {beyond: metres}, at most 8192');
  return recentre?.beyond;
};
const firstOf=position=>[...(Array.isArray(position[0])?position[0]:position)];
const elsewhere=(a,b)=>a.some((v,k)=>v!==b[k]);
// The frame of this tick: the one asked for, or a new one near whoever moves once they are too far from it.
const frameOf=(world,asked,beyond,point)=>{
  const now=world.origin??[0,0,0];
  if(asked!==undefined)return {now,origin:asked};
  if(beyond===undefined||!point||Math.max(Math.abs(point[0]-now[0]),Math.abs(point[1]-now[2]))<=beyond)return {now,origin:now};
  return {now,origin:[Math.round(point[0]),now[1],Math.round(point[1])]};
};
// One tick takes so many births and removals. What the caller asks for itself comes first, and ground laid over
// other ground takes one of each.
const roomFor=({spawns=[],despawns=[]},most)=>{
  const publish=Math.max(0,Math.min(most,BATCH-spawns.length,Math.floor((BATCH-despawns.length)/2)));
  return {publish,retire:Math.max(0,BATCH-despawns.length-publish)};
};
// Ground whose body keeps its name has not changed; under another name, it is laid over the old.
const relaid=row=>row.replaces?.spawn?.body!==row.resource.spawn?.body;
const ask=(world,commands,stepOptions,{now,origin},added,removed)=>{
  const atTick=world.tick, laid=added.filter(relaid), born=({position,...spawn})=>({...spawn,atTick,...(position?{position:position.map((v,k)=>v-origin[k])}:{})});
  const receipt=world.step(commands,{...stepOptions,...(elsewhere(now,origin)?{origin}:{}),
    spawns:[...stepOptions.spawns??[],...laid.flatMap(({resource:{spawn}})=>spawn?[born(spawn)]:[])],
    despawns:[...stepOptions.despawns??[],...[...removed.map(row=>row.resource),...laid.map(row=>row.replaces)].flatMap(old=>old?.spawn?[{body:old.spawn.body,atTick}]:[])]});
  // The world has its own copy of the ground it was given: from now on its name is enough, and nothing here keeps the rest.
  for(const {resource} of added)if(resource.spawn){resource.spawn={body:resource.spawn.body};if(resource.made.spawn)resource.made.spawn=null;}
  return receipt;
};

/**
 * Cells published whole. `bodyOf(cell)` names the streamed body of a cell, or
 * null for one that is only seen; or `prepare` brings `spawn`, a copy with its
 * own ground. `prepare` builds the view of a cell off stage and returns
 * `{visual, spawn?, bytes?, dispose()}`. `view.show / swap / hide` put it on
 * stage, after the world has stepped; `view.stage`, before, may refuse it.
 */
export function createCellPublisher(options){
  if(!record(options))fail('expected options');
  const {bodyOf=()=>null,prepare,view,recentre,maxPublishing=16,...residencyOptions}=options;
  if(typeof bodyOf!=='function'||typeof prepare!=='function')fail('bodyOf and prepare must be functions');
  const {cellSize}=residencyOptions, placeOf=([i,j])=>[i*cellSize,0,j*cellSize], stage=createStage(view,placeOf), beyond=readRecentre(recentre);
  const residency=createCellResidency({...residencyOptions,maxPublishing,
    async prepare(cell,context){
      const made=readMade(await prepare(cell,context),'visual');
      try{
        const body=made.spawn===undefined?bodyOf(cell):null;
        if(body!==null&&typeof body!=='string')fail('bodyOf must return a body ID or null');
        const spawn=body===null?readSpawn(made.spawn,cell,placeOf):{body}, item=stage.hold(cell,made.visual,context,()=>made.dispose());
        item.body=spawn?.body??null;
        return {item,spawn,made,bytes:made.bytes,dispose:()=>item.release()};
      }catch(error){made.dispose();throw error;}
    }});
  let point;
  return {
    cellOf:position=>residency.cellOf(position),
    focus(position){const here=residency.focus(position);point=firstOf(position);return here;},
    invalidate:cell=>residency.invalidate(cell),
    pump:()=>residency.pump(),
    settled:()=>residency.settled(),
    missing:()=>residency.missing(),
    /**
     * One world step with this tick's publication. Births and removals of the
     * cells' bodies are added to the caller's. A replacement changes the view
     * of a resident cell and leaves its body alone, unless it brings a body of
     * another name: then the new ground is laid over the old in the same step.
     * If the world refuses the step, nothing is published and nothing on stage changes.
     */
    step(world,commands,stepOptions={}){
      const tick=world.tick, frame=frameOf(world,stepOptions.origin,beyond,point);
      let receipt, lost;
      const summary=residency.commit(tick,change=>{
        const played=stage.play(change,tick,frame,taken=>{receipt=ask(world,commands,stepOptions,frame,taken,change.removed);},relaid);
        ({lost}=played);
        return {refused:played.refused};
      },roomFor(stepOptions,maxPublishing));
      // Seen by nobody, a cell is taken out of the world as well, at the next step.
      for(const {cell,reason} of lost)residency.withdraw(cell,reason);
      return {receipt,...summary};
    },
    /** What is in the world now: cell, revision and body, in cell order. */
    published:()=>stage.listed().map(({cell,revision,level,body})=>({cell:[...cell],revision,...(level===undefined?{}:{level}),body})),
    /** View calls that threw since the last read. */
    takeFaults:()=>stage.faults.splice(0),
    stats:()=>residency.stats(),
    /** Take everything off stage and release it. The world is left as it is. */
    close(){stage.clear();residency.close();stage.close();},
  };
}

/**
 * The ground and the view, each with its own reach. `ground` streams what the
 * world needs around whoever moves; `view` what is seen, from farther and at
 * several levels of detail. They share nothing but the tick: whatever the
 * view asks for, gets late or fails to show, the world is the same.
 */
export function createCellStreams({cellSize,ground,view,recentre,placeOf=([i,j])=>[i*cellSize,0,j*cellSize]}={}){
  if(!record(ground)||typeof ground.prepare!=='function')fail('ground needs a prepare function');
  if(view!==undefined&&(!record(view)||typeof view.prepare!=='function'))fail('view needs a prepare function');
  if(typeof placeOf!=='function')fail('placeOf must be a function');
  const {prepare:lay,maxPublishing=16,...groundOptions}=ground, beyond=readRecentre(recentre);
  const {show,swap,hide,stage:admit,move,prepare:draw,...viewOptions}=view??{}, stage=view&&createStage(view,placeOf);
  const earth=createCellResidency({...groundOptions,cellSize,maxPublishing,async prepare(cell,context){
    const made=readMade(await lay(cell,context),'spawn');
    try{return {spawn:readSpawn(made.spawn,cell,placeOf),made,bytes:made.bytes,dispose:()=>made.dispose()};}catch(error){made.dispose();throw error;}
  }});
  const sight=view&&createCellResidency({maxPublishing:8,...viewOptions,cellSize,async prepare(cell,context){
    const made=readMade(await draw(cell,context),'visual'), item=stage.hold(cell,made.visual,context,()=>made.dispose());
    return {item,bytes:made.bytes,dispose:()=>item.release()};
  }});
  const both=name=>()=>({ground:earth[name](),...(sight?{view:sight[name]()}:{})}), without=({tick,...rest})=>rest;
  let point;
  return {
    cellOf:position=>earth.cellOf(position),
    /** Whoever moves, in the frame of the document: [x, z], or several for the ground; the view looks from the first. */
    focus(position){const here=earth.focus(position);point=firstOf(position);sight?.focus(point);return here;},
    /** The same, told by the world itself: the bodies and actors that need ground, wherever its frame is. */
    follow(world,ids){
      const origin=world.origin??[0,0,0];
      return this.focus(ids.map(id=>{const pose=world.pose(id);if(!pose)fail('nobody is called '+id);return [pose.position[0]+origin[0],pose.position[2]+origin[2]];}));
    },
    invalidate:cell=>({ground:earth.invalidate(cell),...(sight?{view:sight.invalidate(cell)}:{})}),
    pump:both('pump'),
    async settled(){await Promise.all([earth.settled(),sight?.settled()]);},
    /** Where ground is wanted and not there yet, nearest first: what a host may hold its walkers back from. */
    missing:()=>earth.missing(),
    /** One world step with what is due of either. If the world refuses it, neither is published. */
    step(world,commands,stepOptions={}){
      const tick=world.tick, frame=frameOf(world,stepOptions.origin,beyond,point);
      let receipt, seen, lost=[];
      const laid=earth.commit(tick,land=>{
        const act=()=>{receipt=ask(world,commands,stepOptions,frame,land.added,land.removed);};
        if(!sight){act();return;}
        seen=sight.commit(tick,change=>{const {refused,...rest}=stage.play(change,tick,frame,act);({lost}=rest);return {refused};});
      },roomFor(stepOptions,maxPublishing));
      for(const {cell,reason} of lost)sight.withdraw(cell,reason);
      return {receipt,tick,ground:without(laid),...(sight?{view:without(seen)}:{})};
    },
    /** What is there now: the ground's cells, and the view's with their levels. */
    published:()=>({ground:earth.resident(),...(sight?{view:sight.resident()}:{})}),
    takeFaults:()=>stage?.faults.splice(0)??[],
    stats:both('stats'),
    /** Take everything off stage and release it. The world is left as it is. */
    close(){stage?.clear();earth.close();sight?.close();stage?.close();},
  };
}
