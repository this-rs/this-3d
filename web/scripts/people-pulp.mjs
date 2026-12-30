// Isolate the displaced vertex from camera, lighting and rasterisation.
import {chromium} from 'playwright-core';
import {BufferGeometry,Float32BufferAttribute,Matrix4} from 'three';
import {digitalFrames} from '../presentation/people-surface.js';
import {skinShape,papillaryShape} from '../presentation/people-folds.js';
import {pathToFileURL} from 'node:url';
import {mkdirSync,writeFileSync} from 'node:fs';

function pads(seed){
  const bones=[],boneInverses=[],geometry=new BufferGeometry(),indices=[],pad=[];
  for(const side of ['Left','Right'])for(const [finger,w,h] of [
      ['Thumb',9.4,19],['Index',7.4,17.4],['Middle',7.9,18.3],['Ring',7.3,17.8],['Pinky',6.3,15.2]]){
    for(let i=1;i<=3;i++){
      bones.push({name:side+'Hand'+finger+i});
      boneInverses.push(new Matrix4().makeTranslation(side==='Left'?-.21:.21,i*.02,0));
    }
    pad.push(w,h);
    indices.push(bones.length-1,0,0,0);
  }
  geometry.setAttribute('digitPad',new Float32BufferAttribute(pad,2));
  geometry.setAttribute('skinIndex',new Float32BufferAttribute(indices,4));
  const {digitAxes,digitSpan}=digitalFrames({geometry,skeleton:{bones,boneInverses}},seed);
  return digitSpan.value.map(({x,y},i)=>{
    const {x:phase,y:length,z:radius,w:pitch}=digitAxes.value[3*i+2];
    return {seed,i,phase,length,radius,pitch,span:[x,y]};
  });
}

export async function samplePulp(executablePath,{seeds=[817],width=230,height=286,ppi=500,shearTest=false}={}){
  const browser=await chromium.launch({executablePath,headless:true,
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  try{
    const page=await browser.newPage();
    const prefix=skinShape.slice(0,skinShape.indexOf('float pleat('));
    await page.evaluate(({source,width,height,ppi,shearTest})=>{
      const gl=document.createElement('canvas').getContext('webgl2');
      const program=gl.createProgram();
      function attach(type,source){
        const s=gl.createShader(type);
        gl.shaderSource(s,source);
        gl.compileShader(s);
        if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
        gl.attachShader(program,s);
      }
      attach(gl.VERTEX_SHADER,`#version 300 es
        precision highp float;
        precision highp int;
        #define PEOPLE_BODY
        #define PEOPLE_RAISED
        #define varying out
        vec4 digitPad, digitFold, palmarChart, printFrame;
        vec3 position=vec3(.2,.8,.0),normal=vec3(0.,0.,1.);
        uniform vec2 padSize;
        uniform vec4 loads;
        uniform vec4 printMetrics;
        ${source}
        out vec2 heights;
        void main(){
          vec2 uv=vec2(gl_VertexID%${width},gl_VertexID/${width})-vec2(${width/2},${height/2});
          vec2 p=uv*${25.4/ppi}+vec2(0.,.55*padSize.y);
          printFrame=vec4(p,padSize);
          palmarChart=vec4(loads.x,loads.y,1.,0.);
          digitPad=vec4(1.,loads.y,1.,loads.x);
          digitFold=vec4(3.+p.y/21.,1.,1.,8.);
          heights.x=raisedPad().z*1.e6;
          palmarChart.xy=loads.zw;
          digitPad.yw=loads.wz;
          heights.y=raisedPad().z*1.e6;
          gl_Position=vec4(0.,0.,0.,1.);
        }`);
      attach(gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;out vec4 outPixel;void main(){outPixel=vec4(0.);}');
      gl.transformFeedbackVaryings(program,['heights'],gl.INTERLEAVED_ATTRIBS);
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      const n=width*height,values=new Float32Array(2*n);
      const buffer=gl.createBuffer();
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER,buffer);
      gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER,values.byteLength,gl.STREAM_READ);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,buffer);
      gl.enable(gl.RASTERIZER_DISCARD);
      const loc=k=>gl.getUniformLocation(program,k);
      gl.uniform1f(loc('softMaturity'),.42);
      if(shearTest)gl.uniform4f(loc('loads'),-1,.37,1,.37);
      else gl.uniform4f(loc('loads'),0,0,0,1);
      window.sample=({seed,phase,length,radius,pitch,span})=>{
        gl.uniform2f(loc('skinOrigin'),seed*.017,seed*.092);
        gl.uniform2f(loc('padSize'),phase,length);
        gl.uniform4f(loc('printMetrics'),radius,pitch,...span);
        gl.beginTransformFeedback(gl.POINTS);
        gl.drawArrays(gl.POINTS,0,n);
        gl.endTransformFeedback();
        gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER,0,values);
        if(gl.getError()!==gl.NO_ERROR)throw Error('Pulp transform feedback failed');
        const b=new Uint8Array(values.buffer);
        let data='';
        for(let i=0;i<b.length;i+=16384)data+=String.fromCharCode(...b.subarray(i,i+16384));
        return btoa(data);
      };
    },{source:prefix+papillaryShape,width,height,ppi,shearTest});
    const rows=[];
    for(const frame of seeds.flatMap(pads)){
      const buffer=Buffer.from(await page.evaluate(p=>window.sample(p),frame),'base64');
      rows.push({...frame,width,height,ppi,values:new Float32Array(buffer.buffer,buffer.byteOffset,2*width*height)});
    }
    return rows;
  }finally{await browser.close();}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const output=process.argv[2];
  if(!output)throw Error('Pass an output directory for the raw displacement maps');
  mkdirSync(output,{recursive:true});
  const rows=await samplePulp(process.env.THIS_3D_CHROMIUM,{seeds:[817,32,2141]});
  const meta=rows.map(({values,...frame})=>{
    const file=frame.seed+'-'+frame.i+'.f32';
    writeFileSync(output+'/'+file,values);
    return {...frame,file};
  });
  writeFileSync(output+'/charts.json',JSON.stringify(meta,null,2));
}
