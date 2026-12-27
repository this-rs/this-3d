import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
export function offSeamMask(width,height,stable,materials){
 assert.ok(Number.isInteger(width)&&Number.isInteger(height)&&width>=5&&height>=5);assert.equal(stable.length,width*height);assert.equal(materials.length,stable.length);
 const mask=new Uint8Array(stable.length);let stone=0,mortar=0;
 for(let y=2;y<height-2;y++)for(let x=2;x<width-2;x++){const p=y*width+x,k=stable[p],m=materials[p];if(k===0xffffffff)continue;assert.ok(m<9);let ok=true;for(let dy=-2;dy<=2&&ok;dy++)for(let dx=-2;dx<=2;dx++){const q=p+dy*width+dx;if(stable[q]!==k||materials[q]!==m){ok=false;break;}}if(ok){mask[p]=m===0?1:2;if(mask[p]===1)mortar++;else stone++;}}
 assert.ok(stone>0&&mortar>0,'Indeterminate: no stable off-seam stone or mortar controls');return{mask,stone,mortar};
}
export function compareInterior(mask,a,b){
 assert.equal(a.length,mask.length*4);assert.equal(b.length,a.length);let changedStone=0,changedMortar=0,maxStone=0,maxMortar=0;
 for(let p=0;p<mask.length;p++)if(mask[p]){const k=p*4,d=Math.max(Math.abs(a[k]-b[k]),Math.abs(a[k+1]-b[k+1]),Math.abs(a[k+2]-b[k+2]));if(mask[p]===2){if(d)changedStone++;maxStone=Math.max(maxStone,d);}else{if(d)changedMortar++;maxMortar=Math.max(maxMortar,d);}}
 assert.ok(changedStone>0,'No material-driven off-seam stone response');assert.equal(changedMortar,0,'Unexpected off-seam mortar change');return{changedStone,changedMortar,maxStone,maxMortar};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 assert.equal(process.argv[2],'--self-test');const w=18,h=9,N=w*h,ids=Uint32Array.from({length:N},(_,p)=>p%w<9?100:200),mats=Uint8Array.from({length:N},(_,p)=>p%w<9?0:1),{mask,mortar,stone}=offSeamMask(w,h,ids,mats);assert.equal(mortar,25);assert.equal(stone,25);const a=Buffer.alloc(N*4,170),b=Buffer.from(a);for(let p=0;p<N;p++)if(mask[p]===2)b[p*4]=180;assert.deepEqual(compareInterior(mask,a,b),{changedStone:25,changedMortar:0,maxStone:10,maxMortar:0});
 assert.throws(()=>compareInterior(mask,a,a),/No material/);const mortarPixel=mask.findIndex(x=>x===1);b[mortarPixel*4]=171;assert.throws(()=>compareInterior(mask,a,b),/mortar change/);b[mortarPixel*4]=170;
 const seam=Buffer.from(a);for(let p=0;p<N;p++)if(mask[p]===0)seam[p*4]=180;assert.throws(()=>compareInterior(mask,a,seam),/No material/);assert.throws(()=>offSeamMask(w,h,new Uint32Array(N).fill(0xffffffff),mats),/Indeterminate/);
 const changed=ids.slice();changed[4*w+4]=0xffffffff;assert.throws(()=>offSeamMask(w,h,changed,mats),/Indeterminate/);const wrong=mats.slice();wrong[4*w+4]=1;assert.throws(()=>offSeamMask(w,h,ids,wrong),/Indeterminate/);assert.throws(()=>compareInterior(mask,a,b.subarray(4)));console.log('8/8 material off-seam oracle controls passed; strictly synthetic, no GPU');
}
