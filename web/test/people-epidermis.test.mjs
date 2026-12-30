import {test} from 'node:test';
import {ok,deepEqual} from 'node:assert/strict';
import {BufferGeometry,Float32BufferAttribute} from 'three';
import {chromium} from 'playwright-core';
import {skinFunctions} from '../presentation/people-folds.js';
import {atlasSpans} from '../presentation/people-epidermis.js';

test('separate texel densities for hands and trunk ignore degenerate UVs and index order',()=>{
  const geometry=new BufferGeometry();
  const values=(name,v,width)=>geometry.setAttribute(name,new Float32BufferAttribute(v,width));
  values('position',[0,0,0,1,0,0,0,1,0, 0,0,0,.25,0,0,0,.25,0, 4,4,0],3);
  values('uv',[0,0,1,0,0,1, 0,0,1,0,0,1, 0,1],2);
  values('skinIndex',[0,0,0,1,3,16,0],1);
  const frames=[{id:1}];
  deepEqual(atlasSpans(geometry,frames),[1000,250]);
  geometry.setIndex([4,3,5,0,2,1,0,2,6,0,1,4]);
  deepEqual(atlasSpans(geometry,frames),[1000,250]);
  geometry.deleteAttribute('uv');
  deepEqual(atlasSpans(geometry,frames),[0,0]);
});

// Independent reference for the 3 closest sites. The third neighbour
// at a branching point sometimes lies outside a 3x3x3 stencil.
function reference(x,y,z,seed){
  const distances=[];
  for(let i=Math.floor(x)-2;i<=Math.floor(x)+2;i++)
  for(let j=Math.floor(y)-2;j<=Math.floor(y)+2;j++)
  for(let k=Math.floor(z)-2;k<=Math.floor(z)+2;k++){
    const c=Math.imul(i,0x8da6b343)^Math.imul(j,0xd8163841)^Math.imul(k,0xcb1ab31f);
    const draw=s=>{
      let h=c^Math.imul(s,0x9e3779b9);
      h=Math.imul(h^(h>>>15),0x2c1b3c6d);
      h=Math.imul(h^(h>>>12),0x297a2d39);
      return ((h^(h>>>15))>>>0)/4294967296;
    };
    distances.push(Math.hypot(i-x+draw(seed),j-y+draw(seed+1),k-z+draw(seed+2)));
  }
  return distances.sort((a,b)=>a-b).slice(0,3);
}

const executablePath=process.env.THIS_3D_CHROMIUM;
test('WebGL tissue remains continuous at cell faces and responds to load without sliding',
  {skip:!executablePath,timeout:90000},async t=>{
    const browser=await chromium.launch({executablePath,headless:true,
      args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    t.after(()=>browser.close());
    const page=await browser.newPage();
    const rows=await page.evaluate(glsl=>{
      const gl=document.createElement('canvas').getContext('webgl2');
      const program=gl.createProgram();
      function attach(type,source){
        const shader=gl.createShader(type);
        gl.shaderSource(shader,source);
        gl.compileShader(shader);
        if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program,shader);
      }
      attach(gl.VERTEX_SHADER,`#version 300 es
        precision highp float;
        precision highp int;
        #define PEOPLE_BODY
        #define varying out
        ${glsl}
        out vec4 palm;
        out vec4 duct;
        out vec4 sites;
        out vec4 sampleA;
        out vec4 sampleB;
        void main(){
          int pair=gl_VertexID/2;
          int axis=pair%3;
          vec3 q=vec3(float(pair%47)-21.375,float((pair*7)%89)-43.75,float((pair*17)%137)-64.125);
          q[axis]=floor(q[axis])+(gl_VertexID%2==0?-.000015:.000015);
          uint seed=pair%2==0?311u:321u;
          sites=vec4(tissueCells(q,seed),0.);
          vec3 p=q*.60+vec3(240.,823.,-10.);
          sampleA=skinNetwork(p,.02,0.,0.,0.,.42,vec2(23.,17.));
          sampleB=skinNetwork(p,.02,0.,1.,0.,.42,vec2(23.,17.));
          sites.w=skinNetwork(p,.58,0.,0.,0.,.42,vec2(23.,17.)).x;
          // Cross both slopes of the thenar fold, all the way to
          // the newly covered distal corners beside the finger webs.
          vec2 pos=vec2(float(gl_VertexID%64)-32.,float(gl_VertexID/64)*1.6);
          float scale=.67+.78*float(pair%17)/16.;
          float side=float(gl_VertexID%2);
          palm=palmDetail(pos*scale,.035,scale,side,side,.24);
          vec2 uv=pos*.079;
          duct=vec4(sweatDuct(uv,1.,.01),sweatDuct(uv,1.,.045),
                    sweatDuct(uv,.25,.01),sweatDuct(uv,1.,.08));
          gl_Position=vec4(0.,0.,0.,1.);
        }`);
      attach(gl.FRAGMENT_SHADER,`#version 300 es
        precision highp float;
        out vec4 colour;
        void main(){colour=vec4(0.);}`);
      gl.transformFeedbackVaryings(program,['sites','sampleA','sampleB','palm','duct'],gl.INTERLEAVED_ATTRIBS);
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      const n=4096,output=new Float32Array(20*n);
      const buffer=gl.createBuffer();
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER,buffer);
      gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER,output.byteLength,gl.STREAM_READ);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,buffer);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS,0,n);
      gl.endTransformFeedback();
      gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER,0,output);
      if(gl.getError()!==gl.NO_ERROR)throw Error('WebGL tissue probe failed');
      return Array.from(output);
    },skinFunctions);
    let variance=0,apertures=0,rims=0;
    for(let i=0;i<rows.length;i+=20){
      const pair=Math.floor(i/40),axis=pair%3;
      const v=[pair%47-21.375,(pair*7)%89-43.75,(pair*17)%137-64.125];
      v[axis]=Math.fround(Math.floor(v[axis])+(i%40===0?-.000015:.000015));
      const expected=reference(...v,pair%2===0?311:321);
      for(let j=0;j<3;j++)ok(Math.abs(rows[i+j]-expected[j])<2e-6,'site '+j+' at '+v);
      ok(rows[i+3]===0);
      ok(Math.abs(rows[i+8]-.44*rows[i+4])<1e-6,'pressure preserves phase');
      for(let j=4;j<12;j++){
        ok(Number.isFinite(rows[i+j]));
        if(i%40===0)ok(Math.abs(rows[i+j]-rows[i+20+j])<.003,'network discontinuity at '+v);
      }
      for(let j=12;j<16;j++)ok(Number.isFinite(rows[i+j]),'invalid palm sample '+i/20);
      const hole=rows[i+16],filtered=rows[i+17];
      ok(Math.abs(hole)<=1&&Math.abs(filtered)<=Math.abs(hole));
      ok(rows[i+18]===0&&rows[i+19]===0,'no ducts between crests or at a distance');
      if(hole>.1)apertures++;
      if(hole<-.01)rims++;
      variance+=rows[i+4]**2;
    }
    ok(apertures>40&&rims>40,'sample both openings and their shoulders');
    const rms=Math.sqrt(20*variance/rows.length);
    ok(rms>.001&&rms<.03,'height in mm '+rms);
  });
