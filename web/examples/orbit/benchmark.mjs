// Run from web/ with node examples/orbit/benchmark.mjs [width] [other-orbit.html].
// Time the actual player. No screenshot, JPEG encoding or pixel readback inside the loop.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildOrbit} from './offline.mjs';

const width=Number(process.argv[2]??1920);
assert.ok(Number.isInteger(width) && width>=320 && width<=1920 && width%16===0);
const height=width*9/16;
const html=process.argv[3]?await readFile(process.argv[3],'utf8'):buildOrbit();
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
  const page=await browser.newPage({offline:true,viewport:{width:width+128,height:height+240}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  // Start immediately before loading the bundled script. A one-pixel read
  // synchronizes both endpoints, including the first draw and the final one.
  await page.setContent(html.replace('</head>',`<style>main{width:${width}px!important;min-width:0!important}</style>
    <script>window.started=performance.now()</script></head>`).replace('</body>',`<script>
    window.drain=()=>{
      const gl=document.querySelector('canvas').getContext('webgl2');
      gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
    };
    window.drain();
    window.initialTime=performance.now()-window.started;
    </script></body>`));
  assert.deepEqual(errors,[]);
  const result=await page.evaluate(async()=>{
    const gl=document.querySelector('canvas').getContext('webgl2');
    const play=document.querySelector('#play');
    const nativeFrame=window.requestAnimationFrame.bind(window);
    await new Promise(resolve=>nativeFrame(()=>nativeFrame(resolve)));
    window.drain();
    const marks=[];
    const duration=await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('Playback timed out')),60000);
      window.requestAnimationFrame=callback=>nativeFrame(t=>{
        marks.push(performance.now());
        callback(t);
        if(play.textContent==='Rejouer'){
          window.drain();
          clearTimeout(timeout);
          resolve(performance.now()-marks[0]);
        }
      });
      play.click();
    });
    const samples=gl.getParameter(gl.SAMPLES);
    return {width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,samples,
      firstFrameMS:window.initialTime,frames:marks.length,durationMS:duration,
      fps:marks.length*1000/duration,glError:gl.getError()};
  });
  assert.deepEqual(errors,[]);
  assert.equal(result.width,width);
  assert.equal(result.height,height);
  assert.equal(result.glError,0);
  console.log(JSON.stringify({chromium:browser.version(),renderer:'SwiftShader',...result}));
}finally{await browser.close();}
