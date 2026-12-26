// Run the production optical functions against a constant-depth receiver.
// At the apex, Snell's law and the sine rule give an independent reference
// for the exit angle of a ray crossing the shell.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as T from 'three';
import {glass} from './optics.js';
import {inStudio} from './browser.mjs';
import {sequence} from './studio.js';

function capSamples(angles){
  return inStudio(page=>page.evaluate(({angles,glass})=>{
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=1;
    const gl=canvas.getContext('webgl2');
    if(!gl.getExtension('EXT_color_buffer_float'))throw Error('Float readback unavailable');
    const target=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,target);
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,1,1);
    gl.bindFramebuffer(gl.FRAMEBUFFER,gl.createFramebuffer());
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,target,0);
    const program=gl.createProgram();
    function attach(type,source){
      const shader=gl.createShader(type);
      gl.shaderSource(shader,'#version 300 es\nprecision highp float;\n'+source);
      gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);
    }
    attach(gl.VERTEX_SHADER,`
      uniform mat3 toWorld;
      out vec3 sight;
      void main(){
        gl_Position=vec4(0.,0.,0.,1.);
        gl_PointSize=1.;
        sight=-toWorld[2];
      }`);
    attach(gl.FRAGMENT_SHADER,`
      #define varying in
      const vec2 pixel=vec2(1./1024.);
      float inverseZ(vec2 uv){return 1./64.;}
      ${glass}
      out vec4 result;
      void main(){
        vec2 uv=vec2(.5);
        vec3 T;
        vec3 R=throughGlass(uv,T);
        result=vec4((uv-.5)*64.,T.g,R.g);
      }`);
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const uniform=name=>gl.getUniformLocation(program,name);
    gl.uniform4f(uniform('projection'),2,2,0,0);
    return angles.map(angle=>{
      const s=Math.sin(angle*Math.PI/180),c=Math.cos(angle*Math.PI/180);
      gl.uniform3f(uniform('eye'),-60*s,0,4.04+60*c);
      gl.uniformMatrix3fv(uniform('toWorld'),false,[c,0,s,0,1,0,-s,0,c]);
      gl.drawArrays(gl.POINTS,0,1);
      const rgba=new Float32Array(4);
      gl.readPixels(0,0,1,1,gl.RGBA,gl.FLOAT,rgba);
      if(gl.getError())throw Error('Optical sample failed');
      return [...rgba];
    });
  },{angles,glass}));
}

test('the cap shifts oblique rays symmetrically and reflects more at grazing incidence',async()=>{
  const angles=[0,25,-25,55,-55,72];
  const samples=await capSamples(angles);
  for(const [i,[x,y,t,r]] of samples.entries()){
    const angle=angles[i]*Math.PI/180;
    const s=Math.sin(angle),c=Math.cos(angle);
    const beta=Math.asin(s/1.76);
    const phi=Math.asin(292/291.52*Math.sin(beta))-beta;
    const out=Math.asin(1.76*Math.sin(beta+phi))-phi;
    const dx=291.52*Math.sin(phi),dz=291.52*Math.cos(phi)-292;
    const expected=c*dx+s*dz+(4-s*dx+c*dz)*Math.tan(out-angle);
    assert.ok(Math.abs(x-expected)<.0002,`shift ${x} vs ${expected} mm at ${angles[i]}°`);
    assert.ok(Math.abs(y)<1e-6&&t>0&&t<1&&r>0);
  }
  assert.ok(samples[0][2]>samples[3][2]&&samples[3][2]>samples[5][2]);
});

// At the apex the invariant n*r*sin(theta) gives the external incidence
// at which the inner face can no longer transmit into air.
const critical=Math.asin(291.52/292)*180/Math.PI;
test('the sapphire closes its transmission channel at the critical angle',async()=>{
  const angles=[critical-1,critical-.1,critical-.01,critical+.01,critical+1,89.71207];
  const samples=await capSamples(angles);
  for(const [i,[x,y,t,r]] of samples.entries()){
    assert.ok([x,y,t,r].every(Number.isFinite)&&r>0&&r<1);
    if(angles[i]<critical){
      assert.ok(t>0&&t<(i?samples[i-1][2]:1));
    }else{
      assert.equal(t,0);
      assert.equal(x,0);
      assert.equal(y,0);
    }
  }
});

test('the live balance shot reflects the studio instead of exposing the dial past critical incidence',async()=>{
  const tick=480,pitch=-.4,width=960,height=540;
  const sample=sequence.sample(tick);
  assert.equal(sample.shot,'Balancier');
  // Project the apex for actual allowed orbit inputs, then classify the
  // ray through the centre of its pixel, not the exact ray to the apex.
  const probes=[-.47,-.49,-.55].map(yaw=>{
    const camera=new T.PerspectiveCamera(sample.fov,width/height,8,340);
    camera.position.fromArray(sample.position).multiplyScalar(1000);
    camera.quaternion.fromArray(sample.rotation);
    const target=camera.getWorldDirection(new T.Vector3());
    target.multiplyScalar((-.56-camera.position.z)/target.z).add(camera.position);
    const offset=new T.Quaternion().setFromEuler(new T.Euler(pitch,yaw,0,'YXZ'));
    camera.position.sub(target).applyQuaternion(offset).add(target);
    camera.quaternion.premultiply(offset);
    camera.updateMatrixWorld();
    const pos=new T.Vector3(0,0,4.04).project(camera);
    const x=Math.floor((1+pos.x)*width/2),y=Math.floor((1+pos.y)*height/2);
    assert.ok(x>=0&&x<width&&y>=0&&y<height);
    const u=(x+.5)/width,v=(y+.5)/height;
    const ray=new T.Vector3(2*u-1,2*v-1,.5).unproject(camera).sub(camera.position).normalize();
    const centre=new T.Vector3(0,0,4.04-292).sub(camera.position);
    const impact=centre.clone().cross(ray).length();
    assert.ok(impact<292);
    const angle=Math.asin(impact/292)*180/Math.PI;
    const distance=centre.dot(ray)-Math.sqrt(292**2-impact**2);
    const normal=ray.clone().multiplyScalar(distance).sub(centre).normalize();
    const reflected=ray.reflect(normal);
    // Both reflected rays miss every diffuser and see the blue studio
    // horizon. Apply the same exposure and display curve to that reference.
    const light=[.023+.13*reflected.z,.026+.15*reflected.z,.036+.19*reflected.z];
    const vignette=1-.52*((u-.5)**2+(v-.5)**2);
    const rgb=light.map(value=>{
      const a=1.08*value;
      const linear=vignette*a*(2.51*a+.03)/(a*(2.43*a+.59)+.14);
      return 255*(1.055*linear**(1/2.4)-.055);
    });
    return {yaw,x,y,angle,rgb};
  });
  assert.deepEqual(probes.map(p=>p.angle>critical),[false,true,true]);
  const pixels=await inStudio(page=>page.evaluate(({probes,tick,pitch,width,height})=>{
    const canvas=document.createElement('canvas'),studio=Meridian.createStudio(canvas);
    studio.resize(width,height);
    const gl=canvas.getContext('webgl2');
    try{
      return probes.map(({x,y,yaw})=>{
        const pixel=new Uint8Array(4);
        studio.draw(tick,yaw,pitch);
        gl.readPixels(x,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        if(gl.getError()||gl.isContextLost())throw Error('Frame readback failed');
        return [...pixel];
      });
    }finally{studio.dispose();}
  },{probes,tick,pitch,width,height}));
  // Under the threshold the golden bezel remains visible through the cap.
  assert.ok(pixels[0][0]>150&&pixels[0][0]>pixels[0][2]+20);
  for(const i of [1,2])for(const [channel,expected] of probes[i].rgb.entries()){
    assert.ok(Math.abs(pixels[i][channel]-expected)<3,
      'expected reflected horizon '+probes[i].rgb+' at yaw '+probes[i].yaw+', got '+pixels[i]);
  }
});

test('static depth reuse preserves pixels across motion, cuts and backwards seeks',async()=>{
  const counts=await inStudio(page=>page.evaluate(()=>{
    const views=[true,false].map(cacheShadows=>{
      const canvas=document.createElement('canvas');
      const studio=Meridian.createStudio(canvas,{cacheShadows});
      studio.resize(480,270);
      const gl=canvas.getContext('webgl2'),pixels=new Uint8Array(480*270*4);
      return {studio,pixels,render(tick){
        studio.draw(tick,0,0,tick===1.25);
        gl.readPixels(0,0,480,270,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        if(gl.getError()||gl.isContextLost())throw Error('Frame readback failed');
      }};
    });
    try{
      for(const tick of [0,1,249,548,123.5,1.25]){
        for(const view of views)view.render(tick);
        const mismatch=views[0].pixels.findIndex((v,i)=>v!==views[1].pixels[i]);
        if(mismatch>=0)throw Error(`Shadow cache mismatch at tick ${tick}, byte ${mismatch}`);
      }
      return views.map(v=>v.studio.stats());
    }finally{
      for(const view of views)view.studio.dispose();
    }
  }));
  assert.ok(counts[0].triangles<counts[1].triangles&&counts[0].calls<counts[1].calls);
});
