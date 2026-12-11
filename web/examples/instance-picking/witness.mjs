import {BoxGeometry,Group,Mesh,MeshBasicMaterial,OrthographicCamera,Scene,WebGLRenderer} from 'three';
import {createScenePickRegistry,instanceScenery,pickSceneObject} from '@this-rs/3d/three';

const canvas=document.querySelector('canvas'),renderer=new WebGLRenderer({canvas,antialias:false});
const scene=new Scene(),camera=new OrthographicCamera(-3,3,2,-2,.1,20),registry=createScenePickRegistry(scene);
const size=[720,480],geometry=new BoxGeometry(.65,.65,.65);
const materials=[new MeshBasicMaterial({color:0xf9aa30}),new MeshBasicMaterial({color:0x42c7e9})];
renderer.setSize(...size,false);renderer.setClearColor(0x101827);
camera.position.z=8;
const rows={west:[['amber',-2],['gold',-1]],east:[['blue',1],['cyan',2]]},positions=[-2,-1,1,2];
const mounted=new Map();
function sector(name){
  const root=new Group();scene.add(root);
  const items=rows[name].map(([id,x])=>{
    const mesh=new Mesh(geometry,materials[name==='west'?0:1]);
    mesh.position.x=x;root.add(mesh);
    return {id,mesh,release:registry.register(id,mesh)};
  });
  const result={root,items,batches:[],legacy:new Map(items.map(({id,mesh})=>[id,mesh]))};
  mounted.set(name,result);
  return result;
}
const west=sector('west'),east=sector('east');
let prior,retiredWest,clicks=[];
function pack({root,items,batches},reverse){
  const meshes=items.map(({mesh})=>mesh);
  batches.push(...instanceScenery(root,reverse?meshes.reverse():meshes,24,{pickRegistry:registry}));
}
function release({root,items,batches}){
  scene.remove(root);
  for(const item of items)item.release();
  for(const batch of batches)batch.dispose();
}
function render(){
  renderer.render(scene,camera);
  const gl=renderer.getContext();
  const colors=positions.map(x=>{
    const pixel=new Uint8Array(4);
    gl.readPixels(Math.floor((x+3)/6*size[0]),size[1]/2,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    return [...pixel];
  });
  return {colors,calls:renderer.info.render.calls};
}
const compact=hit=>hit?{id:hit.id,instanceId:hit.instanceId??null}:null;
canvas.addEventListener('pointerdown',event=>{
  const pointer={clientX:event.clientX,clientY:event.clientY,rect:canvas.getBoundingClientRect()};
  const legacy=retiredWest?retiredWest.legacy:prior;
  clicks.push({trusted:event.isTrusted,hit:compact(pickSceneObject(camera,registry,pointer)),
    legacy:legacy?compact(pickSceneObject(camera,legacy,pointer)):null});
});
window.instancePicking={
  phase(name){
    clicks=[];
    let extra={};
    if(name==='packed'){
      pack(west,false);pack(east,true);
      prior=new Map([['west-batch',west.batches[0]],['east-batch',east.batches[0]]]);
    }else if(name==='unloaded'){
      scene.remove(west.root);retiredWest=west;
    }else if(name==='reloaded'){
      release(west);retiredWest=undefined;prior=undefined;
      const replacement=sector('west');pack(replacement,true);
      extra={obsoleteRelease:west.items[0].release()};
    }else if(name==='unregistered'){
      extra={released:mounted.get('west').items[0].release()};
    }
    const rect=canvas.getBoundingClientRect();
    return {...render(),...extra,points:positions.map(x=>[rect.left+(x+3)/6*rect.width,rect.top+rect.height/2])};
  },
  clicks:()=>clicks,
  dispose(){
    for(const entry of mounted.values())release(entry);
    geometry.dispose();for(const material of materials)material.dispose();
    renderer.dispose();
  },
};
