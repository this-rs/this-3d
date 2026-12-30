// Isolate the real skinned mesh and its transmission target from the
// surrounding sky and bottom. Only body pixels enter the measurements.
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';

function measure(){
  const renderer=new T.WebGLRenderer({alpha:true});
  const w=192,h=192;
  renderer.setSize(w,h);
  renderer.setClearColor(0,0);
  const gl=renderer.getContext();
  const camera=new T.OrthographicCamera(-1.25,1.25,1.25,-1.25,.01,100);
  camera.up.set(0,0,-1);
  const light=createDaylight(),sun=light.uniforms.sun.value;
  const body=createAvatar({height:()=>-200,sun,light});
  const layer=createTransmission();
  const wake=new T.DataTexture(new Float32Array(12),1,3,T.RGBAFormat,T.FloatType);
  const u=body.mesh.material.uniforms;
  Object.assign(u,{wakeSurface:{value:wake},wakeChart:{value:new T.Vector3(0,0,.02)},
    oceanParams:{value:new T.Vector4(.012,.06,.75,.3)},oceanChart:{value:new T.Vector4(0,1,0,0)},
    oceanLevel:{value:0},oceanDatum:{value:0},size:{value:new T.Vector2(w,h)}});
  // At normal incidence the exit ray is straight. This exercises the
  // production colour and depth packing, trace and return attenuation.
  const material=new T.ShaderMaterial({uniforms:{...u,...layer.uniforms},
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:daylightGLSL+`
      uniform vec2 size;
      uniform float oceanDatum;
      uniform vec4 oceanParams;
      uniform mat4 projectionMatrix;
    `+transmissionGLSL+`
      void main(){
        float coverage;
        vec3 water=vec3(.0026,.051,.072)*step(0.,sun.y);
        vec3 colour=throughSwimmer(water,vec2(0.),vec3(0.,-1.,0.),vec3(0.,1.,0.),
          1.,vec4(0.,0.,oceanDatum,0.),vec3(1.),coverage);
        gl_FragColor=vec4(dayDisplay(colour),coverage);
      }`});
  const screen=new T.Mesh(new T.PlaneGeometry(2,2),material);
  screen.frustumCulled=false;
  const pixels=new Uint8Array(w*h*4);
  function draw(under,depth,level=0,night=false){
    sun.set(.3,night?-.9:.9,.2).normalize();
    u.oceanDatum.value=u.oceanLevel.value=wake.image.data[2]=level;
    wake.needsUpdate=true;
    u.submergedView.value=under;
    u.waterPass.value=0;
    const base=level-depth-1.42;
    body.reset();
    body.update({x:0,z:0,yaw:.55,base,elapsed:1,distance:0,speed:0,depth:200,
      surfaceHeight:level,swim:1,dive:1,wetsuit:true});
    camera.position.set(0,(under?level-depth:level)+2,0);
    camera.lookAt(0,base,0);
    if(!under)layer.capture(renderer,camera,body.mesh,body.points,w,h,false,level);
    renderer.render(under?body.mesh:screen,camera);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    let count=0,r=0,g=0,b=0,peak=0;
    for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>245){
      count++;
      r+=pixels[i];g+=pixels[i+1];b+=pixels[i+2];
      peak=Math.max(peak,pixels[i],pixels[i+1],pixels[i+2]);
    }
    return {count,peak,r:r/count,g:g/count,b:b/count};
  }
  const frames=[true,false].map(under=>({under,shallow:draw(under,3),
    crest:draw(under,3,4),deep:draw(under,16),abyss:draw(under,45),dark:draw(under,3,0,true)}));
  // Inject an already illuminated neutral patch in the dark. Each
  // channel must traverse exactly four metres once on the way out.
  const patch=new T.DataTexture(new Float32Array([.2,.2,.2,5.2]),1,1,T.RGBAFormat,T.FloatType);
  patch.needsUpdate=true;
  layer.uniforms.swimmerLayer.value=patch;
  renderer.render(screen,camera);
  gl.readPixels(w/2,h/2,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  const transfer=Array.from(pixels.slice(0,3));
  patch.dispose();
  body.dispose();light.dispose();layer.dispose();wake.dispose();
  screen.geometry.dispose();material.dispose();renderer.dispose();
  return {frames,transfer,error:gl.getError()};
}

const bundle=buildSync({stdin:{contents:`
  import * as T from 'three';
  import {createAvatar} from './avatar.js';
  import {createTransmission,transmissionGLSL} from './transmission.js';
  import {createDaylight,daylightGLSL} from '../../src/daylight.js';
  window.measure=${measure};
`,resolveDir:import.meta.dirname},bundle:true,format:'iife',platform:'browser',write:false});
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try{
  const page=await browser.newPage({offline:true});
  const errors=[];
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const {frames,transfer,error}=await page.evaluate(()=>window.measure());
  assert.deepEqual(errors,[]);
  assert.equal(error,0);
  console.log(JSON.stringify({frames,transfer},null,2));
  [.36,.138,.108].forEach((sigma,i)=>{
    const linear=.2*Math.exp(-4*sigma);
    const expected=255*(1.055*linear**(1/2.4)-.055);
    assert.ok(Math.abs(transfer[i]-expected)<1,'Expected single-pass camera extinction');
  });
  for(const {under,shallow,crest,deep,abyss,dark} of frames){
    for(const frame of [shallow,crest,deep,abyss,dark])assert.ok(frame.count>500);
    for(const channel of ['r','g','b'])assert.ok(Math.abs(crest[channel]-shallow[channel])<1);
    assert.ok(shallow.peak>deep.peak&&deep.peak>=abyss.peak);
    assert.ok(deep.r/shallow.r<deep.b/shallow.b);
    assert.ok(shallow.peak>60&&dark.peak===0);
    if(under)assert.ok(abyss.peak<20&&shallow.g>deep.g&&deep.g>abyss.g);
    else for(const [key,value] of Object.entries({r:9,g:64,b:76}))
      assert.ok(Math.abs(abyss[key]-value)<=1,'Deep water retains a false silhouette');
  }
}finally{await browser.close();}
