import {optics,infinityRadius,focusAfterSweep} from './optics.mjs';
import * as T from 'three';
import {Rain,packGlass,dropCapacity,bladeStrips,bladePitch} from './beads.mjs';
import {world,target,value} from './world.js';
import {duration} from './traffic.mjs';
import beadShader from './bead.frag.js';
import vbead from './bead.vert.js';
import finish from './finish.frag.js';

const $=q=>document.querySelector(q);
const canvas=$('canvas'),driverMovie=$('#movie'),curbMovie=$('#curbMovie');
const exporting=window.offlineCapture;
let movie=driverMovie;
const hosted=movie.hasAttribute('src');
const stage=$('figure'),photos=$('#stills');
const startWithPhotos=document.body.hasAttribute('data-stills');
const viewer=$('#viewer'),detail=$('#detail'),still=$('#detail img');
function zoom(x=.5,y=.5){
  const enlarged=detail.classList.toggle('zoom');
  if(enlarged)still.style.width=still.naturalWidth+'px';
  else still.style.removeProperty('width');
  $('#zoom').textContent=enlarged?'Vue entière':'Zoom 1:1';
  if(enlarged)detail.scrollTo(still.width*x-detail.clientWidth/2,still.height*y-detail.clientHeight/2);
}
$('#zoom').onclick=()=>zoom();
still.onclick=e=>zoom(e.offsetX/still.width,e.offsetY/still.height);
$('#close').onclick=()=>viewer.close();
viewer.onclose=()=>{
  if(detail.classList.contains('zoom'))zoom();
  still.removeAttribute('src');$('#save').removeAttribute('href');
};
for(const button of photos.querySelectorAll('button')){
  button.disabled=false;
  button.onclick=()=>{
    const img=button.querySelector('img');
    still.src=$('#save').href=img.src;
    $('#save').download=button.dataset.file;
    $('#caption').textContent=button.nextElementSibling.textContent;
    $('#save').hidden=$('#zoom').hidden=detail.hidden=false;
    viewer.showModal();
  };
}
function showPhotos(){
  stage.hidden=$('#back').hidden=$('#media').hidden=$('#controls').hidden=$('#photo').hidden=true;
  photos.hidden=false;
  $('#live').hidden=!$('#info').hidden;
  $('#description').textContent='Deux vues de la scène Three.js';
}
function run(){
 const w=exporting||Math.min(innerWidth<740?800:1184,Math.max(640,Math.round(innerWidth*devicePixelRatio/16)*16)),h=w*9/16;
 const gl=new T.WebGLRenderer({canvas,preserveDrawingBuffer:!!exporting});
 gl.setClearColor(0,0);
 gl.setSize(w,h,false);
 gl.debug.onShaderError=(ctx,program,vertex,fragment)=>{
   throw Error(ctx.getProgramInfoLog(program)+ctx.getShaderInfoLog(fragment)+ctx.getShaderInfoLog(vertex));
 };
 if(!gl.extensions.has('EXT_color_buffer_float'))throw Error('HDR unavailable');
 // Supersample the exterior and water before tone mapping a still.
 // Bound the working set on smaller devices and keep playback at native size.
 function sampleWidth(width,photo){
   if(!photo||gl.capabilities.maxTextureSize<2560)return width;
   return Math.min(2560,width*2);
 }
 const sw=sampleWidth(w,exporting&&window.offlinePhoto);
 const view=world(gl,sw,sw*9/16,w,h);
 const camera=new T.Camera(),glass=target(sw,sw*9/16,true,false);
 const ridge=new T.DataTexture(new Uint8Array(bladeStrips),bladeStrips,1,T.RedFormat);
 ridge.magFilter=ridge.minFilter=T.LinearFilter;
 const uniforms={ridge:value(ridge),ridgeSpan:value(bladeStrips*bladePitch),
   depth:value(view.exterior.depthTexture),focus:value(1.55),radius:value(0),clipPlanes:value(new T.Vector2(optics.near,optics.far)),street:value(view.exterior.texture),cabin:value(view.inside.texture),glass:value(glass.texture),
   outside:value(0),time:value(0),blade:value(1.16),outward:value(0),clearing:value(15),rain:value(1),exposure:value(1.)};
 Object.assign(uniforms,view.hood);
 const plane=new T.PlaneGeometry(1,1);
 const geo=new T.InstancedBufferGeometry();
 geo.setIndex(plane.index);
 geo.setAttribute('position',plane.attributes.position);
 const attribute=(name,n)=>{
   const a=new T.InstancedBufferAttribute(new Float32Array(dropCapacity*n),n).setUsage(T.DynamicDrawUsage);
   geo.setAttribute(name,a);return a;
 };
 const beads=attribute('bead',4),seeds=attribute('uniqueId',1);
 const water=new T.Mesh(geo,new T.ShaderMaterial({uniforms:{street:uniforms.street,wetLights:view.wetLights},vertexShader:vbead,fragmentShader:beadShader,
   transparent:true,depthTest:false,depthWrite:false,side:T.BackSide}));
 water.frustumCulled=false;
 const lens=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({uniforms,fragmentShader:finish,depthTest:false,
   vertexShader:'varying vec2 v;void main(){v=vec2(uv.x,1.-uv.y);gl_Position=vec4(position.xy,0.,1.);}'}));
 lens.frustumCulled=false;
 let rain,now=0,lastSweep,automatic;
 function reset(){now=0;lastSweep=-12;automatic=true;rain=new Rain(903);glassValid=false;}
 function wipe(){if(!rain.blade){rain.wipe();lastSweep=now;automatic=false;}}
 let pan=0,outside=false,autoFocus=true;
 // Moving the focus ring on a paused image should only run the lens shader.
 // Camera motion and animation invalidate the street and both its reflections.
 let cachedTime=-1,cachedPan,cachedOutside,glassValid=false;
 if(exporting||!hosted)reset();
 function draw(t,streetView=outside){
   if(t<now-1e-6)reset();
   while(now<t-1e-8){
     if(automatic&&now>=3.12-1e-6)wipe();
     const dt=Math.min(1/60,t-now,automatic?3.12-now:Infinity);
     rain.step(dt);now+=dt;
   }
   if(cachedTime!==t||cachedPan!==pan||cachedOutside!==streetView){
     view.draw(t,pan,streetView);
     cachedTime=t;cachedPan=pan;cachedOutside=streetView;
     glassValid=false;
   }
   uniforms.outside.value=Number(streetView);
   const focus=streetView?6:autoFocus?focusAfterSweep(now-lastSweep):Number($('#focus').value)/100;
   if(!streetView&&autoFocus){
     const cm=String(Math.round(focus*20)*5);
     if($('#focus').value!==cm)$('#focus').value=cm;
   }
   if(!exporting){
     const formatted=focus.toFixed(2).replace('.',',')+' m';
     if($('#distance').value!==formatted)$('#distance').value=formatted;
     $('#seek').value=String(t);
     $('#seconds').value=t.toFixed(2).replace('.',',')+' / '+duration.toFixed(2).replace('.',',')+' s';
   }
   uniforms.focus.value=focus;
   uniforms.radius.value=infinityRadius(focus);
   uniforms.rain.value=Number(!streetView&&$('#glass').checked);
   uniforms.time.value=t;
   uniforms.blade.value=rain.angle;
   uniforms.outward.value=rain.blade&&rain.blade<35?1:0;
   uniforms.clearing.value=Math.max(0,now-lastSweep-.84);
   if(uniforms.rain.value&&!glassValid){
     const count=packGlass(rain,beads.array,seeds.array,ridge.image.data);
     ridge.needsUpdate=true;
     geo.instanceCount=count;
     for(const a of [beads,seeds]){
       a.clearUpdateRanges();
       a.addUpdateRange(0,count*a.itemSize);
       a.needsUpdate=true;
     }
     gl.setRenderTarget(glass);
     gl.render(water,camera);
     glassValid=true;
   }
   gl.setRenderTarget(null);
   gl.render(lens,camera);
   return rain.drops.length;
 }
 if(exporting){window.renderFrame=draw;return;}
 let playing=false,stamp=0,frame;
 function loop(t){
   const next=now+(stamp?Math.min(.11,(t-stamp)/1000):0);stamp=t;
   draw(next%duration);
   frame=requestAnimationFrame(loop);
 }
 function play(b){
   cancelAnimationFrame(frame);playing=b;stamp=0;
   if(b)frame=requestAnimationFrame(loop);
   $('#play').textContent=b?'Pause':'Lecture';
 }
 $('#seek').max=String(duration);
 $('#seek').oninput=e=>{
   play(false);
   draw(Number(e.currentTarget.value));
 };
 $('#play').onclick=()=>play(!playing);
 $('#wipe').onclick=()=>{$('#glass').checked=true;wipe();play(true)};
 $('#glass').onchange=()=>draw(now);
 function cameraMode(curb){
   outside=curb;
   $('#curb').textContent=outside?'Habitacle':'Vue trottoir';
   $('#autoLabel').hidden=$('#depth').hidden=$('#water').hidden=$('#wipe').hidden=outside;
   $('#pan').value='0';pan=0;
 }
 $('#curb').onclick=()=>{cameraMode(!outside);draw(now)};
 $('#focus').oninput=()=>{autoFocus=false;$('#auto').checked=false;if(!playing)draw(now)};
 $('#auto').onchange=e=>{autoFocus=e.target.checked;draw(now)};
 $('#pan').oninput=e=>{
   pan=+e.target.value/100;
   if(!playing)draw(now);
 };
 // Re-render all passes at capture resolution. This preserves manual focus,
 // wiper timing and camera orientation without replaying the simulation.
 function resize(width,height,photo=false){
   gl.setSize(width,height,false);
   const pixels=sampleWidth(width,photo);
   view.resize(pixels,pixels*9/16,width,height);
   glass.setSize(pixels,pixels*9/16);
   cachedTime=-1;
   glassValid=false;
 }
 $('#photo').onclick=async()=>{
   play(false);
   const t=cachedTime;
   $('#caption').textContent='Calcul de la photo…';
   $('#save').hidden=$('#zoom').hidden=detail.hidden=true;
   viewer.showModal();
   await new Promise(f=>requestAnimationFrame(()=>requestAnimationFrame(f)));
   if(!viewer.open)return;
   try{
     resize(1920,1080,true);
     draw(t);
     const url=canvas.toDataURL('image/jpeg',.961);
     if(!url.startsWith('data:image/'))throw Error('Capture unavailable');
     still.src=$('#save').href=url;
     $('#save').download=(outside?'trottoir':'habitacle')+'-'+t.toFixed(2)+'.jpg';
     $('#caption').textContent='1 920 × 1 080 · '+t.toFixed(2).replace('.',',')+' s';
     $('#save').hidden=$('#zoom').hidden=detail.hidden=false;
   }catch(error){
     console.warn(error);
     $('#caption').textContent='Capture indisponible sur cet appareil';
   }finally{
     if(!gl.getContext().isContextLost()){
       resize(w,h);
       draw(t);
     }
   }
 };
 function interactive(){
   movie.pause();movie.hidden=true;
   if(hosted){
     // Only time and the recorded camera survive a round trip through video.
     // Even at the same timestamp a manual sweep can leave different drops.
     reset();
     cameraMode(movie===curbMovie);
     autoFocus=$('#auto').checked=$('#glass').checked=true;
   }
   $('#media').hidden=true;
   photos.hidden=$('#live').hidden=true;
   stage.hidden=$('#controls').hidden=canvas.hidden=$('#photo').hidden=false;
   $('#back').hidden=false;
   $('#back').textContent=hosted?'Vidéo d’origine':'Voir les photos';
   $('#description').textContent=hosted?
     'La vidéo d’origine réinitialise l’essuyage, les gouttes et les réglages de la caméra.':
     'Three.js · Caméra interactive';
   const t=hosted?Math.min(duration,movie.currentTime):now;
   draw(t);play(!reduced);
 }
 $('#back').onclick=()=>{
   play(false);
   if(!hosted){showPhotos();return}
   if(curbMovie)movie=outside?curbMovie:driverMovie;
   // Round to the media clock. Summing rain steps can undershoot a
   // tick boundary by an ulp, which media clocks may truncate by 1 µs.
   movie.currentTime=Math.round(now*1e6)/1e6;
   showVideo();
 };
 $('#live').onclick=interactive;
 canvas.addEventListener('webglcontextlost',()=>{play(false);fail('Contexte WebGL perdu')});
 interactive();
}
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
// The two videos use the same timeline. Only decode the visible angle.
if(curbMovie)$('#angle').onclick=()=>{
 const {currentTime,paused,playbackRate,muted,volume}=movie;
 movie.pause();movie.hidden=true;
 movie=movie===driverMovie?curbMovie:driverMovie;
 movie.currentTime=currentTime;
 movie.playbackRate=playbackRate;
 movie.muted=muted;
 movie.volume=volume;
 showVideo(!paused);
};
function showVideo(autoplay=!reduced){
 $('#back').hidden=$('#controls').hidden=canvas.hidden=photos.hidden=$('#photo').hidden=true;
 stage.hidden=movie.hidden=$('#media').hidden=false;
 $('#live').hidden=!$('#info').hidden;
 $('#angle').hidden=!curbMovie;
 $('#angle').textContent=movie===driverMovie?'Vue trottoir':'Vue habitacle';
 $('#download').href=movie.getAttribute('src');
 $('#description').textContent=(movie===driverMovie?'Habitacle':'Trottoir')+' · 8,5 s · 1 280 × 720';
 if(autoplay)movie.play().catch(()=>{});
}
function fail(e){
 console.warn(e);
 $('#info').hidden=false;
 if(hosted&&!movie.error)showVideo();
 else showPhotos();
}
async function load(){
 movie.pause();
 $('#angle').disabled=true;
 $('#live').hidden=false;$('#live').disabled=true;
 $('#live').textContent='Chargement…';
 await new Promise(f=>requestAnimationFrame(()=>requestAnimationFrame(f)));
 try{run()}catch(e){fail(e)}
 $('#angle').disabled=false;
 $('#live').disabled=false;
 $('#live').textContent='Explorer en 3D';
}
if(exporting)run();
else if(hosted){
 showVideo();
 $('#live').onclick=load;
}else if(startWithPhotos){
 showPhotos();
 $('#live').onclick=load;
}else load();
