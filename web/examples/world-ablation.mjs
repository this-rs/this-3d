import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {runPairedExperiment,replayTrial} from '@this-rs/3d/lab';
export const lab = JSON.parse(readFileSync(new URL('./world/world.json',import.meta.url),'utf8'));

const [goalX,,goalZ]=lab.scene.nodes.find(node=>node.id==='goal').position;

export const experiment={
  source:lab,actor:'pilot',ticks:18,
  policy:()=>observation=>observation.visible.some(t=>t.id==='goal')?[-1,0]:[0,0],
  treatment:observation=>({...observation,visible:observation.visible.filter(n=>n.id!=='goal')}),
  // The host measurement is independent of the observation mask.
  measure:observation=>({targetDistance:Math.hypot(observation.self.position[0]-goalX,observation.self.position[2]-goalZ)}),
};

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const seeds=Array.from({length:20},(_,i)=>i+1);
  const {pairs}=await runPairedExperiment({...experiment,seeds},{capture:true});
  const mean=pairs.reduce((sum,p)=>sum+p.deltas.targetDistance,0)/pairs.length;
  const replay=await replayTrial(lab,pairs[0].baseline);
  console.log(JSON.stringify({purpose:'scripted sensor-pipeline smoke test',pairs:pairs.length,maskedActorFarther:pairs.filter(p=>p.deltas.targetDistance>0).length,
    meanDeltaMetres:mean,firstControlReplayed:replay.matched},null,2));
}
