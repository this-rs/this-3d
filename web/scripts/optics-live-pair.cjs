const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {resolve, extname} = require('node:path');
const origin = 'https://optics-live.test';
const files = /^\/(?:examples\/optics\/[\w.-]+|src\/[\w.-]+\.js|node_modules\/three\/build\/[\w.-]+\.js|build\/(?:optics\.wasm|leptos\/scene(?:\.js|_bg\.wasm)))$/;
const types = {'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm'};
const width = 600, height = 400;

// Instrument only the browser's real comparison UI; no detached benchmark
// renders or alternative control path. Pixel capture is a separate phase.
function installProbe() {
  const proto = WebGL2RenderingContext.prototype, states = new WeakMap(), shaders = new WeakMap();
  const context = gl => {
    if (!states.has(gl)) states.set(gl, {scissor:false, rectangle:null});
    return states.get(gl);
  };
  const sampleLocations = new WeakSet();
  let mode, input, active;
  const left = gl => gl.canvas === document.querySelector('#three');
  const bucket = gl => {
    if (!active.has(gl)) active.set(gl, {
      pane:left(gl) ? 'three' : 'leptos', draws:0, submittedPixels:0, drawApiMs:0, reads:[],
    });
    return active.get(gl);
  };

  function wrap(name, next) {
    const original = proto[name];
    proto[name] = function(...args) {return next(this, original, args);};
  }
  wrap('shaderSource', (gl, fn, args) => {
    const source = args[1];
    // Both compiled fragment programs embed the shared GLSL literal; strip
    // only framework prepended version/defines, not the shader body.
    if (source.includes('uCenter[') && source.includes('uSamples')) {
      const first = source.indexOf('precision highp float;');
      if (first < 0) throw new Error('Unexpected shared shader source');
      shaders.set(gl, source.slice(first).trim());
    }
    return fn.apply(gl, args);
  });
  wrap('getUniformLocation', (gl, fn, args) => {
    const location = fn.apply(gl, args);
    if (location && args[1] === 'uSamples') sampleLocations.add(location);
    return location;
  });
  wrap('uniform1i', (gl, fn, args) => {
    if (args[0] && sampleLocations.has(args[0])) context(gl).samples = args[1];
    return fn.apply(gl, args);
  });
  for (const [name, enabled] of [['enable',true],['disable',false]]) {
    wrap(name, (gl, fn, args) => {
      if (args[0] === gl.SCISSOR_TEST) context(gl).scissor = enabled;
      return fn.apply(gl, args);
    });
  }
  wrap('scissor', (gl, fn, args) => {
    context(gl).rectangle = args;
    return fn.apply(gl, args);
  });
  for (const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']) {
    wrap(name, (gl, fn, args) => {
      if (mode !== 'time') return fn.apply(gl, args);
      const record = bucket(gl), state = context(gl);
      const [, , w, h] = state.scissor && state.rectangle
        ? state.rectangle : [0,0,gl.drawingBufferWidth,gl.drawingBufferHeight];
      const start = performance.now();
      const result = fn.apply(gl, args);
      record.drawApiMs += performance.now() - start;
      record.draws++;
      record.submittedPixels += w*h;
      return result;
    });
  }
  wrap('readPixels', (gl, fn, args) => {
    const [x,y,w,h,format,type,destination] = args;
    if (!mode || x !== 0 || y !== 0 || w !== gl.drawingBufferWidth || h !== gl.drawingBufferHeight ||
        format !== gl.RGBA || type !== gl.UNSIGNED_BYTE || !(destination instanceof Uint8Array)) {
      return fn.apply(gl, args);
    }
    const record = bucket(gl);
    if (mode === 'time') {
      const start = performance.now();
      const result = fn.apply(gl, args);
      record.reads.push(performance.now()-start);
      return result;
    }
    const result = fn.apply(gl, args);
    record.bytes = destination.slice();
    return result;
  });
  addEventListener('input', event => {
    if (mode && event.target.id === 'position') {
      if (input) throw new Error('More than one slider input in a measured frame');
      input = {trusted:event.isTrusted, x:event.target.valueAsNumber};
    }
  }, {capture:true});
  window.opticsLiveProbe = {
    begin(kind) {mode=kind; active=new Map(); input=undefined;},
    finish() {
      const records = [...active.entries()];
      const [a,b] = records.map(([gl]) => gl);
      if (records.length !== 2 || !input || !shaders.get(a) || shaders.get(a) !== shaders.get(b))
        throw new Error('Both live contexts, a single input and identical fragment shader are required');
      const gesture = input, measured = mode === 'time';
      mode=undefined;
      const result = {gesture, panes:records.map(([gl,record]) => ({
        pane:record.pane,samples:context(gl).samples,buffer:[gl.drawingBufferWidth,gl.drawingBufferHeight], draws:record.draws, submittedPixels:record.submittedPixels,
        drawApiMs:record.drawApiMs, readPixelsMs:record.reads,
      }))};
      if (!measured) {
        result.contexts=records.map(([gl,record])=>{
          const debug=gl.getExtension('WEBGL_debug_renderer_info');
          return {pane:record.pane,renderer:gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL??gl.RENDERER),
            timerQueries:!!gl.getExtension('EXT_disjoint_timer_query_webgl2')};
        });
        const [left,right] = records.map(([,record]) => record.bytes);
        let different=0, energy=0;
        if (!left || !right || left.length !== right.length) throw new Error('Missing framebuffer bytes');
        const displayed=document.querySelector('#rust').getContext('2d').getImageData(0,0,600,400).data;
        const leptos=records.find(([,record])=>record.pane==='leptos')[1].bytes;
        let displayDiff=0;
        for (let i=0;i<left.length;i+=4) {
          if (left[i]!==right[i] || left[i+1]!==right[i+1] || left[i+2]!==right[i+2] || left[i+3]!==right[i+3]) different++;
          const row=Math.floor(i/(600*4)), column=i%(600*4), peer=(399-row)*600*4+column;
          if (displayed[i]!==leptos[peer] || displayed[i+1]!==leptos[peer+1] ||
              displayed[i+2]!==leptos[peer+2] || displayed[i+3]!==leptos[peer+3]) displayDiff++;
          energy+=left[i]+left[i+1]+left[i+2];
        }
        // Keep only the prior untimed image for a positive movement control.
        let moved=0;
        if (this.previous) for(let i=0;i<left.length;i+=4) {
          if (left[i]!==this.previous[i] || left[i+1]!==this.previous[i+1] || left[i+2]!==this.previous[i+2]) moved++;
        }
        this.previous=left;
        Object.assign(result,{different,displayDiff,moved,energy,pixels:left.length/4});
      }
      return result;
    },
  };
}

function summarize(values) {
  const sorted=[...values].sort((a,b)=>a-b), mid=Math.floor(sorted.length/2);
  return {median:sorted.length%2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2, max:sorted.at(-1), samples:values};
}

async function main() {
  const browser=await chromium.launch({
    ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {}),
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-proxy-server'],
  });
  try {
    const page=await browser.newPage({viewport:{width:1280,height:920},serviceWorkers:'block'});
    page.setDefaultTimeout(120000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(installProbe);
    await page.context().route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin||!files.test(url.pathname)||route.request().method()!=='GET'){
        errors.push(url.href);
        return route.abort();
      }
      return route.fulfill({path:resolve(__dirname,'..','.'+url.pathname),contentType:types[extname(url.pathname)]});
    });
    const slider=page.locator('#position');
    const frame=()=>page.locator('#status').evaluate(el=>({...el.dataset}));
    const ready=async previous=>{
      await page.waitForFunction(previous=>{
        const {state,frame}=document.querySelector('#status').dataset;
        return state==='error'||state==='partial'||Number(frame)>previous;
      },previous);
      const state=await frame();
      assert.equal(state.state,'ready',(await page.locator('#status').textContent())+' '+errors.join('; '));
      return state;
    };
    const gesture=async (key,mode)=>{
      const previous=await frame();
      if(mode)await page.evaluate(mode=>window.opticsLiveProbe.begin(mode),mode);
      await slider.press(key);
      const state=await ready(Number(previous.frame));
      const x=key==='Home' ? -.8 : .8;
      assert.equal(state.mode,'gpu');
      assert.equal(state.reference,'pair');
      assert.equal(state.ior,'1.52');
      assert.equal(state.transmission,'on');
      assert.equal(state.shape,'sphere');
      assert.equal(state.samples,'4');
      assert.equal(state.history,'0');
      assert.equal(Number(state.x),x);
      if(!mode)return;
      const result=await page.evaluate(()=>window.opticsLiveProbe.finish());
      assert.deepEqual(result.gesture,{trusted:true,x});
      assert.deepEqual(result.panes.map(row=>row.pane),['leptos','three'],'live view order changed');
      for(const row of result.panes){
        assert.equal(row.samples,4,'actual uSamples uniform');
        assert.deepEqual(row.buffer,[width,height]);
      }
      return result;
    };

    await page.goto(origin+'/examples/optics/index.html');
    const initial=await ready(0);
    console.error('Live optics initialized');
    await page.locator('input[value=gpu]').check();
    await ready(Number(initial.frame));
    assert.equal(await page.locator('#cpu-reference').isChecked(),false);
    for(const key of ['Home','End','Home','End'])await gesture(key);
    console.error('Live optics warmed');

    const times=[];
    for(const key of ['Home','End','Home','End','Home','End','Home','End']){
      const row=await gesture(key,'time');
      for(const pane of row.panes){
        assert.ok(pane.draws>0 && pane.submittedPixels>0);
        assert.equal(pane.readPixelsMs.length,1);
        assert.ok([pane.drawApiMs,pane.readPixelsMs[0]].every(ms=>Number.isFinite(ms)&&ms>=0));
      }
      times.push(row);
    }
    const captures=[];
    let contexts;
    for(const key of ['Home','End']){
      const record=await gesture(key,'pixels');
      assert.equal(record.pixels,width*height);
      assert.equal(record.different,0);
      assert.equal(record.displayDiff,0);
      assert.ok(record.energy>100_000);
      contexts=record.contexts;
      captures.push({x:record.gesture.x,changed:record.different,displayChanged:record.displayDiff,moved:record.moved});
    }
    assert.ok(captures[1].moved>1000,'nontrivial optical change across the two poses');
    const timing=Object.fromEntries(['leptos','three'].map(pane=>{
      const rows=times.map(sample=>sample.panes.find(record=>record.pane===pane));
      return [pane,{
        drawApiMs:summarize(rows.map(row=>row.drawApiMs)),
        blockingReadPixelsMs:summarize(rows.map(row=>row.readPixelsMs[0])),
        drawCalls:rows.map(row=>row.draws), submittedPixelAreas:rows.map(row=>row.submittedPixels),
      }];
    }));
    const pairedLeptosMinusThreeMs={
      drawApi:summarize(times.map(({panes:[leptos,three]})=>leptos.drawApiMs-three.drawApiMs)),
      blockingReadPixels:summarize(times.map(({panes:[leptos,three]})=>leptos.readPixelsMs[0]-three.readPixelsMs[0])),
    };
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({
      browser:browser.version(),node:process.version,execution:'SwiftShader software WebGL2',
      viewport:[width,height],order:['leptos','three'],samples:4,gestures:times.map(row=>row.gesture.x),
      gpuTimeMs:null,contexts,captures,timing,pairedLeptosMinusThreeMs,
    },null,2));
    await page.close();
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
