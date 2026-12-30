// Bake the part of static SceneV2 geometry which intersects the water
// column. Quadrature in coastal-flow asks only for centres, face samples
// and quarter cells: all lie on one bounded lattice shared by every mesh.
import {Box3,Matrix4,Vector3} from 'three';
import {createCoastalFlow} from '../../src/coastal-flow.js';

function obstacles(objects,exclude,x,z,level,width,length,base,size){
  if(!objects?.size)return null;
  const n=4*size,stride=n+1,sx=n/width,sz=n/length;
  const left=x-width/2,top=z-length/2;
  const bounds=new Box3(),point=new Vector3(),instance=new Matrix4(),world=new Matrix4();
  const omitted=new Set(),seen=new Set();
  for(const id of exclude??[])omitted.add(objects.get(id));
  let raster,vertices=new Float64Array(0);

  function triangle(a,b,c){
    const ax=vertices[a],ay=vertices[a+1],az=vertices[a+2];
    const bx=vertices[b],by=vertices[b+1],bz=vertices[b+2];
    const cx=vertices[c],cy=vertices[c+1],cz=vertices[c+2];
    const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx)));
    const x1=Math.min(n,Math.floor(Math.max(ax,bx,cx)));
    const z0=Math.max(0,Math.ceil(Math.min(az,bz,cz)));
    const z1=Math.min(n,Math.floor(Math.max(az,bz,cz)));
    if(x1<x0||z1<z0)return;
    const ux=bx-ax,uz=bz-az,vx=cx-ax,vz=cz-az,det=ux*vz-uz*vx;
    // Vertical walls have no area in the height field. Both winding
    // orders are valid, including instances mirrored by their parents.
    if(Math.abs(det)<1e-12)return;
    for(let j=z0;j<=z1;j++)for(let i=x0,k=j*stride+i;i<=x1;i++,k++){
      const u=((i-ax)*vz-(j-az)*vx)/det,v=((j-az)*ux-(i-ax)*uz)/det;
      if(u>=-1e-9&&v>=-1e-9&&u+v<=1+1e-9)
        raster[k]=Math.max(raster[k],ay+u*(by-ay)+v*(cy-ay));
    }
  }

  function project(geometry,position,box,matrix){
    bounds.copy(box).applyMatrix4(matrix);
    if(bounds.min.y>=level||bounds.max.y<=base||
       bounds.max.x<left||bounds.min.x>left+width||bounds.max.z<top||bounds.min.z>top+length)return;
    if(vertices.length<3*position.count)vertices=new Float64Array(3*position.count);
    // A rotated bounding box can reach the sea while all its actual
    // vertices remain clear of it, especially on a sloping deck.
    let low=Infinity,high=-Infinity;
    for(let i=0,k=0;i<position.count;i++,k+=3){
      point.fromBufferAttribute(position,i).applyMatrix4(matrix);
      low=Math.min(low,point.y);high=Math.max(high,point.y);
      vertices[k]=(point.x-left)*sx;
      vertices[k+1]=point.y;
      vertices[k+2]=(point.z-top)*sz;
    }
    if(low>=level||high<=base)return;
    raster??=new Float64Array(stride*stride).fill(-Infinity);
    const {index,drawRange:{start,count}}=geometry;
    const end=Math.min(start+count,index?.count??position.count);
    if(index)for(let i=start;i+2<end;i+=3)
      triangle(3*index.getX(i),3*index.getX(i+1),3*index.getX(i+2));
    else for(let i=start;i+2<end;i+=3)triangle(3*i,3*i+3,3*i+6);
  }

  function visit(node){
    if(seen.has(node)||omitted.has(node)||!node.visible)return;
    seen.add(node);
    const geometry=node.geometry,position=geometry?.attributes?.position;
    if(node.isMesh&&!node.isSkinnedMesh&&position){
      const box=geometry.boundingBox??new Box3().setFromBufferAttribute(position);
      if(node.isInstancedMesh){
        for(let i=0;i<node.count;i++){
          node.getMatrixAt(i,instance);
          project(geometry,position,box,world.multiplyMatrices(node.matrixWorld,instance));
        }
      }else project(geometry,position,box,node.matrixWorld);
    }
    for(const child of node.children)visit(child);
  }
  for(const node of objects.values()){
    if(seen.has(node))continue;
    let parent=node.parent;
    while(parent&&parent.visible&&!omitted.has(parent))parent=parent.parent;
    if(parent)continue;
    node.updateWorldMatrix(true,true);
    visit(node);
  }
  if(!raster)return null;
  return (u,v)=>raster[Math.round((v+length/2)*sz)*stride+Math.round((u+width/2)*sx)];
}

/** The water mesh uses local XZ. Terrain queries and mesh elevations are
 * in world space. Authored depth fills gaps where no terrain is known. */
export function gameBathymetry(spec,{objects,exclude,ground,solver}={}){
  const [x,level,z]=spec.position??[0,0,0],[width,length]=spec.size??[20,20];
  const base=level-(spec.depth??2),size=Math.min(160,Math.max(8,spec.segments??64));
  const top=obstacles(objects,exclude,x,z,level,width,length,ground?-Infinity:base,size);
  if(!top&&!ground&&level-base>=8)return null;
  return createCoastalFlow({width,length,level,size,solver,height(u,v){
    const bed=ground?.(x+u,z+v)??base;
    return top?Math.max(bed,top(u,v)):bed;
  }});
}
