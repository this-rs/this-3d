// Pure host-side equivalent of the Rust admission contract.
// Invalid input is distinguished from a valid scene that uses the exact fallback.
export function visibilityAdmission(clusterCounts,things,limits){
 const cap=65536, maxBinding=limits.maxStorageBufferBindingSize,maxBuffer=limits.maxBufferSize;
 if(!Number.isSafeInteger(maxBinding)||!Number.isSafeInteger(maxBuffer)||maxBinding<0||maxBuffer<0)throw TypeError('invalid GPU limits');
 if(!Array.isArray(clusterCounts)||!Array.isArray(things)||!clusterCounts.every(x=>Number.isSafeInteger(x)&&x>0&&x<=0xffffffff)||!things.every(x=>Number.isSafeInteger(x)&&x>=0&&x<clusterCounts.length))throw TypeError('invalid source cluster count or mesh index');
 let total=0,bases=[];for(const x of things){const n=clusterCounts[x];if(n>cap-total)return {mode:'exact-replay',reason:'dense rank limit'};bases.push(total,n);total+=n;}
 const size=Math.max(256,2**Math.ceil(Math.log2(Math.max(1,total)))),bytes=[size*20,4*(size+size/256),Math.max(8,bases.length*4)];
 if(bytes.some(n=>n>Math.min(maxBinding,maxBuffer)))return {mode:'exact-replay',reason:'dense allocation limit'};
 return {mode:'dense',size,total,bases,bytes};
}
