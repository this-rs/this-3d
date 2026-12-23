// A lattice in a Three scene: one mesh that follows it from tick to tick, and
// one more for each piece that the World takes over.
import {Box3,BufferAttribute,BufferGeometry,DynamicDrawUsage,Mesh,Sphere} from 'three';
import {createLatticeSkin} from './lattice-skin.js';

const fail=message=>{throw new TypeError('lattice three: '+message);};
const bound=(geometry,{low,high})=>{
  geometry.boundingBox??=new Box3();geometry.boundingSphere??=new Sphere();
  geometry.boundingBox.min.set(...low);geometry.boundingBox.max.set(...high);geometry.boundingBox.getBoundingSphere(geometry.boundingSphere);
};

/**
 * `spec` is what the lattice was made from. `material` draws what is outside, and the rest is for `createLatticeSkin`.
 * Give it to a scene through `object`, `tell` it each tick, and `show` it before each frame.
 */
export function createLatticeView(spec,{material,castShadow=false,receiveShadow=false,...options}={}){
  if(!material?.isMaterial)fail('a material is needed');
  const skin=createLatticeSkin(spec,options), geometry=new BufferGeometry(), object=Object.assign(new Mesh(geometry,material),{castShadow,receiveShadow}), parts=new Set();
  let before=null, last=null, between=null, shape=null;
  const dressed=({positions,normals,uvs,indices},usage)=>{
    const made=new BufferGeometry();
    for(const [name,array,size] of [['position',positions,3],['normal',normals,3],['uv',uvs,2]])made.setAttribute(name,usage(new BufferAttribute(array,size)));
    return made.setIndex(new BufferAttribute(indices,1));
  };
  return {
    object,skin,
    /**
     * How it now stands: what `peek` of a `createLatticeWorld` or a `checkpoint` says. The one told before is kept, to draw
     * what is between. `by` is how far the zero of places has moved since then.
     */
    tell({positions,intact,gone=[]},{by=[0,0,0]}={}){
      if(positions?.length!==3*spec.nodes.length)fail('expected three numbers for each node');
      const kept=before??new Float64Array(positions.length);
      before=last;last=kept;last.set(positions);
      before?.forEach((value,k)=>{before[k]=value-by[k%3];});
      shape={intact:Array.from(intact),gone:Array.from(gone)};
    },
    /** Put the mesh between the two last told, 0 for the first and 1 for the second. What broke in between is broken. */
    show(alpha=1){
      if(!last)fail('nothing was told yet');
      if(!(alpha>=0&&alpha<=1))fail('alpha is from 0 to 1');
      let at=last;
      if(before&&alpha<1){
        at=between??=new Float64Array(last.length);
        for(let k=0;k<at.length;k++)at[k]=before[k]+(last[k]-before[k])*alpha;
      }
      if(skin.update(at,shape)){
        // Other triangles: what the graphics processor held of the former ones is given back.
        geometry.dispose();
        const fresh=dressed(skin,attribute=>attribute.setUsage(DynamicDrawUsage));
        for(const name of ['position','normal','uv'])geometry.setAttribute(name,fresh.getAttribute(name));
        geometry.setIndex(fresh.index);
      }else for(const name of ['position','normal']){
        const attribute=geometry.getAttribute(name);
        attribute.clearUpdateRanges();attribute.addUpdateRange(0,3*skin.vertices);attribute.needsUpdate=true;
      }
      bound(geometry,skin);
      object.visible=skin.vertices>0;
    },
    /** A piece handed to the World, with what `piece` said of it: put `object` where its body is. */
    part(piece,{material:own=material}={}){
      const skinned=skin.part(piece), solid=dressed(skinned,attribute=>attribute), mesh=Object.assign(new Mesh(solid,own),{castShadow,receiveShadow});
      bound(solid,skinned);
      const part={object:mesh,dispose(){if(parts.delete(part)){mesh.removeFromParent();solid.dispose();}}};
      parts.add(part);
      return part;
    },
    /** The mesh and its parts leave the scene, and give back what they held. The material is the caller's. */
    dispose(){for(const part of [...parts])part.dispose();object.removeFromParent();geometry.dispose();},
  };
}
