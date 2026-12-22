// Surfaces that a document declares once and fixed bodies share: a sheet of
// triangles, or heights over a grid. Judged on plain data, without any physics.
import {hasFields,tupleIn} from './rigid-admission.js';

export const MAX_SURFACES=64, MAX_SURFACE_TRIANGLES=131_072, MAX_SURFACE_CELLS=256;
const REACH=1000;
const bad=(id,why)=>{throw new TypeError('Invalid surface '+String(id)+': '+why);};

/**
 * Reads `{id, kind: 'mesh', vertices, triangles}` or
 * `{id, kind: 'heights', heights, cells: [nx, nz], size: [x, z]}` once, into
 * what the physics and the queries build from. Throws for one it refuses.
 */
export function readSurface(surface){
  const id=surface?.id;
  if(surface?.kind==='mesh'){
    if(!hasFields(surface,['id','kind','vertices','triangles']))bad(id,'expected id, kind, vertices and triangles');
    const {vertices,triangles}=surface;
    if(!Array.isArray(vertices)||vertices.length<9||vertices.length%3||vertices.length>9*MAX_SURFACE_TRIANGLES||!vertices.every(v=>Number.isFinite(v)&&Math.abs(v)<=REACH))
      bad(id,'expected vertices as x, y, z within '+REACH+' m');
    if(!Array.isArray(triangles)||!triangles.length||triangles.length%3||triangles.length>3*MAX_SURFACE_TRIANGLES||!triangles.every(i=>Number.isInteger(i)&&i>=0&&i<vertices.length/3))
      bad(id,'expected 1 to '+MAX_SURFACE_TRIANGLES+' triangles by the numbers of their vertices');
    for(let t=0;t<triangles.length;t+=3)if(flat(vertices,triangles,t))bad(id,'triangle '+t/3+' has no area');
    return {id,kind:'mesh',vertices:Float32Array.from(vertices),triangles:Uint32Array.from(triangles)};
  }
  if(surface?.kind==='heights'){
    if(!hasFields(surface,['id','kind','heights','cells','size']))bad(id,'expected id, kind, heights, cells and size');
    const {heights,cells,size}=surface;
    if(!Array.isArray(cells)||cells.length!==2||!cells.every(n=>Number.isInteger(n)&&n>=1&&n<=MAX_SURFACE_CELLS))bad(id,'expected cells as two whole numbers from 1 to '+MAX_SURFACE_CELLS);
    if(!tupleIn(size,2,.01,2*REACH))bad(id,'expected size as metres along x and z');
    if(!Array.isArray(heights)||heights.length!==(cells[0]+1)*(cells[1]+1)||!heights.every(v=>Number.isFinite(v)&&Math.abs(v)<=REACH))
      bad(id,'expected (cells x + 1) × (cells z + 1) heights within '+REACH+' m, x by x');
    return {id,kind:'heights',cells:[...cells],size:[...size],heights:Float32Array.from(heights)};
  }
  return bad(id,'expected kind mesh or heights');
}
// In the precision of the physics: a sliver it would see as a line has no side to hold anything off.
function flat(vertices,triangles,t){
  const at=k=>[0,1,2].map(i=>Math.fround(vertices[3*triangles[t+k]+i])), [a,b,c]=[at(0),at(1),at(2)];
  const u=b.map((v,i)=>v-a[i]), w=c.map((v,i)=>v-a[i]), n=[u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0]];
  return !(Math.hypot(...n)>1e-6*Math.max(1e-6,Math.hypot(...u)*Math.hypot(...w)));
}

/**
 * The triangles of a surface that was read, in its own frame. A grid of
 * heights is centred on x and z; each cell is cut as the backend cuts it,
 * from its corner of least x and greatest z to the opposite one.
 */
export function trianglesOf(surface){
  if(surface.kind==='mesh')return {vertices:surface.vertices,triangles:surface.triangles};
  const {cells:[nx,nz],size:[x,z],heights}=surface, vertices=new Float64Array(3*heights.length), triangles=new Uint32Array(6*nx*nz);
  for(let i=0;i<=nx;i++)for(let j=0;j<=nz;j++)vertices.set([(i/nx-.5)*x,heights[i*(nz+1)+j],(j/nz-.5)*z],3*(i*(nz+1)+j));
  for(let i=0,t=0;i<nx;i++)for(let j=0;j<nz;j++,t+=6){
    const near=i*(nz+1)+j, along=near+nz+1;
    triangles.set([near,near+1,along,near+1,along+1,along],t);
  }
  return {vertices,triangles};
}
/** The farthest a surface goes from its origin. */
export function reachOf({vertices}){
  let most=0;
  for(let i=0;i<vertices.length;i+=3)most=Math.max(most,Math.hypot(vertices[i],vertices[i+1],vertices[i+2]));
  return most;
}
