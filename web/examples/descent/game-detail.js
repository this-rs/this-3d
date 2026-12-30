// Allocate the view budget in the engine, where the stitching rules and
// the number of views per tree are known. The camera never seeds a forest.
import {grid} from './site.js';
import {gridIndices} from '../../presentation/planet-rings.js';

const counts=new Map();
export const forestReach=760;
export const ringLevels=extent=>Math.max(1,Math.ceil(Math.log2(62000/Math.max(16,extent))));

function cost(half,levels,stage){
  if(!counts.has(half)){
    const {core,ring}=gridIndices(half);
    counts.set(half,{ring:ring.length/3,core:core.length/3});
  }
  const {core,ring}=counts.get(half);
  return levels*ring+(stage?core:0);
}

// A question with exactly one answer. A budget violation at a finer
// scale leaves no answer and makes the solver reconsider the parent.
function choose(worth){
  const ranks=worth.map((_,i)=>i);
  return {worth,oneOf:[ranks],apart:ranks.flatMap(i=>ranks.slice(i+1).map(j=>[i,j]))};
}

export function landscapeDetail(solver,{extent,stage,sea,quality='high',seed=0}){
  const levels=ringLevels(extent),wooded=!sea&&extent<forestReach;
  const budget={low:62000,standard:148000,high:250000}[quality];
  if(!budget)throw new RangeError('Unknown landscape quality');
  const grids=[24,36,grid.half];
  const canopies=wooded?[2400,7200,13333]:[0];
  const costs=grids.map(half=>cost(half,levels,stage));
  const options=costs.map(n=>canopies.filter(trees=>n+6*trees<=budget));
  const receipt=solver.descend({...choose(grids),children:grids.map((_,i)=>({
    because:[i],left:levels,question:choose(options[i].map(n=>n+1)),
  }))},{seed:seed>>>0});
  if(receipt.status!=='ok'||receipt.scales.some(s=>s.cut||s.proved!==s.parts))
    throw new Error('Unresolved landscape detail: '+receipt.status);
  const i=receipt.parts.find(p=>!p.path.length).taken[0];
  const j=receipt.parts.find(p=>p.path[0]===i).taken[0],trees=options[i][j];
  return {half:grids[i],trees,near:trees?[8,16,24][j]:0,
    triangles:costs[i]+6*trees,budget,receipt};
}
