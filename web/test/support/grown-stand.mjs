// The grown trees as the tests read them: the file that Nadir loads, and
// what stands for their pictures where there is no GPU to take them.
import {readFileSync} from 'node:fs';
import {boxOf,readTrees} from '../../examples/descent/timber.js';

const bytes=readFileSync(new URL('../../examples/descent/materials/trees.bin',import.meta.url));
export const trees=readTrees(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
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
