// Sweep an untextured leaf through all four sample transitions.
// Test the resolved framebuffer, including the driver's coverage mask.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {plantCoverage} from './bracken.js';

const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage({offline:true});
  const result=await page.evaluate(source=>{
    const canvas=document.createElement('canvas'),size=128;
    canvas.width=canvas.height=size;
    const gl=canvas.getContext('webgl2',{antialias:true,alpha:false});
    const program=gl.createProgram();
    function attach(type,code){
      const shader=gl.createShader(type);
      gl.shaderSource(shader,'#version 300 es\n'+code);
      gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);
    }
    attach(gl.VERTEX_SHADER,`
      void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}`);
    attach(gl.FRAGMENT_SHADER,`
      precision highp float;
      uniform float weight;
      out vec4 colour;
      ${source}
      void main(){colour=vec4(1.,1.,1.,plantCoverage(weight));}`);
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    const weight=gl.getUniformLocation(program,'weight'),pixels=new Uint8Array(size*size*4);
    const counts=new Uint8Array(size*size),rows=[];
    for(let i=0;i<=100;i++){
      gl.uniform1f(weight,i/100);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES,0,3);
      gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      const parity=[0,0,0,0];
      for(let j=0;j<counts.length;j++){
        const count=Math.round(pixels[j*4]/64);
        if(count<counts[j])throw Error('Coverage decreased at '+i);
        counts[j]=count;
        parity[(j&1)+2*((j/size)&1)]+=count/(size*size);
      }
      rows.push(parity);
    }
    return {samples:gl.getParameter(gl.SAMPLES),error:gl.getError(),rows};
  },plantCoverage);
  assert.equal(result.samples,4);
  assert.equal(result.error,0);
  for(const [i,row] of result.rows.entries()){
    if(i===0||i===100)assert.ok(row.every(v=>v===i/100));
    assert.ok(Math.max(...row)-Math.min(...row)<.02,'2×2 pattern at '+i);
    if(i)assert.ok(row.every((v,k)=>v-result.rows[i-1][k]<.05),'Abrupt transition at '+i);
  }
  console.log('Plant coverage checked over 101 weights and four pixel parities');
}finally{await browser.close()}
