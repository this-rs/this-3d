// Reproduce exact geometry-only carriers from the original native SceneV2 mesh.
import fs from 'node:fs'; import path from 'node:path'; import {createHash} from 'node:crypto'; import assert from 'node:assert/strict';
const [src,out]=process.argv.slice(2);if(!src||!out)throw Error('Usage: node geology-carriers.mjs <source-scenes-dir> <new-output-dir>');
const sha=b=>createHash('sha256').update(b).digest('hex');
for(const [name,expected] of [['marble','be5b504badd109b98126373a3ef938f5dd016c1496ed29fc2489de66903eb23b'],['limestone','2e1adcde763bc01550d4b070c482a5ab65ae46d46f3e112de57408047f4f07de']]){
 const scene=JSON.parse(fs.readFileSync(path.join(src,name+'.scene.json'))),meshes=scene.nodes.filter(x=>x.mesh);assert.equal(meshes.length,1);const mesh=meshes[0].mesh,p=[],idx=[],map=new Map();
 for(let i of mesh.indices){if(!map.has(i)){map.set(i,map.size);p.push(...mesh.positions.slice(3*i,3*i+3).map(Math.fround))}idx.push(map.get(i))}
 const sum=new Float64Array(p.length),norm=new Float32Array(p.length);
 for(let t=0;t<idx.length;t+=3){let [a,b,c]=idx.slice(t,t+3).map(i=>3*i),u=[0,1,2].map(j=>p[b+j]-p[a+j]),v=[0,1,2].map(j=>p[c+j]-p[a+j]),cross=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];for(let i of [a,b,c])for(let j=0;j<3;j++)sum[i+j]+=cross[j];}
 for(let i=0;i<sum.length;i+=3){let l=Math.hypot(sum[i],sum[i+1],sum[i+2]);assert(l>0);for(let k=0;k<3;k++)norm[i+k]=Math.fround(sum[i+k]/l);}
 const posBuf=Buffer.alloc(p.length*4),nBuf=Buffer.alloc(norm.length*4),iBuf=Buffer.alloc(idx.length*2);
 p.forEach((v,i)=>posBuf.writeFloatLE(v,i*4));norm.forEach((v,i)=>nBuf.writeFloatLE(v,i*4));idx.forEach((v,i)=>iBuf.writeUInt16LE(v,i*2));
 const bin=Buffer.concat([posBuf,nBuf,iBuf]),mins=[Infinity,Infinity,Infinity],maxs=[-Infinity,-Infinity,-Infinity];
 p.forEach((v,i)=>{mins[i%3]=Math.min(mins[i%3],v);maxs[i%3]=Math.max(maxs[i%3],v)});
 const doc={asset:{version:"2.0"},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1},indices:2,material:0,mode:4}]}],materials:[{name:"slot-0",pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:1}}],buffers:[{byteLength:bin.length}],bufferViews:[{buffer:0,byteOffset:0,byteLength:posBuf.length,target:34962},{buffer:0,byteOffset:posBuf.length,byteLength:nBuf.length,target:34962},{buffer:0,byteOffset:posBuf.length+nBuf.length,byteLength:iBuf.length,target:34963}],accessors:[{bufferView:0,componentType:5126,count:p.length/3,type:"VEC3",min:mins,max:maxs},{bufferView:1,componentType:5126,count:p.length/3,type:"VEC3"},{bufferView:2,componentType:5123,count:idx.length,type:"SCALAR"}]};
 const j=Buffer.from(JSON.stringify(doc)),pad=Buffer.alloc((4-j.length%4)%4,0x20),header=Buffer.alloc(20),bhead=Buffer.alloc(8);
 header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4);header.writeUInt32LE(28+j.length+pad.length+bin.length,8);header.writeUInt32LE(j.length+pad.length,12);header.writeUInt32LE(0x4e4f534a,16);bhead.writeUInt32LE(bin.length,0);bhead.writeUInt32LE(0x004e4942,4);
 const glb=Buffer.concat([header,j,pad,bhead,bin]);assert.equal(sha(glb),expected);fs.writeFileSync(path.join(out,name+'.glb'),glb,{flag:'wx'});console.log(name,glb.length,sha(glb));
}

