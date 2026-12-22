import test from 'node:test';
import {equal, ok} from 'node:assert/strict';
import {placedShape, placedTriangle, shapeDepth, shapeDistance} from '../src/convex-distance.js';
import {member, placedAt, randomOf, randomShape, width} from './support/convex-certificate.mjs';

// No other solver is trusted here. A distance is proven by what it comes with: two points, each in its shape, that
// far apart, so the shapes are no further; and a plane between them that far from both, so they are no nearer.
const KINDS=['sphere','capsule','box','cylinder','convexHull','triangle'];

test('a distance is proven by its own two points and by the plane between them, for every pair of shapes',()=>{
  const random=randomOf(325), worst={};
  let apart=0, met=0;
  for(const [i,first] of KINDS.entries())for(const second of KINDS.slice(i)){
    let far=0, count=0;
    for(let run=0;run<400;run++){
      const a=randomShape(random,first), b=randomShape(random,second);
      // Near contact: the second is brought against the first, a hair apart, inside by a hair, or further off.
      const gap=[1e-6,1e-4,1e-2,.3,-1e-3][run%5], n=a.turn([0,1,0]);
      b.position=a.position.map((v,k)=>v+n[k]*(width(a,n).high-n.reduce((s,m,q)=>s+m*a.position[q],0)+n.reduce((s,m,q)=>s+m*b.position[q],0)-width(b,n).low+gap)+(random()-.5)*.2*(1-Math.abs(n[k])));
      const found=shapeDistance(placedAt(a,placedShape,placedTriangle),placedAt(b,placedShape,placedTriangle));
      if(!found){
        // Said to meet: then no plane parts them, not even the one they were set against.
        ok(width(b,n).low-width(a,n).high<1e-9,'said to meet, '+(width(b,n).low-width(a,n).high)+' apart: '+JSON.stringify([a,b]));
        met++;continue;
      }
      const {distance,normal,points:[p,q]}=found, along=v=>v.reduce((sum,value,k)=>sum+value*normal[k],0);
      ok(Math.abs(Math.hypot(...normal)-1)<1e-12);
      ok(member(a,p)<1e-9&&member(b,q)<1e-9,JSON.stringify([a,b,p,q,member(a,p),member(b,q)]));
      const between=width(b,normal).low-width(a,normal).high;
      // Above by the points, below by the plane: what is left between the two is all the doubt there is.
      far=Math.max(far,Math.abs(along(q)-along(p)-distance),Math.abs(Math.hypot(...q.map((v,k)=>v-p[k]))-Math.abs(distance)),distance-between,between-distance);
      count++;apart++;
    }
    worst[first+' '+second]=far;
    ok(count>150,first+' '+second+': '+count);
  }
  // To the rounding of the arithmetic; a cylinder is curved all the way, and approached.
  for(const [pair,doubt] of Object.entries(worst))ok(doubt<(pair.includes('cylinder')?2e-7:2e-12),pair+' is in doubt by '+doubt);
  ok(met>300&&apart>5000,met+' met, '+apart+' apart');
});

test('shapes that meet are as deep as their shortest way out: no direction gives a shorter one, and one gives it',()=>{
  const random=randomOf(7), kinds=['sphere','capsule','box'];
  let checked=0;
  for(let run=0;run<240;run++){
    const a=randomShape(random,kinds[run%3]), b=randomShape(random,kinds[Math.floor(run/3)%3]);
    b.position=a.position.map(v=>v+(random()-.5)*.15);
    const [one,other]=[a,b].map(shape=>placedAt(shape,placedShape,placedTriangle));
    if(shapeDistance(one,other))continue;
    const depth=shapeDepth(one,other), way=n=>{const p=width(a,n), q=width(b,n);return Math.min(p.high-q.low,q.high-p.low);};
    // Every direction of a sphere of them, then downhill from the best few: never below what was told, and down to it.
    const directions=Array.from({length:600},(_,i)=>{const y=1-(2*i+1)/600, r=Math.sqrt(1-y*y), at=i*Math.PI*(3-Math.sqrt(5));return [Math.cos(at)*r,y,Math.sin(at)*r];});
    const starts=directions.map(n=>[way(n),n]).sort((p,q)=>p[0]-q[0]).slice(0,12);
    let least=Infinity;
    for(let [value,n] of starts){
      for(let step=.05;step>1e-10;step*=.6)for(let k=0;k<12;k++){
        const to=n.map(v=>v+(random()-.5)*2*step), size=Math.hypot(...to), next=to.map(v=>v/size), reached=way(next);
        if(reached<value){value=reached;n=next;}
      }
      least=Math.min(least,value);
    }
    ok(least>depth-1e-9,'a shorter way out: '+least+' for '+depth);
    ok(least<depth+1e-4,'no way out of '+depth+': '+least);
    checked++;
  }
  ok(checked>100,checked+' pairs');
  equal(shapeDepth(placedShape({kind:'cylinder',radius:1,halfHeight:1},[0,0,0]),placedShape({kind:'sphere',radius:1},[0,0,0])),null);
});
