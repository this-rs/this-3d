import {AmbientLight,BufferAttribute,BufferGeometry,DirectionalLight,Mesh,MeshLambertMaterial,
  OrthographicCamera,Scene,WebGLRenderer} from 'three';

const dimensions=[640,420],side=17;
const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const key=(x,z)=>x+','+z;
const capacities=[side*side*3,side*side*3,side*side*2,(side-1)**2*6];
function payload(asset,channel){
  const view=channel===0?asset.geometry.attributes.position.array:
    channel===1?asset.geometry.attributes.normal.array:
    channel===2?asset.geometry.attributes.uv.array:asset.geometry.index.array;
  return view;
}
function compareSeams(entries){
  let pairs=0;
  const bits=(a,c)=>new Uint32Array(payload(a,c).buffer);
  for(const {x,z,mesh} of entries.values())for(const [dx,dz] of [[1,0],[0,1]]){
    const neighbor=entries.get(key(x+dx,z+dz));
    if(!neighbor)continue;
    for(const [channel,components] of [[0,3],[1,3],[2,2]]){
      const a=bits(mesh,channel),b=bits(neighbor.mesh,channel);
      for(let i=0;i<side;i++){
        const ia=dx?i*side+side-1:(side-1)*side+i;
        const ib=dx?i*side:i;
        for(let j=0;j<components;j++)if(a[ia*components+j]!==b[ib*components+j])
          throw new Error('Transferred seam differs at '+key(x,z)+' channel '+channel);
      }
    }
    pairs+=side;
  }
  return pairs;
}

async function run(){
  const {instance:{exports:terrain}}=await WebAssembly.instantiateStreaming(fetch('/terrain.wasm'));
  const renderer=new WebGLRenderer({canvas,antialias:false});
  renderer.setSize(...dimensions,false);renderer.setClearColor(0x101827);
  const scene=new Scene(),camera=new OrthographicCamera(-62,62,46,-46,.1,220);
  camera.position.set(19,85,63);camera.lookAt(0,0,8);
  scene.add(new AmbientLight(0xffffff,1.8));
  const direct=new DirectionalLight(0xffffff,1.8);direct.position.set(-15,26,10);scene.add(direct);
  const material=[new MeshLambertMaterial({color:0x427b57}),new MeshLambertMaterial({color:0x547e5f})];
  const entries=new Map();
  const gl=renderer.getContext();
  const debug=gl.getExtension('WEBGL_debug_renderer_info');
  let disposed=0;
  function retire({mesh}){
    scene.remove(mesh);
    mesh.geometry.dispose();
  }
  function frame(){
    renderer.render(scene,camera);
    const rgba=new Uint8Array(dimensions[0]*dimensions[1]*4);
    gl.readPixels(0,0,...dimensions,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    let colored=0,pixelDigest=2166136261;
    for(let i=0;i<rgba.length;i+=4){
      if(rgba[i]!==16||rgba[i+1]!==24||rgba[i+2]!==39)colored++;
      pixelDigest=Math.imul(pixelDigest^(rgba[i]<<16|rgba[i+1]<<8|rgba[i+2]),16777619)>>>0;
    }
    return {rgba,report:{colored,pixelDigest,draws:renderer.info.render.calls,
      triangles:renderer.info.render.triangles,geometries:renderer.info.memory.geometries}};
  }
  function sync(){
    const next=new Set(),retained=[],fresh=[];
    let copiedBytes=0;
    for(let i=0;i<terrain.terrain_count();i++){
      const x=terrain.terrain_coord(i,0),z=terrain.terrain_coord(i,1),id=key(x,z);
      const offsets=capacities.map((_,c)=>terrain.terrain_ptr(i,c)>>>0);
      next.add(id);
      const held=entries.get(id);
      if(held){
        if(!offsets.every((p,j)=>p===held.offsets[j]))throw new Error('Rust replaced a reused chunk');
        retained.push(id);continue;
      }
      const bytes=terrain.memory.buffer;
      const arrays=capacities.map((len,c)=>{
        if(!offsets[c]||terrain.terrain_items(i,c)!==len)throw new Error('Invalid terrain array shape');
        // A copy, not a view retained across memory growth or a cache update.
        const ArrayType=c===3?Uint32Array:Float32Array;
        const source=new ArrayType(bytes,offsets[c],len);
        const owned=source.slice();
        copiedBytes+=owned.byteLength;
        return owned;
      });
      if(arrays.some(array=>array.buffer===bytes))throw new Error('Expected independent host-owned arrays');
      const positions=arrays[0],last=(side*side-1)*3;
      if(positions[0]!==x*(side-1)||positions[2]!==z*(side-1)||
          positions[last]!==(x+1)*(side-1)||positions[last+2]!==(z+1)*(side-1))
        throw new Error('Transferred coordinates do not match chunk '+id);
      const geometry=new BufferGeometry();
      geometry.setAttribute('position',new BufferAttribute(arrays[0],3));
      geometry.setAttribute('normal',new BufferAttribute(arrays[1],3));
      geometry.setAttribute('uv',new BufferAttribute(arrays[2],2));
      geometry.setIndex(new BufferAttribute(arrays[3],1));
      geometry.addEventListener('dispose',()=>disposed++);
      const mesh=new Mesh(geometry,material[(x+z)&1]);scene.add(mesh);
      entries.set(id,{x,z,mesh,offsets});
      fresh.push(id);
    }
    for(const [id,entry] of entries)if(!next.has(id)){retire(entry);entries.delete(id);}
    return {retained,fresh,copiedBytes};
  }
  const snapshots=[];
  try{
    const blank=frame();
    const equalPixels=(a,b)=>a.length===b.length&&a.every((byte,i)=>byte===b[i]);
    let expanded,unchangedAfterDenial,exactBlankAfterClear;
    for(const [phase,name] of ['cold','expand','denied','shrink','clear'].entries()){
      const prior=terrain.terrain_samples();
      const status=terrain.terrain_apply(phase);
      const transfer=sync();
      let cpuBytes=0;
      for(const {mesh} of entries.values())for(let c=0;c<capacities.length;c++)cpuBytes+=payload(mesh,c).byteLength;
      const drawn=frame();
      if(name==='expand')expanded=drawn.rgba;
      if(name==='denied')unchangedAfterDenial=equalPixels(expanded,drawn.rgba);
      if(name==='clear')exactBlankAfterClear=equalPixels(blank.rgba,drawn.rgba);
      snapshots.push({name,status,transfer,cpuBytes,cacheBytes:terrain.terrain_resident_bytes(),
        samples:terrain.terrain_samples()-prior,added:terrain.terrain_added(),removed:terrain.terrain_removed(),
        count:entries.size,disposed,seamComparisons:compareSeams(entries),frame:drawn.report});
    }
    const result={renderer:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null,
      blank:blank.report,snapshots,unchangedAfterDenial,exactBlankAfterClear};
    status.textContent=JSON.stringify(result,null,2);return result;
  }finally{
    for(const entry of entries.values())retire(entry);
    for(const m of material)m.dispose();
    renderer.dispose();
  }
}
window.terrainUnion={run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
