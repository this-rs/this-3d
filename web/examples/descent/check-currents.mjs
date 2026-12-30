// Exercise actual RGBA16F pointer fetches and filtering on a WebGL 2
// context. Compare one second of advection over equal-area directions
// and several named landings, including dry land, poles and the seam.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {observerFrame} from '../../src/lunar-sky.js';
import {currentMap,softwareTransport} from './sea-flow.js';
import {seaTransportGLSL} from './orbital-water.js';

function probe({source,data,width,height,directions,wind}){
  const gl=document.createElement('canvas').getContext('webgl2');
  const program=gl.createProgram();
  function attach(stage,code){
    const shader=gl.createShader(stage);
    gl.shaderSource(shader,'#version 300 es\nprecision highp float;\n'+code);
    gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
  }
  attach(gl.VERTEX_SHADER,source+`
    in vec3 probe;
    out vec3 result;
    void main(){gl_Position=vec4(0.,0.,0.,1.);result=seaTransport(probe);}
  `);
  attach(gl.FRAGMENT_SHADER,'out vec4 color; void main(){color=vec4(0.);}');
  gl.transformFeedbackVaryings(program,['result'],gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const texture=gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);
  const values=new Float32Array(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer);
  gl.texImage3D(gl.TEXTURE_2D_ARRAY,0,gl.RGBA16F,width,height,3,0,gl.RGBA,gl.FLOAT,values);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.uniform1i(gl.getUniformLocation(program,'oceanCurrents'),0);
  gl.uniform3fv(gl.getUniformLocation(program,'currentTravel'),wind);
  const input=gl.createBuffer(),loc=gl.getAttribLocation(program,'probe');
  gl.bindBuffer(gl.ARRAY_BUFFER,input);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(directions.flat()),gl.STATIC_DRAW);
  gl.vertexAttribPointer(loc,3,gl.FLOAT,false,0,0);gl.enableVertexAttribArray(loc);
  const output=gl.createBuffer();
  gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,output);
  const measured=new Float32Array(3*directions.length);
  gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER,measured.byteLength,gl.STREAM_READ);
  gl.enable(gl.RASTERIZER_DISCARD);
  gl.beginTransformFeedback(gl.POINTS);
  gl.drawArrays(gl.POINTS,0,directions.length);
  gl.endTransformFeedback();
  gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER,0,measured);
  const err=gl.getError();if(err)throw Error('GL '+err);
  return [...measured];
}

const {data,width,height}=currentMap().image;
const field=softwareTransport();
field.set(1,0);
const coords=[[0,0],[90,0],[-90,0],[-50,-75],[-50,-45],[-49.9742392603,-46.1946723854],
  [31,20],[42,-132],[57,179.91],[-12,-179.91]];
for(let i=0;i<512;i++)coords.push([Math.asin((i+.5)/256-1)*180/Math.PI,(i*137.50672+12.417)%360-180]);
const directions=coords.map(([lat,lon])=>observerFrame(lat,lon).slice(3,6));
const gpu=process.argv.includes('--gpu');
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--disable-dev-shm-usage',...gpu?['--enable-gpu']:['--use-angle=swiftshader','--enable-unsafe-swiftshader']]});
try{
  const page=await browser.newPage({offline:true});
  const output=await page.evaluate(probe,{source:seaTransportGLSL,data:Buffer.from(data.buffer).toString('base64'),
    width,height,directions,wind:field.travel});
  const errors=directions.map((v,i)=>{
    const a=field.at(...v),r=output.slice(3*i,3*i+3);
    return {location:coords[i],error:Math.hypot(...a.map((x,j)=>x-r[j]))};
  }).sort((a,b)=>b.error-a.error);
  console.log({samples:directions.length,width,height,p95:errors[Math.floor(errors.length*.05)].error,max:errors[0]});
  assert.ok(errors[0].error<.002);
}finally{await browser.close();}
