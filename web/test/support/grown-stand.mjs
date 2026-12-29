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

// Every instance that is drawn of the grown trees: x,y,z,h and opacity.
export function standing(forest){
  const all=[];
  forest.timber.group.traverse(({geometry,visible})=>{
    const {root,shape}=geometry?.attributes??{};
    if(!visible||!root)return;
    for(let i=0;i<geometry.instanceCount;i++)
      all.push([root.getX(i),root.getY(i),root.getZ(i),root.getW(i),shape.getW(i)]);
  });
  return all;
}
