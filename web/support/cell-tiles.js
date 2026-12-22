// A tile of ground as a file: heights in whole quanta, each told as what it
// differs from the plane of its neighbours, in as few bits as that takes.
// And what a view needs of it: vertices, normals that agree with those of the
// next tile, and a skirt that closes what a coarser neighbour leaves open.
// Plain numbers in and out: nothing here knows a page, a worker or an engine.
const MAGIC=0x54443354, HEADER=40, BLOCK=64, ESCAPE=20, MAX_SAMPLES=(256+17)**2;
const fail=message=>{throw new TypeError('cell tile: '+message);};
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const pair=(v,test)=>(Array.isArray(v)||ArrayBuffer.isView(v))&&v.length===2&&test(v[0])&&test(v[1]);
// Of the whole file but the four bytes that say it: one byte that changes always changes it.
const checksum=bytes=>{let hash=0x811c9dc5;for(let i=0;i<bytes.length;i++)if(i<36||i>=HEADER)hash=Math.imul(hash^bytes[i],0x01000193);return hash>>>0;};
const checked=({cells,size,apron=0,heights})=>{
  if(!pair(cells,v=>int(v,1,256))||!pair(size,v=>v>0&&v<=1e5)||!int(apron,0,8))fail('cells, size or apron out of range');
  const rows=cells[0]+1+2*apron, columns=cells[1]+1+2*apron;
  if(!(Array.isArray(heights)||ArrayBuffer.isView(heights))||heights.length!==rows*columns)fail('a grid of '+rows+' by '+columns+' heights is needed');
  return {rows,columns};
};

/**
 * One tile as bytes. A height is a whole number of `quantum` metres, counted
 * from the same zero in every tile: two tiles that share a border say the same
 * numbers there. `skirt` is how far a view must hang below its border so that
 * no crack shows against any other level of the next tile (see `skirtOf`).
 */
export function encodeTile({cells,size,apron=0,heights,quantum=1/128,skirt=0}){
  const {rows,columns}=checked({cells,size,apron,heights});
  quantum=Math.fround(quantum);
  if(!(quantum>0&&quantum<=1e3)||!(skirt>=0&&skirt<=1e5))fail('invalid quantum or skirt');
  const units=new Float64Array(rows*columns);
  for(let n=0;n<units.length;n++){
    units[n]=Math.round(heights[n]/quantum);
    if(!(Math.abs(units[n])<=0xfffffff))fail('height '+n+' is no number of quanta');
  }
  const base=units[0], out=new Uint8Array(HEADER+16+units.length*8), view=new DataView(out.buffer);
  let at=HEADER, bits=0, count=0;
  // The lowest bit first, a byte at a time.
  const put=(value,n)=>{while(n>0){const take=Math.min(n,8-count);bits|=(value&(1<<take)-1)<<count;count+=take;value=Math.floor(value/2**take);n-=take;if(count===8){out[at++]=bits;bits=count=0;}}};
  const residues=new Float64Array(units.length);
  for(let i=0,n=0;i<rows;i++)for(let j=0;j<columns;j++,n++){
    const guess=i?j?units[n-1]+units[n-columns]-units[n-columns-1]:units[n-columns]:j?units[n-1]:base, off=units[n]-guess;
    residues[n]=off<0?-2*off-1:2*off;
  }
  for(let from=0;from<residues.length;from+=BLOCK){
    const to=Math.min(from+BLOCK,residues.length);
    let best=0, least=Infinity;
    for(let k=0;k<31;k++){
      let cost=0;
      for(let n=from;n<to;n++){const over=Math.floor(residues[n]/2**k);cost+=over<ESCAPE?over+1+k:ESCAPE+32;}
      if(cost<least){least=cost;best=k;}
    }
    put(best,5);
    for(let n=from;n<to;n++){
      const over=Math.floor(residues[n]/2**best);
      if(over<ESCAPE){put(2**over-1,over+1);put(residues[n]%2**best,best);}else{put(2**ESCAPE-1,ESCAPE);put(residues[n],32);}
    }
  }
  if(count)out[at++]=bits;
  view.setUint32(0,MAGIC,true);out[4]=1;out[5]=apron;view.setUint16(6,cells[0],true);view.setUint16(8,cells[1],true);
  view.setFloat32(12,size[0],true);view.setFloat32(16,size[1],true);view.setFloat32(20,quantum,true);view.setInt32(24,base,true);
  view.setFloat32(28,skirt,true);view.setUint32(32,at-HEADER,true);
  const file=out.slice(0,at);
  new DataView(file.buffer).setUint32(36,checksum(file),true);
  return file;
}

/** What `encodeTile` wrote, or a TypeError: a file cut short, changed on its way or of another kind is never half read. */
export function decodeTile(bytes){
  if(!(bytes instanceof Uint8Array))bytes=new Uint8Array(bytes);
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<HEADER||view.getUint32(0,true)!==MAGIC)fail('this is no tile');
  if(bytes[4]!==1)fail('version '+bytes[4]+' is not known');
  const apron=bytes[5], cells=[view.getUint16(6,true),view.getUint16(8,true)], size=[view.getFloat32(12,true),view.getFloat32(16,true)];
  const quantum=view.getFloat32(20,true), base=view.getInt32(24,true), skirt=view.getFloat32(28,true), length=view.getUint32(32,true);
  const rows=cells[0]+1+2*apron, columns=cells[1]+1+2*apron;
  if(!cells.every(v=>int(v,1,256))||!size.every(v=>v>0&&v<=1e5)||apron>8||!(quantum>0&&quantum<=1e3)||!(skirt>=0&&skirt<=1e5)||rows*columns>MAX_SAMPLES)fail('its header is out of range');
  if(bytes.length!==HEADER+length)fail('it is '+bytes.length+' bytes long, not '+(HEADER+length));
  if(checksum(bytes)!==view.getUint32(36,true))fail('its checksum is wrong');
  const units=new Int32Array(rows*columns), heights=new Float32Array(rows*columns);
  let at=HEADER, bits=0, count=0;
  const take=n=>{
    let value=0;
    for(let got=0;got<n;){
      if(!count){if(at>=bytes.length)fail('it ends too soon');bits=bytes[at++];count=8;}
      const more=Math.min(n-got,count);
      value+=(bits&(1<<more)-1)*2**got;bits>>=more;count-=more;got+=more;
    }
    return value;
  };
  for(let i=0,n=0,k=0;i<rows;i++)for(let j=0;j<columns;j++,n++){
    if(n%BLOCK===0)k=take(5);
    let over=0;
    while(over<ESCAPE&&take(1))over++;
    const residue=over<ESCAPE?over*2**k+take(k):take(32), off=residue%2?-(residue+1)/2:residue/2;
    units[n]=(i?j?units[n-1]+units[n-columns]-units[n-columns-1]:units[n-columns]:j?units[n-1]:base)+off;
    heights[n]=units[n]*quantum;
  }
  return {cells,size,apron,quantum,skirt,heights};
}

/**
 * How far a view must hang below the border of a tile for no crack to show
 * between two of its levels. `heights` is the finest grid, without an apron or
 * with one; `steps` are the cells of the finest grid to one of each level.
 * Exact: between two broken lines with nodes in common, the widest gap is at a node.
 */
export function skirtOf({cells,apron=0,heights},steps){
  const {columns}=checked({cells,size:[1,1],apron,heights}), height=(i,j)=>heights[(i+apron)*columns+j+apron];
  if(!Array.isArray(steps)||!steps.length||steps.some(step=>!int(step,1,256)||cells.some(n=>n%step)))fail('steps must divide the cells');
  let widest=0;
  for(const side of [0,1])for(const edge of [0,cells[side]]){
    const along=n=>side?height(n,edge):height(edge,n);
    for(let n=0;n<=cells[1-side];n++){
      let low=Infinity, high=-Infinity;
      for(const step of steps){
        const from=Math.min(n-n%step,cells[1-side]-step), share=(n-from)/step, y=along(from)+(along(from+step)-along(from))*share;
        low=Math.min(low,y);high=Math.max(high,y);
      }
      widest=Math.max(widest,high-low);
    }
  }
  return widest;
}

// A skirt that ended just where the other level begins would let light through between two roundings, of heights to
// quanta and of vertices to parts of a pixel: it goes on for this share of a cell.
const HEM=.05;
/**
 * What a view draws of a tile, about its own centre: one vertex for each
 * height, then, with a skirt, the border again that much lower and a little
 * more. The triangles are those that the world collides with. Normals look
 * across the border when the tile has an apron, so that light does not break
 * where two tiles meet.
 */
export function tileMesh({cells,size,apron=0,heights,skirt=0},{skirt:gap=skirt}={}){
  const {columns}=checked({cells,size,apron,heights}), [nx,nz]=cells, count=(nx+1)*(nz+1), border=gap>0?2*(nx+nz):0;
  const positions=new Float32Array(3*(count+border)), normals=new Int16Array(4*(count+border)), dx=size[0]/nx, dz=size[1]/nz, depth=gap+HEM*Math.max(dx,dz);
  const height=(i,j)=>heights[(i+apron)*columns+j+apron];
  let low=Infinity, high=-Infinity, n=0;
  for(let i=0;i<=nx;i++)for(let j=0;j<=nz;j++,n++){
    const y=height(i,j), w=apron||i?i-1:i, e=apron||i<nx?i+1:i, s=apron||j?j-1:j, t=apron||j<nz?j+1:j;
    positions[3*n]=(i/nx-.5)*size[0];positions[3*n+1]=y;positions[3*n+2]=(j/nz-.5)*size[1];
    const gx=(height(e,j)-height(w,j))/((e-w)*dx), gz=(height(i,t)-height(i,s))/((t-s)*dz), long=32767/Math.hypot(gx,1,gz);
    normals[4*n]=Math.round(-gx*long);normals[4*n+1]=Math.round(long);normals[4*n+2]=Math.round(-gz*long);
    low=Math.min(low,y);high=Math.max(high,y);
  }
  if(border)for(const from of rim(nx,nz)){
    positions.set(positions.subarray(3*from,3*from+3),3*n);positions[3*n+1]-=depth;
    normals.set(normals.subarray(4*from,4*from+4),4*n);n++;
  }
  return {positions,normals,low:Math.fround(low-(border?depth:0)),high:Math.fround(high)};
}
// The vertices of the border, once round.
function* rim(nx,nz){
  for(let j=0;j<nz;j++)yield j;
  for(let i=0;i<nx;i++)yield i*(nz+1)+nz;
  for(let j=nz;j>0;j--)yield nx*(nz+1)+j;
  for(let i=nx;i>0;i--)yield i*(nz+1);
}
/** The triangles of every tile of so many cells: one list for all of them. */
export function tileIndex([nx,nz],{skirt=false}={}){
  if(!int(nx,1,256)||!int(nz,1,256))fail('cells out of range');
  const count=(nx+1)*(nz+1), border=skirt?2*(nx+nz):0, out=new (count+border>65535?Uint32Array:Uint16Array)(6*(nx*nz+border));
  let at=0;
  for(let i=0;i<nx;i++)for(let j=0;j<nz;j++){const a=i*(nz+1)+j, b=a+nz+1;out.set([a,a+1,b,a+1,b+1,b],at);at+=6;}
  if(skirt){const top=[...rim(nx,nz)];for(let k=0;k<border;k++){const next=(k+1)%border, a=top[k], b=top[next], c=count+k, d=count+next;out.set([a,c,b,b,c,d],at);at+=6;}}
  return out;
}
/**
 * Bytes of main memory that a tile takes once it is ground, all together: the
 * heights as the world keeps them, with and without their apron, the engine's
 * own copy with a mark for each cell, and what stands around them whatever
 * their number, a body, a collider and their records. Measured to a few in a
 * hundred (docs/cell-tiles.md).
 */
export const groundBytes=({cells,apron=0})=>{
  const count=more=>(cells[0]+1+2*more)*(cells[1]+1+2*more);
  return 4*count(0)+(apron?4*count(apron):0)+4*count(apron)+(cells[0]+2*apron)*(cells[1]+2*apron)+5800;
};
