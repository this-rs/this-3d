import {mountSceneV2} from '../../src/scene-v2.js';
import {createCinematic} from '../../presentation/cinematic.js';

const sequence=createCinematic({version:1,duration:300,shots:[
  {id:'Establishing',end:144,fadeOut:12,keys:[
    {at:0,position:[7,4,7],target:[0,1,0],fov:48,ease:'smooth'},
    {at:144,position:[1,3,7],target:[0,1,0],fov:44},
  ]},
  {id:'Beacon',end:300,fadeIn:12,keys:[
    {at:0,position:[-3,1.8,4],target:[0,1.1,0],fov:40,ease:'smooth'},
    {at:156,position:[-1,2.1,3],target:[0,1.4,0],fov:36},
  ]},
]});
const scene={version:'2',camera:{kind:'perspective'},
  lights:[{kind:'ambient',intensity:1.6},{kind:'directional',direction:[-4,-8,-2],intensity:3}],
  materials:[{id:'floor',baseColor:'#24394d'},{id:'shell',baseColor:'#4086a0'},
    {id:'beacon',baseColor:'#ffb657',emissive:'#ff861e',emissiveIntensity:1.1}],
  nodes:[
    {id:'floor',material:'floor',primitive:{kind:'plane',width:23,depth:23}},
    {id:'plinth',material:'shell',position:[0,.3,0],primitive:{kind:'cylinder',radius:1.2,height:.6}},
    {id:'beacon',material:'beacon',position:[0,1.25,0],primitive:{kind:'sphere',radius:.55}},
    ...[-1,1].map((side,i)=>({id:'strut-'+i,material:'shell',position:[side*1.1,1.35,0],
      primitive:{kind:'box',width:.27,height:2.7,depth:.5}})),
  ]};
const canvas=document.querySelector('canvas'),matte=document.querySelector('.matte');
const play=document.querySelector('#play'),replay=document.querySelector('#replay');
const seek=document.querySelector('#seek'),shot=document.querySelector('#shot');
let view;
try{
  view=mountSceneV2(canvas,scene);
  let frame=0,tick=0,start=null,running=false;
  const draw=()=>{
    const sample=sequence.sample(tick),camera=view.camera;
    camera.position.fromArray(sample.position);camera.quaternion.fromArray(sample.rotation);
    camera.fov=sample.fov;camera.updateProjectionMatrix();camera.updateMatrixWorld();
    matte.style.opacity=sample.blackout;
    shot.value=sample.shot;seek.value=Math.round(tick);
    view.render();
  };
  const resize=()=>{view.resize(canvas.clientWidth,canvas.clientHeight,1);draw();};
  const stop=()=>{running=false;cancelAnimationFrame(frame);play.textContent='Play';};
  const animation=now=>{
    if(!running)return;
    start??=now-tick*1000/60;
    tick=Math.min(sequence.duration,(now-start)*.06);draw();
    if(tick===sequence.duration)stop();else frame=requestAnimationFrame(animation);
  };
  const resume=()=>{
    if(tick===sequence.duration)tick=0;
    start=null;running=true;play.textContent='Pause';frame=requestAnimationFrame(animation);
  };
  play.onclick=()=>running?stop():resume();
  replay.onclick=()=>{stop();tick=0;draw();resume();};
  seek.oninput=()=>{stop();tick=Number(seek.value);draw();};
  resize();play.disabled=replay.disabled=seek.disabled=false;
  const observer=new ResizeObserver(resize);observer.observe(canvas);
  addEventListener('pagehide',()=>{stop();observer.disconnect();view.dispose();},{once:true});
}catch(error){view?.dispose();shot.value='Renderer error: '+error.message;}
