// Feed the same quantised, grown root shapes used by the explorer to
// Ground::pass. Only the near stand needs centimetre-scale decisions.
import {footprints} from './footprints.js';
import {crowns} from './forest.js';
import {groundMix} from './ground-form.js';

const initialized=new WeakSet();
export function settleStand(solver,site,nearest){
  if(!initialized.has(solver)){
    solver.setTreeForms(footprints.map(([trunk,height,reach,text],i)=>({
      trunk,height,reach,chart:Uint8Array.from(atob(text),c=>c.charCodeAt(0)),crown:height*crowns[i][2],
    })));
    initialized.add(solver);
  }
  const stems=[],trees=[];
  for(const tree of nearest){
    const {data,k,form,wide}=tree;
    const [,height,reach]=footprints[form],scale=wide/height;
    if(scale<.01||scale>2||scale*reach>4)continue;
    stems.push({x:data[k],z:data[k+2],form,scale,worth:Math.max(1,Math.round(tree.size*10))});
    trees.push(tree);
  }
  if(!stems.length)return;
  const {x,z}=stems[0],h=site.height(x,z);
  const down=[site.height(x-1,z)-site.height(x+1,z),site.height(x,z-1)-site.height(x,z+1)];
  const {rock}=groundMix(site,x,z,h,2/Math.hypot(...down,2));
  const result=solver.solveStand(stems,{seed:site.seed>>>0,rock,down});
  if(result.status!=='ok')throw new Error('Unresolved ground: '+result.status);
  const standing=new Map(result.trees.map(t=>[t.id,t]));
  for(const [id,tree] of trees.entries()){
    const chosen=standing.get(id);
    if(!chosen)tree.omit=true;
    else tree.angle=chosen.angle;
  }
  return result;
}
