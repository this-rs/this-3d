import test from 'node:test';
import {equal,deepEqual,ok,throws} from 'node:assert/strict';
import {extractScalarSurface,MAX_SCALAR_SURFACE_SAMPLES} from '@this-rs/3d/scalar-surface';
import {liquidSkin} from '../src/liquid-skin.js';
import {createHash} from 'node:crypto';
function liquidCases(){
 const cases=[],grid=(nx,ny,nz,cell,fn,extras={})=>({...extras,nx,ny,nz,cell,fraction:Array.from({length:nx*ny*nz},(_,i)=>fn(i%nx,Math.floor(i/nx)%ny,Math.floor(i/(nx*ny))))});
 cases.push(['sloped closed',grid(6,5,4,.2,(i,j,k)=>2.2+.2*i-.3*k-j),{closed:true}]);
 cases.push(['sloped open',grid(6,5,4,.2,(i,j,k)=>2.2+.2*i-.3*k-j),{}]);
 const solid=new Uint8Array(8*7*5);for(let k=1;k<4;k++)for(let j=0;j<3;j++)solid[4+8*(j+7*k)]=1;
 cases.push(['wall closed',grid(8,7,5,.1,(i,j,k)=>3.2+.15*i-.2*k-j,{solid}),{closed:true}]);
 cases.push(['wrap cuts',grid(8,6,6,.1,(i,j,k)=>2.125+(i%4-1.5)/8+(k%3-1)/8-j,{wrap:['x','z']}),{closed:true}]);
 cases.push(['flat',grid(8,8,1,.25,(i,j)=>3.4+.22*i-j),{closed:true}]);
 cases.push(['ball fractions',grid(10,10,10,.2,(i,j,k)=>Math.max(0,Math.min(1,(13.5-(i-4.125)**2-(j-4.625)**2-(k-4.75)**2)/3))),{closed:true}]);
 cases.push(['checker',grid(4,4,4,.5,(i,j,k)=>(i+j+k)%2?.51:.49),{closed:true}]);
 cases.push(['clamped',grid(4,4,3,.125,(i,j,k)=>j<2?2:-2),{closed:true}]);
 return cases;
}
function geometryHash(mesh){
 const h=createHash('sha256');
 for(const [a,bytes] of [[mesh.positions,8],[mesh.normals,8],[mesh.indices,4]]){
  const b=Buffer.alloc(4+a.length*bytes);b.writeUInt32LE(a.length);
  for(let i=0;i<a.length;i++){if(bytes===8)b.writeDoubleLE(a[i],4+i*8);else b.writeUInt32LE(a[i],4+i*4);}
  h.update(b);
 }return h.digest('hex');
}

const oldDigests=[
'f2ebcb1ca1514f4b9c938e43b00ca6a622287bc8ba179f24f6a5c12ad6fd1686',
'48849da58779c7a00dc1e511a6314f7c910ad7d70ed1949143982e17e4cc829c',
'8167fee826c67402de41564bdbaae2e15792acbdfdc71e77c14b49bc8524ca06',
'0011f868ec7e3445c967ccf4729119f52fa5b32ff5a445328c30a19aa6cd81fe',
'fad891f6e2dc62403847a798b03fa8b34c0f15b4f0193347c0d770b5afd2bf5c',
'4e5b03077556033eeeb63d91c97a62d59a2249cc089df30fb52e8215969040ea',
'3d5150953d95e99868596739bee362e9d56e68cb46500bc59466db7da25b643f',
'b49925f2537887fa51a71c1265154dbe2c3c3aeaf88cab141d6cfbddaa6f78fa'];
test('legacy fraction geometry bytes remain identical to 9b19416 on eight fixed cases',()=>{
 liquidCases().forEach(([name,source,options],i)=>equal(geometryHash(liquidSkin(source,options)),oldDigests[i],name));
});
const sub=(a,b)=>a.map((x,i)=>x-b[i]),add=(a,b)=>a.map((x,i)=>x+b[i]),mul=(a,s)=>a.map(x=>x*s),dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],norm=a=>Math.hypot(...a);
const point=(p,i)=>Array.from(p.subarray(3*i,3*i+3));
// Independent extrema in normalized sphere coordinates: closest point of the triangle to the origin and farthest vertex.
function minimumRadial(a,b,c){
 const candidates=[a,b,c];
 for(const [p,q] of [[a,b],[b,c],[c,a]]){const e=sub(q,p),t=Math.max(0,Math.min(1,-dot(p,e)/dot(e,e)));candidates.push(add(p,mul(e,t)));}
 const u=sub(b,a),v=sub(c,a),n=cross(u,v),p=mul(n,dot(a,n)/dot(n,n)),w=sub(p,a),d00=dot(u,u),d01=dot(u,v),d11=dot(v,v),den=d00*d11-d01*d01,s=(d11*dot(w,u)-d01*dot(w,v))/den,t=(d00*dot(w,v)-d01*dot(w,u))/den;
 if(s>=0&&t>=0&&s+t<=1)candidates.push(p);
 return Math.min(...candidates.map(norm));
}
function measure(mesh,axes=[1,1,1]){
 let volume=0,radial=0,featureNormalError=0,planeError=0;
 const edges=new Map(),vertices=new Map(),points=[],ids=[];
 for(let i=0;i<mesh.positions.length/3;i++){const p=point(mesh.positions,i),key=p.join(',');if(!vertices.has(key)){vertices.set(key,points.length);points.push(p);}ids.push(vertices.get(key));}
 for(let k=0;k<mesh.indices.length;k+=3){
  const tri=mesh.indices.slice(k,k+3),[a,b,c]=tri.map(i=>point(mesh.positions,i)),n=cross(sub(b,a),sub(c,a));ok(norm(n)>0);
  volume+=dot(a,cross(b,c))/6;
  const [x,y,z]=[a,b,c].map(p=>p.map((v,i)=>v/axes[i]));
  radial=Math.max(radial,1-minimumRadial(x,y,z),Math.max(norm(x),norm(y),norm(z))-1);
  const unit=mul(n,1/norm(n));
  for(const i of tri)featureNormalError=Math.max(featureNormalError,norm(sub(point(mesh.normals,i),unit)));
  planeError=Math.max(planeError,Math.min(...[0,1,2].flatMap(d=>[-1,1].map(s=>Math.max(...[a,b,c].map(p=>Math.abs(p[d]-s)))))));
  const [i,j,l]=tri.map(i=>ids[i]);for(const [p,q] of [[i,j],[j,l],[l,i]]){const key=p<q?p+','+q:q+','+p,own=edges.get(key)??{count:0,sum:0,ends:[p,q],normals:[]};own.count++;own.sum+=p<q?1:-1;own.normals.push(unit);edges.set(key,own);}
 }
 let creaseLength=0,closed=true;
 for(const e of edges.values()){
  if(e.count!==2||e.sum!==0)closed=false;
  if(e.normals.length===2&&Math.abs(dot(...e.normals))<1e-12)creaseLength+=norm(sub(points[e.ends[0]],points[e.ends[1]]));
 }
 return {volume,radial,closed,featureNormalError,planeError,creaseLength,triangles:mesh.indices.length/3};
}
const axes=[2,1.3,.8],targetVolume=4*Math.PI*axes.reduce((a,b)=>a*b,1)/3;
function ellipsoid(n){
 const h=5/n,values=new Float64Array(n**3);
 for(let k=0;k<n;k++)for(let j=0;j<n;j++)for(let i=0;i<n;i++)values[i+n*(j+n*k)]=((i+.5)*h-2.5)**2/axes[0]**2+((j+.5)*h-2.5)**2/axes[1]**2+((k+.5)*h-2.5)**2/axes[2]**2;
 return extractScalarSurface({nx:n,ny:n,nz:n,spacingMetres:h,originMetres:[-2.5,-2.5,-2.5],values,valueUnit:'1',threshold:1,inside:'below',boundary:'contained'});
}
test('exact analytic ellipsoid samples yield converging measured geometry, not an exact implicit field or volume guarantee',t=>{
 const rows=[20,40,80].map(n=>{const mesh=ellipsoid(n),m=measure(mesh,axes);ok(mesh.closed&&m.closed);ok(m.volume>0);return {n,triangles:m.triangles,closed:m.closed,volume:m.volume,radial:m.radial,volumeError:Math.abs(m.volume-targetVolume)/targetVolume};});
 for(let i=1;i<rows.length;i++){ok(rows[i].radial<rows[i-1].radial);ok(rows[i].volumeError<rows[i-1].volumeError);ok(rows[i].triangles>rows[i-1].triangles);}
 t.diagnostic(JSON.stringify(rows));
});
const base={nx:4,ny:4,nz:4,spacingMetres:.5,originMetres:[-1,-1,-1],valueUnit:'1',threshold:0,inside:'above',boundary:'clip',values:Array(64).fill(1)};
test('clipped domain preserves intentional planar cap edges and separate normals',t=>{
 const a=extractScalarSurface(base),m=measure(a);ok(a.closed&&m.closed);equal(a.coordinateUnit,'m');equal(a.valueUnit,'1');equal(a.threshold,0);
 ok(Math.abs(m.volume-8)<1e-12);equal(m.planeError,0);equal(m.featureNormalError,0);equal(m.creaseLength,24);
 t.diagnostic(JSON.stringify({volume:m.volume,closed:m.closed,triangles:m.triangles,planeError:m.planeError,featureNormalError:m.featureNormalError,creaseLength:m.creaseLength}));
});
test('open scalar plane supports non-fraction values and explicit sense and leaves boundary open',()=>{
 const values=Array.from({length:64},(_,i)=>i%4<2?-Number.MAX_VALUE:Number.MAX_VALUE),a=extractScalarSurface({...base,boundary:'open',values});
 equal(a.closed,false);ok(a.indices.length>0);for(let i=0;i<a.positions.length;i+=3){equal(a.positions[i],0);deepEqual(point(a.normals,i/3),[-1,0,0]);}
 const b=extractScalarSurface({...base,boundary:'open',values,inside:'below'});for(let i=0;i<b.normals.length;i+=3)deepEqual(point(b.normals,i/3),[1,0,0]);
});
test('invalid grids, nonfinite data, bounds, ambiguous topology, and undeclared internal feature inputs refuse',()=>{
 for(const delta of [{nx:1},{nx:MAX_SCALAR_SURFACE_SAMPLES},{values:[0]},{values:Array(64).fill(NaN)},{threshold:Infinity},{valueUnit:''},{inside:'unknown'},{boundary:'unknown'},{originMetres:[Infinity,0,0]},{originMetres:[2**53,0,0],spacingMetres:1},{spacingMetres:0},{maxTriangles:1},{maxTriangles:0},{boundary:'contained'},{sharpEdges:[]}])throws(()=>extractScalarSurface({...base,...delta}),/scalar surface|triangle budget/);
 for(const coords of [[[1,1,1],[2,2,2]],[[1,1,1],[2,2,1]]]){
  const values=Array(64).fill(-1);for(const [i,j,k] of coords)values[i+4*(j+4*k)]=1;
  throws(()=>extractScalarSurface({...base,boundary:'contained',values}),/vertex link|non-manifold/);
 }
 const empty=extractScalarSurface({...base,boundary:'contained',values:Array(64).fill(-1)});equal(empty.indices.length,0);equal(empty.closed,false);
 const openFull=extractScalarSurface({...base,boundary:'open'});equal(openFull.indices.length,0);equal(openFull.positions.length,0);equal(openFull.closed,false);
});

// A singular equality sample has no two-dimensional face. Omitted faces must not leave unused zero normals.
test('singular equality is explicitly an empty triangle mesh',()=>{
 const values=Array(64).fill(-1);values[1+4*(1+4)]=0;
 const a=extractScalarSurface({...base,boundary:'contained',values});
 equal(a.indices.length,0);equal(a.positions.length,0);equal(a.normals.length,0);equal(a.closed,false);
});
test('large metric origin: normals describe the rounded positions actually returned',t=>{
 const n=6,values=Array.from({length:n**3},(_,i)=>1.8-Math.hypot(i%n-2.37,Math.floor(i/n)%n-2.54,Math.floor(i/(n*n))-2.61));
 const results=[];
 for(const origin of [0,2**50,2**52]){
  const m=extractScalarSurface({nx:n,ny:n,nz:n,spacingMetres:1,originMetres:[origin,origin,origin],values,valueUnit:'1',threshold:0,inside:'above',boundary:'contained'});
  ok(m.closed);const sums=Array.from({length:m.positions.length/3},()=>[0,0,0]);const used=new Set();
  for(let k=0;k<m.indices.length;k+=3){const tri=m.indices.slice(k,k+3),[a,b,c]=tri.map(i=>point(m.positions,i)),w=cross(sub(b,a),sub(c,a));for(const i of tri){used.add(i);sums[i]=add(sums[i],w);}}
  let max=0;for(const i of used){const n=mul(sums[i],1/norm(sums[i]));max=Math.max(max,norm(sub(n,point(m.normals,i))));}
  equal(used.size,m.positions.length/3);ok(max<1e-14);
  results.push({origin,triangles:m.indices.length/3,usedVertices:used.size,normalError:max});
 }
 t.diagnostic(JSON.stringify(results));
});
test('grid-coordinate extraction is scale invariant, including tiny metres; nonrepresentable/oversized spacing refuses',t=>{
 const n=6,values=Array.from({length:n**3},(_,i)=>1.8-Math.hypot(i%n-2.37,Math.floor(i/n)%n-2.54,Math.floor(i/(n*n))-2.61));
 const spec={nx:n,ny:n,nz:n,originMetres:[0,0,0],values,valueUnit:'1',threshold:0,inside:'above',boundary:'contained'},ref=extractScalarSurface({...spec,spacingMetres:1}),v0=measure(ref).volume;
 const results=[];
 for(const h of [1e-150,1e-100,1e-82,1,1e5,999999]){
  const m=extractScalarSurface({...spec,spacingMetres:h});ok(m.closed);deepEqual(m.indices,ref.indices);
  const local=Float64Array.from(m.positions,x=>x/h);
  let positionError=0,normalError=0;for(let i=0;i<local.length;i++){positionError=Math.max(positionError,Math.abs(local[i]-ref.positions[i]));normalError=Math.max(normalError,Math.abs(m.normals[i]-ref.normals[i]));}
  const v=measure({...m,positions:local}).volume;
  ok(positionError<1e-12&&normalError<1e-12&&Math.abs(v-v0)<1e-10);
  const physicalVolume=v*h**3;ok(Number.isFinite(physicalVolume));if(h>=1)ok(physicalVolume>0);
  results.push({h,triangles:m.indices.length/3,positionError,normalError,normalizedVolume:v,physicalVolume:Number.isFinite(physicalVolume)&&physicalVolume>0?physicalVolume:null});
 }
 throws(()=>extractScalarSurface({...spec,spacingMetres:Number.MIN_VALUE}),/unrepresentable metre/);
 throws(()=>extractScalarSurface({...spec,spacingMetres:Number.MAX_VALUE}),/unrepresentable metre/);
 t.diagnostic(JSON.stringify(results));
});

test('strict phase below grid coordinate precision refuses even beside a representable component',()=>{
 const n=6,spec={nx:n,ny:n,nz:n,spacingMetres:1,originMetres:[0,0,0],valueUnit:'1',threshold:0,inside:'above',boundary:'contained'},values=Array(n**3).fill(-1);
 values[1+n*(1+n)]=Number.MIN_VALUE;
 throws(()=>extractScalarSurface({...spec,values}),/unrepresentable strict crossing|cannot be represented/);
 values[4+n*(4+n*4)]=1;
 throws(()=>extractScalarSurface({...spec,values}),/unrepresentable strict crossing|cannot be represented/);
});
