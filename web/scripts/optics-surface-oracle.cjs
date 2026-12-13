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

async function runCase(browser, authored, name, destination) {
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
      for(const [key,value] of Object.entries({mode:kind,reference,x:'.8',history:'0',samples:'1',transmission:'on',ior:'1.52'})) {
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
    const result=await page.evaluate(async ({width,height,toleranceM})=>{
      const {comparePixels,experiment}=await import('/examples/optics/compare.js');
      const {rasterPrimarySurfaces,partitionSurfaces}=await import('/examples/optics/surface-probe.js');
      const {default:init,primarySurfaces}=await import('/build/leptos/scene.js');
      await init();
      const n=width*height;
      const scene=experiment(await (await fetch('/examples/optics/scene.json')).json(),
        {shape:'sphere',x:.8,ior:1.52,transmission:true});
      const words=primarySurfaces(JSON.stringify(scene),width,height);
      const ray={ids:words.subarray(0,n),depth:new Float32Array(words.buffer,words.byteOffset+n*4,n)};
      const lensId=scene.nodes.map(n=>n.id).sort().indexOf('lens')+1;
      const [gpuA,gpuB]=window.frames.gpu,[rasterA,rasterB]=window.frames.raster;
      const [cpuCaseRaster,cpu]=window.frames.cpu;
      const {delta, ...cross}=comparePixels(gpuA,rasterA);
      const front=partitionSurfaces(ray,rasterPrimarySurfaces(scene,width,height),delta,width,height,lensId,toleranceM);
      const double=partitionSurfaces(ray,rasterPrimarySurfaces(scene,width,height,{twoSided:true}),delta,width,height,lensId,toleranceM);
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
        regions:front.regions,doubleSide:double.regions,mutantFovPlus4:mutant.regions,
        masks:Object.fromEntries([['front',front],['double',double],['mutant',mutant]].map(([key,row])=>[key,pack(row.masks)])),
      };
    },{width,height,toleranceM});
    assert.deepEqual(errors,[]);
    const {masks,...report}=result;
    if(destination)for(const [kind,b64] of Object.entries(masks))
      await writeFile(join(destination,`${name}-${kind}.rgba`),Buffer.from(b64,'base64'));
    return {...report,live:{gpu,raster}};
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
    const base=await runCase(browser,scene,'base',destination);
    const clip=await runCase(browser,clipped,'clip',destination);
    console.log(JSON.stringify({browser:browser.version(),node:process.version,width,height,base,clip},null,2));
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
