import * as THREE from 'three';
import {createFireView} from '../../presentation/fire.js';
import {createCameraPass} from './camera.mjs';
import {createHearth} from './hearth.mjs';

export function makeScene(canvas,gl,redraw){
  const renderer=new THREE.WebGLRenderer({canvas,context:gl,antialias:true});
  const lens=createCameraPass(renderer);
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(36,1,.1,80);
  const focus=new THREE.Vector3(0,.84,0);
  scene.background=new THREE.Color(0x07080b);
  scene.fog=new THREE.FogExp2(0x07080b,.084);
  const hearth=createHearth(scene);
  const fireScene=new THREE.Scene();
  const flame=createFireView({steps:canvas.clientWidth<520?56:92,depthTexture:lens.depthTexture});
  fireScene.add(flame.object);
  const hemi=new THREE.HemisphereLight(0xd0d9eb,0x151d27,.25);
  const key=new THREE.DirectionalLight(0xb2c5e1,.35);
  key.position.set(1,5,3);
  const rim=new THREE.DirectionalLight(0xbed1eb,.8);
  rim.position.set(-5,2,-1);
  const point=new THREE.PointLight(0xff9239,0,6);
  point.castShadow=true;
  point.shadow.mapSize.set(384,384);
  point.shadow.camera.near=.04;
  point.shadow.camera.far=6;
  point.shadow.bias=-.0005;
  point.shadow.normalBias=.012;
  point.shadow.radius=5;
  point.shadow.intensity=.68;
  const bed=new THREE.PointLight(0xff470b,0,2.2);
  bed.position.set(-.05,.08,.07);
  scene.add(hemi,key,rim,point,bed);
  let angle=.54, elevation=.236, scale=1, slow=0, fast=0;
  const handlers=new AbortController(), options={signal:handlers.signal};
  function aim(){
    const r=7.4*Math.max(1,.93/camera.aspect);
    camera.position.set(r*Math.cos(elevation)*Math.sin(angle),.84+r*Math.sin(elevation),r*Math.cos(elevation)*Math.cos(angle));
    camera.lookAt(focus);
  }
  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    const ratio=Math.min(devicePixelRatio,1.8,Math.sqrt(1_750_000/(w*h)));
    renderer.setSize(Math.max(1,Math.round(w*ratio*scale)),Math.max(1,Math.round(h*ratio*scale)),false);
    camera.aspect=w/h;
    camera.updateProjectionMatrix();aim();
  }
  const observer=new ResizeObserver(()=>{resize();redraw();});
  observer.observe(canvas);resize();
  function turn(dx,dy){
    angle-=.007*dx;
    elevation=THREE.MathUtils.clamp(elevation+.004*dy,.09,.78);
    aim();redraw();
  }
  canvas.addEventListener('pointerdown',e=>canvas.setPointerCapture(e.pointerId),options);
  canvas.addEventListener('pointermove',e=>{if(canvas.hasPointerCapture(e.pointerId))turn(e.movementX,e.movementY);},options);
  canvas.addEventListener('keydown',e=>{
    const change={ArrowLeft:[-20,0],ArrowRight:[20,0],ArrowUp:[0,20],ArrowDown:[0,-20]}[e.key];
    if(change){e.preventDefault();turn(...change);}
  },options);
  return {
    reset(){angle=.54;elevation=.236;aim();redraw();},
    // Keep the text sharp and adapt only the moving viewport. Restore full
    // resolution for inspection without recompiling the volume shader.
    quality(dt){
      slow=dt>.05?slow+1:0;
      fast=dt>0&&dt<.021?fast+1:0;
      const next=!dt?1:slow>=4?Math.max(.5,scale-.25):fast>=60?Math.min(1,scale+.25):scale;
      if(next!==scale){scale=next;fast=slow=0;resize();}
    },
    draw({fuel,time,powerW,remaining,afterglow=0}){
      const cool=['methane','propane','ethanol'].includes(fuel);
      hearth.setFuel(fuel);
      const intensity=flame.update({fuel,time,powerW});
      // Several frequencies keep the two lights from pulsing in lockstep.
      const flicker=.94+.085*Math.sin(time*8)+.065*Math.cos(time*21)+.045*Math.cos(time*27);
      const solid=fuel==='wood'||fuel==='charcoal';
      hearth.update({time,intensity:Math.max(afterglow,intensity),remaining});
      key.intensity=solid?.36:.87;
      rim.intensity=solid?.38:1.55;
      point.color.setHex(cool?0x508cfb:fuel==='charcoal'?0xff5d19:0xff882f);
      // The bank settles towards the dirt as the remaining wood shrinks.
      const size=fuel==='wood'?Math.cbrt(THREE.MathUtils.clamp(remaining,0,1)):1;
      if(!size)flame.object.visible=false;
      flame.object.scale.set(size,1,size);
      flame.object.position.y=-.31*(1-size);
      point.position.copy(flame.lightPosition).multiply(flame.object.scale).add(flame.object.position);
      point.intensity=intensity*flicker*(fuel==='wax'?.54:fuel==='wood'?22:fuel==='charcoal'?1.5:2)+afterglow*.42;
      bed.intensity=solid?Math.max(afterglow,intensity)*1.94*(1+.15*Math.sin(time*9.5)):0;
      lens.render(scene,fireScene,camera,camera.position.distanceTo(focus));
    },
    dispose(){
      observer.disconnect();handlers.abort();hearth.dispose();flame.dispose();
      lens.dispose();point.shadow.dispose();renderer.dispose();
    },
  };
}
