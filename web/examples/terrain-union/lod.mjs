import {BufferAttribute,BufferGeometry,Mesh,MeshBasicMaterial,OrthographicCamera,Raycaster,Scene,Vector3,WebGLRenderer} from 'three';
import {copyChunk,openTerrain} from './buffers.mjs';

const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const width=480,height=320;
async function run(){
  const wasm=await openTerrain();
  if(wasm.terrain_apply(6)!==0||wasm.terrain_count()!==2)throw new Error('Expected LOD fixtures');
  const scene=new Scene(),camera=new OrthographicCamera(-1,1,1,-1,.1,120);
  const renderer=new WebGLRenderer({canvas,antialias:false});renderer.setSize(width,height,false);
  renderer.setClearColor(0x000000);
  const gl=renderer.getContext();
  const material=new MeshBasicMaterial({color:0xffffff});
  const tiles=[];
  try{
    for(let i=0;i<2;i++){
      const x=wasm.terrain_coord(i,0),z=wasm.terrain_coord(i,1);
      const [p,n,uv,fine]=copyChunk(wasm,i,x,z);
      const offset=wasm.terrain_lod_indices(i)>>>0,count=wasm.terrain_lod_count(i);
      if(!offset||count!==648)throw new Error('Invalid coarse fixture');
      const coarse=new Uint32Array(wasm.memory.buffer,offset,count).slice();
      const mesh=new Mesh(new BufferGeometry(),material);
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
    const flyover=[];
    for(const [span,x,z] of [[10,15.75,7.5],[20,16,8],[16,16.25,8.5],[12,16,9],[22,15.9,8.1]]){
      const half=span/2;
      Object.assign(camera,{left:-half*width/height,right:half*width/height,top:half,bottom:-half});
      camera.position.set(x,45,z+5);camera.lookAt(x,3,z);camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
      for(const tile of tiles)tile.mesh.geometry.setIndex(tile.fine);
      const full=frame();
      for(const [i,tile] of tiles.entries()){
        tile.choice=wasm.terrain_lod_select(i,height/span,tile.choice);
        if(tile.choice>1)throw new Error('Rust rejected projected error configuration');
        tile.mesh.geometry.setIndex(tile.choice===0?tile.fine:tile.coarse);
      }
      const lod=frame();
      let holes=0,terrainPixels=0;
      for(let p=0;p<full.rgba.length;p+=4)if(full.rgba[p]>0){
        terrainPixels++;
        if(lod.rgba[p]===0)holes++;
      }
      const {rgba:_full,...fullStats}=full,{rgba:_lod,...lodStats}=lod;
      flyover.push({span,choice:tiles.map(t=>t.choice),full:fullStats,lod:lodStats,holes,terrainPixels});
    }
    const sourceReleased=wasm.terrain_apply(4)===0&&wasm.terrain_resident_bytes()===0;
    const result={geometry,flyover,sourceReleased,verticesRetained:tiles.every(t=>t.mesh.geometry.attributes.position.count===289)};
    status.textContent=JSON.stringify(result,null,2);return result;
  }finally{for(const t of tiles)t.mesh.geometry.dispose();material.dispose();renderer.dispose();}
}
window.terrainLod={run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
