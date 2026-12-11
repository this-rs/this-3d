import {
  AmbientLight, BufferGeometry, Color, DataTexture, DirectionalLight, DoubleSide,
  Float32BufferAttribute, Group, Mesh, MeshPhysicalMaterial, NearestFilter, OrthographicCamera,
  PerspectiveCamera, PointLight, SRGBColorSpace, Scene, Uint32BufferAttribute, Vector3, WebGLRenderer,
} from 'three';

const keys = s => new Set(s.split(' '));
const require = (ok, path, detail) => {if (!ok) throw new TypeError(path + ': ' + detail)};
const record = (v, allowed, p) => {
  require(v !== null && typeof v === 'object' && !Array.isArray(v), p, 'expected object');
  require(Object.keys(v).every(k => allowed.has(k)), p, 'unsupported field');
};
const num = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const vec = (v, size, min, max) => Array.isArray(v) && v.length === size &&
  Array.from(v).every(n => num(n, min,max));
const list = (v, n, p) => {
  require(Array.isArray(v) && v.length <= n, p, 'expected at most ' + n + ' entries');
  return Array.from(v);
};
const id = (v, p) => require(typeof v === 'string' && v.length <= 64 && /^[a-z0-9]+([-.][a-z0-9]+)*$/.test(v), p, 'invalid id');
const field = (v, check, path) => {if (v !== undefined) require(check(v), path, 'invalid value')};
const addId = (map, row, p) => {id(row.id,p);require(!map.has(row.id),p,'duplicate id');map.set(row.id,row)};
const isBool = v => typeof v === 'boolean';
const isColor = v => (typeof v === 'string' && /^#?(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(v)) || vec(v,3,0,1);
const toColor = v => Array.isArray(v) ? new Color(...v) : new Color(v?.startsWith('#') ? v : '#' + (v ?? 'ffffff'));
const tuple = v => new Vector3(...v);
const DEG = Math.PI / 180;
const UNIT = ['metallic','roughness','opacity','alphaCutoff'];

// A strict, network-free subset of PO's scene3d v2. Unsupported forms fail
// explicitly; callers can add a separate asset policy instead of loading URLs.
export function validateSceneV2(scene) {
  record(scene,keys('version title caption camera lights materials textures nodes'),'scene');
  require(scene.version === '2','version','expected 2');
  field(scene.title,v => typeof v === 'string' && v.length <= 120,'title');
  field(scene.caption,v => typeof v === 'string' && v.length <= 300,'caption');
  const textures = new Map(), materials = new Map(), nodes = new Map();
  for (const t of list(scene.textures ?? [],16,'textures')) {
    record(t,keys('id kind procedural'),'texture');
    require(t.kind === 'procedural','texture.kind','only local procedural textures are supported');
    record(t.procedural,keys('type color colorA colorB scale'),'texture.procedural');
    const q=t.procedural;
    require(['solid','checker','gradient'].includes(q.type),'texture.type','unsupported procedural type');
    for (const k of ['color','colorA','colorB']) field(q[k],isColor,'texture.'+k);
    field(q.scale,v=>Number.isInteger(v)&&num(v,1,64),'texture.scale');
    addId(textures,t,'texture.id');
  }
  for (const m of list(scene.materials ?? [],64,'materials')) {
    record(m,keys('id baseColor metallic roughness opacity alphaCutoff emissive emissiveIntensity ior doubleSided baseColorTexture'),'material');
    for(const k of UNIT) field(m[k],v=>num(v,0,1),'material.'+k);
    for(const k of ['baseColor','emissive']) field(m[k],isColor,'material.'+k);
    field(m.emissiveIntensity,v=>num(v,0,64),'material.emissiveIntensity');
    field(m.ior,v=>num(v,1,2.333),'material.ior');
    field(m.doubleSided,isBool,'material.doubleSided');
    field(m.baseColorTexture,v=>textures.has(v),'material.baseColorTexture');
    addId(materials,m,'material.id');
  }
  let total=0;
  const sourceNodes=list(scene.nodes,256,'nodes');
  require(sourceNodes.length>0,'nodes','expected at least one node');
  for(const n of sourceNodes){
    record(n,keys('id parent position rotation quaternion scale mesh material visible castsShadow receivesShadow'),'node');
    for(const k of ['visible','castsShadow','receivesShadow']) field(n[k],isBool,'node.'+k);
    field(n.parent,v=>typeof v==='string','node.parent');
    field(n.position,v=>vec(v,3,-1000,1000),'node.position');
    field(n.rotation,v=>vec(v,3,-360,360),'node.rotation');
    field(n.quaternion,v=>vec(v,4,-1,1)&&Math.abs(Math.hypot(...v)-1)<=1e-4,'node.quaternion');
    require(n.rotation===undefined||n.quaternion===undefined,'node','rotation and quaternion are exclusive');
    field(n.scale,v=>num(v,0.0001,100)||vec(v,3,0.0001,100),'node.scale');
    field(n.material,v=>materials.has(v),'node.material');
    const m=n.mesh;
    record(m,keys('positions normals uvs indices winding material'),'node.mesh');
    const positions=list(m.positions,196608,'mesh.positions'), count=positions.length/3;
    require(count>=3&&Number.isInteger(count)&&positions.every(v=>num(v,-1000,1000)),'mesh.positions','expected finite xyz tuples');
    const ix=list(m.indices,393216,'mesh.indices');
    require(ix.length>=3&&ix.length%3===0&&ix.every(v=>Number.isInteger(v)&&v>=0&&v<count),'mesh.indices','expected triangle indices within bounds');
    total+=positions.length+ix.length;
    require(total<=900000,'scene','mesh budget exceeded');
    field(m.normals,v=>vec(v,positions.length,-1,1),'mesh.normals');
    field(m.uvs,v=>vec(v,count*2,-64,64),'mesh.uvs');
    field(m.winding,v=>v==='cw'||v==='ccw','mesh.winding');
    field(m.material,v=>materials.has(v),'mesh.material');
    const material=materials.get(n.material??m.material);
    require(!material?.baseColorTexture||m.uvs!==undefined,'mesh.uvs','required for textured material');
    addId(nodes,n,'node.id');
  }
  for(const n of nodes.values()){
    const seen=new Set([n.id]);let parent=n.parent;
    while(parent!==undefined){
      require(nodes.has(parent)&&!seen.has(parent)&&seen.size<=32,'node.parent','unknown parent, cycle, or excessive depth');
      seen.add(parent);parent=nodes.get(parent).parent;
    }
  }
  if(scene.camera!==undefined){
    const c=scene.camera;
    record(c,keys('kind position target up fov near far left right bottom top zoom'),'camera');
    require(['perspective','orthographic'].includes(c.kind??'perspective'),'camera.kind','unsupported camera');
    for(const k of ['position','target','up']) field(c[k],v=>vec(v,3,-1000,1000),'camera.'+k);
    const direction=tuple(c.target??[0,0,0]).sub(tuple(c.position??[4,3,6]));
    require(direction.cross(tuple(c.up??[0,1,0])).lengthSq()>1e-12,'camera','degenerate camera direction/up');
    field(c.near,v=>num(v,0.001,10000),'camera.near');
    field(c.far,v=>num(v,0.002,100000),'camera.far');
    require((c.far??100)>(c.near??0.1),'camera','far must exceed near');
    if(c.kind==='orthographic'){
      for(const k of ['left','right','bottom','top']) field(c[k],v=>num(v,-1000,1000),'camera.'+k);
      field(c.zoom,v=>num(v,0.01,1000),'camera.zoom');
      require(c.fov===undefined&&(c.left??-3)<(c.right??3)&&(c.bottom??-3)<(c.top??3),'camera','invalid orthographic camera');
    }else{
      field(c.fov,v=>num(v,1,120),'camera.fov');
      require(['left','right','top','bottom','zoom'].every(k=>c[k]===undefined),'camera','unexpected perspective bounds');
    }
  }
  for(const l of list(scene.lights??[],16,'lights')){
    record(l,keys('kind color intensity direction position distance decay'),'light');
    require(['ambient','directional','point'].includes(l.kind),'light.kind','unsupported light');
    field(l.color,isColor,'light.color');
    field(l.intensity,v=>num(v,0,100),'light.intensity');
    if(l.kind==='directional')
      require(vec(l.direction,3,-1000,1000)&&Math.hypot(...l.direction)>0,'light.direction','expected nonzero direction');
    else require(l.direction===undefined,'light.direction','only directional lights use direction');
    if(l.kind==='point'){
      field(l.position,v=>vec(v,3,-1000,1000),'light.position');
      field(l.distance,v=>num(v,0,10000),'light.distance');
      field(l.decay,v=>num(v,0,4),'light.decay');
    } else require(['position','distance','decay'].every(k=>l[k]===undefined),'light','only point lights use position/distance/decay');
  }
  return scene;
}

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
