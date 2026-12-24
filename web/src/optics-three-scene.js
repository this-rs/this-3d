import {
  BoxGeometry, CapsuleGeometry, Color, CylinderGeometry, DoubleSide, Euler, FrontSide, Matrix4,
  Mesh, MeshPhysicalMaterial, PlaneGeometry, Quaternion, SphereGeometry, Vector3,
} from 'three';
import {validateSceneV2} from './scene-schema.js';
import {changesOf} from './shade.js';
import {detached} from './detached.js';

const require = (ok,why) => {if(!ok) throw new TypeError('Optics capture: '+why)};
const zero=new Vector3(), one=new Vector3(1,1,1), identity=new Quaternion();
const defaults=[
  {kind:'ambient',intensity:1.6},
  {kind:'directional',direction:[-3,-5,-3],intensity:2},
];

// Keep the original representation when a property has not changed. For
// example, re-encoding an authored sRGB triplet through a Three linear colour
// or a look-at target through a quaternion introduces avoidable rounding.
function set(record,key,value,fallback){
  if(record[key]!==undefined || value!==fallback)record[key]=value;
}
function vector(record,key,current,fallback=zero){
  if(record[key]!==undefined || !current.equals(fallback))record[key]=current.toArray();
}
function color(record,key,current,fallback='#fff',attenuation=false){
  const value=record[key]??fallback;
  const expected=Array.isArray(value)?new Color(...value):new Color(value.startsWith('#')?value:'#'+value);
  if(!attenuation && current.equals(expected))return;
  const linear=expected.toArray();
  const live=current.toArray().map((n,i)=>attenuation && n===Math.max(linear[i],1e-8)?linear[i]:n);
  if(live.every((n,i)=>n===linear[i]))return;
  // Preserve 8-bit colour edits when their round trip is lossless.
  const hex='#'+current.getHexString();
  record[key]=new Color(hex).equals(new Color(...live))?hex:live;
}
function transform(object){
  require(object.matrixAutoUpdate && object.matrixWorldAutoUpdate,'manual matrices');
  require(Math.abs(object.quaternion.length()-1)<1e-10,'non-unit rotation');
}
function root(object){
  transform(object);
  require(object.position.equals(zero) && object.scale.equals(one) && object.quaternion.equals(identity),
    'transformed scene or light group');
}

function cameraView(camera,target,source){
  const parallel=camera.isOrthographicCamera===true;
  require((camera.isPerspectiveCamera || parallel) && parallel===(source?.kind==='orthographic') &&
    !camera.parent && camera.scale.equals(one) && (parallel || camera.zoom===1) &&
    !camera.filmOffset && !camera.view?.enabled,'unsupported camera projection');
  transform(camera);
  const c={...source};
  vector(c,'position',camera.position,new Vector3(4,3,6));
  if(parallel){
    // The live frustum already has the viewport's shape; the tracer's own
    // fit leaves it unchanged for an output of the same aspect.
    for(const [key,fallback] of [['left',-3],['right',3],['bottom',-3],['top',3]])set(c,key,camera[key],fallback);
    set(c,'zoom',camera.zoom,1);
  }else set(c,'fov',camera.fov,45);
  set(c,'near',camera.near,.1);
  set(c,'far',camera.far,100);
  const q=new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(camera.position,target,camera.up));
  if(q.equals(camera.quaternion)){
    vector(c,'target',target);
    vector(c,'up',camera.up,new Vector3(0,1,0));
  }else{
    // A user rotation or roll can invalidate the original orbit target.
    const gaze=new Vector3(0,0,-1).applyQuaternion(camera.quaternion);
    c.target=camera.position.clone().add(gaze).toArray();
    c.up=new Vector3(0,1,0).applyQuaternion(camera.quaternion).toArray();
  }
  return c;
}

function illumination(group,lights,camera){
  root(group);
  const entries=group.children.filter(o=>o.isLight);
  const children=new Set(entries);
  for(const light of entries)if(light.isDirectionalLight)children.add(light.target);
  require(entries.length===lights.length && children.size===group.children.length &&
    group.children.every(o=>children.has(o) && !o.children.length),'unexpected light hierarchy');
  const output=[];
  for(const [i,l] of lights.entries()){
    const item=entries[i];
    transform(item);
    const kind=item.isDirectionalLight?'directional':item.isAmbientLight?'ambient':item.isPointLight?'point':null;
    require(l.kind===kind,'unexpected light type');
    color(l,'color',item.color);
    set(l,'intensity',item.intensity,1);
    const cast=l.castsShadow;
    set(l,'castsShadow',item.castShadow,false);
    if(kind==='directional'){
      transform(item.target);
      const initial=new Vector3(...l.direction).normalize().negate().multiplyScalar(5);
      if(cast)initial.multiplyScalar(Math.max(1,(l.shadowExtent??8)/5));
      if(!item.position.equals(initial) || !item.target.position.equals(zero))
        l.direction=item.target.position.clone().sub(item.position).toArray();
      if(!item.castShadow)delete l.shadowExtent;
      else set(l,'shadowExtent',item.shadow.camera.top,8);
    }else if(kind==='point'){
      vector(l,'position',item.position,new Vector3(0,3,0));
      set(l,'distance',item.distance,0);
      set(l,'decay',item.decay,2);
    }
    if(group.visible && item.visible && item.layers.test(camera.layers))output.push(l);
  }
  return output;
}

// Constructor parameters alone are stale after editing vertices. Check
// against the corresponding analytic primitive, caching its immutable buffers
// per geometry so subsequent captures need no geometry reconstruction.
const templates=new WeakMap();
function same(a,b){
  if(a?.length!==b.length)return false;
  for(let i=0;i<b.length;i++)if(a[i]!==b[i])return false;
  return true;
}
function primitive(g,authored){
  const p=g.parameters;
  require(p && g.index && !Object.keys(g.morphAttributes).length &&
    g.drawRange.start===0 && g.drawRange.count===Infinity,'expected an entire indexed primitive');
  let result, make;
  if(g.type==='BoxGeometry'){
    result={kind:'box',width:p.width,height:p.height,depth:p.depth};
    make=()=>new BoxGeometry(p.width,p.height,p.depth,p.widthSegments,p.heightSegments,p.depthSegments);
  }else if(g.type==='SphereGeometry' && p.phiStart===0 && p.thetaStart===0 &&
      p.phiLength===2*Math.PI && p.thetaLength===Math.PI){
    result={kind:'sphere',radius:p.radius};
    make=()=>new SphereGeometry(p.radius,p.widthSegments,p.heightSegments);
  }else if(g.type==='CylinderGeometry' && p.radiusTop===p.radiusBottom && !p.openEnded &&
      p.thetaStart===0 && p.thetaLength===2*Math.PI){
    result={kind:'cylinder',radius:p.radiusTop,height:p.height};
    make=()=>new CylinderGeometry(p.radiusTop,p.radiusBottom,p.height,p.radialSegments,p.heightSegments);
  }else if(g.type==='CapsuleGeometry'){
    result={kind:'capsule',radius:p.radius,halfHeight:p.height/2};
    make=()=>new CapsuleGeometry(p.radius,p.height,p.capSegments,p.radialSegments,p.heightSegments);
  }else if(g.type==='PlaneGeometry'){
    const quad=authored==='quad';
    result=quad ? {kind:'quad',width:p.width,height:p.height} : {kind:'plane',width:p.width,depth:p.height};
    make=()=>{
      const geometry=new PlaneGeometry(p.width,p.height,p.widthSegments,p.heightSegments);
      return quad ? geometry : geometry.rotateX(-Math.PI/2);
    };
  }else throw new TypeError('Optics capture: unsupported primitive '+g.type);
  let entry=templates.get(g);
  if(entry?.kind!==result.kind){
    require(Object.entries(p).every(([k,v])=>!k.endsWith('Segments') ||
      Number.isInteger(v) && v>0 && v<=256),'unsupported primitive segmentation');
    entry={kind:result.kind,ref:make()};
    templates.set(g,entry);
  }
  const {ref}=entry;
  require(ref.type===g.type && Object.keys(ref.parameters).every(k=>p[k]===ref.parameters[k]) &&
    same(g.attributes.position?.array,ref.attributes.position.array) &&
    same(g.attributes.normal?.array,ref.attributes.normal.array) && same(g.index.array,ref.index.array),
    'modified geometry buffers or dimensions');
  return result;
}

function surface(m,authored){
  require(m?.isMeshPhysicalMaterial && !m.transparent && m.opacity===1 && !m.alphaTest &&
    !m.alphaHash && !m.wireframe && !m.vertexColors && !m.flatShading && !m.clippingPlanes &&
    !m.clearcoat && !m.sheen && !m.iridescence && !m.anisotropy && !m.dispersion && !m.diffuseRoughness &&
    m.specularIntensity===1 && m.specularColor.equals(new Color(0xffffff)) &&
    changesOf(m)===MeshPhysicalMaterial.prototype.onBeforeCompile &&
    m.onBeforeRender===MeshPhysicalMaterial.prototype.onBeforeRender &&
    (m.side===FrontSide || m.side===DoubleSide) && !Object.values(m).some(v=>v?.isTexture),
    'unsupported physical material, map or blend');
  const out={...authored};
  color(out,'baseColor',m.color);
  color(out,'emissive',m.emissive,'#000');
  set(out,'emissiveIntensity',m.emissiveIntensity,1);
  set(out,'metallic',m.metalness,0);
  set(out,'roughness',m.roughness,.65);
  set(out,'ior',m.ior,1.5);
  set(out,'doubleSided',m.side===DoubleSide,false);
  set(out,'transmission',m.transmission,0);
  if(m.transmission>0)set(out,'thickness',m.thickness,0);
  else delete out.thickness;
  if(m.transmission>0 && m.attenuationDistance!==Infinity){
    out.attenuationDistance=m.attenuationDistance;
    color(out,'attenuationColor',m.attenuationColor,'#fff',true);
    out.attenuationColor??='#fff';
  }else{
    delete out.attenuationColor;
    delete out.attenuationDistance;
  }
  return out;
}

function captureMaterials(doc){
  const authored=new Map((doc.materials??[]).map(m=>[m.id,m]));
  for(const m of authored.values())require(!m.baseColorTexture && (m.opacity??1)===1 &&
    (m.alphaCutoff??0)===0,'unsupported texture or alpha');
  const owners=new Map(),ids=new Set(authored.keys()),fallback={baseColor:'#b8c6df'};
  let next=1;
  return (node,m)=>{
    const original=authored.get(node.material)??fallback;
    const instances=owners.get(original)??new Map();
    owners.set(original,instances);
    if(!instances.has(m)){
      const out=surface(m,original);
      if(original===fallback && out.baseColor===fallback.baseColor && Object.keys(out).length===1)return;
      // A live edit can split one shared material into several instances.
      if(!out.id || instances.size){
        do {out.id='optics-'+next++;} while(ids.has(out.id));
        ids.add(out.id);
        (doc.materials??=[]).push(out);
      }else doc.materials[doc.materials.indexOf(original)]=out;
      instances.set(m,out.id);
    }
    node.material=instances.get(m);
  };
}

/** Snapshot a buildSceneV2 primitive graph for the optical renderer. */
export function captureOpticsScene({scene,camera,objects,target},source){
  const doc=validateSceneV2(detached(source,'scene'));
  require(!Object.values(doc).includes(null) &&
    !doc.textures?.length && !scene.parent && !scene.background && !scene.environment &&
    !scene.fog && !scene.overrideMaterial,'unsupported scene effects');
  root(scene);
  const groups=scene.children.filter(o=>o.isGroup);
  require(groups.length===1 && scene.children.length===doc.nodes.length+1 && objects.size===doc.nodes.length,
    'unexpected scene hierarchy or disposed view');
  const view=cameraView(camera,target,doc.camera);
  if(doc.camera || Object.keys(view).length)doc.camera=view;
  const lights=illumination(groups[0],doc.lights??structuredClone(defaults),camera);
  if(doc.lights || JSON.stringify(lights)!==JSON.stringify(defaults))doc.lights=lights;
  const assign=captureMaterials(doc);
  for(const node of doc.nodes){
    const o=objects.get(node.id);
    require(!node.parent && node.primitive && ['sphere','box','cylinder','capsule','plane','quad'].includes(node.primitive.kind) &&
      o?.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.parent===scene && o.name===node.id &&
      !o.children.length && o.onBeforeRender===Mesh.prototype.onBeforeRender,'expected root primitive '+node.id);
    transform(o);
    const p=primitive(o.geometry,node.primitive.kind);
    if(p.kind!==node.primitive.kind)node.primitive=p;
    else for(const [k,v] of Object.entries(p))set(node.primitive,k,v,k==='radius' || k==='halfHeight' ? .5 : 1);
    vector(node,'position',o.position);
    const scale=Array.isArray(node.scale)?new Vector3(...node.scale):new Vector3().setScalar(node.scale??1);
    if(!o.scale.equals(scale))node.scale=o.scale.toArray();
    const q=node.quaternion?new Quaternion(...node.quaternion).normalize():
      new Quaternion().setFromEuler(new Euler(...(node.rotation??[0,0,0]).map(a=>a*(Math.PI/180)),'XYZ'));
    if(!o.quaternion.equals(q)){
      delete node.rotation;
      node.quaternion=o.quaternion.toArray();
    }
    assign(node,o.material);
    require((p.kind!=='plane' && p.kind!=='quad') || o.material.transmission===0,'transmission needs a closed solid');
    set(node,'visible',scene.visible && o.visible && o.material.visible && o.layers.test(camera.layers),true);
    set(node,'castsShadow',o.castShadow,false);
    set(node,'receivesShadow',o.receiveShadow,false);
  }
  return validateSceneV2(doc);
}
