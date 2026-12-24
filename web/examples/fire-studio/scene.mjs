import * as THREE from 'three';
import {createFireView} from '../../presentation/fire.js';
import {createHearth} from './hearth.mjs';

export function makeScene(canvas,gl,redraw){
  const renderer=new THREE.WebGLRenderer({canvas,context:gl,antialias:true});
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(36,1,.1,80);
  scene.background=new THREE.Color(0x0c121c);
  scene.fog=new THREE.Fog(0x0c121c,7,17);
  const hearth=createHearth(scene);
  const flame=createFireView({steps:canvas.clientWidth<520?44:72});
  const hemi=new THREE.HemisphereLight(0xddedff,0x151d27,.92);
  const key=new THREE.DirectionalLight(0xccdaff,2.25);
  key.position.set(2,5,-2);
  key.castShadow=true;
  key.shadow.mapSize.set(1024,1024);
  key.shadow.bias=-.0002;
  const rim=new THREE.DirectionalLight(0x89b3ff,3.55);
  rim.position.set(-5,2,-1);
  const point=new THREE.PointLight(0xff6319,0,5);
  scene.add(hemi,key,rim,point,flame.object);

  // Diffuse glow, behind the flame. The heat map and the particles share
  // one simulation clock, including when the user pauses to orbit.
  const pad=document.createElement('canvas');
  pad.width=pad.height=128;
  const ctx=pad.getContext('2d'), gradient=ctx.createRadialGradient(64,64,0,64,64,64);
  gradient.addColorStop(0,'#fff');gradient.addColorStop(.38,'#ffffff6b');gradient.addColorStop(1,'#ffffff00');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,128,128);
  const halo=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(pad),blending:THREE.AdditiveBlending,
    depthWrite:false,toneMapped:false,transparent:true}));
  scene.add(halo);
  let angle=.54, elevation=.236, scale=1, slow=0, fast=0;
  const handlers=new AbortController(), options={signal:handlers.signal};
  function aim(){
    const r=7.4*Math.max(1,.93/camera.aspect);
    camera.position.set(r*Math.cos(elevation)*Math.sin(angle),.84+r*Math.sin(elevation),r*Math.cos(elevation)*Math.cos(angle));
    camera.lookAt(0,.84,0);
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
      const flicker=1+.09*Math.sin(time*8)+.06*Math.cos(time*21)+.05*Math.cos(time*27);
      hearth.update({time,intensity:Math.max(afterglow,intensity),remaining});
      point.color.setHex(cool?0x3377ff:0xff6319);
      point.position.set(.085*Math.sin(5*time),fuel==='wax'?.42:.84,.08*Math.cos(7*time));
      point.intensity=intensity*flicker*(fuel==='wax'?1.25:5)+afterglow*.42;
      halo.material.color.setHex(cool?0x2063ff:0xff5816);
      halo.material.opacity=intensity*flicker*.26;
      halo.position.y=fuel==='wax'?.48:.93;
      halo.scale.setScalar(fuel==='wax'?2.05:4.7);
      renderer.render(scene,camera);
    },
    dispose(){
      observer.disconnect();handlers.abort();hearth.dispose();flame.dispose();
      halo.material.map.dispose();halo.material.dispose();key.shadow.dispose();renderer.dispose();
    },
  };
}
