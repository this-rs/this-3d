import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {trees} from './support/grown-stand.mjs';
import {createClearance} from '../examples/descent/clearance.js';

// Reference masks from the exhaustive rod filter, before grouping and
// subtree pruning. Include every word (little endian) and distinguish a
// null result from an allocated, empty mask. All 18 tree forms are used.
test('branch masks match the unpruned filter on a crowded tilted stand',()=>{
  const count=36,stand=new Float32Array(count*16);
  const height=(x,z)=>.4*x-.17*z;
  const form=i=>i/16%trees.length;
  for(let j=0;j<count;j++){
    const i=16*j,x=2.3*(j%6)-8,z=2.3*Math.floor(j/6)-7;
    const c=j%3===0?1:j%3===1?.6:-.8,s=j%3===0?0:j%3===1?.8:-.6;
    stand.set([x,height(x,z),z,trees[form(i)].height*(.84+.08*(j%5)),c,s,1,1,
      .85+.1*(j%4),.02*(j%5-2),.015*(j%7-3)],i);
  }
  const cut=createClearance(trees,{height,find(x,z,r,visit){
    for(let i=0;i<stand.length;i+=16){
      if(Math.hypot(x-stand[i],z-stand[i+2])<r)visit(stand,i,form(i));
    }
  }});
  const masks=Array.from({length:count},(_,j)=>cut(stand,16*j,form(16*j)));
  ok(masks.some(Boolean)&&masks.includes(null));
  const hash=createHash('sha256');
  for(const mask of masks){
    const words=Buffer.alloc(4+4*(mask?.length??0));
    words.writeUInt32LE(mask?.length??0);
    mask?.forEach((word,i)=>words.writeUInt32LE(word,4+4*i));
    hash.update(words);
  }
  equal(hash.digest('hex'),'3fed6ce58412dc2e19d76dad963e416cbdc58fa6f16de50847a0ea4cc90b188c');
  // Reusing a shorter scratch list after a dense one must not leak rods.
  for(let j=count-1;j>=0;j--)deepEqual(cut(stand,16*j,form(16*j)),masks[j]);
});
