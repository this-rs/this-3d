import * as T from 'three';

// The studio key, bridges and case are fixed. Preserve their complete
// light-space depth once and restore it before drawing the moving parts.
// Three's PCF sampler sees the same nearest depths as a full shadow pass.
export function shadowCache(renderer,scene,key,moving){
  const shadow=key.shadow;
  const {camera,mapSize}=shadow;
  const fixedLayer=1,movingLayer=2;
  scene.traverse(o=>{if(o.castShadow&&o.isMesh)o.layers.enable(fixedLayer);});
  for(const part of moving)part.traverse(o=>{
    if(!o.isMesh||!o.castShadow)return;
    o.layers.disable(fixedLayer);
    o.layers.enable(movingLayer);
  });
  const depth=new T.MeshDepthMaterial({side:T.BackSide,colorWrite:false});
  function target(){
    const tex=new T.DepthTexture(mapSize.x,mapSize.y,T.UnsignedIntType);
    tex.minFilter=tex.magFilter=T.LinearFilter;
    tex.compareFunction=T.LessEqualCompare;
    return new T.WebGLRenderTarget(mapSize.x,mapSize.y,{format:T.RedFormat,depthTexture:tex});
  }
  renderer.shadowMap.autoUpdate=false;
  const fixed=target();
  shadow.map=target();
  let ready=false;
  // No moving point lies more than 23 mm from the origin, including
  // the tip of the seconds hand. The rest of the map is never touched.
  const pad=Math.floor(mapSize.x*(.5-23/(camera.right-camera.left)));
  const bounds=new T.Box2(new T.Vector2(pad,pad),new T.Vector2(mapSize.x-pad,mapSize.y-pad));
  return {
    update(){
      scene.overrideMaterial=depth;
      try{
        if(!ready){
          key.updateMatrixWorld();
          shadow.updateMatrices(key);
          renderer.setRenderTarget(fixed);
          camera.layers.set(fixedLayer);
          renderer.render(scene,camera);
          renderer.initRenderTarget(shadow.map);
        }
        renderer.setRenderTarget(null);
        renderer.copyTextureToTexture(fixed.depthTexture,shadow.map.depthTexture,
          ready?bounds:null,ready?bounds.min:null);
        renderer.setRenderTarget(shadow.map);
        renderer.autoClear=false;
        camera.layers.set(movingLayer);
        renderer.render(scene,camera);
        ready=true;
      }finally{
        renderer.autoClear=true;
        scene.overrideMaterial=null;
      }
    },
    dispose(){fixed.dispose();depth.dispose();}
  };
}
