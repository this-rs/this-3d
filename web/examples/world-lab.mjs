import {createWorld} from '@this-rs/3d/world';
import {lab} from '../support/world-fixture.mjs';

const trials=Number(process.argv[2]??100);
if(!Number.isInteger(trials)||trials<1||trials>1000)throw new RangeError('Expected 1–1000 seeds');
let blocked=0,isolated=0,resumed=0,changedActions=0;
const start=performance.now();
for(let seed=1;seed<=trials;seed++){
  const document={...lab,seed};
  const world=await createWorld(document,{journalLimit:0});
  try {
    const alpha=world.actor('alpha'), beta=world.actor('beta');
    const observation=alpha.observe();
    if(observation.visible.some(p=>p.id==='target')&&!beta.observe().visible.some(p=>p.id==='target'))isolated++;
    // One controlled intervention: the same policy and observed tick/pose,
    // with only the target sensor result removed from the counterfactual.
    const choose=o=>o.visible.some(p=>p.id==='target')?[-1,0]:[0,0];
    const baseline=choose(observation);
    const ablation=choose({...observation,visible:observation.visible.filter(p=>p.id!=='target')});
    changedActions+=Number(baseline[0]!==ablation[0]);
    for(let i=0;i<50;i++)world.step([alpha.intent([1,0],world.tick)]);
    const restored=await createWorld(document,{snapshot:world.checkpoint(),journalLimit:0});
    try{
      let same=true,anyBlocked=false;
      for(let i=0;i<30;i++){
        const commands=[alpha.intent([1,0],world.tick)];
        const a=world.step(commands), b=restored.step(commands);
        anyBlocked||=a.events.some(e=>e.id==='alpha'&&e.blocked);
        same&&=JSON.stringify(a)===JSON.stringify(b);
      }
      blocked+=Number(anyBlocked);resumed+=Number(same);
    }finally{restored.dispose()}
  }finally{world.dispose()}
}
console.log(JSON.stringify({trials,blocked,scopedObservations:isolated,identicalResumes:resumed,ablationChangedFirstChoice:changedActions,elapsedMs:Math.round(performance.now()-start)}));
if(blocked!==trials||isolated!==trials||resumed!==trials||changedActions!==trials)process.exitCode=1;
