// Lighting-only comparisons on the same settled masonry camera must preserve
// every canonical visible primitive and the entire depth buffer. The shared
// #418 comparison attributes color changes to matched primitives, but counts
// identity before depth; its liveness rule alone cannot prove stability.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {compareEffect,requireEffect,validateFrame} from '../rich-scene/evidence.mjs';

export function compareStableMasonry(a,b){
 const row=compareEffect(a,b);
 if(!Buffer.isBuffer(a.depth)||!Buffer.isBuffer(b.depth)||a.depth.length!==b.depth.length||a.depth.length!==a.width*a.height*4)throw Error('Different full depth buffer shape');
 // Count every changed depth word independently of the visible-primitive
 // classification, including changes hidden by an identity mismatch.
 let allDifferentDepth=0;
 if(!a.depth.equals(b.depth))for(let p=0;p<a.depth.length;p+=4)if(a.depth.readUInt32LE(p)!==b.depth.readUInt32LE(p))allDifferentDepth++;
 return {...row,allDifferentDepth};
}
export function requireStableMasonry(name,rows){
 for(const row of rows){
  const fields=['onlyA','onlyB','differentPrimitive','differentDepth','allDifferentDepth'];
  if(fields.some(k=>row[k]!==0)||!Number.isInteger(row.matched)||row.matched<=0)throw Error(`${name}: lighting-only control altered coverage, canonical primitive or depth: ${JSON.stringify(row)}`);
 }
 return requireEffect(name,rows);
}

function sample(width=100,height=100){
 const n=width*height,rgba=Buffer.alloc(4*n,255),seen=Buffer.alloc(4*n),depth=Buffer.alloc(4*n),drawn=Buffer.alloc(128);
 drawn.writeUInt32LE(7,24);drawn.writeUInt32LE(10,28);drawn.writeUInt32LE(7,64+24);drawn.writeUInt32LE(11,64+28);
 const ranges=[{list:'drawn',first:0,count:2,byteOffset:0},{list:'drawn, later',first:2,count:0,byteOffset:128}];
 for(let p=0;p<n*4;p+=4){seen.writeUInt32LE(3,p);depth.writeFloatLE(.5,p);}
 return {width,height,rgba,seen,depth,drawn,ranges,capacity:128};
}
function clone(a){return {...a,rgba:Buffer.from(a.rgba),seen:Buffer.from(a.seen),depth:Buffer.from(a.depth),drawn:Buffer.from(a.drawn)};}
function selfTest(){
 const a=sample();const valid=x=>validateFrame(x.width,x.height,x.rgba,x.seen,x.depth,x.drawn,x.ranges,x.capacity);
 valid(a);
 // Reproduce the exact false-positive: original liveness admits one changed,
 // matched pixel while 9,999 other pixels have both primitive and depth drift.
 const b=clone(a);b.rgba[0]=254;
 for(let p=4;p<b.seen.length;p+=4){b.seen.writeUInt32LE((1<<7)|3,p);b.depth.writeFloatLE(.6,p);}
 valid(b);const previous=compareEffect(a,b);assert.equal(previous.matched,1);assert.equal(previous.changed,1);assert.equal(previous.differentPrimitive,9999);assert.equal(previous.differentDepth,0);assert.equal(previous.onlyA+previous.onlyB,0);assert.doesNotThrow(()=>requireEffect('old liveness', [previous]));
 const rejected=compareStableMasonry(a,b);assert.equal(rejected.allDifferentDepth,9999);assert.throws(()=>requireStableMasonry('9999/10000 drift',[rejected]),/altered coverage, canonical primitive or depth/);
 // Physical draw-slot order is not identity. Swap the two actual table rows
 // and remap every old slot to its new slot. Keep depths and primitives equal.
 const two=clone(a);for(let p=two.seen.length/2;p<two.seen.length;p+=4)two.seen.writeUInt32LE((1<<7)|3,p);valid(two);
 const reordered=clone(two);reordered.drawn=Buffer.concat([two.drawn.subarray(64),two.drawn.subarray(0,64)]);
 for(let p=0;p<reordered.seen.length;p+=4)reordered.seen.writeUInt32LE(((1-(two.seen.readUInt32LE(p)>>>7))<<7)|3,p);
 reordered.rgba[0]=254;valid(reordered);const good=compareStableMasonry(two,reordered);assert.equal(good.matched,10000);assert.equal(good.changed,1);assert.equal(good.differentPrimitive,0);assert.equal(good.allDifferentDepth,0);assert.doesNotThrow(()=>requireStableMasonry('canonical reorder',[good]));
 const primitiveOnly=clone(a);primitiveOnly.rgba[0]=254;primitiveOnly.seen.writeUInt32LE((1<<7)|3,4);const cp=compareStableMasonry(a,primitiveOnly);assert.equal(cp.differentPrimitive,1);assert.equal(cp.allDifferentDepth,0);assert.throws(()=>requireStableMasonry('same-depth different primitive',[cp]),/altered coverage, canonical primitive or depth/);
 const depthOnly=clone(a);depthOnly.rgba[0]=254;depthOnly.depth.writeFloatLE(.6,4);const cd=compareStableMasonry(a,depthOnly);assert.equal(cd.differentDepth,1);assert.equal(cd.allDifferentDepth,1);assert.throws(()=>requireStableMasonry('same primitive different depth',[cd]),/altered coverage, canonical primitive or depth/);
 const coverage=clone(a);coverage.rgba[0]=254;coverage.seen.writeUInt32LE(0xffffffff,4);coverage.depth.writeFloatLE(0,4);valid(coverage);const cc=compareStableMasonry(a,coverage);assert.equal(cc.onlyA,1);assert.throws(()=>requireStableMasonry('coverage changed',[cc]),/altered coverage, canonical primitive or depth/);
 assert.throws(()=>requireStableMasonry('no lighting effect',[compareStableMasonry(a,a)]),/no matched occupied samples changed/);
 const unrelated=clone(a);for(let p=0;p<unrelated.seen.length;p+=4)unrelated.seen.writeUInt32LE((1<<7)|3,p);unrelated.rgba[0]=254;const cu=compareStableMasonry(a,unrelated);assert.equal(cu.matched,0);assert.throws(()=>requireStableMasonry('no shared primitives',[cu]),/altered coverage, canonical primitive or depth/);
 console.log('7/7 strict masonry stabilized controls passed (including 9999/10000 drift and canonical slot reorder); no GPU');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 if(process.argv.length!==3||process.argv[2]!=='--self-test')throw Error('node stable-controls.mjs --self-test');
 selfTest();
}
