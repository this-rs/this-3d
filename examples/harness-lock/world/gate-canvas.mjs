import {mountSceneV2} from '@this-rs/3d/scene-v2';

export function mountGateCanvas(canvas,scene){
  const view=mountSceneV2(canvas,structuredClone(scene));
  function setFrame(frame){
    for(const [id,pose] of [['buoy',frame?.buoy],['ecluse',frame?.gate]]){
      const object=view.objects.get(id);
      if(!object||!pose)continue;
      object.position.fromArray(pose.position);
      object.quaternion.fromArray(pose.rotation);
    }
    view.render();
  }
  function resize(width,height,pixelRatio=1){view.resize(width,height,pixelRatio);view.render();}
  // Give the authored inactive scene a real frame immediately.
  resize(canvas.width,canvas.height);
  return {resize,setFrame,dispose:()=>view.dispose()};
}
