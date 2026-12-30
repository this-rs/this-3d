//! Exact source geometry witness for native qualification. No browser camera/color capture.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {Vector3,Matrix4} from 'three';
import {worldFrame} from '../examples/descent/world.js';
import {createWaterfront,waterfrontLots} from '../examples/descent/waterfront.js';
import {createFooting} from '../examples/descent/footing.js';
import {treadSurface} from '../examples/descent/tread.js';
import {grid} from '../examples/descent/site.js';
import {terrainJob} from '../examples/descent/geography.js';
import {globalSun,projectSun} from '../src/solar-position.js';
import {createPlacement} from '../examples/descent/placement.js';
import {sourcePlacement} from '../src/parcel-admission.js';
import {stride} from '../presentation/planet-rings.js';
const out=path.resolve(process.argv[2]??'nadir-native-source'),planPath=process.argv[3];
if(!planPath)throw Error('Requires exact native parcel plan');
await fs.mkdir(out,{recursive:true});
const plan=JSON.parse(await fs.readFile(planPath,'utf8'));
const id='nadir/1/front/15/16383/16384/13721/waterfront/1/2/1';
if(plan.parcel_id!==id)throw Error('Unexpected parcel');
const origin=worldFrame(),sun=new Vector3().fromArray(projectSun(origin.basis,globalSun(origin.basis,12,80))).normalize();
const {data}=terrainJob('mesh',origin,sun),feet=createFooting(grid,data),tread=treadSurface((x,z,n)=>feet(x,z,{level:0,blend:1},n),origin.seed,origin);
const district=createWaterfront(origin,tread.height,sun),owner=district.parcels.find(p=>p.id===id),lot=waterfrontLots().find(l=>l.id===id);
if(!owner||!lot)throw Error('Missing source owner');
const placement=sourcePlacement(lot,plan,createPlacement(origin).project,owner.base);
const reference=placement.point(0,0,0),rows=placement.rows;
if(placement.handedness!==-1)throw Error('Expected actual source chart orientation');
const hashes={},write=async(name,array)=>{const bytes=Buffer.from(array.buffer,array.byteOffset,array.byteLength);await fs.writeFile(path.join(out,name),bytes);hashes[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};};
const geom=district.mesh.geometry,oldIndex=Uint32Array.from(geom.index.array),[first,last]=owner.triangles,kept=new Uint32Array(oldIndex.length-(last-first)*3);
kept.set(oldIndex.subarray(0,first*3));kept.set(oldIndex.subarray(last*3),first*3);
for(const key of ['position','normal','uv','pigment'])await write('district-'+key+'.f32',geom.attributes[key].array);
if(!(geom.index.array instanceof Uint16Array))throw Error('Source index width changed');await write('district-original-index.u16',geom.index.array);await write('district-kept-index.u32',kept);await write('district-atlas.rgba',district.mesh.material.uniforms.cladding.value.image.data);
const sourceExpected={position:'b26117c3147f60cb31fad211a4be9003221a510b669a483d65a84216c81b87e7',normal:'6aca64086cebea778f034a3e47539f794cd77009b350af7d93045bf52cf6d203',uv:'356147323206181ac6d6d39049d58c356dacfdfef990fad69fe3b2d419bae603',pigment:'7766eb43e64d22a08e452ebfdaf881c315d593675c6ae7d6cec1ae3578ce83b5','original-index':'f7b7164e8c5c1e93e28f94b385adf95c1ac836c1cc31537ff26f125301d8c5d6','kept-index':'4ac95d1357bc36ce45c6b2d43db9f62664e5fed3e290c6604c08cac2f04da882'};
for(const [k,v] of Object.entries(sourceExpected)){const f='district-'+k+(k==='original-index'?'.u16':k.endsWith('index')?'.u32':'.f32');if(hashes[f].sha256!==v)throw Error('Actual district bytes differ '+f);}
if(hashes['district-atlas.rgba'].sha256!=='cc70332697bfe8ab2ab69dcb920370516fd4debbbcc48b31ef45ae4fd4d93005')throw Error('Actual source atlas bytes differ');
// Static native qualification scope: actual level-zero/annulus source surface
// at blend=1; whole original triangles intersecting a 1024m half-width box.
// This is not a match to dynamic WebGL LOD/tread/vegetation or optical water.
const extent=1024,low=[reference[0]-extent,reference[2]-extent],high=[reference[0]+extent,reference[2]+extent];
const vertices=data.vertices,remap=new Map(),positions=[],normals=[],height=[],originalVertexIds=[],indices=[],originalTriangleIds=[];
let sourceTriangle=0,all=0;
function keep(array){for(let j=0;j<array.length;j+=3){const ids=[array[j],array[j+1],array[j+2]],ps=ids.map(i=>[vertices[i*stride],vertices[i*stride+2]]);const serial=sourceTriangle++;all++;
 if(ps.some(p=>!p.every(Number.isFinite)))throw Error('Nonfinite source terrain vertex');
 if([0,1].some(k=>Math.max(...ps.map(p=>p[k]))<low[k]||Math.min(...ps.map(p=>p[k]))>high[k]))continue;
 originalTriangleIds.push(serial);
 for(const i of ids){let k=remap.get(i);if(k===undefined){k=remap.size;remap.set(i,k);const t=i*stride;positions.push(...vertices.subarray(t,t+3));normals.push(...vertices.subarray(t+4,t+7));height.push(vertices[t+3]);originalVertexIds.push(i);}indices.push(k);}
}}
keep(data.annuli);keep(data.centers.subarray(0,data.coreLength));
// Independent replay of every original triangle and compact reference, with
// a separately indexed AABB predicate and byte-exact source vertex checks.
let originalAt=0,compactAt=0;
for(const group of [data.annuli,data.centers.subarray(0,data.coreLength)])for(let t=0;t<group.length;t+=3){
 const a=group[t],b=group[t+1],c=group[t+2],x=[vertices[a*stride],vertices[b*stride],vertices[c*stride]],z=[vertices[a*stride+2],vertices[b*stride+2],vertices[c*stride+2]];
 const hit=Math.min(high[0],Math.max(...x))>=Math.max(low[0],Math.min(...x))&&Math.min(high[1],Math.max(...z))>=Math.max(low[1],Math.min(...z));
 if(hit){if(originalTriangleIds[compactAt]!==originalAt)throw Error('Missing/extra original terrain triangle');for(const j of [0,1,2])if(originalVertexIds[indices[compactAt*3+j]]!==group[t+j])throw Error('Changed oriented source triangle');compactAt++;}
 originalAt++;
}
if(compactAt!==originalTriangleIds.length||originalAt!==all)throw Error('Incomplete terrain ownership replay');
for(let i=0;i<originalVertexIds.length;i++){const at=originalVertexIds[i]*stride;if([0,1,2].some(j=>positions[i*3+j]!==vertices[at+j]||normals[i*3+j]!==vertices[at+4+j])||height[i]!==vertices[at+3])throw Error('Terrain source vertex attributes changed');}

await write('terrain-position.f32',Float32Array.from(positions));await write('terrain-normal.f32',Float32Array.from(normals));await write('terrain-elevation.f32',Float32Array.from(height));await write('terrain-index.u32',Uint32Array.from(indices));await write('terrain-original-vertices.u32',Uint32Array.from(originalVertexIds));await write('terrain-original-triangles.u32',Uint32Array.from(originalTriangleIds));
// Independent conservative foundation test: source terrain may not protrude
// through the measured floor. Sample actual source analytic tread surface.
let maxUnderfloor=-Infinity,minUnderfloor=Infinity;
const [w,d]=plan.size_mm.map(n=>n*.001);
for(let i=0;i<=32;i++)for(let j=0;j<=32;j++){
 const p=placement.point(w*i/32,0,d*j/32),h=tread.height(p[0],p[2])-reference[1];maxUnderfloor=Math.max(maxUnderfloor,h);minUnderfloor=Math.min(minUnderfloor,h);
}
if(maxUnderfloor>.001)throw Error('Terrain protrudes through measured floor');
// Full static-sheet proof under the measured rectangle, not limited to the
// tread sample grid: clip each relevant original planar triangle in the
// reflected room coordinate system. Its highest point is a clipped vertex.
const inverse=p=>{const q=p.map((v,i)=>v-reference[i]);return [rows[0]*q[0]+rows[8]*q[2],q[1],rows[2]*q[0]+rows[10]*q[2]];};
function clipHalf(poly,axis,edge,sign){const result=[];for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],da=sign*(a[axis]-edge),db=sign*(b[axis]-edge);if(da>=0)result.push(a);if((da>0&&db<0)||(da<0&&db>0)){const t=da/(da-db);result.push(a.map((x,j)=>x+(b[j]-x)*t));}}return result;}
let floorTriangles=0,floorVertices=0,staticMaximum=-Infinity;
for(let i=0;i<indices.length;i+=3){const p=indices.slice(i,i+3).map(j=>inverse(positions.slice(j*3,j*3+3)));if(Math.max(...p.map(v=>v[0]))<0||Math.min(...p.map(v=>v[0]))>w||Math.max(...p.map(v=>v[2]))<0||Math.min(...p.map(v=>v[2]))>d)continue;let q=p;for(const [axis,edge,sign] of [[0,0,1],[0,w,-1],[2,0,1],[2,d,-1]])q=clipHalf(q,axis,edge,sign);if(!q.length)continue;floorTriangles++;floorVertices+=q.length;staticMaximum=Math.max(staticMaximum,...q.map(v=>v[1]));}
if(!floorTriangles||staticMaximum>.001)throw Error('Static native source terrain protrudes through measured floor');

// Right-handed centered native world: subtract only the source origin, then
// transform interior from its reflected source chart (normal/winding in Rust).
const local=p=>p.map((v,i)=>v-reference[i]);
function view(eye,aim,fov){const e=new Vector3(...local(placement.point(...eye))),a=new Vector3(...local(placement.point(...aim)));const near=.12,f=1/Math.tan(fov*Math.PI/360);
 const world=new Matrix4().lookAt(e,a,new Vector3(0,1,0)).setPosition(e),camera=world.clone().invert();
 const projection=new Matrix4().set(f/(1280/720),0,0,0,0,f,0,0,0,0,0,near,0,0,-1,0);
 const clip=projection.multiply(camera),c=clip.elements;
 const project=p=>[0,1,2,3].map(i=>c[i]*p.x+c[i+4]*p.y+c[i+8]*p.z+c[i+12]);
 const center=project(a), atEye=project(e),right=new Vector3(c[0],c[4],c[8]).normalize();const test=project(a.clone().add(right));
 if(Math.abs(center[0])+Math.abs(center[1])>1e-8||center[3]<=0||Math.abs(atEye[3])>1e-8||test[0]<=0)throw Error('Native centered camera projection mismatch');
 return {clip:c,eye:e.toArray(),aim:a.toArray(),focal:360*f,near,fov};}
const manifest={schema:'nadir-native-source/1',source:'d3f46e0851f963258b3b8d99d7bd91c1943f531a + #456 ownership tree e509e6b8a8b16a6ca3cf7901b02d5ed63bfcc6c8',id,frame:reference,placement:rows,handedness:placement.handedness,metricErrorMm:placement.maxError*1000,sun:sun.toArray(),solarHour:12,solarDay:80,
 district:{sourceBuildings:district.buildings.length,originalTriangles:oldIndex.length/3,retainedTriangles:kept.length/3,omitted:first+':'+last,allOwnerRecords:district.parcels,physicalObstacles:district.obstacles.length,atlas:{width:256,height:256,layers:6}},
 terrain:{halfWidth:extent,sourceTriangles:all,retainedTriangles:indices.length/3,retainedVertices:remap.size,low,high,underfloorSamples:1089,staticFloorTriangles:floorTriangles,staticFloorVertices:floorVertices,staticMaxUnderfloorMm:staticMaximum*1000,independentSelectedTriangles:compactAt,independentSourceTriangles:originalAt,maxUnderfloorMm:maxUnderfloor*1000,minUnderfloorMm:minUnderfloor*1000,policy:'Original whole triangles intersecting box; exact source level0/annulus blend1; no moving tread, water or vegetation'},
 views:[view([w*.83,1.55,d*.69],[w*.45,1.25,0],60),view([3.05,1.15,.78],[1.754,.45,1.65],42)],hashes};
await fs.writeFile(path.join(out,'source.json'),JSON.stringify(manifest,null,2));
console.log(JSON.stringify({reference,metricErrorMm:manifest.metricErrorMm,district:{...manifest.district,allOwnerRecords:undefined},terrain:manifest.terrain,views:manifest.views,hashes}));
district.dispose();
