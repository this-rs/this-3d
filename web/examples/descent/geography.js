// CPU-only site generation. All outputs have transferable backing stores.
// No browser, camera, textures or WebGL context is needed for these jobs.
import {buildRings,stride} from '../../presentation/planet-rings.js';
import {refineTerrain} from '../../src/terrain-refine.js';
import {bakeTerrainLight,bakeTerrainNormals} from '../../src/terrain-light.js';
import {bakeWaterDepth} from '../../src/water-depth.js';
import {groundForm} from './ground-form.js';
import {grid,elevation} from './site.js';
import {solveSurfaceRunoff} from '../../presentation/planet-runoff.js';
import {encodeDrainage} from './drainage.js';

export const chartSize=1024,spans=[384,10240,144];
export const normalSize=1024,normalPitch=9;
// Keep 9 m samples in the near 4.6 km square. Gradually widen them
// beyond the foothills so the alpine skyline and its reflection share
// one slope field out to 13.8 km. Inverse mapping in stone.js.
export function reliefDistance(x){
  const span=normalSize*normalPitch;
  const edge=Math.max(0,Math.abs(x)-span/4);
  return x+Math.sign(x)*(16/span)*edge*edge;
}
export function reliefNormals(height){
  return bakeTerrainNormals({height:(x,z)=>height(reliefDistance(x),reliefDistance(z)),
    size:normalSize,step:normalPitch});
}
export const lightGrid={size:640,step:26,shadowMin:-26,shadowMax:5};

// Reuse the light bake's height queries. Project the samples into its
// own sun-aligned chart, independently of the order of the horizon scan.
// The light's RGB channels and the transferred buffer size do not change.
export function terrainLight(relief,sun,chart=lightGrid){
  const {size,step,centerX=0,centerZ=0}=chart,bed=new Float32Array(size*size);
  const length=Math.hypot(sun.x,sun.z);
  const a=length?sun.x/length:1,b=length?sun.z/length:0;
  // Bake a bounded horizon projection. The shader still receives the
  // signed direction, so a hidden sun has no direct irradiance.
  const source=sun.y<.015?{x:sun.x,y:.015,z:sun.z}:sun;
  const field=bakeTerrainLight({...chart,sun:source,height(x,z){
    const h=Math.max(0,relief(x,z));
    x-=centerX;
    z-=centerZ;
    const i=Math.floor((a*x+b*z)/step+size/2);
    const j=Math.floor((a*z-b*x)/step+size/2);
    bed[i+size*j]=h;
    return h;
  }});
  encodeDrainage(field.data,solveSurfaceRunoff({elevation:bed,size,spacing:step}));
  return field;
}

const firstLevel=10,lastLevel=14,passes=4;
// Spend a fixed budget on the still-water contour once per site. The
// triangles, roots, bathymetry and mirror must agree as the walker moves.
// Beyond the first 2 m belt, check the 4, 8 and 16 m inland cells too.
// Up to 4,800 extra knots per site, independently of the shore and skyline.
const shore={firstLevel:6,lastLevel:17,elevation:0,band:4,tolerance:.025,splitsPerLevel:1400,landSplitsPerLevel:1600};
export function refineRelief(data,height=elevation,contour) {
  // Unsplit edges can survive several passes. Express trial heights
  // on the finest possible dyadic lattice, one key per grid position.
  const first=contour?.firstLevel??firstLevel;
  const unit=grid.minStep*2**(first-passes);
  const width=2*grid.half*2**(Math.max(lastLevel,contour?.lastLevel??lastLevel)-first+passes)+1;
  const cache=new Map();
  function sample(x,z){
    const key=(x*width+z)/unit;
    let h=cache.get(key);
    if(h===undefined){h=height(x,z);cache.set(key,h);}
    return h;
  }
  return refineTerrain(data,{...grid,height:sample,firstLevel,lastLevel,
    minElevation:28,tolerance:.001,splitsPerLevel:4700,passes,contour});
}

// One transferable table instead of cloning thousands of objects, bounds
// and typed array views. Each row holds an exclusive index end, the height
// range, a material class and both corners. Keep the original precision.
const rowSize=10;
export function restoreTiles({ordered,rows,cores,begin}){
  const blocks=new Array(rows.length/rowSize);
  let start=0;
  for(let i=0;i<rows.length;i+=rowSize){
    const end=rows[i];
    blocks[i/rowSize]={indices:ordered.subarray(start,end),
      peak:rows[i+1],low:rows[i+2],kind:rows[i+3],
      min:[rows[i+4],rows[i+5],rows[i+6]],max:[rows[i+7],rows[i+8],rows[i+9]]};
    start=end;
  }
  return {blocks,cores,begin};
}

// Partition by the first corner. Bound every triangle over *both* morph
// endpoints. Restore Three boxes on the rendering side of the transfer.
function partition({vertices,annuli,centers,coreLength,coreEnds,blockEnds},transfer){
  function block(indices){
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    let peak=-Infinity,low=Infinity;
    for(const index of indices){
      const k=index*stride;
      low=Math.min(low,vertices[k+3],vertices[k+11]);
      peak=Math.max(peak,vertices[k+3],vertices[k+11]);
      for(let j=0;j<3;j++){
        min[j]=Math.min(min[j],vertices[k+j],vertices[k+j+8]);
        max[j]=Math.max(max[j],vertices[k+j],vertices[k+j+8]);
      }
    }
    const minR=Math.hypot(Math.max(0,min[0],-max[0]),Math.max(0,min[2],-max[2]));
    const maxR=Math.hypot(Math.max(Math.abs(min[0]),Math.abs(max[0])),Math.max(Math.abs(min[2]),Math.abs(max[2])));
    const kind=peak<-.81?3:low>.81&&maxR<51&&peak<600?1:
      low>4.1&&(minR>165||low>1350)&&min[1]>=0?2:0;
    // Include the lifted water receiver at every morph endpoint. The
    // closest XZ in the box gives an upper bound on the curved surface.
    if(low<0)max[1]=Math.max(max[1],-minR*minR/(2*grid.radius));
    return {indices,peak,low,kind,min,max};
  }
  const rows=[],blocks=[],cores=[],begin=[],ordered=new Uint32Array(annuli.length);
  let first=0,offset=0;
  for(let l=0;l<grid.levels;l++){
    begin.push(transfer?rows.length/rowSize:blocks.length);
    cores.push(block(centers.subarray(coreEnds?.[l]??l*coreLength,coreEnds?.[l+1]??(l+1)*coreLength)));
    const cell=8*grid.minStep*2**l;
    const stop=blockEnds[l].at(-1),tiles=new Map();
    for(let i=first;i<stop;i+=3){
      const k=annuli[i]*stride;
      const key=Math.floor(vertices[k]/cell)+32*Math.floor(vertices[k+2]/cell);
      let tile=tiles.get(key);
      if(!tile)tiles.set(key,tile=[]);
      tile.push(annuli[i],annuli[i+1],annuli[i+2]);
    }
    for(const tile of tiles.values()){
      ordered.set(tile,offset);
      if(transfer){
        const {peak,low,kind,min,max}=block(tile);
        rows.push(offset+tile.length,peak,low,kind,min[0],min[1],min[2],max[0],max[1],max[2]);
      }else blocks.push(block(ordered.subarray(offset,offset+tile.length)));
      offset+=tile.length;
    }
    first=stop;
  }
  return transfer?{ordered,rows:Float64Array.from(rows),cores,begin}:{blocks,cores,begin};
}

// Props only need the 768 m prefix. New shore and land vertices are appended
// after the full lattice, before mountain splits. Move them next to the
// prefix without detaching any of the terrain worker's backing stores.
export function nearGround({vertices,annuli,centers,coreLength,ringLength,children,blockEnds}){
  const count=(2*grid.half+1)**2,base=grid.levels*count,prefix=firstLevel*count;
  const stop=blockEnds?.[firstLevel-1].at(-1)??firstLevel*ringLength;
  const indices=annuli.slice(0,stop);
  const extra=(stop-firstLevel*ringLength)/6;
  const local=new Float32Array((prefix+extra)*stride);
  local.set(vertices.subarray(0,prefix*stride));
  if(extra){
    local.set(vertices.subarray(base*stride,(base+extra)*stride),prefix*stride);
    for(let i=0;i<stop;i++)if(indices[i]>=base)indices[i]-=base-prefix;
  }
  return {levels:firstLevel,vertices:local,annuli:indices,centers:centers.slice(0,coreLength),
    children:children?.slice(0,firstLevel).map(ids=>ids.slice()),
    blockEnds:blockEnds?.slice(0,firstLevel).map(ends=>ends.slice()),coreLength,ringLength};
}

export function terrainJob(job,origin,sun,onGround,{transfer=false}={}) {
  if(job==='relief')return {normal:reliefNormals(origin.relief)};
  if(job==='light')return {light:terrainLight(origin.relief,sun)};
  if(job!=='mesh')throw new Error('Unknown terrain job '+job);
  const source=buildRings({...grid,height:origin.height,reuseKnots:true,
    relief:origin.basis?groundForm(origin):undefined});
  const data=refineRelief(source,origin.height,shore);
  if(onGround)onGround(nearGround(data));
  const indices=new Uint32Array(data.annuli.length+data.coreLength);
  indices.set(data.annuli);
  indices.set(data.centers.subarray(0,data.coreLength),data.annuli.length);
  const depths=bakeWaterDepth({vertices:data.vertices,indices,stride,heightOffset:3,
    size:chartSize,near:spans[0],far:spans[1],limit:spans[2]});
  return {data,depths,tiles:partition(data,transfer)};
}
