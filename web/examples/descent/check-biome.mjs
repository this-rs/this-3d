// Compare the actual fragment coverage with a numerical box filter.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {biomeGLSL,flatSnow} from './biome.js';
import {worldFrame} from './world.js';
import {groundFragment} from './shaders.js';

assert.ok(groundFragment.includes(biomeGLSL));
const spans=[0,1,2,20,100,268,450,1250];
const fringe=worldFrame(25,40);
const fragment=`#version 300 es
precision highp float;
#define texture2D texture
const float R=6371000.;
uniform sampler2D field;
uniform mat3 planetBasis;
${biomeGLSL}
out vec4 colour;
void main(){
  float h=350.+5.*floor(gl_FragCoord.x);
  vec3 geographic=vec3(0.,1.,0.),up=transpose(planetBasis)*geographic;
  if(gl_FragCoord.y>8.){
    // Two 30-degree slopes with equal insolation and opposite wind aspect.
    vec3 flow=normalize(cross(vec3(.32,.33,-1.),geographic));
    vec3 slope=geographic*sqrt(.75);
    float lee=snowCover(geographic,slope+.5*flow,geographic,h,0.,slope.y,0.,.5);
    float wind=snowCover(geographic,slope-.5*flow,geographic,h,0.,slope.y,0.,.5);
    // Sample both paths through the polar transition from the submerged
    // bank to dry land, including the 0.81 m edge of FOOT tiles.
    vec3 edge=vec3(${fringe.basis.slice(3,6).join(',')});
    float level=(floor(gl_FragCoord.x)-64.)/64.;
    colour=vec4(lee,wind,polarSnow(edge,level),snowCover(edge,edge,edge,level,0.,1.,0.,.5));
    return;
  }
  float span=float[8](${spans.map(n=>n+'.').join(',')})[int(gl_FragCoord.y)];
  vec4 neutral=vec4(.5);
  vec3 face=planetNormal(up,vec3(0.,1.,0.));
  vec4 land=orbitalBiome(geographic,up,face,h,geographic,neutral,neutral,neutral,neutral);
  float cliff=snowCover(geographic,vec3(1.,0.,0.),geographic,h,span,0.,0.,.5);
  colour=vec4(snowBand(h,span),land.r,cliff,land.a);
}`;

const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage({offline:true});
  const [straight,rotated]=await page.evaluate(source=>{
    const gl=new OffscreenCanvas(256,9).getContext('webgl2');
    const program=gl.createProgram();
    function attach(type,code){
      const shader=gl.createShader(type);
      gl.shaderSource(shader,code);
      gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);
    }
    attach(gl.VERTEX_SHADER,`#version 300 es
      void main(){gl_Position=vec4(vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.,0.,1.);}`);
    attach(gl.FRAGMENT_SHADER,source);
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4).fill(128));
    return [[1,0,0,0,1,0,0,0,1],[0,1,0,-1,0,0,0,0,1]].map(basis=>{
      gl.uniformMatrix3fv(gl.getUniformLocation(program,'planetBasis'),false,basis);
      gl.drawArrays(gl.TRIANGLES,0,3);
      const pixels=new Uint8Array(256*9*4);
      gl.readPixels(0,0,256,9,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      if(gl.getError()!==gl.NO_ERROR)throw Error('WebGL readback failed');
      return [...pixels];
    });
  },fragment);
  assert.deepEqual(straight,rotated,'recentring must preserve geographic exposure');
  for(const [row,span] of spans.entries())for(let x=0;x<256;x++){
    const h=350+5*x,i=4*(256*row+x);
    let mean=0;
    for(let k=0;k<1024;k++){
      const t=Math.max(0,Math.min(1,(h+span*((k+.5)/1024-.5)-840)/268));
      mean+=t*t*(3-2*t)/1024;
    }
    assert.ok(Math.abs(straight[i]/255-mean)<1/255,`altitude ${h} span ${span}`);
    assert.equal(straight[i+2],0,'no deposits on vertical cliffs');
    if(h>1150)assert.equal(straight[i+1],Math.round(.85*255),'alpine snow in orbit');
    if(h>1150)assert.equal(straight[i+3],255,'snow hides mineral markings');
    if(h<550)assert.equal(straight[i+3],0,'mineral markings remain in the lowlands');
    if(h<550)assert.ok(straight[i+1]<110,'snow-free lowlands in orbit');
  }
  for(let x=0;x<256;x++){
    const h=350+5*x,i=4*(256*8+x);
    assert.ok(straight[i]>=straight[i+1],'lee slope cannot lose more snow than windward slope');
    if(h===950)assert.ok(straight[i]-straight[i+1]>80,'wind transport near the snowline');
    const cover=flatSnow(fringe,(x-64)/64);
    assert.ok(Math.abs(straight[i+2]/255-cover)<1/255,'polar soil and ground contacts agree');
    assert.ok(Math.abs(straight[i+3]/255-cover)<1/255,'polar rock and ground contacts agree');
  }
  console.log('Biome coverage checked at 256 elevations, 8 pixel spans, 2 wind aspects and 2 geographic frames');
} finally {await browser.close();}
