// Cloud radiance seen by the reflected eye, resident by *direction*.
//
// The mirror used to integrate the whole weather shell again for each of its
// sky texels on each frame. src/sky_tiles.rs decides, from a bound on the
// motion of the air and of the eye, which tiles of directions must really be
// integrated again. This file only draws them and describes the lookup.
// There is no second planner here: without the module, or outside of what
// its bound covers, the sky is integrated directly as before.
import * as THREE from 'three';
import {cloudFloor,cloudSpeed} from './weather.js';

const tile=64,columns=48,rows=27,turn=105,step=2*Math.PI/(turn*tile);

// A planner owns the state of one atlas: make one instance for each view.
export function createSkyPlanner(module){
  const api=new WebAssembly.Instance(module,{env:{sin:Math.sin,sqrt:Math.sqrt}}).exports;
  if(api.sky_abi?.()!==1||['sky_input','sky_list','sky_plan','sky_visible','sky_centre','sky_invalidate']
    .some(name=>typeof api[name]!=='function'))throw new TypeError('Unsupported sky planner');
  const input=new Float64Array(api.memory.buffer,api.sky_input(),20);
  const list=new Uint32Array(api.memory.buffer,api.sky_list(),3*columns*rows);
  input[17]=cloudFloor;
  input[18]=cloudSpeed;
  const planner={
    list,
    // Two texels are a tenth of a degree, a fifth of the lunar disc.
    tolerance:2,
    invalidate:api.sky_invalidate,
    get visible(){return api.sky_visible();},
    get centre(){return api.sky_centre();},
    // Number of tiles to draw, or -1 to integrate this frame directly.
    plan(camera,seconds,height){
      const v=camera.matrixWorldInverse.elements,p=camera.projectionMatrix.elements,eye=camera.position;
      for(let k=0;k<3;k++){
        input[k]=v[4*k];
        input[3+k]=v[4*k+1];
        input[6+k]=v[4*k+2];
      }
      input[9]=p[0];input[10]=p[5];
      input[11]=eye.x;input[12]=eye.y;input[13]=eye.z;
      input[14]=Math.atan2(-v[2],v[10]);
      input[15]=seconds;
      input[16]=2/(p[5]*height);
      input[19]=planner.tolerance;
      return api.sky_plan();
    },
  };
  return planner;
}

let compiled;
// Like the terrain kernel: embedded by a distribution, served by a checkout.
export function prepareSkyPlanner(){
  return compiled??=(async()=>{
    try{
      if(typeof __NADIR_RUST_SKY__!=='undefined')
        return __NADIR_RUST_SKY__?new WebAssembly.Module(Uint8Array.from(atob(__NADIR_RUST_SKY__),ch=>ch.charCodeAt(0))):null;
      if(!/^https?:$/.test(globalThis.location?.protocol))return null;
      const response=await fetch(new URL('../../build/sky.wasm',globalThis.location.href));
      return response.ok?new WebAssembly.Module(await response.arrayBuffer()):null;
    }catch(error){
      console.warn('Nadir · nuages réfléchis directs',error);
      return null;
    }
  })();
}

export const residentCloudsGLSL=/* glsl */`
uniform sampler2D skyAtlas;
uniform vec4 skyChart; // cos and sin of the central heading, its column, 1/step
vec4 residentClouds(vec3 ray){
  float heading=atan(ray.x*skyChart.x+ray.z*skyChart.y,ray.x*skyChart.y-ray.z*skyChart.x);
  float elevation=atan(ray.y,length(ray.xz));
  vec2 uv=vec2(heading,elevation)*skyChart.w/vec2(${columns*tile}.,${rows*tile}.);
  return textureLod(skyAtlas,vec2(uv.x+skyChart.z,uv.y),0.);
}
`;

export function createReflectedClouds({module,uniforms,cloudGLSL,changed}){
  const planner=createSkyPlanner(module),capacity=columns*rows,width=columns*tile;
  const atlas=new THREE.WebGLRenderTarget(width,rows*tile,
    {type:THREE.HalfFloatType,depthBuffer:false,wrapS:THREE.RepeatWrapping});
  uniforms.skyAtlas={value:atlas.texture};
  uniforms.skyChart={value:new THREE.Vector4()};
  const corners=[0,0,1,0,1,1,0,0,1,1,0,1],data=new Float32Array(capacity*24);
  const buffer=new THREE.InterleavedBuffer(data,4).setUsage(THREE.DynamicDrawUsage);
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.InterleavedBufferAttribute(buffer,2,0));
  geometry.setAttribute('sightline',new THREE.InterleavedBufferAttribute(buffer,2,2));
  const material=new THREE.ShaderMaterial({uniforms,depthTest:false,depthWrite:false,blending:THREE.NoBlending,
    vertexShader:`attribute vec2 sightline;varying vec2 angle;
      void main(){angle=sightline;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:cloudGLSL+`varying vec2 angle;
      void main(){
        float c=cos(angle.y);
        gl_FragColor=cloudLayer(vec3(c*sin(angle.x),sin(angle.y),-c*cos(angle.x)),60000000.);
      }`});
  const mesh=new THREE.Mesh(geometry,material);
  mesh.frustumCulled=false;
  const stats={frames:0,direct:0,drawn:0,visible:0};
  let enabled=true;
  return {planner,mesh,atlas,stats,invalidate:planner.invalidate,
    get enabled(){return enabled;},
    // Both paths are kept live, so that one can be compared with the other.
    set enabled(value){enabled=value;changed?.();},
    // False asks the caller for a direct integration of this frame.
    update(renderer,camera,height,seconds){
      const storm=uniforms.stormState.value;
      stats.frames++;
      camera.updateMatrixWorld();
      // A discharge lights the whole shell at once, and a cell grows much
      // faster than the wind carries it: neither obeys the bound.
      const calm=!(storm.x>0||storm.y>0||storm.z>0);
      const count=calm?planner.plan(camera,seconds,height):-1;
      if(count<0){
        if(!calm)planner.invalidate();
        stats.direct++;
        return false;
      }
      const {list,centre}=planner,turns=centre/(step*width);
      stats.drawn+=count;
      stats.visible+=planner.visible;
      uniforms.skyChart.value.set(Math.cos(centre),Math.sin(centre),turns-Math.floor(turns),1/step);
      if(!count)return true;
      for(let n=0,q=0;n<count;n++){
        const column=list[3*n],row=list[3*n+1],azimuth=list[3*n+2];
        for(let k=0;k<12;k+=2){
          data[q++]=2*(column+corners[k])/columns-1;
          data[q++]=2*(row+corners[k+1])/rows-1;
          data[q++]=(azimuth+corners[k])*tile*step;
          data[q++]=(row+corners[k+1])*tile*step;
        }
      }
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0,count*24);
      buffer.needsUpdate=true;
      geometry.setDrawRange(0,count*6);
      const clear=renderer.autoClear;
      renderer.autoClear=false;
      renderer.setRenderTarget(atlas);
      try{renderer.render(mesh,camera);}
      finally{
        renderer.autoClear=clear;
        renderer.setRenderTarget(null);
      }
      return true;
    },
    dispose(){atlas.dispose();geometry.dispose();material.dispose();},
  };
}
