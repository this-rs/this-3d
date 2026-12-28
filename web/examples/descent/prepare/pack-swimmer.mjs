import {readFileSync as read, writeFileSync} from "node:fs";
import {MeshoptSimplifier as simp} from "meshoptimizer";
await simp.ready;
const readArr=(file,Type=Float32Array)=>new Type(Uint8Array.from(read(file)).buffer);
const xyz=readArr("xyz"),skin=readArr("skin"),idx=readArr("idx",Uint32Array);
const digits=readArr("digits");
const attrs=new Float32Array(xyz.length/3*31);
for(let i=0;i<xyz.length/3;i++){
 const [a,b,t]=skin.subarray(4*i,4*i+3);
 attrs[i*31+a]+=1-t;attrs[i*31+b]+=t;
 const [u,v,w]=digits.subarray(3*i,3*i+3);
 attrs[i*31+15+u]+=1-w;attrs[i*31+15+v]+=w;
}
function pack(n){
 const [tri,e]=simp.simplifyWithAttributes(idx,xyz,3,attrs,31,Array(15).fill(.025).concat(Array(16).fill(.005)),null,n*3,1,['Regularize']);
 const [map,count]=simp.compactMesh(tri);
 const buf=Buffer.alloc(2+count*13+tri.length*2);
 buf.writeUInt16LE(count,0);
 map.forEach((v,i)=>{
  if(v>=count)return;
  const j=v*13+2;
  for(let k=0;k<3;k++)buf.writeInt16LE(Math.round(xyz[3*i+k]*10000),j+2*k);
  buf[j+6]=skin[4*i];buf[j+7]=skin[4*i+1];
  buf[j+8]=Math.round(255*skin[4*i+2]);buf[j+9]=Math.round(255*skin[4*i+3]);
  buf[j+10]=digits[3*i];buf[j+11]=digits[3*i+1];
  buf[j+12]=Math.round(255*digits[3*i+2]);
 });
 tri.forEach((v,i)=>buf.writeUInt16LE(v,2+count*13+i*2));
 console.log(n,count,tri.length/3,e,buf.length);
 return buf.toString('base64');
}
writeFileSync('swimmer-mesh.js',`/*! Adapted from MakeHuman Community base.obj, macro targets and default_weights.mhw (CC0).
 * Data Collection AB, Joel Palmius, Jonas Hauquier, Manuel Bastioni and contributors.
 * https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data
 * Fitted to Nadir pivots and finger links, smoothed suit, meshoptimizer LODs. See athlete.js for layout. */
export const distant='${pack(7920)}';
export const detailed='${pack(16500)}';
`);
