// Check the public renderer against actual WebGL pixels, then use the standalone page offline.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';
import {engines} from './support/engines.mjs';
import {buildStudio} from '../examples/ocean-studio/offline.mjs';

const server=createServer(async (req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  if(path==='/favicon.ico')return res.writeHead(204).end();
  if(!/^\/(?:examples\/ocean-studio|src|presentation|node_modules\/three\/build)\/[\w.-]+\.(?:html|m?js|css)$/.test(path)){
    return res.writeHead(404).end();
  }
  try{
    const body=await readFile(new URL('..'+path,import.meta.url));
    const type=path.endsWith('.html')?'text/html':path.endsWith('.css')?'text/css':'text/javascript';
    res.writeHead(200,{'Content-Type':type}).end(body);
  }catch{res.writeHead(404).end();}
});
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const errors=[];
async function open(width){
  const page=await browser.newPage({viewport:{width,height:810},reducedMotion:'reduce'});
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  return page;
}

try{
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  const live=await open(720);
  await live.goto('http://127.0.0.1:'+server.address().port+'/examples/ocean-studio/index.html');
  await live.waitForSelector('canvas');
  const check=await live.evaluate(async ()=>{
    const {createOceanView}=await import('/presentation/ocean.js');
    const {createSwell,createRelease,wakeHeight}=await import('/presentation/swell.js');
    const {immersedHull}=await import('/presentation/sea-hull.js');
    const {screenVertex,environment,coastProjection}=await import('/presentation/sea-sky.js');
    const THREE=await import('/node_modules/three/build/three.module.js');
    const renderer=new THREE.WebGLRenderer(), gl=renderer.getContext();
    const width=224,height=144;
    renderer.setSize(width,height,false);
    const {memory,programs}=renderer.info;
    const view=createOceanView({renderer,quality:'low'});
    renderer.setClearColor(0x152939,.625);
    // Keep the actual material and packed uniforms for the vertex readback.
    let surfaceMaterial,waterMesh,spray,sprayCamera,focusBuffer,focusPasses=0;
    const draw=renderer.render;
    renderer.render=function(scene,camera){
      scene.traverse(m=>{
        if(m.isMesh&&m.material?.vertexShader?.includes('#define INTEGRATE_FOAM')){
          surfaceMaterial=m.material;
          waterMesh=m;
        }
        if(m.isPoints){spray=m;sprayCamera=camera;}
      });
      if(scene.material?.blending===THREE.AdditiveBlending){
        focusBuffer=renderer.getRenderTarget();
        focusPasses++;
      }
      return draw.call(this,scene,camera);
    };
    const initial={time:2,wind:10,weather:'sunset',mode:'beauty'};
    function render(options={}){
      view.render({...initial,...options});
      if(renderer.getRenderTarget())throw new Error('Ocean left a render target bound');
      if(renderer.getClearColor(new THREE.Color()).getHex()!==0x152939||renderer.getClearAlpha()!==.625)
        throw new Error('Ocean changed the host clear colour');
      const pixels=new Uint8Array(width*height*4);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      if(gl.getError()!==gl.NO_ERROR||gl.isContextLost())throw new Error('Ocean readback failed');
      return pixels;
    }
    const first=render();
    let min=255,max=0;
    for(let i=0;i<first.length;i+=4){
      const luma=(first[i]+2*first[i+1]+first[i+2])/4;
      min=Math.min(min,luma);max=Math.max(max,luma);
    }
    if(max-min<32)throw new Error('Blank ocean');
    // Ignore one- or two-level colour differences caused by dithering.
    function changedPixels(pixels,reference,threshold=6,end=pixels.length){
      let n=0;
      for(let i=0;i<end;i+=4){
        const difference=Math.abs(pixels[i]-reference[i])+Math.abs(pixels[i+1]-reference[i+1])+
          Math.abs(pixels[i+2]-reference[i+2]);
        if(difference>threshold)n++;
      }
      return n;
    }
    // Count changed pixels in the lower half where the water is visible.
    function checkDifferent(pixels,reference,label){
      const n=changedPixels(pixels,reference,6,pixels.length/2);
      if(n<width*height*.01)throw new Error('Unchanged water for '+label);
    }
    function changed(options,other){
      const pixels=render(options);
      checkDifferent(pixels,first,JSON.stringify(options));
      if(other)checkDifferent(pixels,other,JSON.stringify(options));
      return pixels;
    }
    changed({time:3});
    changed({wind:3});
    changed({yaw:.25,pitch:-.1});
    const surface=changed({mode:'surface'});
    changed({mode:'foam'},surface);
    const day=changed({weather:'day'});
    if(focusPasses!==1)throw new Error('Expected only one direct sunlight pass');
    function sunlight(){
      const {width:w,height:h}=focusBuffer;
      const pixels=new Uint8Array(w*h*4);
      renderer.readRenderTargetPixels(focusBuffer,0,0,w,h,pixels);
      let min=255,max=0;
      for(let i=0;i<pixels.length;i+=4){
        min=Math.min(min,pixels[i]);
        max=Math.max(max,pixels[i]);
      }
      if(max-min<20)throw new Error('Missing light concentration on the shelf');
      return pixels;
    }
    const projection=sunlight();
    render({weather:'day',yaw:.2,clarity:.5});
    if(focusPasses!==1)throw new Error('Camera movement recomputed the caustics');
    render({weather:'day',time:4});
    if(focusPasses!==2||sunlight().every((byte,i)=>projection[i]===byte))
      throw new Error('Sunlight did not follow the waves');
    renderer.render=draw;
    // Same camera, displaced vertices and shading. Replacing the cropped
    // indices with a full grid must not expose even a one-pixel sliver.
    const edgeCase={wind:30,yaw:-1.1,pitch:-.48,time:4.7,mode:'surface',weather:'day'};
    const cropped=render(edgeCase),rings=waterMesh.geometry;
    const {widthSegments,heightSegments}=rings.parameters;
    const complete=new THREE.PlaneGeometry(1,1,widthSegments,heightSegments);
    if(rings.drawRange.count>=complete.index.count)throw new Error('No offscreen triangles culled');
    waterMesh.geometry=complete;
    identical(cropped,render(edgeCase),'Angular culling changed visible water');
    waterMesh.geometry=rings;
    complete.dispose();
    for(const atmosphere of [-.01,1.01,NaN,Infinity,'0']){
      try{view.render({atmosphere});}
      catch(error){if(error instanceof RangeError)continue;throw error;}
      throw new Error('Invalid atmosphere accepted: '+atmosphere);
    }
    const unobscured=render({weather:'day',atmosphere:0});
    let coastDelta=0;
    for(let i=width*height*2;i<day.length;i+=4){
      if(Math.abs(day[i]-unobscured[i])>6)coastDelta++;
    }
    if(coastDelta<width*height*.01)throw new Error('Atmosphere did not affect distant terrain');
    identical(day,render({weather:'day',atmosphere:1}),'Restoring haze changed the day view');
    // At a downward viewing angle the foreground sees the shelf through
    // the water. Read the bottom quarter first (WebGL's origin is below).
    const shelf={weather:'day',wind:3,pitch:-.4};
    const near=width*height/4;
    function identical(a,b,label){
      if(!a.every((byte,i)=>byte===b[i]))throw new Error(label);
    }
    for(const clarity of [-.01,1.01,NaN,Infinity,'0.5']){
      try{view.render({...shelf,clarity});}
      catch(error){if(error instanceof RangeError)continue;throw error;}
      throw new Error('Invalid water clarity accepted: '+clarity);
    }
    identical(render(shelf),render({...shelf,clarity:.82}),'Unexpected default clarity');
    const still=render({wind:0,weather:'day',clarity:1});
    const opaque=render({wind:0,weather:'day',clarity:0});
    identical(still.subarray(near*12),opaque.subarray(near*12),'Clarity changed the sky');
    const clear=render({...shelf,clarity:1}),cloudy=render({...shelf,clarity:0});
    const bed=render({...shelf,mode:'bed',clarity:0});
    checkDifferent(bed,clear,'exposed seabed');
    identical(bed,render({...shelf,mode:'bed',clarity:1,time:8,wind:10}),'Exposed seabed changed with waves');
    const rough={...shelf,wind:17};
    checkDifferent(render({...rough,clarity:1}),render({...rough,clarity:0}),'rough-water transmission');
    let contrast=0;
    for(let i=0;i<near*4;i+=4){
      for(let j=0;j<3;j++)contrast+=Math.abs(clear[i+j]-cloudy[i+j]);
    }
    const foregroundDelta=contrast/(near*3);
    if(foregroundDelta<2)throw new Error('Clarity barely changes the shelf: '+foregroundDelta);
    const calm={...shelf,wind:0,clarity:1};
    identical(render(calm),render({...calm,time:11}),'Still water flickers without wind');
    function diagnostic(mode){
      const options={...shelf,wind:17,mode};
      const pixels=render({...options,clarity:0});
      identical(pixels,render({...options,clarity:1}),'Clarity changed the '+mode+' diagnostic');
      return pixels;
    }
    diagnostic('surface');
    const foam=diagnostic('foam');
    const breaking=diagnostic('breaking');
    checkDifferent(breaking,foam,'production vs wake');
    // Bright coverage measures the diagnostic image only, not a physical
    // whitecap area. Exclude the sky and the darker base normal shading.
    function whitecaps(pixels){
      let n=0;
      for(let i=0;i<pixels.length/2;i+=4){
        if(pixels[i]+2*pixels[i+1]+pixels[i+2]>4*125)n++;
      }
      return n/(width*height/2);
    }
    const calmFoam=whitecaps(render({...calm,mode:'foam'})),stormFoam=whitecaps(foam);
    if(calmFoam!==0||stormFoam<.005)throw new Error('Unexpected foam coverage: '+[calmFoam,stormFoam]);
    checkDifferent(render({...shelf,wind:17,time:8,mode:'foam'}),foam,'wake motion');
    identical(foam,render({...shelf,wind:17,mode:'foam'}),'Rewinding changed the wake');
    checkDifferent(render({...shelf,clarity:1,time:8}),clear,'shelf motion');
    identical(clear,render({...shelf,clarity:1}),'Rewinding changed the shelf');
    // Calm water isolates the wake. Its source may sit above mid-frame,
    // so inspect the entire image and avoid tying the test to a hull pixel.
    const launch={weather:'day',time:0,wind:0,pitch:-.14,clarity:.62};
    for(const options of [{boat:1},{boat:'true'},{boat:null},
      ...[1.99,12.01,NaN].map(cameraHeight=>({cameraHeight})),
      ...[-.01,14e7+1,Infinity].map(boatDistance=>({boatDistance})),
      ...[NaN,Infinity,'0'].map(boatOrbit=>({boatOrbit})),
      ...[[],[{time:1,speed:7}]].map(boatCourse=>({boat:true,boatCourse})),
      ...[-.01,14.01,Infinity,NaN,'7'].map(boatSpeed=>({boat:true,boatSpeed}))]){
      try{view.render({...launch,...options});}
      catch(error){if(error instanceof RangeError)continue;throw error;}
      throw new Error('Invalid motorboat options accepted: '+JSON.stringify(options));
    }
    const stopped={...launch,boat:true,boatSpeed:0},moving={...stopped,boatSpeed:7};
    if(changedPixels(render(launch),render(stopped))<32)throw new Error('Missing boat at rest');
    const cruise={...moving,time:.5,cameraHeight:3.38,pitch:-.23};
    const withSpray=render(cruise);
    // Translate the viewport by one pixel without changing the wave phases,
    // droplet ages or camera. Opacity must travel with the spray. Read alpha
    // alone because the colour response includes a screen-space vignette.
    const {sprayShiftError,sprayClockError}=(()=>{
      const target=new THREE.WebGLRenderTarget(width+1,height,{depthBuffer:false});
      const clear=renderer.getClearColor(new THREE.Color()),alpha=renderer.getClearAlpha();
      function coverage(x,time){
        if(time!==undefined){
          renderer.setRenderTarget(null);
          renderer.setClearColor(clear,alpha);
          render({...cruise,weather:'sunset',time});
        }
        const rgba=new Uint8Array(width*height*4);
        renderer.setClearColor(0,0);
        target.viewport.set(x,0,width,height);
        renderer.setRenderTarget(target);
        renderer.render(spray,sprayCamera);
        renderer.readRenderTargetPixels(target,x,0,width,height,rgba);
        return rgba;
      }
      function compare(a,b,label){
        let total=0,error=0;
        for(let i=3;i<a.length;i+=4){
          total+=a[i];
          error+=Math.abs(a[i]-b[i]);
        }
        if(total<255||error>.005*total)throw new Error('Spray coverage changed at '+label+': '+[total,error]);
        return error/total;
      }
      try{
        const sprayShiftError=compare(coverage(0),coverage(1),'viewport shift');
        // The previous clock wrapped at 4096 s and rebuilt every live drop.
        // Also straddle the full period of the launch seed increments.
        const sprayClockError=Math.max(...[4096,540].map(t=>
          compare(coverage(0,t-1e-6),coverage(0,t+1e-6),t+' s')));
        return {sprayShiftError,sprayClockError};
      }finally{
        renderer.setRenderTarget(null);
        renderer.setClearColor(clear,alpha);
        target.dispose();
      }
    })();
    spray.geometry.setDrawRange(0,0);
    if(changedPixels(withSpray,render(cruise))<6)throw new Error('No airborne spray in calm conditions');
    spray.geometry.setDrawRange(0,Infinity);
    identical(withSpray,render({...cruise,boatDistance:3.5}),'Incorrect default travel');
    checkDifferent(render({...cruise,boatDistance:0}),withSpray,'travel through water');
    const wash=surfaceMaterial.uniforms.turbulence.value;
    const version=wash.version;
    const side=render({...cruise,boatOrbit:-1.3});
    if(wash.version!==version)throw new Error('Paused orbit re-uploaded boat-local wash');
    checkDifferent(side,withSpray,'orbit around launch');
    const {vessel,bedOffset}=surfaceMaterial.uniforms;
    const position=vessel.value;
    if(Math.hypot(position.x+bedOffset.value.x-1.28-3.5*position.z,
      position.y+bedOffset.value.y+11.67-3.5*position.w)>1e-6)
      throw new Error('Orbit moved the hull relative to the shelf');
    identical(withSpray,render({...cruise,boatOrbit:2*Math.PI}),'Full orbit changed the scene');
    const cut={...cruise,time:2.08,boatCourse:[{time:0,speed:7},{time:2,speed:0}]};
    const falling=render(cut);
    spray.geometry.setDrawRange(0,0);
    if(changedPixels(falling,render(cut))<6)throw new Error('Airborne spray vanished at throttle cut');
    spray.geometry.setDrawRange(0,Infinity);
    render({...cut,time:2.6,wind:1});
    if(spray.visible||!surfaceMaterial.uniforms.trailActive.value)
      throw new Error('Residual foam alone should not schedule a spray pass');
    render({...launch,wind:17});
    if(!spray.visible)throw new Error('Missing wind-driven spray pass');
    // Both earlier resets crossed a whole field of unrelated ripple samples.
    // A two-microsecond step with no boat isolates wind drift. Then cross
    // the old distance limit at a fixed time with a live wake.
    const windy={...cruise,weather:'sunset',boat:false,wind:7};
    const sailing={...cruise,weather:'sunset',time:1,wind:5};
    const rippleJumps=[
      changedPixels(render({...windy,time:4096-1e-6}),render({...windy,time:4096+1e-6})),
      changedPixels(render({...sailing,boatDistance:8192-1e-6}),render({...sailing,boatDistance:8192+1e-6})),
    ];
    if(Math.max(...rippleJumps)>.005*width*height)throw new Error('Surface texture jumped: '+rippleJumps);
    let boatFoam;
    for(const mode of ['surface','breaking','foam']){
      const reference=render({...launch,mode});
      identical(reference,render({...stopped,mode}),'Idle motor changed '+mode);
      const wake=render({...moving,mode});
      // In the foam diagnostics, small changes in the normal alone must
      // not pass as a production event or a patch of white water.
      if(changedPixels(wake,reference,mode==='surface'?6:96)<16)
        throw new Error('No motorboat wake in '+mode);
      if(mode==='foam')boatFoam=wake;
    }
    if(changedPixels(boatFoam,render({...moving,mode:'foam',time:.5}))<16)
      throw new Error('Stationary wake with motor running');
    const coast={...stopped,mode:'foam',boatCourse:[{time:0,speed:7},{time:2,speed:0}]};
    const lingering=render({...coast,time:2.4});
    coast.boatCourse[0].speed=0;
    const edited=render({...coast,time:2.4});
    coast.boatCourse[0].speed=7;
    const flat=render({...stopped,mode:'foam'});
    identical(edited,flat,'In-place edit of past speed left stale foam');
    if(changedPixels(lingering,flat,96)<16)throw new Error('Wake vanished at throttle cut');
    identical(flat,render({...coast,time:8}),'Wake did not drain');
    identical(lingering,render({...coast,time:2.4}),'Residual wake seek changed the image');
    render({...moving,boatSpeed:14});
    identical(boatFoam,render({...launch,boat:true,mode:'foam'}),'Default speed or wake rewind mismatch');
    changed({weather:'squall'},day);
    identical(first,render(),'Ocean rewind changed the image');
    // An embedding application may draw into a colour-only render target.
    // Both temporary passes must give it back, with water in front of sky.
    const colour=new THREE.WebGLRenderTarget(width,height,{depthBuffer:false});
    renderer.setRenderTarget(colour);
    renderer.autoClear=false;
    function offscreen(clarity){
      view.render({...shelf,time:5,clarity});
      if(renderer.getRenderTarget()!==colour)throw new Error('Lost host render target');
      const pixels=new Uint8Array(width*height*4);
      renderer.readRenderTargetPixels(colour,0,0,width,height,pixels);
      return pixels;
    }
    checkDifferent(offscreen(1),offscreen(0),'offscreen clarity');
    renderer.autoClear=true;
    renderer.setRenderTarget(null);
    colour.dispose();
    // Intersect known targets on the coast cylinder. The same point must
    // have the same atlas angles from the eye and via its specular image.
    // Only the horizontal distance to the cylinder changes at the bounce.
    function checkCoast(){
      const V=THREE.Vector3;
      const uniforms={...surfaceMaterial.uniforms,startAt:{value:new V()},incident:{value:new V()},
        facet:{value:new V()},extent:{value:0},probe:{value:0}};
      const material=new THREE.ShaderMaterial({
        uniforms,vertexShader:screenVertex,depthTest:false,depthWrite:false,
        fragmentShader:environment+coastProjection+`
          uniform vec4 vessel;
          uniform float waterline;
        `+immersedHull+`
          uniform int probe;
          uniform vec3 startAt,incident,facet;
          uniform float extent;
          void main(){
            vec3 ray=normalize(incident);
            if(dot(facet,facet)>.5)ray=reflect(ray,normalize(facet));
            if(probe==1){
              vec3 hit=coastHitAt(startAt,ray,0.,295.,vec2(150.,530.));
              gl_FragColor=vec4(bandUV(hit,0.)*vec2(textureSize(coastLight,0)),hit.z,1.);
            }else if(probe==2){
              gl_FragColor=vec4(traceHull(startAt,ray),0.,0.,1.);
            }else gl_FragColor=vec4(coastUV(startAt,ray,extent),1.);
          }`,
      });
      const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
      quad.frustumCulled=false;
      const target=new THREE.WebGLRenderTarget(1,1,{type:THREE.FloatType,depthBuffer:false});
      const pixel=new Float32Array(4),camera=new THREE.Camera();
      let angleError=0,rangeError=0,coastMotion=0;
      function project(label,from,hit,incident=hit.clone().sub(from),facet=new V()){
        const radius=Math.hypot(hit.x,hit.z);
        uniforms.startAt.value.copy(from);
        uniforms.incident.value.copy(incident);
        uniforms.facet.value.copy(facet);
        uniforms.extent.value=radius;
        renderer.render(quad,camera);
        renderer.readRenderTargetPixels(target,0,0,1,1,pixel);
        const bearing=Math.atan2(hit.x,-hit.z),elevation=Math.atan2(hit.y,radius);
        const distance=Math.hypot(hit.x-from.x,hit.z-from.z);
        angleError=Math.max(angleError,Math.abs(pixel[0]-bearing),Math.abs(pixel[1]-elevation));
        rangeError=Math.max(rangeError,Math.abs(pixel[2]-distance));
        if(!(pixel[3]===1&&angleError<8e-5&&rangeError<.003))
          throw new Error('Coast projection '+label+' returned '+pixel+' for '+[bearing,elevation,distance]);
      }
      renderer.setRenderTarget(target);
      try{
        const eye=new V(14,6,-3),peak=new V(-81,18,-177);
        project('direct',eye,peak);
        // Intersect the line from the virtual eye below calm water with y=0.
        const flat=new V(eye.x,-eye.y,eye.z).lerp(peak,eye.y/(peak.y+eye.y));
        project('flat reflection',flat,peak,flat.clone().sub(eye),new V(0,1,0));
        // The normal bisects the two directions away from a raised facet.
        const wave=new V(-10,.42,-42);
        const incoming=wave.clone().sub(eye).normalize();
        const normal=peak.clone().sub(wave).normalize().sub(incoming).normalize();
        project('tilted reflection',wave,peak,incoming,normal);
        // Parallel horizontal sight lines at different heights and offsets.
        project('low eye',new V(0,2,0),new V(0,2,-205));
        project('high eye',new V(0,12,0),new V(0,12,-205));
        project('parallax',new V(48,12,26),new V(48,12,-Math.sqrt(205**2-48**2)));
        project('shore below eye',eye,new V(55,.25,-197));
        project('distant ridge',eye,new V(-2130,665,-3920));

        // This bearing used to jump by more than 100 source texels in
        // one frame when the lookup alternated between adjacent cliffs.
        const orbit=-.42;
        function readRay(from,ray){
          uniforms.startAt.value.copy(from);
          uniforms.incident.value.copy(ray);
          renderer.render(quad,camera);
          renderer.readRenderTargetPixels(target,0,0,1,1,pixel);
          if(pixel[3]!==1)throw new Error('Empty optical probe');
          return pixel;
        }
        uniforms.probe.value=1;
        const ray=new V(Math.sin(-.8416),Math.tan(.05928),-Math.cos(-.8416));
        function projected(distance){
          renderer.setRenderTarget(null);
          render({boat:true,boatOrbit:orbit,wind:0,boatSpeed:6,boatDistance:distance});
          renderer.setRenderTarget(target);
          const {x,y:z}=uniforms.coastOffset.value;
          const [u,v,t]=readRay(new V(x,2.54,z),ray);
          if(!(t>90&&t<600))throw new Error('Missing near cliff');
          return new THREE.Vector2(u,v);
        }
        coastMotion=projected(66).distanceTo(projected(66.1));
        if(!(coastMotion>.001&&coastMotion<.5))throw new Error('Unstable cliff parallax '+coastMotion);

        // Midship section at local y=-0.02 m. Test the actual orientation
        // of a moving boat and a ray passing outside the hull.
        uniforms.probe.value=2;
        const pose=uniforms.worldToHull.value.clone().invert();
        const from=new V(1.3,-.02,0).applyMatrix4(pose);
        const inward=new V(-1,0,0).transformDirection(pose);
        const t=readRay(from,inward)[0];
        const expected=1.3-1.03*(.958+(.989-.958)*((.49-.02)/1.128-.38)/(.735-.38));
        if(!(Math.abs(t-expected)<.01&&readRay(from,inward.negate())[0]<0))
          throw new Error('Immersed hull hit '+t+' vs '+expected);
      }finally{
        renderer.setRenderTarget(null);
        target.dispose();material.dispose();quad.geometry.dispose();
      }
      return {angleError,rangeError,coastMotion};
    }
    const coastErrors=checkCoast();
    // Exercise the full compositing path too. Use one solid red wall at
    // 205 m with a crest 0.075 radians above mean water. Raising the eye
    // must lower both edges of the image, including the reflected crest.
    function checkWaterline(){
      const {coast,coastLight}=surfaceMaterial.uniforms;
      const saved=[coast.value,coastLight.value];
      const radiance=new Uint8Array(4*240),depth=new Uint8Array(4*480);
      for(let y=0;y<80;y++){
        depth[4*(240+y)+3]=1+Math.round(254*(1/205-1/530)/(1/150-1/530));
        if(y<22)radiance.set([192,0,0,255],4*y);
      }
      const wall=new THREE.DataTexture(radiance,1,240);
      const range=new THREE.DataTexture(depth,1,480);
      wall.needsUpdate=range.needsUpdate=true;
      const options={weather:'day',wind:0,pitch:0,yaw:0,clarity:0};
      function isRed(pixels,offset){
        const index=4*((height/2+offset)*width+width/2);
        return pixels[index]>pixels[index+1]+60;
      }
      try{
        coast.value=range;
        coastLight.value=wall;
        const low=render({...options,cameraHeight:2});
        const high=render({...options,cameraHeight:12});
        // Focal length ~178 px. Crest at +11.6 and +3.0 px, mirror at
        // -15.1 and -23.8 px. The shoreline is at -1.7 and -10.4 px.
        if(!isRed(low,7)||isRed(high,7)||isRed(low,-19)||!isRed(high,-19))
          throw new Error('Direct and reflected crests did not follow camera height');
        for(let y=-13;y<=1;y++){
          if(!isRed(low,y)||!isRed(high,y))throw new Error('Gap at the waterline on row '+y);
        }
      }finally{
        [coast.value,coastLight.value]=saved;
        wall.dispose();range.dispose();
      }
    }
    checkWaterline();
    // The pixel row just below this sunset horizon straddles the last
    // ring. Differentiating extrapolated positions there used to spread
    // the sun into a bright line across the reflected mountains.
    function checkSunFootprint(){
      const options={weather:'sunset',wind:1.2,boat:true,boatSpeed:5,time:1.55,
        pitch:-.145,cameraHeight:2.88,boatOrbit:-.335,clarity:.9};
      render(options); // Populate the weather cache before limiting the draw.
      const strip=new Uint8Array(72*3*4);
      renderer.setSize(1152,648,false);
      renderer.setScissor(790,439,72,3);
      renderer.setScissorTest(true);
      try{
        view.render(options);
        gl.readPixels(790,439,72,3,gl.RGBA,gl.UNSIGNED_BYTE,strip);
      }finally{
        renderer.setScissorTest(false);
        renderer.setSize(width,height,false);
      }
      let line=0,light=0;
      for(let x=0;x<72;x++){
        const i=4*x+1;
        light+=strip[i+288];
        line+=strip[i+288]-.5*(strip[i]+strip[i+576]);
      }
      if(!(light>72*20&&line<72*15))throw new Error('Invalid sunset waterline '+[light/72,line/72]);
      return line/72;
    }
    const horizonExcess=checkSunFootprint();
    // Use the production vertex program to compute three rows of points in
    // a float target. Only their clip-space placement changes. Restrict the
    // comparison to nearby rings where all 24 frequencies are retained.
    const count=96,uv=new Float32Array(count*3*2);
    for(let i=0;i<3*count;i++){
      const j=i%count;
      uv[i*2]=(j+.5)/count;
      uv[i*2+1]=.31*((j*19)%count)/count;
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(count*9),3));
    geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
    const probe=new THREE.ShaderMaterial({
      uniforms:surfaceMaterial.uniforms,depthWrite:false,depthTest:false,
      vertexShader:surfaceMaterial.vertexShader.replace('void main()', 'void displace()')+`
        varying vec4 result;
        void main(){
          displace();
          int row=gl_VertexID/${count};
          result=row==0?vec4(world,boatActive?frothLift:label.x):row==1?vec4(normalAtWave,label.y):vec4(horizontalArea,aeration);
          vec2 index=vec2(gl_VertexID%${count},row);
          gl_Position=vec4((index+.5)/vec2(${count},3)*2.-1.,0.,1.);
          gl_PointSize=1.;
        }`,
      fragmentShader:'varying vec4 result; void main(){gl_FragColor=result;}',
    });
    const points=new THREE.Points(geometry,probe);
    points.frustumCulled=false;
    const buffer=new THREE.WebGLRenderTarget(count,3,{type:THREE.FloatType,depthBuffer:false});
    const data=new Float32Array(count*12),camera=new THREE.Camera();
    const peaks=[0,0,0,0,0];
    let samples=0,producing=0,draining=0;
    function readVertices(options){
      view.render(options);
      renderer.setRenderTarget(buffer);
      renderer.render(points,camera);
      renderer.readRenderTargetPixels(buffer,0,0,count,3,data);
      renderer.setRenderTarget(null);
    }
    for(const [wind,time] of [[0,0],[3,.125],[10,2],[16,8.52],[24,29.9]]){
      readVertices({wind,time});
      const sea=createSwell({wind});
      for(let j=0;j<count;j++){
        const i=j*4,k=i+count*4,m=k+count*4,x=data[i+3],z=data[k+3];
        const s=sea.sample(x,z,time);
        const {source,fresh,residual}=sea.foam(x,z,time);
        const expected=[...s.position,...s.normal,s.jacobian,source,fresh,residual];
        if(source>.01)producing++;
        if(source===0&&residual>.01)draining++;
        const actual=[data[i],data[i+1],data[i+2],data[k],data[k+1],data[k+2],data[m],data[m+1],data[m+2],data[m+3]];
        for(let l=0;l<actual.length;l++){
          const field=l<3?0:l<6?1:l===6?2:l===7?3:4;
          peaks[field]=Math.max(peaks[field],Math.abs(actual[l]-expected[l]));
        }
        samples++;
      }
    }
    // Extend the probe beyond the near rings. At zero wind any change in
    // vertex height must come from the motor, independently of shading.
    for(let j=0;j<count;j++){
      uv[2*j]=.25+.5*(j+.5)/count;
      uv[2*j+1]=.26+.39*((j*37)%count)/count;
    }
    geometry.attributes.uv.needsUpdate=true;
    let wakeError=0,liftError=0,peakLift=0;
    function sampleLift(x,z){
      if(Math.abs(x)>=8||z<=-4||z>=20)return 0;
      const {width:w,height:h,data}=surfaceMaterial.uniforms.turbulence.value.image;
      const u=(x+8)/16,v=(z+4)/24;
      const a=u*w-.5,b=v*h-.5,i=Math.floor(a),j=Math.floor(b);
      const read=(x,y)=>data[4*(Math.max(0,Math.min(w-1,x))+w*Math.max(0,Math.min(h-1,y)))+3];
      const row=y=>read(i,y)*(i+1-a)+read(i+1,y)*(a-i);
      const edge=t=>{const s=Math.min(1,Math.min(t,1-t)/.085);return s*s*(3-2*s);};
      return (row(j)*(j+1-b)+row(j+1)*(b-j)-128)/255*.53*edge(u)*edge(v);
    }
    function checkWake(boatSpeed){
      readVertices({time:0,wind:0,boat:true,boatSpeed,mode:'surface'});
      const {x,y:z,z:dx,w:dz}=surfaceMaterial.uniforms.vessel.value;
      let peak=0;
      for(let i=0;i<count;i++){
        const u=data[i*4]-x,v=data[i*4+2]-z,actual=data[i*4+1];
        const xq=-dz*u+dx*v,zq=-dx*u-dz*v;
        const expected=wakeHeight(xq,zq,boatSpeed),lift=data[i*4+3];
        wakeError=Math.max(wakeError,Math.abs(actual-lift-expected));
        liftError=Math.max(liftError,Math.abs(sampleLift(xq,zq)-lift));
        peakLift=Math.max(peakLift,Math.abs(lift));
        peak=Math.max(peak,Math.abs(actual));
      }
      return peak;
    }
    const wakeMetres=checkWake(7);
    if(!(wakeMetres>.001)||checkWake(0)!==0)throw new Error('Invalid hull wave displacement: '+wakeMetres);
    for(const speed of [1,4,10,14])checkWake(speed);
    if(!(wakeError<1e-4))throw new Error('Wake vertex disagreement: '+wakeError);
    if(!(peakLift>.005&&liftError<.003))throw new Error('Aerated surface disagreement: '+[peakLift,liftError]);
    // At rest on calm water the only surface terms are the aerated layer
    // and the free waves. Compare the latter against a CPU bicubic sample.
    const boatCourse=[{time:0,speed:8},{time:2,speed:0}];
    const residual=createRelease();
    residual.update(3,boatCourse);
    readVertices({time:3,wind:0,boat:true,boatCourse,mode:'surface'});
    const cubic=(a,b,c,d,t)=>b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)));
    const {x:ox,y:oz,z:dx,w:dz}=surfaceMaterial.uniforms.vessel.value;
    let releaseError=0,peakRelease=0;
    for(let i=0;i<count;i++){
      const u=data[i*4]-ox,v=data[i*4+2]-oz;
      const x=-dz*u+dx*v,z=-dx*u-dz*v;
      if(Math.abs(x)>12||z< -10||z>26)continue;
      const a=x*4+64,b=z*4+64,col=Math.floor(a),row=Math.floor(b);
      function along(j){
        const k=j*residual.width+col,h=residual.data;
        return cubic(h[k-1],h[k],h[k+1],h[k+2],a-col);
      }
      const expected=cubic(along(row-1),along(row),along(row+1),along(row+2),b-row);
      const actual=data[i*4+1]-data[i*4+3];
      releaseError=Math.max(releaseError,Math.abs(expected-actual));
      peakRelease=Math.max(peakRelease,Math.abs(actual));
    }
    if(!(peakRelease>.004&&releaseError<1e-4))throw new Error('Free wave disagreement: '+[peakRelease,releaseError]);
    readVertices({time:8,wind:0,boat:true,boatCourse,mode:'surface'});
    for(let i=0;i<count;i++)if(data[i*4+1]!==0)throw new Error('Free wave survived its lifetime');
    buffer.dispose();probe.dispose();geometry.dispose();
    if(!producing||!draining)throw new Error('Missing production or residual samples');
    if(!peaks.every((error,i)=>error<(i===3?.001:.0001)))throw new Error('Wave vertex disagreement: '+peaks);
    if(!memory.geometries||!memory.textures||!programs.length)throw new Error('No active ocean resources');
    view.dispose();view.dispose();
    if(memory.geometries||memory.textures||programs.length)throw new Error('Ocean resources still allocated');
    if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw new Error('Ocean invalidated its host context');
    renderer.dispose();
    return {samples,coastErrors,horizonExcess,wakeMetres,wakeError,liftError,peakLift,releaseError,peakRelease,
      sprayShiftError,sprayClockError,rippleJumps,
      positionMetres:peaks[0],normal:peaks[1],jacobian:peaks[2],
      productionRate:peaks[3],foamFraction:peaks[4],producing,draining,foregroundDelta,calmFoam,stormFoam};
  });
  console.log('Ocean vertices and pixels',check);
  await live.close();
  assert.deepEqual(errors,[]);

  const page=await open(390);
  await page.context().setOffline(true);
  page.on('request',req=>{if(/^https?:/.test(req.url()))errors.push(req.url());});
  await page.setContent(await buildStudio());
  await page.waitForSelector('#play[aria-pressed="false"]');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  const picture=()=>page.locator('canvas').screenshot({animations:'disabled'});
  const initial=await picture();
  const frame=page.locator('#frame');
  const clarity=page.locator('#clarity');
  const boat=page.locator('#boat'),speed=page.locator('#boatSpeed');
  const slowdown=page.locator('#slowdown');
  assert.equal(await slowdown.isVisible(),false);
  assert.equal(await speed.isVisible(),false);
  await boat.click();
  await page.waitForFunction(()=>document.querySelector('#frame').value==='0');
  assert.equal(await boat.getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#play').getAttribute('aria-pressed'),'false');
  assert.equal(await speed.inputValue(),'7');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await speed.press('Home');
  assert.equal(await speed.inputValue(),'0');
  await speed.press('End');
  assert.equal(await speed.inputValue(),'14');
  // Stop partway through the run. Seeking across the cut must restore
  // both recorded speeds, including the stop at its exact timestamp.
  await frame.press('PageUp');
  const stopTime=await frame.inputValue();
  assert.ok(Number(stopTime)>0);
  await speed.press('Home');
  await frame.press('ArrowLeft');
  assert.equal(await speed.inputValue(),'14');
  await frame.press('ArrowRight');
  assert.equal(await frame.inputValue(),stopTime);
  assert.equal(await speed.inputValue(),'0');
  assert.equal(await speed.getAttribute('aria-valuetext'),'Moteur arrêté');
  await slowdown.click();
  await page.waitForFunction(()=>document.querySelector('#frame').value==='0');
  assert.equal(await page.locator('#wind').inputValue(),'0');
  assert.equal(await speed.inputValue(),'8');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  for(const [time,value] of [[3.25,'4'],[4,'0'],[2.5,'8']]){
    await frame.evaluate((f,t)=>{f.value=t;f.dispatchEvent(new Event('input'));},time);
    assert.equal(await speed.inputValue(),value);
  }
  await boat.click();
  assert.equal(await slowdown.isVisible(),false);
  assert.equal(await speed.isVisible(),false);
  assert.equal(await clarity.inputValue(),'62');
  await boat.click();
  await page.click('#crests');
  assert.equal(await boat.getAttribute('aria-pressed'),'false');
  assert.equal(await speed.isVisible(),false);
  assert.equal(await page.locator('#wind').inputValue(),'16');
  await page.click('#noMist');
  assert.equal(await page.locator('#noMist').getAttribute('aria-pressed'),'true');
  await page.click('[data-mode="breaking"]');
  assert.equal(await page.locator('[data-mode="breaking"]').getAttribute('aria-pressed'),'true');
  await page.click('[data-mode="bed"]');
  assert.equal(await page.locator('[data-mode="bed"]').getAttribute('aria-pressed'),'true');
  await page.click('#shoals');
  assert.equal(await page.locator('#noMist').getAttribute('aria-pressed'),'false');
  assert.equal(await clarity.inputValue(),'100');
  assert.equal(await page.locator('#wind').inputValue(),'3');
  assert.equal(await page.locator('[data-weather="day"]').getAttribute('aria-pressed'),'true');
  await page.waitForFunction(()=>document.querySelector('#frame').value==='4.7');
  await page.locator('#wind').press('Home');
  await page.locator('canvas').press('ArrowDown');
  await clarity.press('Home');
  assert.equal(await clarity.inputValue(),'0');
  const cloudy=await picture();
  await clarity.press('End');
  assert.equal(await clarity.inputValue(),'100');
  assert.ok(!cloudy.equals(await picture()),'standalone clarity should change the view');
  await page.locator('#wind').press('End');
  await frame.press('Home');
  await page.click('[data-mode="surface"]');
  assert.ok(!initial.equals(await picture()),'standalone controls should change the view');
  await page.click('#reset');
  assert.equal(await clarity.inputValue(),'82');
  await frame.press('Home');
  await page.click('#play');
  await page.waitForSelector('#play[aria-pressed="true"]');
  await page.waitForFunction(()=>Number(document.querySelector('#frame').value)>0);
  await page.click('#play');
  await page.waitForSelector('#play[aria-pressed="false"]');
  // Compare just the rendered scene, excluding the focus outline and
  // interface elements superimposed on the canvas after a key press.
  async function exportScene(){
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#save')]);
    return readFile(await download.path());
  }
  const png=await exportScene();
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.ok(png.readUInt32BE(16)>=320&&png.readUInt32BE(20)>=160&&png.length>5000,'empty PNG');
  // The reflections preset pauses even when other boat presets autoplay.
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.getByRole('button',{name:'Reflets',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#frame').value==='0');
  assert.equal(await page.locator('#play').getAttribute('aria-pressed'),'false');
  assert.equal(await boat.getAttribute('aria-pressed'),'true');
  assert.equal(await speed.inputValue(),'0');
  assert.equal(await page.locator('#wind').inputValue(),'0');
  assert.equal(await clarity.inputValue(),'90');
  assert.equal(await page.locator('[data-weather="day"]').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#noMist').getAttribute('aria-pressed'),'false');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  const canvas=page.locator('canvas');
  const reflected=await exportScene();
  await canvas.press('ArrowLeft');
  assert.ok(!reflected.equals(await exportScene()),'Orbit did not change the view');
  await canvas.press('ArrowRight');
  assert.ok(reflected.equals(await exportScene()),'Horizontal orbit changed the eye height');
  await speed.press('ArrowRight');
  await page.locator('#wind').press('ArrowRight');
  assert.equal(await speed.inputValue(),'0.5');
  assert.equal(await page.locator('#wind').inputValue(),'1');
  assert.deepEqual(errors,[]);
  console.log('Ocean studio OK: '+browser.version()+', WebGL motion, motorboat wake, weather, rewind, modes, disposal, offline playback and PNG.');
}finally{
  await browser.close();server.close();
}
