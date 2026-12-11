import {
  AmbientLight, BufferGeometry, Color, DataTexture, DirectionalLight, DoubleSide,
  Float32BufferAttribute, Group, Mesh, MeshPhysicalMaterial, NearestFilter, OrthographicCamera,
  PerspectiveCamera, PointLight, SRGBColorSpace, Scene, Uint32BufferAttribute, Vector3, WebGLRenderer,
} from 'three';

import {validateSceneV2} from './scene-schema.js';
export {validateSceneV2};
const require = (ok,path,detail)=>{if(!ok)throw new TypeError(path+': '+detail)};
const num = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const toColor = v => Array.isArray(v) ? new Color(...v) : new Color(v?.startsWith('#') ? v : '#' + (v ?? 'ffffff'));
const tuple = v => new Vector3(...v);
const DEG = Math.PI / 180;
const UNIT = ['metallic','roughness','opacity','alphaCutoff'];

function proceduralTexture(spec){
  const n=128, bytes=new Uint8Array(n*n*4), scale=spec.scale??8;
  const a=toColor(spec.colorA??spec.color), b=toColor(spec.colorB??'262f42'), color=new Color();
  for(let y=0;y<n;y++) for(let x=0;x<n;x++){
    const f=spec.type==='gradient'?x/(n-1):spec.type==='checker'?(Math.floor(x*scale/n)+Math.floor(y*scale/n))%2:0;
    color.copy(a).lerp(b,f).convertLinearToSRGB();
    bytes.set([Math.round(color.r*255),Math.round(color.g*255),Math.round(color.b*255),255],4*(y*n+x));
  }
  const t=new DataTexture(bytes,n,n);
  t.colorSpace=SRGBColorSpace;t.minFilter=NearestFilter;t.magFilter=NearestFilter;t.needsUpdate=true;
  return t;
}

// Creates scene data without requiring a DOM/GPU. The caller owns disposal.
export function buildSceneV2(source){
  validateSceneV2(source);
  const scene=new Scene(), objects=new Map(), geometries=new Set();
  const fallback=new MeshPhysicalMaterial({color:0xb8c6df,roughness:.65});
  const textures=new Map((source.textures??[]).map(t=>[t.id,proceduralTexture(t.procedural)]));
  const materials=new Map((source.materials??[]).map(m=>[m.id,new MeshPhysicalMaterial({
    color:toColor(m.baseColor),metalness:m.metallic??0,roughness:m.roughness??.65,
    emissive:toColor(m.emissive??'000000'),emissiveIntensity:m.emissiveIntensity??1,ior:m.ior??1.5,
    opacity:m.opacity??1,transparent:(m.opacity??1)<1,alphaTest:m.alphaCutoff??0,
    ...(m.doubleSided?{side:DoubleSide}:{}),map:textures.get(m.baseColorTexture)??null,
  })]));
  for(const spec of source.nodes){
    const geometry=new BufferGeometry(), m=spec.mesh;
    geometry.setAttribute('position',new Float32BufferAttribute(m.positions,3));
    if(m.uvs)geometry.setAttribute('uv',new Float32BufferAttribute(m.uvs,2));
    const indices=Uint32Array.from(m.indices);
    if(m.winding==='cw') for(let i=0;i<indices.length;i+=3) [indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]];
    geometry.setIndex(new Uint32BufferAttribute(indices,1));
    if(m.normals)geometry.setAttribute('normal',new Float32BufferAttribute(m.normals,3));else geometry.computeVertexNormals();
    geometries.add(geometry);
    const mesh=new Mesh(geometry,materials.get(spec.material??m.material)??fallback);
    mesh.name=spec.id;mesh.position.fromArray(spec.position??[0,0,0]);
    if(spec.quaternion)mesh.quaternion.fromArray(spec.quaternion).normalize();
    else if(spec.rotation)mesh.rotation.set(...spec.rotation.map(x=>x*DEG),'XYZ');
    if(Array.isArray(spec.scale))mesh.scale.fromArray(spec.scale);else mesh.scale.setScalar(spec.scale??1);
    mesh.visible=spec.visible??true;mesh.castShadow=spec.castsShadow??false;mesh.receiveShadow=spec.receivesShadow??false;
    objects.set(spec.id,mesh);
  }
  for(const spec of source.nodes) (objects.get(spec.parent)??scene).add(objects.get(spec.id));
  const c=source.camera??{};
  const camera=c.kind==='orthographic'
    ?new OrthographicCamera(c.left??-3,c.right??3,c.top??3,c.bottom??-3,c.near??.1,c.far??100)
    :new PerspectiveCamera(c.fov??45,1,c.near??.1,c.far??100);
  if(c.kind==='orthographic')camera.zoom=c.zoom??1;
  camera.position.fromArray(c.position??[4,3,6]);camera.up.fromArray(c.up??[0,1,0]);camera.lookAt(tuple(c.target??[0,0,0]));
  const lamps=new Group();scene.add(lamps);
  for(const l of source.lights??[{kind:'ambient',intensity:1.6},{kind:'directional',direction:[-3,-5,-3],intensity:2}]){
    const color=toColor(l.color), intensity=l.intensity??1;
    if(l.kind==='ambient')lamps.add(new AmbientLight(color,intensity));
    if(l.kind==='point'){
      const light=new PointLight(color,intensity,l.distance??0,l.decay??2);
      light.position.fromArray(l.position??[0,3,0]);lamps.add(light);
    }
    if(l.kind==='directional'){
      const light=new DirectionalLight(color,intensity);
      light.position.copy(tuple(l.direction).normalize().negate().multiplyScalar(5));
      lamps.add(light,light.target);
    }
  }
  let disposed=false;
  return {scene,camera,objects,dispose(){
    if(disposed)return;disposed=true;
    for(const item of [...geometries,...materials.values(),fallback,...textures.values()]) item.dispose();
    objects.clear();scene.clear();
  }};
}

// Explicit rendering keeps scheduling and UI in the host, not the package.
export function mountSceneV2(canvas,source){
  const built=buildSceneV2(source);
  let renderer;
  try {renderer=new WebGLRenderer({canvas,antialias:true,alpha:false});}
  catch(error){built.dispose();throw error;}
  renderer.setClearColor(0x101827);
  let stopped=false;
  return {...built,
    resize(width,height,pixelRatio=1){
      require(!stopped,'renderer','disposed');
      require(num(width,1,4096)&&num(height,1,4096)&&num(pixelRatio,.25,2),'viewport','unsupported size');
      renderer.setPixelRatio(pixelRatio);renderer.setSize(width,height,false);
      if(built.camera.isPerspectiveCamera)built.camera.aspect=width/height;
      else {
        const c=source.camera??{}, center=((c.left??-3)+(c.right??3))/2;
        const span=Math.max(((c.right??3)-(c.left??-3))/2,((c.top??3)-(c.bottom??-3))*width/height/2);
        built.camera.left=center-span;built.camera.right=center+span;
        const mid=((c.top??3)+(c.bottom??-3))/2, half=span*height/width;
        built.camera.bottom=mid-half;built.camera.top=mid+half;
      }
      built.camera.updateProjectionMatrix();
    },
    render(){require(!stopped,'renderer','disposed');renderer.render(built.scene,built.camera);},
    dispose(){if(stopped)return;stopped=true;renderer.dispose();built.dispose();},
  };
}
