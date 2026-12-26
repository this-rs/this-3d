// A sampled scalar boundary, using the same grid faces/vertices as the liquid extractor.
// Samples are positions at voxel centres, not voxel volume fractions; no fluid volume correction.
import {gridCellAt,extractGridSurface,recomputeGridNormals} from './liquid-skin.js';
export const MAX_SCALAR_SURFACE_SAMPLES=1048576;
export const MAX_SCALAR_SURFACE_TRIANGLES=1048576;
const fail=what=>{throw new RangeError('scalar surface: '+what);};
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);

// Assert orientable manifold connectivity after exact positional welding (boundary caps have distinct shading vertices).
// This is a combinatorial check, not a proof of absence of geometric self-intersection.
function manifold({positions,normals,indices},h){
 const ids=[],byPosition=new Map(),edges=new Map(),links=new Map(),used=new Set();
 const weld=i=>{const key=[positions[3*i],positions[3*i+1],positions[3*i+2]].join(',');if(!byPosition.has(key))byPosition.set(key,byPosition.size);return byPosition.get(key);};
 function link(a,b,c){
  if(!links.has(a))links.set(a,new Map());const N=links.get(a);
  for(const [x,y] of [[b,c],[c,b]]){if(!N.has(x))N.set(x,[]);N.get(x).push(y);}
 }
 for(let i=0;i<positions.length/3;i++)ids.push(weld(i));
 for(let k=0;k<indices.length;k+=3){
  const [i,j,l]=indices.slice(k,k+3),[a,b,c]=[ids[i],ids[j],ids[l]];
  if(a===b||b===c||a===c)fail('collapsed triangle');
  const u=[0,1,2].map(d=>(positions[j*3+d]-positions[i*3+d])/h),v=[0,1,2].map(d=>(positions[l*3+d]-positions[i*3+d])/h);
  const area=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]);
  if(!finite(area)||!(area>0))fail('collapsed or unrepresentable triangle');
  used.add(i);used.add(j);used.add(l);
  for(const [x,y] of [[a,b],[b,c],[c,a]]){
   const key=x<y?x+','+y:y+','+x,own=edges.get(key)??[0,0];own[0]++;own[1]+=x<y?1:-1;edges.set(key,own);
  }
  link(a,b,c);link(b,c,a);link(c,a,b);
 }
 let closed=indices.length>0;
 for(const [count,direction] of edges.values()){
  if(count===1){closed=false;continue;}
  if(count!==2||direction!==0)fail('non-manifold or inconsistently oriented edge');
 }
 for(const fan of links.values()){
  const degrees=[...fan.values()].map(x=>x.length),ends=degrees.filter(n=>n===1).length;
  if(degrees.some(n=>n>2)||!(ends===0||ends===2))fail('non-manifold vertex link');
  const todo=[fan.keys().next().value],seen=new Set();
  while(todo.length){const a=todo.pop();if(seen.has(a))continue;seen.add(a);todo.push(...fan.get(a));}
  if(seen.size!==fan.size)fail('disconnected vertex link');
 }
 for(const i of used){const n=Math.hypot(normals[3*i],normals[3*i+1],normals[3*i+2]);if(!finite(n)||Math.abs(n-1)>1e-6)fail('invalid surface normal');}
 return closed;
}

// Remove vertices left by zero-area faces that the extractor omitted. The candidate API
// never exposes unused zero normals; the liquid caller keeps its historical vertex numbering.
function compact(mesh){
 const used=new Uint8Array(mesh.positions.length/3);for(const i of mesh.indices)used[i]=1;
 const count=used.reduce((sum,v)=>sum+v,0);if(count===used.length)return mesh;
 const map=new Uint32Array(used.length),positions=new Float64Array(3*count),normals=new Float64Array(3*count);let at=0;
 for(let i=0;i<used.length;i++)if(used[i]){map[i]=at;positions.set(mesh.positions.subarray(3*i,3*i+3),3*at);normals.set(mesh.normals.subarray(3*i,3*i+3),3*at);at++;}
 return {positions,normals,indices:mesh.indices.map(i=>map[i])};
}

/** Extract a piecewise-linear approximation of a threshold of samples at voxel centres. */
export function extractScalarSurface(source){
 if(!plain(source))fail('expected sampled field');
 const allowed=['nx','ny','nz','spacingMetres','originMetres','values','valueUnit','threshold','inside','boundary','maxTriangles'];
 for(const key of Object.keys(source))if(!allowed.includes(key))fail('unknown field '+key);
 const {nx,ny,nz,spacingMetres:h,originMetres:origin,values,valueUnit,threshold,inside:side,boundary,maxTriangles=262144}=source;
 const n=[nx,ny,nz];
 if(!n.every(v=>Number.isInteger(v)&&v>=2&&v<=2048))fail('invalid grid');
 const count=nx*ny*nz;
 if(count>MAX_SCALAR_SURFACE_SAMPLES)fail('oversized grid');
 if(!finite(h)||h<=0||h/2===0||h>=1e6||!Array.isArray(origin)||origin.length!==3||!origin.every((x,k)=>finite(x)&&finite(x+n[k]*h)&&x+h!==x&&(x+n[k]*h)-h!==x+n[k]*h))fail('invalid or unrepresentable metre coordinates');
 if(typeof valueUnit!=='string'||!valueUnit.trim()||valueUnit.length>128||!finite(threshold)||!['above','below'].includes(side)||!['open','contained','clip'].includes(boundary))fail('explicit finite threshold, value unit, inside sense and boundary required');
 if(!(Array.isArray(values)||ArrayBuffer.isView(values)&&!(values instanceof DataView))||values.length!==count)fail('expected one numeric sample per centre');
 if(!Number.isInteger(maxTriangles)||maxTriangles<1||maxTriangles>MAX_SCALAR_SURFACE_TRIANGLES)fail('invalid triangle budget');
 const samples=new Float64Array(count);
 for(let i=0;i<count;i++){const x=values[i];if(!finite(x))fail('non-finite sample '+i);samples[i]=x;}
 const inside=c=>side==='above'?samples[c]>=threshold:samples[c]<=threshold, strictInside=c=>side==='above'?samples[c]>threshold:samples[c]<threshold,cellAt=gridCellAt(nx,ny,nz,null,[false,false,false]);
 if(boundary==='contained'){
  for(let k=0;k<nz;k++)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)if((i===0||j===0||k===0||i===nx-1||j===ny-1||k===nz-1)&&inside(cellAt(i,j,k)))fail('inside sample touches the required contained boundary');
 }
 function crossing(place,d,way){
  const next=[...place];next[d]+=way;
  const a=samples[cellAt(...place)],b=samples[cellAt(...next)];
  let x=Math.abs(a-threshold),y=Math.abs(b-threshold);
  if(!finite(x)||!finite(y)){const s=Math.max(Math.abs(a),Math.abs(b),Math.abs(threshold));x=Math.abs(a/s-threshold/s);y=Math.abs(b/s-threshold/s);}
  const s=Math.max(x,y);
  if(!(s>0))fail('indeterminate crossing');
  return (x/s)/(x/s+y/s);
 }
 // Work in grid coordinates so the triangle predicate cannot underflow at tiny physical scales.
 const mesh=compact(extractGridSurface({nx,ny,nz,h:1,cellAt,inside,crossing,closed:boundary==='clip',maxTriangles,strictInside}));
 if(mesh.indices.length===0&&samples.some((_,i)=>strictInside(i))&&(boundary!=='open'||samples.some((_,i)=>!inside(i))))fail('non-empty threshold phase cannot be represented');
 for(let i=0;i<mesh.positions.length;i++){mesh.positions[i]=origin[i%3]+h*mesh.positions[i];if(!finite(mesh.positions[i]))fail('invalid coordinate');}
 // At large origins translation can round vertices. Normals must describe the positions actually exported.
 recomputeGridNormals(mesh.positions,mesh.normals,mesh.indices,h);
 const closed=manifold(mesh,h);
 if(boundary!=='open'&&mesh.indices.length>0&&!closed)fail('requested closure was not obtained');
 return {...mesh,closed,coordinateUnit:'m',threshold,valueUnit,inside:side,boundary};
}
