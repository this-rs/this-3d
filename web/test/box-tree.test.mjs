// The boxes a query looks at: never one too few, against looking at each of
// them, and never many more than it finds.
import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createBoxTree,entry} from '../src/box-tree.js';
import {randomOf} from './support/convex-certificate.mjs';

const random=randomOf(328), u=(a,b)=>a+(b-a)*random(), point=size=>[0,1,2].map(()=>u(-size,size));
const boxAt=(at,half)=>[at.map((v,k)=>v-half[k]),at.map((v,k)=>v+half[k])];
const some=(count,size,most=.5)=>Array.from({length:count},()=>boxAt(point(size),[0,1,2].map(()=>u(.01,most))));
const near=(tree,[l,h])=>{const found=[];tree.near(l,h,index=>found.push(index));return found.sort((a,b)=>a-b);};
const along=(tree,[l,h],motion)=>{const found=[];tree.along(l,h,motion,(index,share)=>found.push([index,share]));return found.sort((a,b)=>a[0]-b[0]);};
const meets=(a,b)=>[0,1,2].every(k=>a[0][k]<=b[1][k]&&a[1][k]>=b[0][k]);

test('a tree finds every box that meets another, once, and no other: 0 to 300 boxes, before and after they move',()=>{
  let found=0;
  for(const count of [0,1,4,5,17,64,300]){
    const boxes=some(count,4,1), tree=createBoxTree(boxes);
    equal(tree.size,count);
    for(let round=0;round<4;round++){
      for(let i=0;i<40;i++){
        const asked=boxAt(point(4),point(1).map(Math.abs)), expected=boxes.flatMap((box,index)=>meets(asked,box)?[index]:[]);
        deepEqual(near(tree,asked),expected);
        found+=expected.length;
      }
      // Everything moves, written in place, the last time so far that the tree has to be cut again.
      for(const box of boxes){const by=point(round===2?12:.4);for(let k=0;k<3;k++){box[0][k]+=by[k];box[1][k]+=by[k];}}
      tree.refit();
    }
  }
  ok(found>500,found+' found');
});

test('a tree finds every box met on the way, and the share of the way at which the two boxes meet',()=>{
  // When a box on its way meets another, from many looks at it: the first share at which they meet, to a step of the look.
  const looked=(moving,motion,box)=>{for(let i=0;i<=4000;i++){const by=motion.map(v=>v*i/4000);if(meets(moving.map(corner=>corner.map((v,k)=>v+by[k])),box))return i/4000;}return -1;};
  const boxes=some(120,4,1), tree=createBoxTree(boxes);
  let met=0;
  for(let i=0;i<60;i++){
    const moving=boxAt(point(4),[.2,.1,.3]), motion=i%5?point(6):[0,0,i%10?3:0], found=new Map(along(tree,moving,motion));
    boxes.forEach((box,index)=>{
      const share=looked(moving,motion,box), told=found.get(index);
      if(share<0){if(told!==undefined)ok(entry(...moving,motion,...box)>=0);return;}
      ok(told!==undefined&&told<=share&&share-told<=1/4000+1e-12,told+' for '+share);
      met++;
    });
    deepEqual([...found],boxes.flatMap((box,index)=>{const share=entry(...moving,motion,...box);return share<0?[]:[[index,share]];}));
  }
  ok(met>100,met+' met');
});

test('a tree of a thousand boxes looks at some tens of them for a small question, and at none far away',()=>{
  const spread=count=>{
    // One box to a square metre and a half, as in a world that is filled at one density.
    const side=Math.sqrt(count), boxes=Array.from({length:count},(_,i)=>boxAt([(i%side)*1.2,0,Math.floor(i/side)*1.2],[.25,.25,.25])), tree=createBoxTree(boxes), looks=[];
    for(let i=0;i<200;i++){const before=tree.visits;near(tree,boxAt([u(0,side*1.2),0,u(0,side*1.2)],[.4,.4,.4]));looks.push(tree.visits-before);}
    const before=tree.visits;near(tree,boxAt([0,50,0],[1,1,1]));equal(tree.visits-before,1);
    return looks.sort((a,b)=>a-b)[100];
  };
  const [few,many]=[spread(16),spread(1024)];
  ok(few<=30&&many<=50,few+' among 16, '+many+' among 1,024');
});
