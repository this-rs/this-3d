// The studio without its page: a document under edit, the world built from it,
// and where in time that world is. An edit makes a new world and brings it to
// the same tick, so that what is seen is what the edited document does.
import {createWorld} from '@this-rs/3d/world';
import {createWorldEditor} from '@this-rs/3d/world-editor';
import {createWorldInspector, firstDivergence} from '@this-rs/3d/world-inspect';

export const LAST_TICK=600, COMPARED=300, SAVED_EVERY=30;

export async function createStudio(source,{commands=()=>[],clock=()=>performance.now()}={}){
  const editor=createWorldEditor(source,{historyLimit:64});
  let document=editor.snapshot(), world, inspector, saves, disposed=false, trace=null;
  const build=(from,snapshot)=>createWorld(from,{contacts:true,profile:clock,journalLimit:0,...(snapshot?{snapshot}:{})});
  // Commands name actors: a document that lost one has no order to give it.
  const orders=(on,from)=>{const known=new Set((from.simulation?.actors??[]).map(actor=>actor.id));try{return known.size?commands(on).filter(({actor})=>known.has(actor)):[];}catch{return [];}};
  const take=next=>{world?.dispose();world=next;inspector=createWorldInspector(world,document,{budget:{bytes:1<<22}});};
  const advance=()=>{
    if(world.tick%SAVED_EVERY===0&&!saves.has(world.tick))saves.set(world.tick,world.checkpoint());
    return inspector.step(orders(world,document));
  };
  async function seek(tick){
    tick=Math.max(0,Math.min(LAST_TICK,Math.round(tick)));
    // Back in time, or far ahead of a place already seen: from the nearest state kept.
    const from=Math.max(0,...[...saves.keys()].filter(at=>at<=tick));
    if(tick<world.tick||from>world.tick)take(await build(document,saves.get(from)));
    while(world.tick<tick)advance();
    return world.tick;
  }
  /** Every state of a run of this document, tick by tick. */
  async function run(from,ticks=COMPARED){
    const other=await createWorld(from,{journalLimit:0}), records=[];
    try{for(let i=0;i<ticks;i++){other.step(orders(other,from));const {tick,bodies,actors}=other.visible();records.push({tick,states:Object.fromEntries([...bodies,...actors].map(row=>[row.id,row]))});}}finally{other.dispose();}
    return records;
  }
  // The first place where the run of this document leaves the one before: a name, a quantity, a tick.
  async function compare(before,after){
    const parted=firstDivergence(before,after,{tolerance:1e-6});
    if(!parted)return null;
    const [,id,quantity,axis]=/^states\.([^.[]+)(?:\.(\w+)(?:\[(\d)\])?)?/.exec(parted.path)??[];
    return {...parted,id,quantity:quantity??null,axis:axis===undefined?null:'xyzw'[axis]};
  }
  async function rebuild(){
    const tick=world?.tick??0, before=trace;
    document=editor.snapshot();
    trace=await run(document);
    saves=new Map();
    take(await build(document));
    await seek(tick);
    return before&&compare(before,trace);
  }
  await rebuild();
  // One change at a time: a world is never rebuilt while it is being rebuilt.
  let last=Promise.resolve();
  const alone=work=>{const next=last.then(()=>{if(disposed)throw new Error('studio: closed');return work();});last=next.catch(()=>{});return next;};
  const moved=change=>alone(async()=>{change();return {ok:true,findings:[],changes:[],revision:editor.revision,parted:await rebuild()};});
  return {
    get document(){return document;},get tick(){return world.tick;},get revision(){return editor.revision;},get canUndo(){return editor.canUndo;},get canRedo(){return editor.canRedo;},
    /** The states of the run of this document, tick by tick: what a chart of it draws. */
    get trace(){return trace;},
    pose:id=>world.pose(id),
    /** Apply a batch: the changes and where the run now parts from the one before, or the findings of a refusal. */
    commit:batch=>alone(async()=>{
      const seen=editor.preview(batch);
      if(!seen.ok)return {ok:false,findings:seen.findings,changes:[],revision:editor.revision,parted:null};
      const {revision,changes}=editor.commit(editor.revision,batch);
      return {ok:true,findings:[],changes,revision,parted:changes.length?await rebuild():null};
    }),
    undo:()=>moved(()=>editor.undo(editor.revision)),redo:()=>moved(()=>editor.redo(editor.revision)),
    seek:tick=>alone(()=>seek(tick)),
    /** One tick; false at the end of the time kept. */
    step(){if(world.tick>=LAST_TICK)return false;advance();return true;},
    inspect:request=>inspector.capture(request),report:()=>inspector.report().engine,
    dispose(){disposed=true;world.dispose();},
  };
}
