import {AmbientLight,BufferAttribute,BufferGeometry,DirectionalLight,Mesh,MeshBasicMaterial,MeshLambertMaterial,
  OrthographicCamera,Raycaster,Scene,SphereGeometry,Vector3,WebGLRenderer} from 'three';
import {PhysicsWorld,advanceFrame} from '@this-rs/3d/physics';
import {collisionMesh,readSeam} from './seam.mjs';

const dimensions=[480,320],lane=1.25,seam=16,radius=.25;
const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const height=(x,z)=>.125*x+.25*z+.0078125*x*z;

async function run(){
  const {chunks,bytes,sourceReleased}=await readSeam();
  const [left]=chunks;
  const renderer=new WebGLRenderer({canvas,antialias:false});renderer.setSize(...dimensions,false);
  renderer.setClearColor(0x101827);
  const scene=new Scene(),camera=new OrthographicCamera(-4,4,8/3,-8/3,.1,80);
  camera.position.set(16,14,12);camera.lookAt(16,2.4,lane);
  scene.add(new AmbientLight(0xffffff,1.5));
  const direct=new DirectionalLight(0xffffff,2);direct.position.set(5,20,10);scene.add(direct);
  const ground=chunks.map(([p,n,uv,triangles],i)=>{
    const g=new BufferGeometry();
    g.setAttribute('position',new BufferAttribute(p,3));g.setAttribute('normal',new BufferAttribute(n,3));
    g.setAttribute('uv',new BufferAttribute(uv,2));g.setIndex(new BufferAttribute(triangles,1));
    const mesh=new Mesh(g,new MeshLambertMaterial({color:i?0x527c64:0x438054}));
    scene.add(mesh);return mesh;
  });
  const marker=new Mesh(new SphereGeometry(.23,16,12),new MeshBasicMaterial({color:0xff3020}));
  scene.add(marker);
  const gl=renderer.getContext();
  const ray=new Raycaster();
  function visualHit(x,z){
    ray.set(new Vector3(x,10,z),new Vector3(0,-1,0));
    const hits=ray.intersectObjects(ground,false);
    return hits.length?hits[0].point.y:null;
  }
  function frame(position){
    marker.position.set(position.x,position.y,position.z);
    renderer.render(scene,camera);
    const rgba=new Uint8Array(dimensions[0]*dimensions[1]*4);
    gl.readPixels(0,0,...dimensions,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    let red=0,weighted=0,terrainPixels=0;
    for(let i=0;i<rgba.length;i+=4){
      if(rgba[i]>200&&rgba[i+1]<80&&rgba[i+2]<80){red++;weighted+=(i/4)%dimensions[0];}
      if(rgba[i+1]>rgba[i]+18&&rgba[i+1]>rgba[i+2]+9)terrainPixels++;
    }
    return {rgba,stats:{red,centroid:red?weighted/red:null,terrainPixels,draws:renderer.info.render.calls}};
  }
  const worlds=[];
  try{
    async function open(chunks){
      const world=await PhysicsWorld.create({terrain:collisionMesh(chunks),groundHeight:height});
      worlds.push(world);
      const x=14.1;
      world.attachActorAtFeet('probe',x,height(x,lane)+.045,lane,radius);
      world.refreshQueries();
      return world;
    }
    const display=await open(chunks),headless=await open(chunks),omitted=await open([left]);
    const initial=frame(display.getPosition('probe')),controlInitial=frame(omitted.getPosition('probe'));
    const controlSameRender=initial.rgba.every((byte,i)=>byte===controlInitial.rgba[i]);
    const rays=[15,15.999,16,16.001,17].map(x=>{
      const hit=display.footContact('unbound',x,lane);
      const control=omitted.footContact('unbound',x,lane);
      return {x,visual:visualHit(x,lane),physical:hit?.height??null,up:hit?.normal.y??null,control:control?.height??null};
    });
    const seamPixels=[15.98,16,16.02].map(x=>{
      const p=new Vector3(x,visualHit(x,lane),lane).project(camera);
      const ix=Math.floor((p.x+1)*dimensions[0]/2),iy=Math.floor((p.y+1)*dimensions[1]/2);
      const offset=(iy*dimensions[0]+ix)*4;
      return [...initial.rgba.subarray(offset,offset+4)];
    });
    const trace=[],reference=[],negative=[];
    let crossingFrame;
    const step=world=>{
      const receipt=advanceFrame(world,[{id:'probe',dx:.045,dy:-.028,dz:0}]);
      const pose=world.getPosition('probe');
      const support=world.footContact('probe',pose.x,pose.z);
      return {receipt,pose,ground:support?.height??null};
    };
    for(let i=0;i<110;i++){
      const current=step(display);
      trace.push(current);
      if(!crossingFrame&&current.pose.x>=seam)crossingFrame=frame(current.pose).stats;
      reference.push(step(headless));negative.push(step(omitted));
    }
    const final=frame(trace.at(-1).pose).stats,controlFinal=frame(negative.at(-1).pose).stats;
    const crossing=trace.find(row=>row.pose.x>=seam);
    const seamBand=trace.filter(row=>Math.abs(row.pose.x-seam)<.35);
    const result={bytes,sourceReleased,rays,controlSameRender,
      initial:initial.stats,final,controlFinal,crossing:crossing??null,crossingFrame,seamPixels,seamBand,
      finalState:trace.at(-1),negativeFinal:negative.at(-1),matchedHeadless:JSON.stringify(trace)===JSON.stringify(reference),
      steps:trace.length,unsupportedControl:negative.filter(row=>row.ground===null).length};
    status.textContent=JSON.stringify(result,null,2);return result;
  }finally{
    for(const world of worlds)world.dispose();
    for(const mesh of [...ground,marker]){mesh.geometry.dispose();mesh.material.dispose();mesh.removeFromParent();}
    renderer.dispose();
  }
}
window.terrainContact={run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
