const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {resolve, extname, join} = require('node:path');
const {readFile, mkdir, writeFile} = require('node:fs/promises');
const origin = 'https://optics-surfaces.test';
const files = /^\/(?:examples\/optics\/[\w.-]+|src\/[\w.-]+\.js|node_modules\/three\/build\/[\w.-]+\.js|build\/(?:optics\.wasm|leptos\/scene(?:\.js|_bg\.wasm)))$/;
const types = {'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm'};
const width = 336, height = 224;
const toleranceM = .015;

function installReadback() {
  const proto = WebGL2RenderingContext.prototype, native = proto.readPixels;
  const left = new WeakMap(), sampleSlots=new WeakSet(), sampleCounts=new WeakMap();
  const locate=proto.getUniformLocation, write=proto.uniform1i;
  proto.getUniformLocation=function(program,name){
    const location=locate.call(this,program,name);
    if(location && name==='uSamples')sampleSlots.add(location);
    return location;
  };
  proto.uniform1i=function(location,value){
    if(location&&sampleSlots.has(location))sampleCounts.set(this,value);
    return write.call(this,location,value);
  };
  proto.readPixels = function(...args) {
    const result = native.apply(this,args);
    const [x,y,w,h,format,type,destination] = args;
    if (this.canvas === document.querySelector('#three') && x===0 && y===0 &&
        w===this.drawingBufferWidth && h===this.drawingBufferHeight &&
        format===this.RGBA && type===this.UNSIGNED_BYTE && destination instanceof Uint8Array) {
      const bytes=new Uint8Array(destination.length);
      for(let j=0;j<h;j++) bytes.set(destination.subarray(j*w*4,(j+1)*w*4),(h-1-j)*w*4);
      left.set(this.canvas,bytes);
    }
    return result;
  };
  window.readOpticsLeft = () => left.get(document.querySelector('#three'));
  window.opticsRaySamples = gl => sampleCounts.get(gl);
}

async function runCase(browser, authored, name, destination, {transmissive=true, forceFront=false}={}) {
  const page=await browser.newPage({viewport:{width:1280,height:920},serviceWorkers:'block'});
  try {
    page.setDefaultTimeout(120000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(installReadback);
    await page.context().route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin||!files.test(url.pathname)||route.request().method()!=='GET'){
        errors.push(url.href);
        return route.abort();
      }
      if(forceFront && url.pathname==='/examples/optics/near-face.js')
        return route.fulfill({contentType:'text/javascript',body:'export function sphereLensSide(mesh, lens, camera, authoredSide) { return authoredSide; }'});
      if(url.pathname==='/examples/optics/scene.json')
        return route.fulfill({json:authored});
      return route.fulfill({path:resolve(__dirname,'..','.'+url.pathname),contentType:types[extname(url.pathname)]});
    });
    let sequence=0;
    async function ready() {
      await page.waitForFunction(old=>{
        const {state,frame}=document.querySelector('#status').dataset;
        return state==='error'||state==='partial'||Number(frame)>old;
      },sequence);
      const state=await page.locator('#status').evaluate(el=>({...el.dataset}));
      assert.equal(state.state,'ready',(await page.locator('#status').textContent())+' '+errors.join('; '));
      sequence=Number(state.frame);
      return state;
    }
    const capture=async (kind, reference)=>{
      const state=await ready();
      for(const [key,value] of Object.entries({mode:kind,reference,x:'.8',history:'0',samples:'1',transmission:transmissive?'on':'off',ior:'1.52'})) {
        if(key==='x')assert.equal(Number(state.x),Number(value));
        else assert.equal(state[key],value,key);
      }
      return page.evaluate(kind=>{
        const l=document.querySelector('#three'),r=document.querySelector('#rust');
        const left=window.readOpticsLeft();
        const gl=l.getContext('webgl2');
        if(!left || left.length!==r.width*r.height*4)throw new Error('Missing live framebuffer');
        return {buffers:[l.width,l.height,r.width,r.height], antialias:gl.getContextAttributes().antialias,
          transfer:gl.drawingBufferColorSpace, msaaSamples:gl.getParameter(gl.SAMPLES),
          raySamples:window.opticsRaySamples(gl), method:document.querySelector('#method').textContent,
          driver:document.querySelector('#driver').textContent,
          ...(kind==='gpu' ? {} : {comparison:document.querySelector('#comparison').dataset.changed})};
      },kind);
    };

    await page.goto(origin+'/examples/optics/index.html');
    await ready();
    if(!transmissive){
      await page.locator('#transmission').uncheck();
      await ready();
    }
    await page.locator('#quality').selectOption('336');
    await ready();
    await page.locator('#position').press('End');
    await ready();
    await page.locator('input[value=gpu]').check();
    const gpu=await capture('gpu','pair');
    const take=label=>page.evaluate(label=>{
      const r=document.querySelector('#rust');
      window.frames??={};
      window.frames[label]=[window.readOpticsLeft(),r.getContext('2d').getImageData(0,0,r.width,r.height).data];
    },label);
    await take('gpu');
    await page.locator('input[value=raster]').check();
    const raster=await capture('raster','pair');
    await take('raster');
    await page.locator('#cpu-reference').check();
    await capture('raster','cpu');
    await take('cpu');
    for(const frame of [gpu,raster]) {
      assert.deepEqual(frame.buffers,[width,height,width,height]);
      assert.equal(frame.transfer,'srgb');
    }
    assert.equal(gpu.antialias,false);
    assert.equal(gpu.msaaSamples,0);
    assert.equal(gpu.raySamples,1);
    assert.match(gpu.method,/Rayons/);
    assert.match(raster.method,/Matériau physique/);
    assert.equal(raster.antialias,true);
    assert.ok(raster.msaaSamples>0);
    assert.match(gpu.driver,/Leptos.*GPU Rust/);
    assert.match(raster.driver,/Leptos.*Three.js/);
    const result=await page.evaluate(async ({width,height,toleranceM,transmissive,forceFront})=>{
      const {comparePixels,experiment}=await import('/examples/optics/compare.js');
      const {rasterPrimarySurfaces,partitionSurfaces}=await import('/examples/optics/surface-probe.js');
      const {default:init,primarySurfaces}=await import('/build/leptos/scene.js');
      await init();
      const n=width*height;
      const scene=experiment(await (await fetch('/examples/optics/scene.json')).json(),
        {shape:'sphere',x:.8,ior:1.52,transmission:transmissive});
      const words=primarySurfaces(JSON.stringify(scene),width,height);
      const ray={ids:words.subarray(0,n),depth:new Float32Array(words.buffer,words.byteOffset+n*4,n)};
      const lensId=scene.nodes.map(n=>n.id).sort().indexOf('lens')+1;
      const [gpuA,gpuB]=window.frames.gpu,[rasterA,rasterB]=window.frames.raster;
      const [cpuCaseRaster,cpu]=window.frames.cpu;
      const {delta, ...cross}=comparePixels(gpuA,rasterA);
      const double=partitionSurfaces(ray,rasterPrimarySurfaces(scene,width,height,{twoSided:true}),delta,width,height,lensId,toleranceM);
      const frontSurfaces=rasterPrimarySurfaces(scene,width,height);
      const front=partitionSurfaces(ray,frontSurfaces,delta,width,height,lensId,toleranceM);
      const policySurfaces=rasterPrimarySurfaces(scene,width,height,{rasterPolicy:true});
      const active=partitionSurfaces(ray,policySurfaces,delta,width,height,lensId,toleranceM);
      let nonLensPolicyChanges=0;
      for(let i=0;i<n;i++) if(frontSurfaces.ids[i]!==lensId&&policySurfaces.ids[i]!==lensId &&
        (frontSurfaces.ids[i]!==policySurfaces.ids[i] || frontSurfaces.depth[i]!==policySurfaces.depth[i])) nonLensPolicyChanges++;
      let clipResidualWitness;
      if(scene.camera.near===4.8 && transmissive && !forceFront){
        const open=structuredClone(scene);
        open.camera.near=.1;
        const openWords=primarySurfaces(JSON.stringify(open),width,height);
        const openZ=new Float32Array(openWords.buffer,openWords.byteOffset+n*4,n);
        const samples=[];
        for(let i=0;i<n;i++) if(ray.ids[i]===lensId && policySurfaces.ids[i]===lensId &&
            Math.abs(ray.depth[i]-policySurfaces.depth[i])>toleranceM){
          if(openWords[i]!==lensId)throw new Error('Missing open-frustum lens entry');
          samples.push({x:i%width,y:Math.floor(i/width),openRayM:openZ[i],
            clippedRayM:ray.depth[i],clippedRasterM:policySurfaces.depth[i]});
        }
        clipResidualWitness=samples;
      }
      let closedForm;
      if(scene.camera.near===undefined && transmissive){
        const fixture={version:'2',
          camera:{kind:'perspective',position:[0,0,0],target:[0,0,1],fov:34,near:4.8,far:10},
          materials:[{id:'glass',baseColor:'#ffffff',transmission:1,ior:1.52,thickness:2}],
          nodes:[{id:'lens',material:'glass',position:[.8,0,5],primitive:{kind:'sphere',radius:1}}]};
        const w=901,h=601, cy=h/2, tan=Math.tan(17*Math.PI/180);
        const raster=rasterPrimarySurfaces(fixture,w,h,{rasterPolicy:true});
        const analytic=primarySurfaces(JSON.stringify(fixture),w,h);
        const analyticZ=new Float32Array(analytic.buffer,analytic.byteOffset+w*h*4,w*h);
        closedForm=[-.25,-.20,-.18,.8].map(x=>{
          const col=Math.round(w/2-.5-x*cy/(5*tan));
          // Camera looks along +Z: world +X is screen left. Use the actual pixel
          // centre x in z=5 metres. Solve (a*z-.8)^2+(z-5)^2=1 for forward z.
          const a=(w/2-.5-col)*tan/cy, A=1+a*a, B=-2*(.8*a+5), C=.8*.8+24;
          const d=B*B-4*A*C;
          const roots=d<0?[]:[(-B-Math.sqrt(d))/(2*A),(-B+Math.sqrt(d))/(2*A)];
          const visible=roots.find(z=>z>=4.8);
          const i=Math.floor(h/2)*w+col;
          return {x,roots,forwardM:visible??0,rayId:analytic[i],rayM:analyticZ[i],
            rasterId:raster.ids[i],rasterM:raster.depth[i]};
        });
      }
      const mutated=structuredClone(scene);
      mutated.camera.fov+=4;
      const mutant=partitionSurfaces(ray,rasterPrimarySurfaces(mutated,width,height),delta,width,height,lensId,toleranceM);
      function summary(a,b){ const {delta,...summary}=comparePixels(a,b); return summary; }
      function pack(bytes){
        const chars=[];
        for(let i=0;i<bytes.length;i+=8192) chars.push(String.fromCharCode(...bytes.subarray(i,i+8192)));
        return btoa(chars.join(''));
      }
      return {
        settings:{camera:{near:.1,far:100,...scene.camera},lens:scene.nodes.find(n=>n.id==='lens').position, ior:1.52,
          raySamples:1,history:0,surfaceSamples:1,rasterAntialias:true,toleranceM},
        gpuPair:summary(gpuA,gpuB),rasterPair:summary(rasterA,rasterB),rasterRepeat:summary(rasterA,cpuCaseRaster),
        gpuVsCpu:summary(gpuA,cpu),cross,
        regions:front.regions,activeSide:active.regions,nonLensPolicyChanges,clipResidualWitness,closedForm,rasterBytes:pack(rasterA),doubleSide:double.regions,mutantFovPlus4:mutant.regions,
        masks:Object.fromEntries([['front',front],['policy',active],['double',double],['mutant',mutant]].map(([key,row])=>[key,pack(row.masks)])),
      };
    },{width,height,toleranceM,transmissive,forceFront});
    assert.deepEqual(errors,[]);
    const {masks,rasterBytes,...report}=result;
    if(destination)for(const [kind,b64] of Object.entries(masks))
      await writeFile(join(destination,`${name}-${kind}.rgba`),Buffer.from(b64,'base64'));
    return {report:{...report,live:{gpu,raster}},rasterBytes};
  } finally {await page.close();}
}

(async()=>{
  const destination=process.argv[2];
  if(destination) await mkdir(destination,{recursive:true});
  const browser=await chromium.launch({
    ...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-proxy-server'],
  });
  try {
    const scene=JSON.parse(await readFile(resolve(__dirname,'../examples/optics/scene.json'),'utf8'));
    const clipped=structuredClone(scene);
    clipped.camera.near=4.8; // intersects the off-axis glass sphere
    const nonclipped=await runCase(browser,scene,'base',destination);
    const nonclippedFront=await runCase(browser,scene,'base-old',undefined,{forceFront:true});
    const {report:base}=nonclipped;
    assert.equal(nonclipped.rasterBytes,nonclippedFront.rasterBytes,'default optics outside glass must be byte-identical');
    const near=await runCase(browser,clipped,'clip',destination);
    const nearFront=await runCase(browser,clipped,'clip-old',undefined,{forceFront:true});
    const {report:clip}=near;
    const updated=Buffer.from(near.rasterBytes,'base64'), old=Buffer.from(nearFront.rasterBytes,'base64');
    let visiblyChanged=0;
    for(let i=0;i<updated.length;i+=4) if (updated.subarray(i,i+4).compare(old.subarray(i,i+4))) visiblyChanged++;
    assert.ok(visiblyChanged>1000,'real optics raster image must change under clipping');
    const opaque=await runCase(browser,clipped,'opaque',destination,{transmissive:false});
    const opaqueFront=await runCase(browser,clipped,'opaque-old',undefined,{transmissive:false,forceFront:true});
    assert.equal(opaque.rasterBytes,opaqueFront.rasterBytes,'opaque controls must be byte-identical');
    const beyond=structuredClone(scene);
    beyond.camera.near=7;
    const farSide=await runCase(browser,beyond,'beyond',destination);
    const farSideFront=await runCase(browser,beyond,'beyond-old',undefined,{forceFront:true});
    assert.equal(farSide.rasterBytes,farSideFront.rasterBytes,'wholly clipped sphere must stay absent');
    assert.equal(farSide.report.activeSide.lens.pixels,0);
    assert.deepEqual(base.activeSide,base.regions);
    assert.deepEqual(base.closedForm.map(p=>p.rayId),[0,1,1,1]);
    assert.deepEqual(base.closedForm.map(p=>p.rasterId),[0,1,1,1]);
    assert.ok(base.closedForm[1].roots[0]>=4.8);
    assert.ok(base.closedForm[2].roots[0]<4.8 && base.closedForm[2].roots[1]>4.8);
    for(const point of base.closedForm){
      assert.ok(Math.abs(point.rayM-point.forwardM)<.00001);
      assert.ok(Math.abs(point.rasterM-point.forwardM)<.015);
    }
    assert.equal(clip.nonLensPolicyChanges,0);
    assert.ok(clip.clipResidualWitness.length>=clip.activeSide.lens.depthOver);
    assert.equal(clip.activeSide.lens.idMismatch,0,'lens-only policy restores interior exits');
    assert.ok(clip.activeSide.other.idMismatch<1000,'other meshes retain their face policies');
    console.log(JSON.stringify({browser:browser.version(),node:process.version,width,height,base,clip,visiblyChanged},null,2));
    for (const result of [base,clip]) {
      assert.equal(result.gpuPair.changed,0);
      assert.equal(result.rasterPair.changed,0);
      assert.equal(result.rasterRepeat.changed,0);
      assert.ok(result.gpuVsCpu.maximum<=2 && result.gpuVsCpu.changed<100,
        'analytic GPU shading and Rust primary-ray oracle are unrelated if this gate fails');
      assert.ok(result.cross.changed>width*height/4);
      assert.equal(Object.values(result.regions).reduce((n,r)=>n+r.pixels,0),width*height);
      assert.equal(Object.values(result.regions).reduce((n,r)=>n+r.colorChanged,0),result.cross.changed);
    }
    assert.ok(base.regions.lens.colorChanged>1000);
    assert.equal(base.regions.lens.idMismatch,0);
    assert.equal(base.regions.lens.depthOver,0);
    assert.equal(base.regions.other.idMismatch,0);
    assert.ok(base.mutantFovPlus4.other.depthOver>1000,'bad camera cannot pass the interior depth check');
    assert.ok(clip.regions.lens.idMismatch>1000,'the near cut exposes a real raster side-policy difference');
    assert.ok(clip.doubleSide.lens.idMismatch<clip.regions.lens.idMismatch/20,'two-sided diagnostic distinguishes clipping from culling');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
