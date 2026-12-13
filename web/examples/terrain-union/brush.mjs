import {AmbientLight,BufferAttribute,BufferGeometry,DirectionalLight,Mesh,MeshLambertMaterial,
  OrthographicCamera,Raycaster,Scene,Vector3,WebGLRenderer} from 'three';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {collisionMesh,readSeam} from './seam.mjs';
import {createReplacement} from './replacement-stage.mjs';

const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const width=480,height=320,xz=[[16,2],[15.75,2],[16.25,2],[13,2]];
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
async function run(){
  const original=await readSeam(),edited=await readSeam(5); // seam.mjs checks positions, normals and UV bits
  const camera=new OrthographicCamera(-4,4,8/3,-8/3,.1,80);
  camera.position.set(16,14,12);camera.lookAt(16,3,2);
  const renderer=new WebGLRenderer({canvas,antialias:false});renderer.setSize(width,height,false);
  const gl=renderer.getContext();
  let disposed=0;
  async function prepare(points){
    const physics=await PhysicsWorld.create({terrain:collisionMesh(points),groundHeight:(x,z)=>.125*x+.25*z+.0078125*x*z+.65});
    const scene=new Scene(),meshes=[];
    try{
      physics.refreshQueries();
      for(const [p,n,uv,triangles] of points){
        const g=new BufferGeometry();
        g.setAttribute('position',new BufferAttribute(p,3));g.setAttribute('normal',new BufferAttribute(n,3));
        g.setAttribute('uv',new BufferAttribute(uv,2));g.setIndex(new BufferAttribute(triangles,1));
        g.addEventListener('dispose',()=>disposed++);
        const mesh=new Mesh(g,new MeshLambertMaterial({color:0x438054}));
        meshes.push(mesh);scene.add(mesh);
      }
      scene.add(new AmbientLight(0xffffff,1.3));
      const key=new DirectionalLight(0xffffff,3);key.position.set(14,12,-2);scene.add(key);
      return {scene,physics,meshes,tick:()=>physics.tickCount,dispose(){
        for(const m of meshes){m.geometry.dispose();m.material.dispose();}
        meshes.length=0;scene.clear();physics.dispose();
      }};
    }catch(error){for(const m of meshes){m.geometry.dispose();m.material.dispose();}physics.dispose();throw error;}
  }
  function frame(gen){
    renderer.render(gen.scene,camera);
    const bytes=new Uint8Array(width*height*4);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
    return bytes;
  }
  function rays(gen){
    const ray=new Raycaster();
    return xz.map(([x,z])=>{
      ray.set(new Vector3(x,10,z),new Vector3(0,-1,0));
      const visual=ray.intersectObjects(gen.meshes)[0]?.point.y;
      // Use the surface estimate to start the bounded contact query; terrain
      // intersection is still determined by Rapier's actual stored triangles.
      const physical=gen.physics.footContact('unbound',x,z,.75)?.height;
      return {visual:visual??null,physical:physical??null};
    });
  }
  let stage;
  try{
    stage=createReplacement(await prepare(original.chunks),()=>prepare(edited.chunks));
    const before=frame(stage.active()),beforeRays=rays(stage.active());
    await stage.stage();
    const stagedSameFrame=same(before,frame(stage.active())),stagedRays=rays(stage.active());
    const retired=stage.commit();
    const after=frame(stage.active()),afterRays=rays(stage.active());
    retired.dispose();
    const disposedAfterCommit=disposed;
    stage.close();
    let pixelsChanged=0;
    for(let i=0;i<before.length;i+=4)
      if(before[i]!==after[i]||before[i+1]!==after[i+1]||before[i+2]!==after[i+2])pixelsChanged++;
    const result={beforeRays,stagedRays,afterRays,stagedSameFrame,pixelsChanged,
      sourceReleased:[original.sourceReleased,edited.sourceReleased],disposedAfterCommit,disposed};
    status.textContent=JSON.stringify(result,null,2);return result;
  }finally{stage?.close();renderer.dispose();}
}
window.terrainBrush={run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
