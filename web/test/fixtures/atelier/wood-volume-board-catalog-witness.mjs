// Place only in isolated checkout at web/authoring/wood-volume-board-catalog-witness.mjs.
// node web/authoring/wood-volume-board-catalog-witness.mjs /tmp/wood-fine.glb
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {writeFileSync} from "node:fs";
import {cookStaticMeshGlb} from "../../../authoring/mesh-asset.js";
import {inspectLocalGlb} from "../../../src/asset-catalog.js";
const N=32, M=N*N*N, ix=(x,y,z)=>x+N*(y+N*z);
const mix=(x,y,z,s)=>{let n=Math.imul(x+0x9e37,0x85ebca6b)^Math.imul(y+0x17,0xc2b2ae35)^Math.imul(z+0x55,0x27d4eb2d)^s;n=Math.imul(n^(n>>>16),0x7feb352d);return (n^(n>>>15))>>>0};
function gen(kind,condition){
 const source={schema:'matter-voxel-witness/1',rule:kind==='wood'?'lamella-channel/1':'seeded-grain/1',seed:2847,domain:{origin_mm:[0,0,0],side_mm:N,cell_mm:1,frame:'owner-local'},condition};
 const phase=new Uint8Array(M),axis=new Uint8Array(M),rho=kind==='wood'?[0,460,760]:[0,2600,2850];
 const sites=[];
 if(kind==='stone')for(let z=-1;z<=5;z++)for(let y=-1;y<=5;y++)for(let x=-1;x<=5;x++){
  let h=mix(x,y,z,source.seed);
  sites.push([x*6+1+(h%4),y*6+1+((h>>>5)%4),z*6+1+((h>>>10)%4),h]);
 }
 for(let z=0;z<N;z++)for(let y=0;y<N;y++)for(let x=0;x<N;x++){
  let i=ix(x,y,z);
  if(kind==='wood'){
   const [u,v,w]=condition.axis==='x'?[x,y,z]:[z,y,x];
   const p=mix(Math.floor(v/6),Math.floor(w/6),0,source.seed); // continuous longitudinal channels
   const dy=v%6-(1+p%4),dz=w%6-(1+(p>>>8)%4);
   const curvature=((w>>3)%2);const band=(v+curvature)%condition.period;
   phase[i]=(dy*dy+dz*dz<=condition.poreRadius**2)?0:band<2?2:1;
   axis[i]=condition.axis==='x'?0:2;
  } else {
   let d1=Infinity,d2=Infinity,best=0;
   for(let [a,b,c,h] of sites){let d=(x-a)**2+(y-b)**2+(z-c)**2;if(d<d1){d2=d1;d1=d;best=h}else if(d<d2)d2=d}
   phase[i]=d2-d1<=condition.gap?0:1+(best&1);
   axis[i]=(best>>>8)%3;
  }
 }
 return {source,phase,axis,rho};
}

const s=gen('wood',{axis:'x',period:7,poreRadius:1}),vol=0.032,cell=0.001;
function weights(x){let r=x/cell-.5,i=Math.floor(r),t=r-i,u=1-t;return {i:[i-1,i,i+1,i+2].map(n=>Math.max(0,Math.min(N-1,n))),w:[u*u*u/6,(3*t*t*t-6*t*t+4)/6,(-3*t*t*t+3*t*t+3*t+1)/6,t*t*t/6],d:[-.5*u*u,1.5*t*t-2*t,-1.5*t*t+t+.5,.5*t*t].map(x=>x/cell)}}
function field(p){let a=p.map(weights),value=[0,0,0],grad=Array.from({length:3},()=>[0,0,0]);for(let k=0;k<4;k++)for(let j=0;j<4;j++)for(let i=0;i<4;i++){let p=s.phase[ix(a[0].i[i],a[1].i[j],a[2].i[k])],u=a[0].w[i],v=a[1].w[j],w=a[2].w[k];value[p]+=u*v*w;grad[p][0]+=a[0].d[i]*v*w;grad[p][1]+=u*a[1].d[j]*w;grad[p][2]+=u*v*a[2].d[k]}return{value,grad}}
const charts=[{id:'along-z0155',u:0,v:1,n:2,plane:.0155},{id:'end-x0155',u:1,v:2,n:0,plane:.0155}];
const normal=v=>{let l=Math.hypot(...v);return v.map(x=>x/l)},dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),srgb=x=>x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055,byte=x=>Math.round(255*Math.max(0,Math.min(1,x)));
function at(chart,u,v){let p=[0,0,0];p[chart.u]=u;p[chart.v]=v;p[chart.n]=chart.plane;let f=field(p),[P,E,L]=f.value;
 let d=f.grad[0].map((x,i)=>-.00015*x-.00003*f.grad[2][i]),h=-.00015*P-.00003*L;
 // Synthetic, explicitly estimated finish response to the common smooth field.
 let color=.985-.55*P-.19*L,rough=.60+.30*P+.15*L,ao=1-.4*P;
 let n=[0,0,0];n[chart.n]=1;n[chart.u]=-d[chart.u];n[chart.v]=-d[chart.v];let position=p.slice();position[chart.n]+=h;
 return{p,position,h,n:normal(n),du:d[chart.u],dv:d[chart.v],color,rough,ao,phase:f.value,grad:f.grad};
}

const SIDE=128,HEIGHT=16,BOTTOM=.0115,TOP=.0155,c=charts[0];
function board(relief){
 let positions=[],triangles=[],materials=[],faces=[],normals=[],uv=[],topV=[];
 const q=i=>i*vol/SIDE;
 const height=(x,y)=>relief?at(c,x,y).position[2]:TOP;
 function face(id,nu,nv,point){
  let base=positions.length;
  for(let j=0;j<=nv;j++)for(let i=0;i<=nu;i++){let p=point(i,j);positions.push(p.map(Math.fround));uv.push([i/nu,1-j/nv]);}
  for(let j=0;j<nv;j++)for(let i=0;i<nu;i++){let a=base+i+j*(nu+1),b=a+1,d=a+nu+2,e=d-1;triangles.push([a,b,d],[a,d,e]);materials.push(id,id);}
  faces.push({id,vertexCount:(nu+1)*(nv+1),triangles:2*nu*nv,base});
 }
 face(0,SIDE,SIDE,(i,j)=>[q(i),q(j),height(q(i),q(j))]);
 face(1,SIDE,SIDE,(i,j)=>[q(i),q(SIDE-j),BOTTOM]);
 const z=(x,y,j)=>j===HEIGHT?height(x,y):j===0?BOTTOM:BOTTOM+(height(x,y)-BOTTOM)*j/HEIGHT;
 face(2,SIDE,HEIGHT,(i,j)=>[q(i),0,z(q(i),0,j)]);
 face(3,SIDE,HEIGHT,(i,j)=>[q(SIDE-i),vol,z(q(SIDE-i),vol,j)]);
 face(4,SIDE,HEIGHT,(i,j)=>[0,q(SIDE-i),z(0,q(SIDE-i),j)]);
 face(5,SIDE,HEIGHT,(i,j)=>[vol,q(i),z(vol,q(i),j)]);
 return{relief,positions,triangles,materials,faces};
}
function cross(a,b){return[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]}
function diff(a,b){return a.map((v,k)=>v-b[k])}
function verify(b){let names=new Map(),vertices=b.positions.map(p=>{let k=p.join(',');if(!names.has(k))names.set(k,names.size);return names.get(k)}),edges=new Map(),faceIds=new Set(),volume=0,minArea=Infinity,topIntegral=0;
 for(let [i,t] of b.triangles.entries()){
  let ids=t.map(k=>vertices[k]);if(new Set(ids).size!==3)throw Error('degenerate');
  let key=ids.slice().sort((a,b)=>a-b).join(',');if(faceIds.has(key))throw Error('duplicate');faceIds.add(key);
  let [a,c,d]=t.map(k=>b.positions[k]),n=cross(diff(c,a),diff(d,a)),area=.5*Math.hypot(...n);minArea=Math.min(minArea,area);
  volume+=dot(a,cross(c,d))/6;
  if(b.materials[i]===0)topIntegral+=n[2]/2*((a[2]+c[2]+d[2])/3-Math.fround(BOTTOM));
  for(let k=0;k<3;k++){let x=ids[k],y=ids[(k+1)%3],edge=[Math.min(x,y),Math.max(x,y)].join(',');let r=edges.get(edge)||[0,0];r[x<y?0:1]++;edges.set(edge,r)}
 }
 let bad=0;for(let s of edges.values())if(s[0]!==1||s[1]!==1)bad++;
 if(bad||volume<=0)throw Error('open or inverted mesh');if(Math.abs(volume-topIntegral)>1e-11)throw Error('volume vs graph integral mismatch');
 return{vertices:b.positions.length,welded:names.size,triangles:b.triangles.length,edges:edges.size,bad,minArea,volume_mm3:volume*1e9,topIntegral_mm3:topIntegral*1e9,euler:names.size-edges.size+b.triangles.length}
}

const b=board(true);const proof=verify(b);const SHA="ff4bec21fd59be9464ba847424ee333090cdb5a9c3093027d173739ce1dc834a";
const normals=[[0,1,0],[0,-1,0],[0,0,1],[0,0,-1],[-1,0,0],[1,0,0]];
const pos=b.positions.map(([a,v,z])=>[Math.fround(a-.016),Math.fround(z-.0115),Math.fround(.016-v)]);
let norms=[],colors=[];
for(let f of b.faces)for(let k=f.base;k<f.base+f.vertexCount;k++){
 const [a,v,z]=b.positions[k]; let p=field([a,v,z]).value;
 let mod=.985-.55*p[0]-.19*p[2];
 colors[k]=[.48*mod,.265*mod,.11*mod,1];
 if(f.id===0){let n=at(c,a,v).n;norms[k]=[n[0],n[2],-n[1]]}else norms[k]=normals[f.id];
}
const mesh={positions:pos,colors,faces:b.triangles.map(t=>({vertices:t,normals:t.map(i=>norms[i]),material:0}))};
const bytes=cookStaticMeshGlb(mesh);
const inspected=inspectLocalGlb(bytes);
assert.equal(createHash("sha256").update(bytes).digest("hex"),SHA);
const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),jlen=dv.getUint32(12,true),j=JSON.parse(new TextDecoder().decode(bytes.slice(20,20+jlen))),bin=28+jlen;
function attr(k){let a=j.accessors[k],v=j.bufferViews[a.bufferView],width=({VEC3:3,VEC4:4,SCALAR:1})[a.type],step=a.componentType===5123?2:4;return Array.from({length:a.count},(_,i)=>Array.from({length:width},(_,n)=>a.componentType===5123?dv.getUint16(bin+v.byteOffset+(i*width+n)*step,true):dv.getFloat32(bin+v.byteOffset+(i*width+n)*step,true)))}
let decoded=attr(0),dNorm=attr(1),paint=attr(2),indices=attr(3).flat(),dFaces=Array.from({length:indices.length/3},(_,i)=>indices.slice(i*3,i*3+3));
let maxN=0,mismatch=0,paintMismatch=0;for(let i=0;i<dFaces.length;i++)for(let k=0;k<3;k++){
 let a=dFaces[i][k],e=b.triangles[i][k]; if(decoded[a].some((v,n)=>v!==pos[e][n]))mismatch++;
 if(paint[a].some((v,n)=>v!==Math.fround(colors[e][n])))paintMismatch++;
 maxN=Math.max(maxN,Math.hypot(...dNorm[a].map((v,n)=>v-norms[e][n])));
}
let vnames=new Map(),edges=new Map(),triSet=new Set(),volume=0;
let vi=decoded.map(p=>{let k=p.join(",");if(!vnames.has(k))vnames.set(k,vnames.size);return vnames.get(k)});
for(let t of dFaces){let ids=t.map(k=>vi[k]);if(new Set(ids).size!==3)throw Error("degenerate");let key=ids.slice().sort((a,b)=>a-b).join(",");if(triSet.has(key))throw Error("duplicate");triSet.add(key);let [a,b,c]=t.map(k=>decoded[k]);volume+=dot(a,cross(b,c))/6;for(let k=0;k<3;k++){let a=ids[k],b=ids[(k+1)%3],key=[Math.min(a,b),Math.max(a,b)].join(","),q=edges.get(key)??[0,0];q[a<b?0:1]++;edges.set(key,q)}}
let bad=[...edges.values()].filter(q=>q[0]!==1||q[1]!==1).length;
let audit={sourceCornerPositionMismatches:mismatch,sourceCornerPaintMismatches:paintMismatch,maxNormalDelta:maxN,edges:edges.size,bad,unique:vnames.size,triangles:dFaces.length,euler:vnames.size-edges.size+dFaces.length,volume_mm3:volume*1e9};
assert.equal(audit.euler,2);assert.equal(audit.bad,0);assert.equal(mismatch,0);assert.equal(paintMismatch,0);assert(maxN<1e-6);
assert.equal(inspected.vertices,42054);assert.equal(inspected.triangles,81920);
const out=process.argv[2];if(!out)throw Error("output GLB path required");
writeFileSync(out,bytes,{flag:"wx"});
writeFileSync(out+".receipt.json",JSON.stringify({engine:"fcf32e72fb68a3365c3f0ebc5426fd164c070de8",source:s.source,sha256:SHA,estimatedPaint:true,proof,inspected,audit},null,2),{flag:"wx"});
console.log(JSON.stringify({proof,inspected,audit,sha256:SHA},null,2));
