import {
  Camera, DataTexture, GLSL3, Mesh, NearestFilter, NoBlending, PlaneGeometry,
  RawShaderMaterial, Scene, WebGLRenderer,
} from 'three';
import {captureOpticsScene} from './optics-three-scene.js';
import {detached} from './detached.js';
export {captureOpticsScene};

// Byte-exact presentation of a scene that is already display-encoded.
// No lighting pass, filtering, tone mapping, dithering or alpha compositing.
export function mountOpticsDisplay(canvas) {
  const renderer=new WebGLRenderer({canvas,alpha:true,antialias:false,premultipliedAlpha:false,
    preserveDrawingBuffer:true,depth:false,stencil:false});
  const gl=renderer.getContext();
  const scene=new Scene(), camera=new Camera(), geometry=new PlaneGeometry(2,2);
  const material=new RawShaderMaterial({
    glslVersion:GLSL3,depthWrite:false,depthTest:false,blending:NoBlending,toneMapped:false,
    uniforms:{frame:{value:null}},
    vertexShader:`in vec3 position;
      void main(){gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`precision highp float;
      precision highp int;
      uniform highp sampler2D frame;
      out vec4 pixel;
      void main(){
        ivec2 at=ivec2(gl_FragCoord.xy);
        at.y=textureSize(frame,0).y-1-at.y;
        pixel=texelFetch(frame,at,0);
      }`,
  });
  const screen=new Mesh(geometry,material);
  screen.frustumCulled=false;
  scene.add(screen);
  let frame=null, stopped=false;
  function check(){
    if(stopped)throw new Error('Optics display disposed');
    if(gl.isContextLost())throw new Error('Optics display context lost');
  }
  function draw(){
    gl.disable(gl.DITHER);
    renderer.render(scene,camera);
  }
  function restore(){if(!stopped&&frame)draw();}
  canvas.addEventListener('webglcontextrestored',restore);
  return {
    present(bytes,width,height) {
      check();
      if(![width,height].every(x=>Number.isInteger(x)&&x>=1&&x<=4096)||width*height>1048576||
        !(bytes instanceof Uint8Array||bytes instanceof Uint8ClampedArray)||bytes.length!==4*width*height)
        throw new RangeError('Expected a complete RGBA8 optics frame');
      if(!frame||frame.image.width!==width||frame.image.height!==height){
        frame?.dispose();
        frame=new DataTexture(new Uint8Array(bytes.length),width,height);
        frame.minFilter=frame.magFilter=NearestFilter;
        material.uniforms.frame.value=frame;
        renderer.setSize(width,height,false);
      }
      frame.image.data.set(bytes);
      frame.needsUpdate=true;
      draw();
    },
    readPixels() {
      check();
      if(!frame)throw new Error('No optics frame presented');
      const {width:w,height:h}=frame.image;
      const bottomUp=new Uint8Array(w*h*4), result=new Uint8Array(bottomUp.length);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,bottomUp);
      for(let y=0;y<h;y++)result.set(bottomUp.subarray(y*w*4,(y+1)*w*4),(h-y-1)*w*4);
      return result;
    },
    dispose(){
      if(stopped)return;
      stopped=true;
      canvas.removeEventListener('webglcontextrestored',restore);
      frame?.dispose(); frame=null;
      material.uniforms.frame.value=null;
      material.dispose();geometry.dispose();renderer.dispose();
    },
  };
}

/** A synchronous Three host. Supply a dedicated optics renderer for this camera. */
export function mountThreeOptics(canvas,built,source,renderer) {
  const authored=detached(source,'scene');
  const display=mountOpticsDisplay(canvas);
  return {
    render(width,height,options){
      const live=captureOpticsScene(built,authored);
      display.present(renderer.render(live,width,height,options),width,height);
    },
    readPixels:display.readPixels,
    dispose:display.dispose,
  };
}
