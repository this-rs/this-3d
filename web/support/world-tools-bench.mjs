// Cost of a step and of each kind of capture for a field of resting boxes that
// never sleep, and of a refused edit. Shared by the world-tools test, the page
// that measures them in browsers and docs/world-tools.md. Not part of the
// published API.
import {createWorld} from '@this-rs/3d/world';
import {createWorldEditor} from '@this-rs/3d/world-editor';
import {createWorldInspector} from '@this-rs/3d/world-inspect';
import {field} from './world-tools-fixture.mjs';

const median=list=>[...list].sort((a,b)=>a-b)[list.length>>1];
/** Median milliseconds of `work`, over `rounds` rounds of at least `least` milliseconds each: a browser's clock may tick once a millisecond. */
function costOf(work,rounds,least){
  let count=1;
  for(;;){
    const from=performance.now();
    for(let i=0;i<count;i++)work();
    if(performance.now()-from>=least||count>=4096)break;
    count*=2;
  }
  return median(Array.from({length:rounds},()=>{
    const from=performance.now();
    for(let i=0;i<count;i++)work();
    return (performance.now()-from)/count;
  }));
}

/** Median wall time in milliseconds of one step and of one capture of each kind, for `bodies` resting boxes. */
export async function measureInspection({bodies,rounds=9,least=8}){
  const document=field(bodies);
  for(const body of document.simulation.bodies)body.canSleep=false;
  const world=await createWorld(document,{contacts:true}), plain=await createWorld(document);
  try{
    const inspector=createWorldInspector(world,document,{budget:{bytes:16*1024*1024}});
    for(let i=0;i<60;i++){world.step();plain.step();}
    const capture=request=>{const told=inspector.capture(request);if(told.status!=='ok')throw new Error(told.reason);return told;};
    const cost=work=>costOf(work,rounds,least), seen=capture({contacts:true,solver:true});
    // What is timed is what is told: every box on the ground, and no pair.
    if(seen.contacts.grounded.length!==bodies||seen.contacts.pairs.length||seen.solver.contacts.length!==bodies)throw new Error('unexpected contacts');
    return {bodies,stepMillis:cost(()=>plain.step()),keptMillis:cost(()=>world.step()),entitiesMillis:cost(()=>capture({entities:true})),contactsMillis:cost(()=>capture({contacts:true})),
      solverMillis:cost(()=>capture({solver:true})),resourcesMillis:cost(()=>capture({resources:true})),entitiesBytes:capture({entities:true}).cost.bytes};
  }finally{world.dispose();plain.dispose();}
}

/** Median milliseconds to accept a batch of `commands`, and to refuse one of them with its author named, on a document of `bodies` boxes. */
export function measureEditing({bodies,commands=64,rounds=9,least=8}){
  const document=field(bodies), editor=createWorldEditor(document), ids=document.scene.nodes.map(({id})=>id);
  const batch=Array.from({length:commands},(_,i)=>({kind:'setTransform',id:ids[i%ids.length],position:[i,.2,-5]}));
  const refused=[...batch];
  refused[commands>>1]={kind:'setBody',id:ids[0],body:{mode:'liquid',shape:{kind:'sphere',radius:.2}}};
  if(!editor.validate(batch).ok||editor.validate(refused).findings[0].command!==commands>>1)throw new Error('unexpected findings');
  return {bodies,commands,acceptMillis:costOf(()=>editor.validate(batch),rounds,least),refuseMillis:costOf(()=>editor.validate(refused),rounds,least)};
}
