// The grown trees as the tests read them: the file that Nadir loads, and
// what stands for their pictures where there is no GPU to take them.
import {readFileSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
import {boxOf,dress,readTrees} from '../../examples/descent/timber.js';
import {readWood} from '../../examples/descent/wood.js';

const file=name=>new Uint8Array(readFileSync(new URL('../../examples/descent/materials/'+name,import.meta.url)));
export const wood=readWood(new Uint8Array(inflateSync(file('wood.bin'))).buffer);
export const trees=dress(readTrees(file('trees.bin').buffer),wood);
export const impostors={texture:null,boxes:trees.map(boxOf)};
export const grown={trees,impostors};

// Every tree that is drawn of the grown ones: x,y,z,h and opacity. A stem
// has a mesh of its own; one of which only that is in sight counts too.
export function standing(forest){
  const crowns=[],stems=[];
  forest.timber.group.traverse(({geometry,visible})=>{
    const {root,shape,sheet}=geometry?.attributes??{};
    if(!visible||!root)return;
    for(let i=0;i<geometry.instanceCount;i++)
      (sheet?stems:crowns).push([root.getX(i),root.getY(i),root.getZ(i),root.getW(i),shape.getW(i)]);
  });
  const same=(a,b)=>a[0]===b[0]&&a[2]===b[2];
  return [...crowns,...stems.filter(s=>!crowns.some(c=>same(s,c)))];
}
