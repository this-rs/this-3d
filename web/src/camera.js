import {Box3, Matrix4, Quaternion, Sphere, Spherical, Vector3} from 'three';
const top=new Vector3(0,1,0);

export function frameScene(scene,camera,target,aspect){
  const box=new Box3(), part=new Box3(), instance=new Matrix4();
  scene.updateMatrixWorld(true);
  scene.traverseVisible(node=>{
    if(!node.isMesh)return;
    // What bones carry is where they have it, and may be a hundred times smaller than its points say.
    if(node.isSkinnedMesh){node.computeBoundingBox();box.union(part.copy(node.boundingBox).applyMatrix4(node.matrixWorld));return;}
    if(!node.geometry.boundingBox)node.geometry.computeBoundingBox();
    const bounds=node.geometry.boundingBox;
    if(!bounds||bounds.isEmpty())return;
    if(node.isInstancedMesh){
      // Frame actual placements, including the node's ancestors. Never add the
      // unplaced prototype or rely on a previously cached instance bound.
      for(let i=0;i<node.count;i++){
        node.getMatrixAt(i,instance);
        instance.premultiply(node.matrixWorld);
        box.union(part.copy(bounds).applyMatrix4(instance));
      }
    }else box.union(part.copy(bounds).applyMatrix4(node.matrixWorld));
  });
  if(box.isEmpty())return false;
  const {center,radius:raw}=box.getBoundingSphere(new Sphere());
  const radius=Math.max(raw,.02), direction=camera.position.clone().sub(target).normalize();
  if(direction.lengthSq()<.5)direction.set(1,.7,1).normalize();
  const half=Math.atan(Math.tan(Math.PI*(camera.fov??45)/360)*Math.min(1,aspect));
  const distance=1.18*radius/Math.sin(half);
  target.copy(center);camera.position.copy(center).addScaledVector(direction,distance);
  camera.near=Math.max(.001,distance-radius*1.35);
  camera.far=Math.max(camera.near+.01,distance+radius*2);
  if(camera.isOrthographicCamera){
    camera.zoom=1;
    const halfHeight=radius*1.18/Math.min(1,aspect);
    Object.assign(camera,{top:halfHeight,bottom:-halfHeight,left:-halfHeight*aspect,right:halfHeight*aspect});
  }else camera.aspect=aspect;
  camera.lookAt(target);camera.updateProjectionMatrix();camera.updateMatrixWorld();
  return true;
}

/**
 * Orthographic frustum for a viewport: the authored one, grown about its own
 * centre along one axis until it has the viewport's shape ("contain").
 * this-3d-optics applies the same rule (Camera::fit).
 */
export function orthographicFrustum(c={},width,height){
  const center=((c.left??-3)+(c.right??3))/2, mid=((c.top??3)+(c.bottom??-3))/2;
  const span=Math.max(((c.right??3)-(c.left??-3))/2,((c.top??3)-(c.bottom??-3))*width/height/2);
  const half=span*height/width;
  return {left:center-span,right:center+span,bottom:mid-half,top:mid+half};
}

export function bindOrbit(canvas,camera,target,redraw){
  const basis=new Quaternion(),offset=new Vector3(), spherical=new Spherical();
  let pointer,x,y;
  const update=(dx,dy,zoom)=>{
    basis.setFromUnitVectors(camera.up.clone().normalize(),top);
    offset.copy(camera.position).sub(target).applyQuaternion(basis);
    spherical.setFromVector3(offset);
    spherical.theta-=dx*.006;
    spherical.phi=Math.min(Math.PI-.035,Math.max(.035,spherical.phi-dy*.006));
    if(camera.isOrthographicCamera)camera.zoom=Math.min(80,Math.max(.05,camera.zoom/zoom));
    else {
      const was=spherical.radius;
      spherical.radius=Math.min(100000,Math.max(.05,was*zoom));
      const delta=spherical.radius-was;
      camera.far=Math.max(.02,camera.far+delta);camera.near=Math.min(camera.far-.001,Math.max(.001,camera.near+delta));
    }
    camera.position.copy(offset.setFromSpherical(spherical).applyQuaternion(basis.invert())).add(target);
    camera.lookAt(target);camera.updateProjectionMatrix();
    redraw();
  };
  const down=e=>{
    if(pointer!==undefined||e.button!==0)return;
    pointer=e.pointerId;x=e.clientX;y=e.clientY;canvas.setPointerCapture?.(pointer);
  };
  const move=e=>{
    if(e.pointerId!==pointer)return;
    const dx=e.clientX-x,dy=e.clientY-y;x=e.clientX;y=e.clientY;update(dx,dy,1);
  };
  const up=e=>{if(e.pointerId===pointer)pointer=undefined};
  const wheel=e=>{e.preventDefault();update(0,0,Math.exp(Math.max(-150,Math.min(150,e.deltaY))*.003));};
  const bindings=[['pointerdown',down],['pointermove',move],['pointerup',up],['pointercancel',up],['lostpointercapture',up],['wheel',wheel]];
  const touch=canvas.style.touchAction;
  canvas.style.touchAction='none';
  for(const [event,callback] of bindings)canvas.addEventListener(event,callback,{passive:event!=='wheel'});
  return ()=>{
    for(const [event,callback] of bindings)canvas.removeEventListener(event,callback);
    if(pointer!==undefined&&canvas.hasPointerCapture?.(pointer))canvas.releasePointerCapture(pointer);
    canvas.style.touchAction=touch;
  };
}
