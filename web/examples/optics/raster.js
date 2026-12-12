import {mountSceneV2} from '../../src/scene-v2.js';

// Read synchronously, before presentation invalidates a non-preserved buffer.
export function readWebGL(canvas,width,height) {
  const gl=canvas.getContext('webgl2');
  if(!gl||gl.isContextLost())throw new Error('Contexte WebGL perdu.');
  if(gl.drawingBufferWidth!==width||gl.drawingBufferHeight!==height)
    throw new Error('Dimensions WebGL inattendues.');
  const raw=new Uint8Array(width*height*4), result=new Uint8ClampedArray(raw.length);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);
  gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,raw);
  if(gl.getError()!==gl.NO_ERROR)throw new Error('Lecture WebGL impossible.');
  for(let y=0;y<height;y++)result.set(raw.subarray(y*width*4,(y+1)*width*4),(height-y-1)*width*4);
  return result;
}

// Each view owns its renderer and shadow map. Geometry and material class
// change on a new preset. The lens position and IOR are live uniforms.
export function rasterView(){
  let view,owner,layout;
  return {
    render(canvas,scene,width,height){
      const lens=scene.nodes.find(n=>n.id==='lens');
      const glass=scene.materials.find(m=>m.id===lens.material);
      const key=lens.primitive.kind+'/'+glass.transmission;
      if(!view||owner!==canvas||layout!==key){
        view?.dispose();
        view=null;
        view=mountSceneV2(canvas,scene,{quality:'high'});
        owner=canvas;
        layout=key;
      }
      const mesh=view.objects.get('lens');
      mesh.position.x=lens.position[0];
      if(mesh.material.isMeshPhysicalMaterial)mesh.material.ior=glass.ior;
      view.resize(width,height,1);
      view.render();
      return readWebGL(canvas,width,height);
    },
    dispose(){view?.dispose();view=owner=layout=undefined;},
  };
}
