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
    const {createSwell}=await import('/presentation/swell.js');
    const THREE=await import('/node_modules/three/build/three.module.js');
    const renderer=new THREE.WebGLRenderer(), gl=renderer.getContext();
    const width=224,height=144;
    renderer.setSize(width,height,false);
    const {memory,programs}=renderer.info;
    const view=createOceanView({renderer,quality:'low'});
    // Keep the actual material and packed uniforms for the vertex readback.
    let surfaceMaterial;
    const draw=renderer.render;
    renderer.render=function(scene,camera){
      scene.traverse(m=>{if(m.material?.uniforms?.wave&&m.material.vertexShader.includes('normalAtWave'))surfaceMaterial=m.material;});
      return draw.call(this,scene,camera);
    };
    const initial={time:2,wind:10,weather:'sunset',mode:'beauty'};
    function render(options={}){
      view.render({...initial,...options});
      if(renderer.getRenderTarget())throw new Error('Ocean left a render target bound');
      const pixels=new Uint8Array(width*height*4);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      if(gl.getError()!==gl.NO_ERROR||gl.isContextLost())throw new Error('Ocean readback failed');
      return pixels;
    }
    const first=render();
    renderer.render=draw;
    let min=255,max=0;
    for(let i=0;i<first.length;i+=4){
      const luma=(first[i]+2*first[i+1]+first[i+2])/4;
      min=Math.min(min,luma);max=Math.max(max,luma);
    }
    if(max-min<32)throw new Error('Blank ocean');
    // Count changed pixels in the lower half where the water is visible.
    // Ignore one- or two-level colour differences caused by dithering.
    function checkDifferent(pixels,reference,label){
      let n=0;
      for(let i=0;i<pixels.length/2;i+=4){
        const difference=Math.abs(pixels[i]-reference[i])+Math.abs(pixels[i+1]-reference[i+1])+
          Math.abs(pixels[i+2]-reference[i+2]);
        if(difference>6)n++;
      }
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
    changed({weather:'squall'},day);
    if(!render().every((byte,i)=>first[i]===byte))throw new Error('Ocean rewind changed the image');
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
          result=row==0?vec4(world,label.x):row==1?vec4(normalAtWave,label.y):vec4(compression,0.,1.);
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
    const peaks=[0,0,0];
    let samples=0;
    for(const [wind,time] of [[0,0],[3,.125],[10,2],[16,8.52],[24,29.9]]){
      view.render({wind,time});
      renderer.setRenderTarget(buffer);
      renderer.render(points,camera);
      renderer.readRenderTargetPixels(buffer,0,0,count,3,data);
      renderer.setRenderTarget(null);
      const sea=createSwell({wind});
      for(let j=0;j<count;j++){
        const i=j*4,k=i+count*4,m=k+count*4,x=data[i+3],z=data[k+3];
        const s=sea.sample(x,z,time);
        const expected=[...s.position,...s.normal,s.jacobian,sea.sample(x,z,time-.46).jacobian];
        const actual=[data[i],data[i+1],data[i+2],data[k],data[k+1],data[k+2],data[m],data[m+1]];
        for(let l=0;l<actual.length;l++){
          const field=l<3?0:l<6?1:2;
          peaks[field]=Math.max(peaks[field],Math.abs(actual[l]-expected[l]));
        }
        samples++;
      }
    }
    buffer.dispose();probe.dispose();geometry.dispose();
    if(!peaks.every(error=>error<.0001))throw new Error('Wave vertex disagreement: '+peaks);
    if(!memory.geometries||!memory.textures||!programs.length)throw new Error('No active ocean resources');
    view.dispose();view.dispose();
    if(memory.geometries||memory.textures||programs.length)throw new Error('Ocean resources still allocated');
    if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw new Error('Ocean invalidated its host context');
    renderer.dispose();
    return {samples,positionMetres:peaks[0],normal:peaks[1],jacobian:peaks[2]};
  });
  console.log('Vertex comparison',check);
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
  await page.locator('#wind').press('End');
  await frame.press('Home');
  await page.click('[data-weather="day"]');
  await page.click('[data-mode="surface"]');
  assert.ok(!initial.equals(await picture()),'standalone controls should change the view');
  await page.click('#reset');
  await frame.press('Home');
  await page.click('#play');
  await page.waitForSelector('#play[aria-pressed="true"]');
  await page.waitForFunction(()=>Number(document.querySelector('#frame').value)>0);
  await page.click('#play');
  await page.waitForSelector('#play[aria-pressed="false"]');
  const [download]=await Promise.all([page.waitForEvent('download'),page.click('#save')]);
  const png=await readFile(await download.path());
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.ok(png.readUInt32BE(16)>=320&&png.readUInt32BE(20)>=160&&png.length>5000,'empty PNG');
  assert.deepEqual(errors,[]);
  console.log('Ocean studio OK: '+browser.version()+', WebGL motion, weather, rewind, modes, disposal, offline playback and PNG.');
}finally{
  await browser.close();server.close();
}
