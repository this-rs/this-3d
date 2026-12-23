// Surfaces that a document declares once and fixed bodies share: a sheet of
// triangles, or heights over a grid. Judged on plain data, without any physics.
import {hasFields,tupleIn} from './rigid-admission.js';

export const MAX_SURFACES=64, MAX_SURFACE_TRIANGLES=131_072, MAX_SURFACE_CELLS=256, MAX_APRON=8;
const REACH=1000;
const bad=(id,why)=>{throw new TypeError('Invalid surface '+String(id)+': '+why);};

/**
 * Reads `{id, kind: 'mesh', vertices, triangles}` or
 * `{id, kind: 'heights', heights, cells: [nx, nz], size: [x, z]}` once, into
 * what the physics and the queries build from. Throws for one it refuses.
 * `typed`: numbers may come in typed arrays, as a loader has them.
 *
 * With `apron: n`, `heights` go on for n more cells on every side: the first of
 * its neighbours, for a field that is one tile of a ground. They are no part of
 * it. They tell the physics how the ground goes on (`whole`), and nothing else.
 */
export function readSurface(surface,{typed=false}={}){
  const id=surface?.id, numbers=list=>Array.isArray(list)||typed&&ArrayBuffer.isView(list)&&!(list instanceof DataView);
  if(surface?.kind==='mesh'){
    if(!hasFields(surface,['id','kind','vertices','triangles']))bad(id,'expected id, kind, vertices and triangles');
    const {vertices,triangles}=surface;
    if(!numbers(vertices)||vertices.length<9||vertices.length%3||vertices.length>9*MAX_SURFACE_TRIANGLES||!vertices.every(v=>Number.isFinite(v)&&Math.abs(v)<=REACH))
      bad(id,'expected vertices as x, y, z within '+REACH+' m');
    if(!numbers(triangles)||!triangles.length||triangles.length%3||triangles.length>3*MAX_SURFACE_TRIANGLES||!triangles.every(i=>Number.isInteger(i)&&i>=0&&i<vertices.length/3))
      bad(id,'expected 1 to '+MAX_SURFACE_TRIANGLES+' triangles by the numbers of their vertices');
    for(let t=0;t<triangles.length;t+=3)if(flat(vertices,triangles,t))bad(id,'triangle '+t/3+' has no area');
    return {id,kind:'mesh',vertices:Float32Array.from(vertices),triangles:Uint32Array.from(triangles)};
  }
  if(surface?.kind==='heights'){
    if(!hasFields(surface,['id','kind','heights','cells','size','apron']))bad(id,'expected id, kind, heights, cells, size and apron');
    const {heights,cells,size,apron=0}=surface;
    if(!Array.isArray(cells)||cells.length!==2||!cells.every(n=>Number.isInteger(n)&&n>=1&&n<=MAX_SURFACE_CELLS))bad(id,'expected cells as two whole numbers from 1 to '+MAX_SURFACE_CELLS);
    if(!tupleIn(size,2,.01,2*REACH))bad(id,'expected size as metres along x and z');
    if(!Number.isInteger(apron)||apron<0||apron>MAX_APRON)bad(id,'expected apron as a whole number of cells up to '+MAX_APRON);
    const [columns,rows]=cells.map(n=>n+1+2*apron);
    if(!numbers(heights)||heights.length!==columns*rows||!heights.every(v=>Number.isFinite(v)&&Math.abs(v)<=REACH))
      bad(id,'expected (cells x + 1) × (cells z + 1) heights within '+REACH+' m, x by x'+(apron?', and '+apron+' more on every side':''));
    const whole=Float32Array.from(heights), read={id,kind:'heights',cells:[...cells],size:[...size]};
    if(!apron)return {...read,heights:whole};
    const own=new Float32Array((cells[0]+1)*(cells[1]+1));
    for(let i=0;i<=cells[0];i++)own.set(whole.subarray((i+apron)*rows+apron,(i+apron)*rows+apron+cells[1]+1),i*(cells[1]+1));
    return {...read,heights:own,apron,whole};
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
/** What a surface that was read says in plain numbers: the same surface, for whoever reads it from text. */
export const plainSurface=({kind,vertices,triangles,cells,size,heights,apron,whole})=>kind==='mesh'?{kind,vertices:[...vertices],triangles:[...triangles]}
  :{kind,cells:[...cells],size:[...size],...(apron?{apron}:{}),heights:[...whole??heights]};
/** How many triangles a surface that was read has. */
export const sizeOf=({kind,cells,triangles})=>kind==='heights'?2*cells[0]*cells[1]:triangles.length/3;
/** The farthest a surface goes from its origin. */
export function reachOf(surface){
  let most=0;
  each(surface,(x,y,z)=>{most=Math.max(most,x*x+y*y+z*z);});
  return Math.sqrt(most);
}
/** The least and the greatest of its corners. */
export function boxOfSurface(surface){
  const low=[Infinity,Infinity,Infinity], high=[-Infinity,-Infinity,-Infinity];
  each(surface,(x,y,z)=>{
    if(x<low[0])low[0]=x;if(x>high[0])high[0]=x;if(y<low[1])low[1]=y;if(y>high[1])high[1]=y;if(z<low[2])low[2]=z;if(z>high[2])high[2]=z;
  });
  return [low,high];
}
function each(surface,visit){
  if(surface.kind==='mesh'){const {vertices:v}=surface;for(let i=0;i<v.length;i+=3)visit(v[i],v[i+1],v[i+2]);return;}
  const {cells:[nx,nz],size:[x,z],heights}=surface;
  for(let i=0;i<=nx;i++)for(let j=0;j<=nz;j++)visit((i/nx-.5)*x,heights[i*(nz+1)+j],(j/nz-.5)*z);
}
/**
 * The triangles of a grid of heights that lie near something: the grid is its
 * own index. Calls `visit(a, b, c)` for every one whose bounds meet the box,
 * cut and told as `trianglesOf` does.
 */
export function indexHeights({cells:[nx,nz],size:[x,z],heights}){
  const at=(value,n,length)=>Math.max(0,Math.min(n-1,Math.floor((value/length+.5)*n)));
  return {near(from,to,visit){
    if(from[0]>x/2||to[0]<-x/2||from[2]>z/2||to[2]<-z/2)return;
    const corner=(i,j)=>[(i/nx-.5)*x,heights[i*(nz+1)+j],(j/nz-.5)*z];
    // A cell on either side: the border of one may round to the other.
    for(let i=Math.max(0,at(from[0],nx,x)-1),last=Math.min(nx-1,at(to[0],nx,x)+1);i<=last;i++)for(let j=Math.max(0,at(from[2],nz,z)-1),end=Math.min(nz-1,at(to[2],nz,z)+1);j<=end;j++){
      const near=corner(i,j), aside=corner(i,j+1), along=corner(i+1,j), across=corner(i+1,j+1);
      for(const [a,b,c] of [[near,aside,along],[aside,across,along]]){
        let apart=false;
        for(let k=0;k<3&&!apart;k++)apart=Math.min(a[k],b[k],c[k])>to[k]||Math.max(a[k],b[k],c[k])<from[k];
        if(!apart)visit(a,b,c);
      }
    }
  }};
}
