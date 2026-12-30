import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';
import {lakeSurface} from './wake-surface.js';
import {breakerLags,driftRatio,oceanSpectrum} from '../../src/ocean.js';

// Read actual GPU height, both normal components and crest history at the
// swimmer's probes, independently of screen-space rasterization and tone.
async function probe(page){
  const cases=['calm','swell','storm'].map(state=>{
    const axis=[.8,.6],vx=.19,vz=-.23;
    const field=oceanSpectrum(state,{axis,sample:t=>({currentX:vx,currentZ:vz,offsetX:t*vx,offsetZ:t*vz})});
    const [,k,omega]=field.params,drift=driftRatio*omega/k;
    const samples=[];
    for(const [x,z,time,span] of [[0,0,0,0],[-7,12,17,.4],[5,18,3,0],[61,-42,30,4],
                                  [0,0,33,.08],[123,-200,41,12],[0,0,33,500]]){
      const s=field.sample(x,z,time,undefined,span);
      // Backtrace both the global current and downwind surface drift. The lags are in
      // radians of the dominant wave, so each sea has a different clock.
      const history=breakerLags.map(lag=>{
        const dt=lag/omega;
        return field.sample(x-(vx+axis[0]*drift)*dt,z-(vz+axis[1]*drift)*dt,time-dt,undefined,span).compression;
      });
      samples.push({x,z,time,span,chart:[...axis,vx*time,vz*time],expected:[-s.slopeX,-s.slopeZ,s.wave,s.compression,...history]});
    }
    return {params:field.params,samples};
  });
  const errors=await page.evaluate(({source,cases})=>{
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
      uniform vec3 probe;
      out vec4 result;
      out vec3 history;
      void main(){
        gl_Position=vec4(0.,0.,0.,1.);
        vec2 orbit;
        result=oceanWave(probe.xy,probe.z,history,orbit);
      }`);
    attach(gl.FRAGMENT_SHADER,'out vec4 color; void main(){color=vec4(0.);}');
    gl.transformFeedbackVaryings(program,['result','history'],gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const output=gl.createBuffer();
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,output);
    const measured=new Float32Array(7),errors={field:0,history:0};
    gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER,measured.byteLength,gl.STREAM_READ);
    gl.enable(gl.RASTERIZER_DISCARD);
    const location=name=>gl.getUniformLocation(program,name);
    for(const {params,samples} of cases){
      gl.uniform4fv(location('oceanParams'),params);
      for(const {x,z,time,span,chart,expected} of samples){
        gl.uniform4fv(location('oceanChart'),chart);
        gl.uniform1f(location('seconds'),time);
        gl.uniform3f(location('probe'),x,z,span);
        gl.beginTransformFeedback(gl.POINTS);
        gl.drawArrays(gl.POINTS,0,1);
        gl.endTransformFeedback();
        gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER,0,measured);
        for(let i=0;i<measured.length;i++){
          const key=i<4?'field':'history';
          errors[key]=Math.max(errors[key],Math.abs(expected[i]-measured[i]));
        }
      }
    }
    if(gl.getError())throw Error('WebGL ocean probe');
    return errors;
  },{source:lakeSurface,cases});
  console.log('Maximum ocean field error',errors.field,'history error',errors.history);
  // SwiftShader and hardware use different trigonometric approximations.
  // Budget one millimetre in height and 1e-3 in the unitless derivatives.
  assert.ok(errors.field<.001);
  assert.ok(errors.history<.001);
}

await inBrowser(async page=>{
  await probe(page);
  const draw=(mode,time,elevation,thirdPerson=false)=>page.evaluate(async({mode,time,elevation,thirdPerson})=>{
    const f=window.fixture;
    if(mode!==f.view.seaState){
      const next=await f.view.travel(f.view.origin,{seaState:mode});
      f.view.dispose();
      f.view=next;
    }
    const {view,gl}=f;
    view.resize(384,216);
    const state=view.draw(1,{time,elapsed:time,thirdPerson,wetsuit:true,
      groundCamera:elevation===undefined?undefined:{x:0,z:0,elevation,pitch:.065,yaw:0}});
    const pixels=new Uint8Array(384*216*4);
    gl.readPixels(0,0,384,216,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    let path=0;
    for(let i=0;i<384*108;i++)if(Math.abs(i%384-192)<19)path=Math.max(path,pixels[4*i]);
    return {sea:view.sea,ocean:view.ocean,level:view.inspectWater().level(0,0),
      under:state.under,eye:state.eyeY,path,error:gl.getError()};
  },{mode,time,elevation,thirdPerson});
  const normal=await draw('auto',1,2);
  assert.ok(normal.ocean&&normal.sea==='swell');
  assert.ok(normal.path>65,'Full moon glitter is missing');
  const calm=await draw('calm',1,2);
  assert.equal(calm.sea,'calm');
  assert.ok(Math.abs(calm.level)<.1);
  const trough=await draw('storm',28.25,-3);
  assert.equal(trough.sea,'storm');
  assert.ok(trough.level<trough.eye&&trough.eye<0&&!trough.under);
  const crest=await draw('storm',33,3);
  assert.ok(crest.level>crest.eye&&crest.eye>0&&crest.under);
  const swim=await draw('storm',29,undefined,true);
  for(const frame of [normal,calm,trough,crest,swim]){
    console.log(frame);
    assert.equal(frame.error,0);
  }
},{lat:-50,lon:-45,solarDay:1,solarHour:3+1/6,orbitalStart:true});
