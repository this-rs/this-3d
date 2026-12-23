// The simulated film handed to the renderers, and the optics of a film of
// that thickness in closed form. Presentation only: nothing here is read by
// a solver, and building a scene changes no receipt.
//
// The volume is closed: the simulated thickness on top, the plane underneath,
// walls where the film ends. A renderer that follows rays (the Rust tracer,
// which is what a Leptos SceneView draws in its Rust mode) then crosses the
// film along its true thickness; one that rasterises (Three) shows the same
// top surface in the same place.
import {power} from '../src/portable-math.js';

const fail=message=>{throw new RangeError('film scene: '+message);};
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const only=(value,keys,label)=>{
  if(!plain(value))fail('expected '+label);
  for(const key of Object.keys(value))if(!keys.includes(key))fail('unknown field '+label+'.'+key);
};

// A film object (`thickness()` is a method, `tick` its clock) or plain data.
function readField(source){
  if(source===null||typeof source!=='object')fail('expected a film or {nx, ny, dx, dy, thickness}');
  const {nx,ny,dx,dy}=source, thickness=typeof source.thickness==='function'?source.thickness():source.thickness;
  if(!int(nx,2,512)||!int(ny,2,512)||!finite(dx,1e-9,1e6)||!finite(dy,1e-9,1e6))fail('a film volume needs at least 2 × 2 cells');
  if(!(Array.isArray(thickness)||thickness instanceof Float64Array)||thickness.length!==nx*ny)fail('one thickness per cell');
  for(let c=0;c<thickness.length;c++)if(!finite(thickness[c],0,1e3))fail('invalid thickness in cell '+c);
  return {nx,ny,dx,dy,thickness,tick:int(source.tick,0,Number.MAX_SAFE_INTEGER)?source.tick:null};
}

/**
 * The film as a closed triangle mesh in the plane's frame: x along the plane, y the thickness, z across; vertices
 * at cell centres, as `surface()` gives them. A quad of four neighbouring cells is part of the volume when all
 * four hold at least `wet` metres; elsewhere there is no film and no geometry. `null` when no quad is wet.
 *
 * Its points are shared by the faces that meet there. With `normals` they come with the way each face looks, and a
 * wall has points of its own: light is then bent by the slope of the surface, up to where the film ends.
 */
export function filmVolumeMesh(source,options={}){
  only(options,['wet','normals'],'options');
  const {wet=1e-6,normals=false}=options;
  if(!finite(wet,1e-12,1))fail('wet must be 1e-12 to 1 m');
  if(typeof normals!=='boolean')fail('normals are wanted or not');
  const {nx,ny,dx,dy,thickness,tick}=readField(source);
  const isWet=(i,j)=>i>=0&&j>=0&&i<nx-1&&j<ny-1&&thickness[j*nx+i]>=wet&&thickness[j*nx+i+1]>=wet&&thickness[(j+1)*nx+i]>=wet&&thickness[(j+1)*nx+i+1]>=wet;
  const positions=[], indices=[], top=new Int32Array(nx*ny).fill(-1);
  // A cell's top vertex is followed by its bottom one.
  const vertex=(cell,split=false)=>{
    if(split||top[cell]<0){
      const x=(cell%nx+.5)*dx, z=(Math.floor(cell/nx)+.5)*dy;
      const index=positions.length/3;
      positions.push(x,thickness[cell],z,x,0,z);
      if(split)return index;
      top[cell]=index;
    }
    return top[cell];
  };
  let quads=0;
  // Of each quad of indices, two triangles: where it starts and the way it looks. The top looks its own way.
  const faces=[];
  const look=(x,y,z)=>faces.push([indices.length,x,y,z]);
  for(let j=0;j<ny-1;j++)for(let i=0;i<nx-1;i++){
    if(!isWet(i,j))continue;
    quads++;
    const north=isWet(i,j-1), south=isWet(i,j+1), west=isWet(i-1,j), east=isWet(i+1,j);
    // Opposite wet quads with both intervening neighbours dry share coordinates,
    // not vertex indices. The northern quad was visited first; only duplicate
    // the pair for this southern quad, leaving edge-connected fans welded.
    const a=vertex(j*nx+i,!north&&!west&&isWet(i-1,j-1));
    const b=vertex(j*nx+i+1,!north&&!east&&isWet(i+1,j-1));
    const c=vertex((j+1)*nx+i), d=vertex((j+1)*nx+i+1);
    // Top as `surface()` winds it, counter-clockwise seen from +y; the bottom the other way.
    look(0,1,0);
    indices.push(a,c,b,b,c,d, a+1,b+1,c+1,b+1,d+1,c+1);
    // A wall on every side where the film ends, facing out.
    if(!north)look(0,0,-1);
    if(!north)indices.push(a,b,b+1,a,b+1,a+1);
    if(!south)look(0,0,1);
    if(!south)indices.push(c,d+1,d,c,c+1,d+1);
    if(!west)look(-1,0,0);
    if(!west)indices.push(a,c+1,c,a,a+1,c+1);
    if(!east)look(1,0,0);
    if(!east)indices.push(b,d,d+1,b,d+1,b+1);
  }
  return quads?{tick,quads,positions,indices,...(normals&&{normals:ways(positions,indices,faces,dx,dy)})}:null;
}

// The way each point looks. On top, across the slope of the surface there: from the neighbours on both sides, or the one
// there is where the film ends. Underneath, straight down. The points of a wall are its own, added to the mesh.
function ways(positions,indices,faces,dx,dy){
  const normals=positions.map((_,k)=>Math.floor(k/3)%2&&k%3===1?-1:0);
  // Of each point of the top, the rise to the next one and from the last one: along x, then along z.
  const rises=new Map();
  const rise=(from,to,axis,step)=>{
    const slope=(positions[3*to+1]-positions[3*from+1])/step;
    for(const [point,side] of [[from,0],[to,1]]){
      if(!rises.has(point))rises.set(point,[null,null,null,null]);
      rises.get(point)[2*axis+side]=slope;
    }
  };
  for(const [start,x,y,z] of faces){
    if(y){
      const [a,c,b]=indices.slice(start,start+3), d=indices[start+5];
      rise(a,b,0,dx);rise(c,d,0,dx);rise(a,c,1,dy);rise(b,d,1,dy);
      continue;
    }
    const own=new Map();
    for(let k=start;k<start+6;k++){
      const shared=indices[k];
      if(!own.has(shared)){
        own.set(shared,positions.length/3);
        positions.push(positions[3*shared],positions[3*shared+1],positions[3*shared+2]);
        normals.push(x,0,z);
      }
      indices[k]=own.get(shared);
    }
  }
  for(const [point,[next,last,far,near]] of rises){
    const mean=(p,q)=>p===null?q:q===null?p:.5*(p+q), x=0-mean(next,last), z=0-mean(far,near), length=Math.sqrt(x*x+1+z*z);
    normals[3*point]=x/length;normals[3*point+1]=1/length;normals[3*point+2]=z/length;
  }
  return normals;
}

/**
 * A SceneV2 material for the liquid. `thickness` is what a rasteriser that cannot follow rays uses for the whole
 * mesh (Three takes one value); a ray tracer uses the true chord and ignores it.
 */
export function filmMaterial(options={}){
  only(options,['id','ior','baseColor','attenuationColor','attenuationDistance','thickness'],'material');
  const {id='film-liquid',ior=1.333,baseColor=[1,1,1],attenuationColor=[1,1,1],attenuationDistance=1,thickness=1e-3}=options;
  const colour=value=>Array.isArray(value)&&value.length===3&&value.every(channel=>finite(channel,1e-6,1));
  if(typeof id!=='string'||!id||!finite(ior,1,2.333)||!colour(baseColor)||!colour(attenuationColor)||!finite(attenuationDistance,1e-6,1e6)||!finite(thickness,1e-9,100))fail('invalid material');
  return {id,baseColor:[...baseColor],metallic:0,roughness:0,transmission:1,ior,thickness,attenuationColor:[...attenuationColor],attenuationDistance};
}

/**
 * A SceneV2 node for the film on a plane tilted by `slope` radians (+x downhill), its corner at `position`.
 * Returns `{tick, quads, node}`, or `null` when the film is dry everywhere.
 */
export function filmSceneNode(source,options={}){
  only(options,['id','slope','position','material','wet'],'options');
  const {id='film',slope=0,position=[0,0,0],material,wet}=options;
  if(typeof id!=='string'||!id||!finite(slope,-Math.PI/2,Math.PI/2)||!Array.isArray(position)||position.length!==3||!position.every(value=>finite(value,-1e6,1e6))||
     (material!==undefined&&(typeof material!=='string'||!material)))fail('invalid node options');
  const volume=filmVolumeMesh(source,{normals:true,...(wet!==undefined&&{wet})});
  if(!volume)return null;
  return {tick:volume.tick,quads:volume.quads,
    node:{id,position:[...position],rotation:[0,0,-slope*180/Math.PI],mesh:{positions:volume.positions,normals:volume.normals,indices:volume.indices},...(material?{material}:{})}};
}

/** Cosine of the refracted angle (Snell), or `null` beyond the critical angle. */
export function refractedCosine(cosIncidence,from,to){
  if(!finite(cosIncidence,0,1)||!finite(from,1,10)||!finite(to,1,10))fail('invalid incidence or index');
  const ratio=from/to, squared=1-ratio*ratio*(1-cosIncidence*cosIncidence);
  return squared>0?Math.sqrt(squared):null;
}

/** Power reflectance of a smooth interface for unpolarised light (Fresnel); 1 beyond the critical angle. */
export function fresnelReflectance(cosIncidence,from,to){
  const cosRefracted=refractedCosine(cosIncidence,from,to);
  if(cosRefracted===null)return 1;
  const s=(from*cosIncidence-to*cosRefracted)/(from*cosIncidence+to*cosRefracted), p=(to*cosIncidence-from*cosRefracted)/(to*cosIncidence+from*cosRefracted);
  return .5*(s*s+p*p);
}

/**
 * A flat film of the given thickness between air above and air below, lit at `cosIncidence`: what it reflects and
 * what it lets through, per colour channel, all internal reflections summed (no interference: the film is thick
 * against a wavelength). `attenuationColor` is what is left after `attenuationDistance` metres (Beer-Lambert).
 */
export function filmTransmission(options){
  only(options,['thickness','cosIncidence','ior','attenuationColor','attenuationDistance'],'film');
  const {thickness,cosIncidence=1,ior=1.333,attenuationColor=[1,1,1],attenuationDistance=1}=options;
  if(!finite(thickness,0,1e3)||!finite(cosIncidence,1e-6,1)||!finite(ior,1,10)||!Array.isArray(attenuationColor)||attenuationColor.length!==3||
     !attenuationColor.every(channel=>finite(channel,1e-12,1))||!finite(attenuationDistance,1e-9,1e9))fail('invalid film');
  const cosRefracted=refractedCosine(cosIncidence,1,ior), reflectance=fresnelReflectance(cosIncidence,1,ior), chord=thickness/cosRefracted;
  // What one crossing leaves, then the series: T = (1-R)² a / (1 - R² a²), and what comes back up besides R.
  const crossing=attenuationColor.map(channel=>power(channel,chord/attenuationDistance)), through=(1-reflectance)*(1-reflectance);
  const transmitted=crossing.map(a=>through*a/(1-reflectance*reflectance*a*a));
  const reflected=crossing.map(a=>reflectance+reflectance*through*a*a/(1-reflectance*reflectance*a*a));
  return {reflectance,cosRefracted,chord,crossing,transmitted,reflected};
}
