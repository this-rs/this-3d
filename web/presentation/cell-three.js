// Tiles of ground in a Three scene: what a cell loader brings becomes meshes
// that `createCellStreams` or `createCellPublisher` put on stage. One list of
// triangles serves every tile of the same cells, and what a tile takes on the
// graphics processor it takes when it is shown, not when one turns round.
import {Box3,BufferAttribute,BufferGeometry,Mesh,Sphere,Vector3} from 'three';
import {tileIndex} from '../support/cell-tiles.js';

// What stands around the numbers of one mesh, whatever their number: Three's objects and the records of its cell.
const OBJECTS=4800;
const fail=message=>{throw new TypeError('cell three: '+message);};

/** `parent` is where tiles are put; `material` is one for all, or `(cell, {level}) => material`. */
export function createTileStage({parent,material,castShadow=false,receiveShadow=false}={}){
  if(!parent?.isObject3D||!(material?.isMaterial||typeof material==='function'))fail('a parent object and a material are needed');
  const lists=new Map();
  const listOf=(cells,skirt)=>{
    const key=cells+':'+skirt;
    if(!lists.has(key))lists.set(key,{key,index:new BufferAttribute(tileIndex(cells,{skirt}),1),users:0,drawn:0});
    return lists.get(key);
  };
  const place=(mesh,at)=>{mesh.position.set(...at);mesh.updateMatrix();};
  return {
    /** What `prepare` of a view returns, from what `loader.load(cell, {mesh: true, level})` answered. */
    visual(cell,{tile,mesh},{level=0}={}){
      const {cells,size}=tile, {positions,normals,low,high}=mesh, list=listOf(cells,positions.length>3*(cells[0]+1)*(cells[1]+1)), geometry=new BufferGeometry();
      geometry.setAttribute('position',new BufferAttribute(positions,3));
      geometry.setAttribute('normal',new BufferAttribute(normals,4,true));
      geometry.setIndex(list.index);
      geometry.boundingBox=new Box3(new Vector3(-size[0]/2,low,-size[1]/2),new Vector3(size[0]/2,high,size[1]/2));
      geometry.boundingSphere=geometry.boundingBox.getBoundingSphere(new Sphere());
      const visual=new Mesh(geometry,typeof material==='function'?material(cell,{level}):material);
      let drawn=false, released=false;
      const first=()=>{if(!drawn){drawn=true;list.drawn++;}visual.frustumCulled=true;};
      Object.assign(visual,{castShadow,receiveShadow,matrixAutoUpdate:false,frustumCulled:false,onBeforeRender:first,onBeforeShadow:first});
      visual.userData={cell:[...cell],level};
      list.users++;
      const bytes=positions.byteLength+normals.byteLength;
      // Three keeps the arrays: with them a context that was lost comes back.
      return {visual,bytes:{gpu:bytes,ram:bytes+OBJECTS},dispose(){
        if(released)return;
        released=true;
        // Three frees the list of triangles with the first geometry that goes, under those that still draw with it:
        // only the last that was drawn may take it along.
        if(drawn&&--list.drawn>0)geometry.setIndex(null);
        geometry.dispose();
        if(--list.users===0)lists.delete(list.key);
      }};
    },
    show(cell,visual,at){place(visual,at);parent.add(visual);},
    swap(cell,visual,previous,at){place(visual,at);parent.add(visual);parent.remove(previous);},
    hide(cell,visual){parent.remove(visual);},
    move(cell,visual,at){place(visual,at);},
    /** Bytes of the lists of triangles that tiles on stage draw with, which no cell counts as its own. */
    shared:()=>{let bytes=0;for(const {index,drawn} of lists.values())if(drawn)bytes+=index.array.byteLength;return bytes;},
  };
}
