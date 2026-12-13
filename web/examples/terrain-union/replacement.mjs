import {AmbientLight,BufferAttribute,BufferGeometry,DirectionalLight,Mesh,MeshBasicMaterial,MeshLambertMaterial,
  OrthographicCamera,Scene,SphereGeometry,WebGLRenderer} from 'three';
import {PhysicsWorld,advanceFrame} from '@this-rs/3d/physics';
import {collisionMesh,readSeam} from './seam.mjs';
import {createReplacement} from './replacement-stage.mjs';

const dimensions=[480,320],radius=.25,lane=2.25,originX=13.1,maxReplay=128;
const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const height=(x,z)=>.125*x+.25*z+.0078125*x*z;
const command=()=>({id:'probe',dx:.045,dy:-.028,dz:0});
const exact=(a,b)=>a.length===b.length&&a.every((byte,i)=>byte===b[i]);

async function run(){
  const {chunks,bytes,sourceReleased}=await readSeam();
  const [left,right]=chunks;
  const camera=new OrthographicCamera(-4,4,8/3,-8/3,.1,80);
  camera.position.set(16,14,12);camera.lookAt(16,2.4,lane);camera.updateMatrixWorld(true);
  const renderer=new WebGLRenderer({canvas,antialias:false});renderer.setSize(...dimensions,false);
  renderer.setClearColor(0x101827);
  const gl=renderer.getContext();
  const generations=[],log=[];
  async function create(id,pieces,directions){
    const physics=await PhysicsWorld.create({terrain:collisionMesh(pieces),groundHeight:height});
    const scene=new Scene(),meshes=[];
    let disposed=false,released=0,marker;
    function dispose(){
      if(disposed)return;disposed=true;
      for(const mesh of meshes){scene.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();}
      meshes.length=0;marker=undefined;scene.clear();physics.dispose();
    }
    try{
      physics.attachActorAtFeet('probe',originX,height(originX,lane)+.045,lane,radius);
      physics.refreshQueries();
      pieces.forEach(([p,n,uv,triangles],i)=>{
        const g=new BufferGeometry();
        g.setAttribute('position',new BufferAttribute(p,3));g.setAttribute('normal',new BufferAttribute(n,3));
        g.setAttribute('uv',new BufferAttribute(uv,2));g.setIndex(new BufferAttribute(triangles,1));
        const mesh=new Mesh(g,new MeshLambertMaterial({color:directions[i]?0x527c64:0x438054}));
        meshes.push(mesh);scene.add(mesh);
      });
      marker=new Mesh(new SphereGeometry(.23,16,12),new MeshBasicMaterial({color:0xff3020}));
      meshes.push(marker);scene.add(marker);
      scene.add(new AmbientLight(0xffffff,1.5));
      const direct=new DirectionalLight(0xffffff,2);direct.position.set(5,20,10);scene.add(direct);
      for(const mesh of meshes)mesh.geometry.addEventListener('dispose',()=>released++);
      const generation={id,scene,marker:()=>marker,physics,dispose,tick:()=>physics.tickCount,
        stats:()=>({id,released,disposed}),step(input){
          const receipt=advanceFrame(physics,[input]);
          const pose=physics.getPosition('probe');
          const support=physics.footContact('probe',pose.x,pose.z);
          return {receipt,pose,ground:support?.height??null};
        }};
      generations.push(generation);return generation;
    }catch(error){dispose();throw error;}
  }
  function frame(gen){
    const pose=gen.physics.getPosition('probe');
    gen.marker().position.set(pose.x,pose.y,pose.z);
    renderer.render(gen.scene,camera);
    const rgba=new Uint8Array(dimensions[0]*dimensions[1]*4);
    gl.readPixels(0,0,...dimensions,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    let red=0,weighted=0,greenRight=0;
    for(let i=0;i<rgba.length;i+=4){
      const x=(i/4)%dimensions[0];
      if(rgba[i]>200&&rgba[i+1]<80&&rgba[i+2]<80){red++;weighted+=x;}
      if(x>dimensions[0]/2+5&&rgba[i+1]>rgba[i]+18&&rgba[i+1]>rgba[i+2]+9)greenRight++;
    }
    return {rgba,stats:{red,centroid:red?weighted/red:null,greenRight,draws:renderer.info.render.calls}};
  }
  const state=gen=>{
    const support=gen.physics.footContact('unbound',17,lane);
    return {id:gen.id,tick:gen.tick(),pose:gen.physics.getPosition('probe'),rightSupport:support?.height??null};
  };
  async function rejects(action){
    try{await action();return null;}catch(error){return error.message;}
  }
  let stage;
  try{
    const old=await create('old',[left],[false]);
    stage=createReplacement(old,async (request,tick)=>{
      if(tick!==log.length||tick>maxReplay)throw new Error('Terrain replay history unavailable');
      const history=log.slice(); // capture inputs and observations before the async build
      if(!['bad','rolled-back','stale','committed'].includes(request))throw new Error('Unknown fixture candidate');
      const candidate=request==='bad'?await create(request,[right],[true]):
        await create(request,[left,right],[false,true]);
      try{
        for(const [i,row] of history.entries()){
          const newRow=candidate.step(row.input);
          if(JSON.stringify(newRow)!==JSON.stringify(row.result))
            throw new Error('Terrain replay diverged at tick '+(i+1));
        }
        return candidate;
      }catch(error){candidate.dispose();throw error;}
    });
    let last;
    function tick(){
      const input=command(),result=stage.active().step(input);
      if(log.length<maxReplay)log.push({input,result});
      last=result;return result;
    }
    for(let i=0;i<12;i++)tick();
    const held=state(stage.active()),before=frame(stage.active());
    const bad=await rejects(()=>stage.stage('bad'));
    const afterBad=state(stage.active()),badSameFrame=exact(before.rgba,frame(stage.active()).rgba);
    await stage.stage('rolled-back');
    const beforeRollback=state(stage.active());
    const rolledBack=stage.rollback(),again=stage.rollback();
    const rollbackSameFrame=exact(before.rgba,frame(stage.active()).rgba);
    await stage.stage('stale');
    tick();
    const advanced=state(stage.active()),advancedFrame=frame(stage.active());
    const stale=await rejects(()=>stage.commit());
    const afterStale=state(stage.active());
    const staleSameFrame=exact(advancedFrame.rgba,frame(stage.active()).rgba);
    await stage.stage('committed');
    const prepared=state(stage.active());
    const prepareSameFrame=exact(advancedFrame.rgba,frame(stage.active()).rgba);
    const retired=stage.commit();
    const published=state(stage.active()),publishedFrame=frame(stage.active()).stats;
    const retiredBeforeDispose=retired.stats();
    retired.dispose();
    const retiredAfterDispose=retired.stats();
    const complete=stage.active();
    const control=await create('control',[left],[false]);
    for(const row of log)control.step(row.input);
    let crossing,unsupported=0;
    for(let i=0;i<125;i++){
      const row=tick(),absent=control.step(command());
      if(!crossing&&row.pose.x>=16)crossing={...row,frame:frame(complete).stats};
      if(absent.ground===null)unsupported++;
    }
    const final=state(complete),heldFinal=frame(complete),finalFrame=heldFinal.stats,controlFinal=state(control);
    const end=last;
    const afterHistoryCap=await rejects(()=>stage.stage('committed'));
    const historyCapSameFrame=exact(heldFinal.rgba,frame(stage.active()).rgba);
    stage.close();control.dispose();
    const result={bytes,sourceReleased,held,before:before.stats,bad,afterBad,badSameFrame,beforeRollback,
      rolledBack,again,rollbackSameFrame,advanced,stale,afterStale,staleSameFrame,prepared,prepareSameFrame,
      published,publishedFrame,retiredBeforeDispose,retiredAfterDispose,crossing,unsupported,final,
      finalFrame,controlFinal,end,afterHistoryCap,historyLength:log.length,historyCapSameFrame,cleanup:generations.map(g=>g.stats())};
    status.textContent=JSON.stringify(result,null,2);return result;
  }finally{stage?.close();for(const gen of generations)gen.dispose();renderer.dispose();}
}
window.terrainReplacement={run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
