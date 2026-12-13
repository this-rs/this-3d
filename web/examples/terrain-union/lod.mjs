import {BufferAttribute,BufferGeometry,Mesh,MeshBasicMaterial,Matrix4,OrthographicCamera,Raycaster,Scene,Vector3,WebGLRenderer} from 'three';
import {copyChunk,openTerrain} from './buffers.mjs';
import {collisionMesh} from './seam.mjs';

const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const width=480,height=320;
const compare=new URLSearchParams(location.search).has('leptos');
const host=document.querySelector('#leptos-terrain');
async function run(){
  const wasm=await openTerrain();
  if(wasm.terrain_apply(6)!==0||wasm.terrain_count()!==2)throw new Error('Expected LOD fixtures');
  const scene=new Scene(),camera=new OrthographicCamera(-1,1,1,-1,.1,120);
  const renderer=new WebGLRenderer({canvas,antialias:false});renderer.setSize(width,height,false);
  renderer.setClearColor(0x000000);
  const gl=renderer.getContext();
  const tiles=[],chunks=[];
  let leptos,physics,result;
  try{
    if(compare){
      const {default:init,TerrainRasterView}=await import('/build/leptos/scene.js');
      await init();
      leptos=new TerrainRasterView(host);
    }
    for(let i=0;i<2;i++){
      const x=wasm.terrain_coord(i,0),z=wasm.terrain_coord(i,1);
      const [p,n,uv,fine]=copyChunk(wasm,i,x,z);
      chunks.push([p,n,uv,fine]);
      const offset=wasm.terrain_lod_indices(i)>>>0,count=wasm.terrain_lod_count(i);
      if(!offset||count!==648)throw new Error('Invalid coarse fixture');
      const coarse=new Uint32Array(wasm.memory.buffer,offset,count).slice();
      const mesh=new Mesh(new BufferGeometry(),new MeshBasicMaterial({color:compare?(i===0?0xff0000:0x00ff00):0xffffff}));
      leptos?.add_tile(p,fine,coarse);
      mesh.geometry.setAttribute('position',new BufferAttribute(p,3));
      mesh.geometry.setAttribute('normal',new BufferAttribute(n,3));
      mesh.geometry.setAttribute('uv',new BufferAttribute(uv,2));
      scene.add(mesh);
      tiles.push({mesh,fine:new BufferAttribute(fine,1),coarse:new BufferAttribute(coarse,1),
        error:wasm.terrain_lod_error(i),vertexBytes:p.byteLength+n.byteLength+uv.byteLength,choice:0});
    }
    const ray=new Raycaster(),down=new Vector3(0,-1,0),origin=new Vector3();
    function probe(tile,index,x,z){
      tile.mesh.geometry.setIndex(index);
      ray.set(origin.set(x,40,z),down);
      return ray.intersectObject(tile.mesh,false)[0]?.point.y;
    }
    const geometry=tiles.map((tile,i)=>{
      let measured=0,probes=0;
      for(let z=.25;z<16;z+=.75)for(let x=.25;x<16;x+=.75){
        const px=x+i*16, fine=probe(tile,tile.fine,px,z), coarse=probe(tile,tile.coarse,px,z);
        if(!Number.isFinite(fine)||!Number.isFinite(coarse))throw new Error('Uncovered geometric probe');
        measured=Math.max(measured,Math.abs(fine-coarse));probes++;
      }
      return {measured,probes,bound:tile.error,vertexBytes:tile.vertexBytes,
        fineIndexBytes:tile.fine.array.byteLength,coarseIndexBytes:tile.coarse.array.byteLength};
    });
    function frame(){
      const start=performance.now();
      renderer.render(scene,camera);
      const drawSubmissionMs=performance.now()-start;
      const rgba=new Uint8Array(width*height*4);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      return {rgba,drawSubmissionMs,draws:renderer.info.render.calls,triangles:renderer.info.render.triangles};
    }
    const flyover=[], collider=[];
    const matrix=new Matrix4();
    const id=(rgba,p)=>rgba[p]>0?1:rgba[p+1]>0?2:0;
    const points=[15,15.999,16,16.001,17].map(x=>[x,8]);
    function physical(){return points.map(([x,z])=>physics.footContact('unbound',x,z,40)?.height??null);}
    if(compare){
      const {PhysicsWorld}=await import('@this-rs/3d/physics');
      physics=await PhysicsWorld.create({terrain:collisionMesh(chunks),groundHeight:()=>0});
      physics.refreshQueries();
      const visual=points.map(([x,z])=>probe(tiles[x<16?0:1],tiles[x<16?0:1].fine,x,z));
      collider.push({visual,fixed:physical()});
    }
    function raster(three,choices,taps){
      const clip=Float32Array.from(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).elements);
      const triangles=leptos.draw(clip,Uint8Array.from(choices));
      const rgba=leptos.pixels();
      let missing=0, extra=0, differentTile=0, lit=0;
      for(let p=0;p<rgba.length;p+=4){
        const a=id(three.rgba,p),b=id(rgba,p);
        if(b)lit++;
        if(a&&!b)missing++;
        else if(b&&!a)extra++;
        else if(a!==b)differentTile++;
      }
      return {triangles,missing,extra,differentTile,lit,picks:taps.map(p=>[id(three.rgba,p),id(rgba,p)])};
    }
    for(const [span,x,z] of [[10,15.75,7.5],[20,16,8],[16,16.25,8.5],[12,16,9],[22,15.9,8.1]]){
      const half=span/2;
      Object.assign(camera,{left:-half*width/height,right:half*width/height,top:half,bottom:-half});
      camera.position.set(x,45,z+5);camera.lookAt(x,3,z);camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
      const taps=compare?[14,18].map((px,i)=>{
        const y=probe(tiles[i],tiles[i].fine,px,8);
        const point=new Vector3(px,y,8).project(camera);
        return (Math.floor((point.y+1)*height/2)*width+Math.floor((point.x+1)*width/2))*4;
      }):[];
      for(const tile of tiles)tile.mesh.geometry.setIndex(tile.fine);
      const full=frame();
      for(const [i,tile] of tiles.entries()){
        tile.choice=wasm.terrain_lod_select(i,height/span,tile.choice);
        if(tile.choice>1)throw new Error('Rust rejected projected error configuration');
        tile.mesh.geometry.setIndex(tile.choice===0?tile.fine:tile.coarse);
      }
      const lod=frame();
      let holes=0,terrainPixels=0;
      for(let p=0;p<full.rgba.length;p+=4)if(id(full.rgba,p)){
        terrainPixels++;
        if(id(lod.rgba,p)===0)holes++;
      }
      const {rgba:_full,...fullStats}=full,{rgba:_lod,...lodStats}=lod;
      const choice=tiles.map(t=>t.choice);
      const iso=compare?{full:raster(full,[0,0],taps),lod:raster(lod,choice,taps)}:undefined;
      if(compare)collider.push({span,fixed:physical()});
      flyover.push({span,choice,full:fullStats,lod:lodStats,holes,terrainPixels,iso});
    }
    const sourceReleased=wasm.terrain_apply(4)===0&&wasm.terrain_resident_bytes()===0;
    result={geometry,flyover,sourceReleased,verticesRetained:tiles.every(t=>t.mesh.geometry.attributes.position.count===289)};
    if(compare)result.collider=collider;
  }finally{
    try{leptos?.free();}finally{
      physics?.dispose();
      for(const t of tiles){t.mesh.geometry.dispose();t.mesh.material.dispose();}
      renderer.dispose();
    }
  }
  if(compare)result.unmounted=host.childElementCount===0;
  status.textContent=JSON.stringify(result,null,2);return result;
}
window.terrainLod={run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
