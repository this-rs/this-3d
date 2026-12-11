import {BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, WebGLRenderer} from 'three';
import {instanceScenery} from '../../src/three.js';

const side=40, width=960, height=540, rounds=5, frameCount=48;
const canvas=document.querySelector('canvas'), button=document.querySelector('#run'), output=document.querySelector('#result');
const percentile=(values,p)=>values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];
const stats=values=>({p50:percentile(values,.5),p95:percentile(values,.95)});

function makeArm(geometry,material,batched){
  const scene=new Scene(), objects=[];
  for(let z=0;z<side;z++)for(let x=0;x<side;x++){
    const mesh=new Mesh(geometry,material);
    mesh.position.set(x-side/2,0,z-side/2);objects.push(mesh);scene.add(mesh);
  }
  if(batched)instanceScenery(scene,objects,8);
  return scene;
}

async function compare(){
  if(document.visibilityState!=='visible')throw new Error('Keep the tab visible while measuring');
  const renderer=new WebGLRenderer({canvas,antialias:false,preserveDrawingBuffer:false});
  renderer.setPixelRatio(1);renderer.setSize(width,height,false);
  const geometry=new BoxGeometry(.65,.65,.65),material=new MeshBasicMaterial({color:0x5ca3c7});
  const scenes={individual:makeArm(geometry,material,false),batched:makeArm(geometry,material,true)};
  const camera=new PerspectiveCamera(35,width/height,.1,220);
  camera.position.set(0,85,32);camera.lookAt(0,0,0);
  const gl=renderer.getContext(), info=gl.getExtension('WEBGL_debug_renderer_info');
  const summary={fixture:{objects:side*side,viewport:[width,height],rounds,framesPerRound:frameCount},
    renderer:info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),arms:{}};
  const pools=Object.fromEntries(Object.keys(scenes).map(name=>[name,{submit:[],frames:[],calls:[],triangles:[]}]));
  async function measure(name){
    const scene=scenes[name], collect=pools[name];
    renderer.compile(scene,camera);
    let last;
    for(let i=0;i<frameCount+8;i++){
      const now=await new Promise(resolve=>requestAnimationFrame(resolve));
      if(document.visibilityState!=='visible')throw new Error('Visibility changed; discard this run');
      const start=performance.now();
      renderer.render(scene,camera);
      const submission=performance.now()-start;
      if(i>=8){
        collect.submit.push(submission);collect.frames.push(now-last);
        collect.calls.push(renderer.info.render.calls);collect.triangles.push(renderer.info.render.triangles);
      }
      last=now;
    }
  }
  try{
    for(let i=0;i<rounds;i++){
      for(const name of i%2?['batched','individual']:['individual','batched'])await measure(name);
    }
    for(const [name,v] of Object.entries(pools))summary.arms[name]={
      cpuSubmissionMs:stats(v.submit),frameIntervalMs:stats(v.frames),
      drawCalls:stats(v.calls),triangles:stats(v.triangles),
    };
    return summary;
  }finally{
    for(const scene of Object.values(scenes))scene.traverse(node=>{if(node.isInstancedMesh)node.dispose()});
    geometry.dispose();material.dispose();renderer.dispose();
  }
}

button.addEventListener('click',async()=>{
  button.disabled=true;output.dataset.state='running';output.textContent='Running both arms…';
  try{output.textContent=JSON.stringify(await compare(),null,2);output.dataset.state='done'}
  catch(error){output.textContent=error.message;output.dataset.state='failed'}
  finally{button.disabled=false}
});
