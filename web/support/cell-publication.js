// A cell is published whole: its collision and its view appear, are replaced
// and leave in the same tick boundary, or neither does. Built on the cell
// residency: the world's step is the one act that can refuse, and the view is
// touched only once the world has accepted.
import {createCellResidency} from './cell-residency.js';

const fail=message=>{throw new TypeError('cell publication: '+message);};

/**
 * `bodyOf(cell)` names the streamed body of a cell, or null for a cell that
 * is only seen. `prepare` builds the view of a cell off stage and returns
 * `{visual, dispose()}`. `view.show / swap / hide` put it on stage; they are
 * called after the world has stepped and must not throw.
 */
export function createCellPublisher(options){
  if(options===null||typeof options!=='object')fail('expected options');
  const {bodyOf,prepare,view,...residencyOptions}=options;
  if(typeof bodyOf!=='function'||typeof prepare!=='function')fail('bodyOf and prepare must be functions');
  if(!view||['show','swap','hide'].some(name=>typeof view[name]!=='function'))fail('view needs show, swap and hide');
  const residency=createCellResidency({...residencyOptions,
    async prepare(cell,context){
      const made=await prepare(cell,context);
      if(!made||typeof made.dispose!=='function')fail('prepare must return {visual, dispose}');
      const body=bodyOf(cell);
      if(body!==null&&typeof body!=='string')fail('bodyOf must return a body ID or null');
      return {body,visual:made.visual,dispose:()=>made.dispose()};
    }});
  const shown=new Map(), faults=[];
  const key=cell=>cell[0]+','+cell[1];
  const onStage=(name,cell,...args)=>{
    try{view[name](cell,...args);}
    catch(error){faults.push({tick:lastTick,cell:[...cell],call:name,reason:String(error?.message??error)});}
  };
  let lastTick=-1;
  return {
    cellOf:position=>residency.cellOf(position),
    focus:position=>residency.focus(position),
    invalidate:cell=>residency.invalidate(cell),
    pump:()=>residency.pump(),
    settled:()=>residency.settled(),
    /**
     * One world step with this tick's publication. Births and removals of the
     * cells' bodies are added to the caller's; a replacement of a resident
     * cell changes its view and leaves its body alone. If the world refuses
     * the step, nothing is published and the view is not touched.
     */
    step(world,commands,stepOptions={}){
      const tick=world.tick;
      let receipt;
      const summary=residency.commit(tick,change=>{
        const births=change.added.filter(row=>!row.replaces&&row.resource.body!==null).map(row=>({body:row.resource.body,atTick:tick}));
        const removals=change.removed.filter(row=>row.resource.body!==null).map(row=>({body:row.resource.body,atTick:tick}));
        receipt=world.step(commands,{...stepOptions,spawns:[...stepOptions.spawns??[],...births],despawns:[...stepOptions.despawns??[],...removals]});
        // The world has accepted: the view follows, in the same boundary.
        lastTick=tick;
        for(const row of change.removed){shown.delete(key(row.cell));onStage('hide',row.cell,row.resource.visual);}
        for(const row of change.added){
          shown.set(key(row.cell),{cell:[...row.cell],revision:row.revision,body:row.resource.body,visual:row.resource.visual});
          if(row.replaces)onStage('swap',row.cell,row.resource.visual,row.replaces.visual);
          else onStage('show',row.cell,row.resource.visual);
        }
      });
      return {receipt,...summary};
    },
    /** What is on stage now: cell, revision and body, in cell order. */
    published:()=>[...shown.values()].sort((a,b)=>a.cell[0]-b.cell[0]||a.cell[1]-b.cell[1]).map(({cell,revision,body})=>({cell:[...cell],revision,body})),
    /** View calls that threw since the last read. The cell stays published: its collision is in the world. */
    takeFaults:()=>faults.splice(0),
    stats:()=>residency.stats(),
    /** Take everything off stage and release it. The world is left as it is. */
    close(){
      for(const row of shown.values())onStage('hide',row.cell,row.visual);
      shown.clear();
      residency.close();
    },
  };
}
